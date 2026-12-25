/**
 * A route finder for EOB1: best-first search over saved games for a way one level further down. Every move in it is one
 * a player has (walk, turn, click, set down and take up, strike, rest), tried from a saved state, so the winning chain
 * is itself a playthrough; `verify` plays it again from the start. It reads the maze and the scripts to choose what is
 * worth trying and changes neither. It types no answers to anything.
 *
 *   npx tsx tools/eotb/remake/solver.ts [--seed N] [--to LEVEL] [--nodes N] [--seconds N] [--chains FILE] [--hop] [--memory FILE] [--avoid L:SQUARE,...] [--trace]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { makeEotb1Engine, type EotbCmd, type EotbState } from './engine.ts';
import { levelFiles, graphics, meetingData, gameText, readPaks } from './extract.ts';
import { parseGfx } from './levels.ts';
import { fileSetFromMap } from '../../remake/engine.ts';
import { A, Game } from '../rules.ts';
import { OPCODES } from '../script.ts';

/** what a search of one level keeps between runs: what it has seen and the states it has still to try */
export interface Memory { level: number; squares: number[]; keys: string[]; tried: [string, number][]; open: { save: string; chain: Action[]; score: number }[] }

/** item records, the item on the pointer, the member records and what this needs of them */
const ITEMS = 0x8dd0, HAND = 0xfbce, CHAR = 0xf580, CSIZE = 0xf3, INV = 0x77, SLOTS = 27;
const PICKS = 28;
/** operand bytes of the tokens of an `if` (222e:147f) */
const IF_OPERANDS: Record<number, number> = { [256 - 9]: 2, [256 - 11]: 3, [256 - 13]: 2, [256 - 14]: 4, [256 - 15]: 2, [256 - 16]: 1, [256 - 17]: 1, [256 - 23]: 3, [256 - 25]: 1, [256 - 35]: 1, [256 - 36]: 1, [256 - 37]: 3 };

/** one thing to try: get to `at` (or beside it) and do something there */
export type Action =
  | { do: 'enter'; at: number; from: number }                    // step onto `at` going `from`
  | { do: 'click'; at: number; face: number; hold: number }      // click the wall ahead, holding an item of a kind (0 none)
  | { do: 'throw'; at: number; face: number; hold: number }      // throw an item of a kind ahead
  | { do: 'weigh'; at: number; face: number; sub: number }       // set something down ahead (or take it up again)
  | { do: 'niche'; at: number; face: number; hold: number }      // put something of a kind into the niche ahead, take it out
  | { do: 'take'; at: number };                                  // take what lies on `at`

export interface Found {
  chain: Action[]; levels: number[]; nodes: number; save: Uint8Array | null; best: string;
  /** where a search that failed stands widest: the squares within reach there and the faces that stop it */
  stuck?: string[];
  /** the last state of a failed search that stood somewhere no state before it had */
  frontier?: { chain: Action[]; save: Uint8Array };
}

export function makeSolver(dir: string, seed: number) {
  const paks = readPaks(dir), exe = readFileSync(resolve(dir, 'EOB.EXE'));
  const files = fileSetFromMap(new Map(['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))])));
  const gfx = parseGfx({ ...graphics(paks), text: gameText(exe), meetings: meetingData(paks, exe) });
  const eng = makeEotb1Engine(levelFiles(paks), gfx);
  const world = eng.load(files, 'dosvga') as EotbState['world'];
  let st!: EotbState;
  const errors = new Map<string, number>();

  const send = (c: EotbCmd | null) => {
    for (const e of eng.step(st, c ? [c] : [])) {
      if (e.type === 'error' || e.type === 'unported') {
        const what = `${e.type}: ${e.type === 'error' ? e.text : e.what} (level ${st.g.u16(A.level)})`;
        errors.set(what, (errors.get(what) ?? 0) + 1);
      }
    }
  };
  const idle = (n: number) => { for (let i = 0; i < n; i++) send(null); };
  const chr = (c: number) => CHAR + CSIZE * c, hp = (c: number) => st.g.s8(chr(c) + 0x1b), max = (c: number) => st.g.s8(chr(c) + 0x1c);
  const up = (c: number) => !!(st.g.u8(chr(c) + 1) & 1) && hp(c) > 0;
  const alive = () => [0, 1, 2, 3].some(up);
  const typeOf = (item: number) => st.g.s8(ITEMS + 14 * item + 4);
  /** type and value in one number: a lock takes a key of one value only. A plain type stands for any value */
  const kindOf = (item: number) => typeOf(item) | (st.g.s8(ITEMS + 14 * item + 13) & 0xff) << 8;
  const isKind = (item: number, kind: number) => kind < 0 || (kind > 0xff ? kindOf(item) : typeOf(item)) === kind;
  const monsterAt = (b: number) => { for (let i = 0; i < 30; i++) if (st.g.u16(A.monsters + 0x1c * i + 2) === b && st.g.s16(A.monsters + 0x1c * i + 0xe) > 0) return true; return false; };
  const scriptAt = (b: number) => st.g.u16(st.g.block(b) + 7);
  const face = (d: number) => { for (let i = 0; i < 3 && st.g.u16(A.dir) !== d; i++) send({ kind: 'turn', dir: ((d - st.g.u16(A.dir)) & 3) === 3 ? 'left' : 'right' }); };
  /** the game moves one door at a time and drops what is asked of another meanwhile */
  const doorWait = () => { for (let i = 0; i < 200 && st.g.u8(A.doorTimer + 0xf); i++) idle(1); };

  /** the item types this level's scripts ask to see in the hand (`inhand what=e1 type`), and the thief's picks */
  const asked = new Map<number, number[]>();
  function types(): number[] {
    const l = st.g.u16(A.level);
    let t = asked.get(l);
    if (!t) {
      const inf = st.world.levels[l - 1]!.inf, set = new Set<number>([PICKS]);
      for (let i = 0; i + 2 < inf.length; i++) if (inf[i] === 0xe7 && inf[i + 1] === 0xe1 && inf[i + 2]! < 0x40) set.add(inf[i + 2]!);
      asked.set(l, (t = [...set]));
    }
    return t;
  }

  /**
   * The instructions a script can reach from `start`, as (opcode, offset): its branches, jumps and calls followed, and
   * nothing behind its end (a scan of the bytes that follow would read the next square's script as this one's)
   */
  const listed = new Map<string, [number, number][]>();
  function instructions(start: number): [number, number][] {
    const l = st.g.u16(A.level), id = `${l}:${start}`;
    let out = listed.get(id);
    if (out) return out;
    listed.set(id, (out = []));
    const inf = st.world.levels[l - 1]!.inf, u16 = (o: number) => inf[o]! | inf[o + 1]! << 8;
    const todo = [start], done = new Set<number>();
    while (todo.length) {
      for (let off = todo.pop()!; off < inf.length && !done.has(off);) {
        done.add(off);
        const op = inf[off]!;
        if (op < 0xe6) { off++; continue; }
        out.push([op, off]);
        if (op === 0xf1 || op === 0xf0) break;
        if (op === 0xf2) { todo.push(u16(off + 1)); break; }
        if (op === 0xef) { todo.push(u16(off + 1)); off += 3; continue; }
        if (op === 0xee) {
          for (off++; off < inf.length && inf[off] !== 0xee;) off += 1 + (IF_OPERANDS[inf[off]!] ?? 0);
          todo.push(u16(off + 1));
          off += 3;
          continue;
        }
        // any other: how far it reads, found by running it on a throwaway copy
        const copy = new Game({ call: () => 0 }, st.g.d.slice());
        copy.script = st.g.script;
        let at = off + 1;
        const p = { get off() { return at; }, set off(v: number) { at = v; }, u8: () => inf[at++]!, s8: () => (inf[at++]! << 24) >> 24, u16: () => { at += 2; return u16(at - 2); }, peek: () => inf[at]! };
        try { OPCODES[0xff - op]!(copy, p as never); } catch { break; }
        off = at;
      }
    }
    return out;
  }
  /** where the level a script sends to is above the present one: stairs back up */
  function backUp(b: number): boolean {
    const at = scriptAt(b), l = st.g.u16(A.level), inf = st.world.levels[l - 1]!.inf;
    // the near-by scan, and the instruction must be one the script itself can reach
    return !!at && instructions(at).some(([op, o]) => op === 0xec && inf[o + 1] === 0xe5 && inf[o + 2]! < l && o >= at && o < at + 160);
  }
  /** a square whose script can carry the party elsewhere (op 0xFA 0xE8): a way ends on it, whichever way it sends */
  function teleports(b: number): boolean {
    const at = scriptAt(b), inf = st.world.levels[st.g.u16(A.level) - 1]!.inf;
    if (!at) return false;
    // a pit that asks first whether its own square shows the pit wall (`if wall(b) == n`) and is shut now is a floor
    if (inf[at] === 0xee && inf[at + 1] === 0xf7 && (inf[at + 2]! | inf[at + 3]! << 8) === b && inf[at + 5] === 0xff && st.g.s8(st.g.block(b)) !== inf[at + 4]) return false;
    return instructions(at).some(([op, o]) => op === 0xfa && inf[o + 1] === 0xe8 && o >= at && o < at + 48);
  }
  /** `from` walked in direction `d`: open, or a door that opens to a click */
  function passes(b: number, d: number): boolean {
    const g = st.g, n = g.step(b, d), w = g.wall(n, d ^ 2), f = g.flagsOf(w), sp = g.s8(A.wallSpecial + w);
    return !!(f & 1) || (!!(f & 8) && (sp === 1 || sp === 5));
  }
  /** all squares that can be walked to now, with the way there; stairs up end a way */
  function reach(): Map<number, number[]> {
    const from = st.g.u16(A.party), out = new Map<number, number[]>([[from, []]]), q = [from];
    for (let h = 0; h < q.length; h++) {
      const b = q[h]!;
      if (b !== from && (backUp(b) || teleports(b))) continue;
      for (let d = 0; d < 4; d++) {
        const n = st.g.step(b, d);
        if (out.has(n) || !passes(b, d)) continue;
        out.set(n, [...out.get(b)!, d]);
        q.push(n);
      }
    }
    return out;
  }

  function fight(): boolean {
    const here = st.g.u16(A.party);
    const threat = [0, 1, 2, 3].find(d => monsterAt(st.g.step(here, d)));
    if (threat === undefined) return false;
    face(threat);
    for (const c of [0, 1]) if (up(c)) send({ kind: 'use', char: c, hand: 0 });
    idle(6);
    return true;
  }
  function screens(): boolean {
    if (st.meeting) { const v = eng.view(st).meeting!; send(v.more ? { kind: 'click' } : { kind: 'camp-line', line: 0 }); return true; }
    if (st.camp) { send({ kind: 'close' }); return true; }
    if (st.pick) { send({ kind: 'target', char: -1 }); return true; }
    if (st.book) { send({ kind: 'book-close' }); return true; }
    return false;
  }
  function rest() {
    send({ kind: 'camp' });
    if (st.camp?.at !== 'menu') return;
    send({ kind: 'camp-line', line: 0 });
    const at = () => (st.camp as { at: string } | null)?.at;
    for (let i = 0; i < 3000 && (at() === 'rest' || at() === 'ask'); i++) send(at() === 'ask' ? { kind: 'camp-line', line: 0 } : null);
    if (st.camp) send({ kind: 'close' });
  }

  /** walk to `to` (to stand on it); false if the way is lost, the party dies or the level changes under it */
  function travel(to: number): boolean {
    const level = st.g.u16(A.level);
    let fights = 0, rested = false;
    for (let i = 0; i < 400; i++) {
      if (!alive() || st.g.u16(A.level) !== level) return false;
      if (screens()) continue;
      if (fight()) { if (++fights > 150) return false; rested = false; i--; continue; }     // a hurt party rests after each fight
      if (!rested && [0, 1, 2, 3].some(c => up(c) && hp(c) * 2 < max(c))) { rested = true; rest(); continue; }
      const here = st.g.u16(A.party);
      if (here === to) return true;
      const path = reach().get(to);
      if (!path?.length) return false;
      const d = path[0]!, next = st.g.step(here, d);
      face(d);
      if (!(st.g.flagsOf(st.g.wall(next, d ^ 2)) & 1)) { send({ kind: 'click' }); idle(30); continue; }
      send({ kind: 'move', dir: 'forward' });
      idle(3);
    }
    return false;
  }

  /** an item of `kind` in somebody's pack, onto the pointer; gives the slot to put it back into */
  function hold(kind: number): { char: number; slot: number } | null {
    for (let c = 0; c < 4; c++) for (let s = 0; s < SLOTS; s++) {
      const it = st.g.u16(chr(c) + INV + 2 * s);
      if (it && isKind(it, kind)) {
        send({ kind: 'hand', char: c, slot: s });
        if (st.g.u16(HAND)) return { char: c, slot: s };
      }
    }
    return null;
  }
  /** put what is on the pointer into the first slot of a pack that takes it */
  function stow() {
    for (let c = 0; c < 4 && st.g.u16(HAND); c++) for (let s = 2; s < 16 && st.g.u16(HAND); s++) {
      if (!st.g.u16(chr(c) + INV + 2 * s)) send({ kind: 'hand', char: c, slot: s });
    }
  }

  function apply(a: Action): boolean {
    const level = st.g.u16(A.level);
    if (a.do === 'enter') {
      const beside = st.g.step(a.at, a.from ^ 2);
      if (st.g.u16(A.party) === a.at) { // step off first
        for (let d = 0; d < 4; d++) if (passes(a.at, d)) { travel(st.g.step(a.at, d)); break; }
      }
      if (!travel(beside)) return st.g.u16(A.level) !== level;
      face(a.from);
      doorWait();
      if (!(st.g.flagsOf(st.g.wall(a.at, a.from ^ 2)) & 1)) { send({ kind: 'click' }); idle(30); }
      send({ kind: 'move', dir: 'forward' });
      idle(30);
      return true;
    }
    if (!travel(a.at)) return false;
    if (a.do === 'take') {
      stow();
      for (const sub of [0, 1]) { send({ kind: 'floor', sub }); idle(2); stow(); }
      idle(30);
      return true;
    }
    face(a.face);
    doorWait();
    if (a.do === 'niche') {
      const back = hold(a.hold);
      if (!back) return false;
      send({ kind: 'click' });
      doorWait();
      idle(30);
      if (!st.g.u16(HAND)) { send({ kind: 'click' }); idle(30); }     // out again: what the niche's script waits for
      if (st.g.u16(HAND)) { send({ kind: 'hand', char: back.char, slot: back.slot }); stow(); }
      return true;
    }
    if (a.do === 'throw') {
      const back = hold(a.hold);
      if (!back) return false;
      send({ kind: 'throw', side: 0 });
      idle(60);
      doorWait();
      if (st.g.u16(HAND)) { send({ kind: 'hand', char: back.char, slot: back.slot }); stow(); }
      return true;
    }
    if (a.do === 'click') {
      const back = a.hold ? hold(a.hold) : null;
      if (a.hold && !back) return false;
      const ahead = st.g.step(a.at, a.face), side = () => st.g.u8(st.g.block(ahead) + (a.face ^ 2));
      const before = side();
      // picks fail by chance and a player tries again: until the wall answers, the picks break or the tries are up
      for (let i = 0; i < (a.hold && (a.hold & 0xff) === PICKS ? 12 : 1) && (!a.hold || st.g.u16(HAND)); i++) {
        send({ kind: 'click' });
        doorWait();
        idle(30);
        if (side() !== before || passes(a.at, a.face)) break;
      }
      if (st.g.u16(HAND)) { if (back) send({ kind: 'hand', char: back.char, slot: back.slot }); stow(); }
      return true;
    }
    if (!st.g.u16(st.g.block(st.g.step(a.at, a.face)) + 5) && !st.g.u16(HAND) && !hold(-1)) return false;
    send({ kind: 'floor', sub: a.sub });
    idle(30);
    stow();
    return true;
  }

  /** what there is to try from here */
  function actions(): Action[] {
    const g = st.g, r = reach(), out: Action[] = [], walls = new Set<string>(), struck = new Set<string>();
    const carried = new Set<number>();
    for (let c = 0; c < 4; c++) for (let s = 0; s < SLOTS; s++) { const it = g.u16(chr(c) + INV + 2 * s); if (it) carried.add(kindOf(it)); }
    for (const b of r.keys()) {
      for (let d = 0; d < 4; d++) {
        const n = g.step(b, d), w = g.wall(n, d ^ 2), sp = g.s8(A.wallSpecial + w), f = g.flagsOf(w);
        if (sp && !(f & 1) && sp !== 1 && sp !== 5 && !walls.has(`${n}:${d}`)) {
          walls.add(`${n}:${d}`);
          out.push({ do: 'click', at: b, face: d, hold: 0 });
          if (scriptAt(n)) for (const t of carried) if (types().includes(t & 0xff)) out.push({ do: 'click', at: b, face: d, hold: t });
          if (sp === 10) for (const t of carried) out.push({ do: 'niche', at: b, face: d, hold: t });
        }
        if (scriptAt(n) && passes(b, d) && !backUp(n)) out.push({ do: 'enter', at: n, from: d });
        // a block that listens for flying things (trigger 0x10, its flag bit 0x80)
        if (scriptAt(n) && g.u8(g.block(n) + 4) & 0x80) for (const t of carried) out.push({ do: 'throw', at: b, face: d, hold: t });
        if (scriptAt(n) && f & 1) out.push({ do: 'weigh', at: b, face: d, sub: 2 }, { do: 'weigh', at: b, face: d, sub: 3 });
        // farther off: what a thing thrown from here would strike that answers to it (a face flag 1 lets all pass, flag 2 the small)
        for (let k = 0, at = b; k < 8; k++) {
          const next = g.step(at, d), side = g.wall(next, d ^ 2), open = g.flagsOf(side);
          if (!(open & 1) && g.s8(A.wallSpecial + side) && g.u8(g.block(next) + 4) & 0x80 && k && !struck.has(`${next}:${d}`)) {
            struck.add(`${next}:${d}`);
            for (const t of carried) out.push({ do: 'throw', at: b, face: d, hold: t });
          }
          if (!(open & 3)) break;
          at = next;
        }
      }
      let item = g.u16(g.block(b) + 5);
      const first = item;
      for (let n = 0; item && n < 12; n++) {
        if (types().includes(typeOf(item))) { out.push({ do: 'take', at: b }); break; }
        item = g.u16(ITEMS + 14 * item + 8);
        if (item === first) break;
      }
    }
    return out;
  }

  /** what tells two states apart for the search: the maze, the flags, what lies where and what is carried */
  function key(): string {
    const g = st.g;
    let h = 2166136261;
    const mix = (v: number) => { h = Math.imul(h ^ v, 16777619) >>> 0; };
    mix(g.u16(A.level));
    for (let b = 0; b < 1024; b++) { const p = g.block(b); for (let s = 0; s < 4; s++) mix(g.u8(p + s)); mix(g.u16(p + 5)); }
    for (let i = 0; i < 0x34; i++) mix(g.u8(A.levelFlags + i));
    for (let c = 0; c < 4; c++) for (let s = 0; s < SLOTS; s++) mix(g.u16(chr(c) + INV + 2 * s));
    const r = [...reach().keys()];
    mix(r.length); mix(Math.min(...r));
    return h.toString(16);
  }

  const start = (): Uint8Array => {
    st = eng.newGame(world, seed, {});
    for (let i = 0; i < 60 && st.create; i++) {
      const s = st.create;
      if (s.at === 'pick') send({ kind: 'camp-line', line: [0, 1, 2, 3].find(c => !st.g.u8(A.chars + 0xf3 * c + 2)) ?? 4 });
      else if (s.at === 'name') { for (const k of `BOT${'ABCD'[s.slot]}`) send({ kind: 'name-key', key: k }); send({ kind: 'camp-line', line: 0 }); }
      else send({ kind: 'camp-line', line: s.at === 'sheet' ? 3 : s.at === 'class' ? [0, 5, 4, 3][s.slot]! : 0 });   // fighter, thief, cleric, mage
    }
    return eng.save(st);
  };

  /** best-first from `from` until the party stands on a lower level. It lets go of the thread twice a second (a test runner has its own messages to answer); do nothing else with this solver meanwhile */
  async function descend(from: Uint8Array, maxNodes: number, until: number, trace: boolean, avoid: ReadonlySet<string> = new Set(), memory?: Partial<Memory>): Promise<Found> {
    st = eng.restore(world, from);
    const level = st.g.u16(A.level);
    interface Node { save: Uint8Array; chain: Action[]; score: number }
    const old = memory?.level === level ? memory : undefined;
    const seenSquares = new Set<number>(old?.squares), keys = new Set<string>(old?.keys ?? [key()]), tried = new Map<string, number>(old?.tried);
    const open: Node[] = old?.open ? old.open.map(n => ({ save: new Uint8Array(gunzipSync(Buffer.from(n.save, 'base64'))), chain: n.chain, score: n.score })) : [{ save: from, chain: [], score: 0 }];
    /** note what there is to go on from, for a later run */
    const keep = (unfinished?: Node) => {
      if (!memory) return;
      if (unfinished) open.unshift(unfinished);
      Object.assign(memory, { level, squares: [...seenSquares], keys: [...keys], tried: [...tried], open: open.map(n => ({ save: gzipSync(n.save, { level: 1 }).toString('base64'), chain: n.chain, score: n.score })) });
    };
    let frontier: Found['frontier'];
    let held = Date.now(), nodes = 0, best = '', widest = from, width = 0, wide: Action[] = [];
    while (open.length && nodes < maxNodes && Date.now() < until) {
      open.sort((a, b) => b.score - a.score || a.chain.length - b.chain.length);
      const node = open.shift()!;
      st = eng.restore(world, node.save);
      let cut = false;
      for (const a of actions()) {
        if ((cut = nodes >= maxNodes || Date.now() >= until)) break;
        nodes++;
        if (Date.now() - held > 500) { await new Promise<void>(r => setImmediate(r)); held = Date.now(); }
        st = eng.restore(world, node.save);
        if (!apply(a) || !alive()) continue;
        for (let i = 0; i < 20 && screens(); i++);
        const chain = [...node.chain, a], now = st.g.u16(A.level);
        // an arrival named in `avoid` (`level:square`) was found to lead nowhere
        if (now > level && !avoid.has(`${now}:${st.g.u16(A.party)}`)) { const save = eng.save(st); keep(node); return { chain, levels: [level, now], nodes, save, best }; }
        if (now !== level) continue;
        const k = key();
        if (keys.has(k)) continue;
        keys.add(k);
        const r = reach();
        let fresh = 0;
        for (const b of r.keys()) if (!seenSquares.has(b)) { seenSquares.add(b); fresh++; }
        // what it opened up for the first time counts most; a kind of action seen often counts less
        const kind = JSON.stringify(a), times = tried.get(kind) ?? 0;
        tried.set(kind, times + 1);
        const flags = [...Array(0x34).keys()].reduce((n, i) => { let v = st.g.u8(A.levelFlags + i); for (; v; v &= v - 1) n++; return n; }, 0);
        if (r.size > width) { width = r.size; widest = eng.save(st); wide = chain; }
        // a thing a script asks for, newly in the party's hands, is worth going on from though it shows no new square
        const inHand = new Set<number>();
        for (let c = 0; c < 4; c++) for (let k2 = 0; k2 < SLOTS; k2++) { const it = st.g.u16(chr(c) + INV + 2 * k2); if (it && types().includes(typeOf(it))) inHand.add(it); }
        const score = fresh * 4 + r.size + flags * 20 + inHand.size * 40 - times * 15 - chain.length;
        open.push({ save: eng.save(st), chain, score });
        if (fresh) {
          frontier = { chain, save: eng.save(st) };
          best = `${seenSquares.size} squares seen, ${chain.length} actions deep, party at ${st.g.u16(A.party)}`;
          if (trace) console.log(`  node ${nodes}: +${fresh} (${best}) after ${JSON.stringify(a)}`);
        }
      }
      // a state whose actions were not all tried stays on the list
      if (cut) { open.unshift(node); break; }
    }
    keep();
    return { chain: [], levels: [level], nodes, save: null, best: `${best}; ${open.length ? 'budget spent' : 'nothing left to try'}`, stuck: [JSON.stringify(wide), ...edges(widest)], frontier };
  }

  /** the reach of a saved state and every face at its rim that answers to something */
  function edges(save: Uint8Array): string[] {
    st = eng.restore(world, save);
    const g = st.g, r = reach(), out = new Map<number, string>();
    for (const b of r.keys()) for (let d = 0; d < 4; d++) {
      const n = g.step(b, d), w = g.wall(n, d ^ 2), sp = g.s8(A.wallSpecial + w);
      if (!passes(b, d) && (sp || scriptAt(n))) out.set(n * 4 + d, `${n} from ${b} going ${'NESW'[d]}: wall ${w} special ${sp}${scriptAt(n) ? ' script' : ''}`);
    }
    return [`${r.size} squares, party at ${g.u16(A.party)}: ${[...r.keys()].sort((x, y) => x - y).join()}`, ...out.values()];
  }

  /** one action on a saved state: what came of it */
  function attempt(from: Uint8Array, a: Action) {
    st = eng.restore(world, from);
    const done = apply(a);
    for (let i = 0; i < 20 && screens(); i++);
    const carried: number[] = [];
    for (let c = 0; c < 4; c++) for (let s = 0; s < SLOTS; s++) { const it = st.g.u16(chr(c) + INV + 2 * s); if (it) carried.push(kindOf(it)); }
    return { done, alive: alive(), save: eng.save(st), level: st.g.u16(A.level), at: st.g.u16(A.party), reach: [...reach().keys()], carried };
  }

  /** play chains from a new game */
  function replay(chains: Action[][]): { save: Uint8Array; level: number; at: number; whole: boolean } {
    st = eng.restore(world, start());
    let whole = true;
    for (const chain of chains) for (const a of chain) {
      if (!apply(a)) { whole = false; break; }
      for (let i = 0; i < 20 && screens(); i++);
    }
    return { save: eng.save(st), level: st.g.u16(A.level), at: st.g.u16(A.party), whole };
  }
  /** true if playing the chains again arrives where `end` stands */
  function verify(chains: Action[][], end: Uint8Array): boolean {
    const want = eng.restore(world, end).g, level = want.u16(A.level), at = want.u16(A.party), got = replay(chains);
    return got.whole && got.level === level && got.at === at;
  }

  // ---- the walk: every state the maze can be brought to by stepping and clicking ----

  /**
   * An action of the walk: the facing (0-3), plus 4 times what is done (0-3 a step: ahead, right, back, left; 4 a
   * click), plus 32 times a choice of roll: 0 the dice as they stand, else one of a few other states of the random
   * numbers set before the action (a player gets such a roll by trying again, not by choosing it)
   */
  const SEED = 0x8784;
  const seedOf = (choice: number) => Math.imul(choice, 0x9e3779b1) >>> 0;
  const STEPS = ['forward', 'right', 'back', 'left'] as const;
  /** do one action of the walk as a player would, and wait for what it starts */
  function pace(code: number) {
    face(code & 3);
    if (code >> 5) st.g.w32(SEED, seedOf(code >> 5));
    send((code >> 2 & 7) === 4 ? { kind: 'click' } : { kind: 'move', dir: STEPS[code >> 2 & 7]! });
    for (let i = 0; i < 20 && screens(); i++);
    doorWait();
  }
  /** what a walk's path does from a saved state, everything in the level alive */
  function follow(from: Uint8Array, path: readonly number[]) {
    st = eng.restore(world, from);
    for (const code of path) pace(code);
    return { save: eng.save(st), level: st.g.u16(A.level), at: st.g.u16(A.party), alive: alive() };
  }
  /**
   * Breadth-first over the states of the maze (the walls, the flags and where the party stands) from `from`, the party
   * facing any way it likes for each step, so that a square can be entered backwards or sideways. A state that has left
   * the level is an outcome, kept with its path. Monsters are taken out and nothing is carried or used: a path is an
   * answer only once `follow` has played it. Yields like `descend`
   */
  async function walk(from: Uint8Array, maxStates: number, until: number, goals: ReadonlySet<number> = new Set()) {
    st = eng.restore(world, from);
    const g = st.g, level = g.u16(A.level);
    for (let i = 0; i < 30; i++) { g.w16(A.monsters + 0x1c * i + 2, 0); g.w16(A.monsters + 0x1c * i + 0xe, 0); }
    for (let b = 0; b < 1024; b++) g.w8(g.block(b) + 4, g.u8(g.block(b) + 4) & ~7);   // and their count on each square
    const base = g.d.slice(), script = g.script, stored = { ...st.stored };
    const cells: number[] = [];
    for (let b = 0; b < 1024; b++) for (let s = 0; s < 4; s++) cells.push(g.block(b) + s);
    for (let i = 0; i < 4; i++) cells.push(A.globalFlags + i);
    for (let i = 0; i < 0x34; i++) cells.push(A.levelFlags + i);
    const take = () => {
      let k = String.fromCharCode(g.u16(A.party));
      for (let i = 0; i < cells.length; i++) if (g.d[cells[i]!] !== base[cells[i]!]) k += String.fromCharCode(i, g.d[cells[i]!]!);
      return k;
    };
    const put = (k: string) => {
      g.d.set(base);
      g.w16(A.party, k.charCodeAt(0));
      for (let i = 1; i < k.length; i += 2) g.d[cells[k.charCodeAt(i)]!] = k.charCodeAt(i + 1);
      g.script = script;
      Object.assign(st, { stored: { ...stored }, meeting: null, pending: null, anim: [], log: [], lost: false, camp: null, book: null, pick: false });
    };
    const first = take(), before = new Map<string, [string, number] | null>([[first, null]]), queue = [first];
    const squares = new Set<number>([g.u16(A.party)]), exits: { level: number; at: number; path: number[] }[] = [];
    const pathTo = (k: string) => { const out: number[] = []; for (let s = before.get(k); s; s = before.get(s[0])) out.unshift(s[1]); return out; };
    // the first way found to each square the caller asks for
    const ways = new Map<number, number[]>();
    let h = 0, held = Date.now();
    for (; h < queue.length && before.size < maxStates && Date.now() < until; h++) {
      if (Date.now() - held > 500) { await new Promise<void>(r => setImmediate(r)); held = Date.now(); }
      const codes = Array.from({ length: 20 }, (_, i) => i);
      for (let at = 0; at < codes.length; at++) {
        const code = codes[at]!;
        put(queue[h]!);
        const was = g.u16(A.party), d = code & 3;
        if ((code >> 2 & 7) === 4 && !g.s8(A.wallSpecial + g.wall(g.step(was, d), d ^ 2))) continue;
        g.w16(A.dir, d);
        const seed = g.u32(SEED);
        pace(code);
        if (code < 32 && g.u32(SEED) !== seed) for (let v = 1; v <= 6; v++) codes.push(code + 32 * v);   // it rolled: other rolls too
        const now = g.u16(A.level);
        if (now !== level) {
          const at = g.u16(A.party);
          if (!exits.some(e => e.level === now && e.at === at)) exits.push({ level: now, at, path: [...pathTo(queue[h]!), code] });
          continue;
        }
        const k = take();
        if (before.has(k)) continue;
        before.set(k, [queue[h]!, code]);
        queue.push(k);
        squares.add(g.u16(A.party));
        if (goals.has(g.u16(A.party)) && !ways.has(g.u16(A.party))) ways.set(g.u16(A.party), pathTo(k));
      }
    }
    return { exits, states: before.size, left: queue.length - h, squares: [...squares], ways };
  }

  return { start, descend, attempt, replay, verify, walk, follow, errors, eng, world };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name: string, d: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
  const trace = process.argv.includes('--trace');
  const s = makeSolver(resolve(import.meta.dirname, '../../../data/eotb/dosvga'), arg('seed', 1));
  // `--chains FILE`: the chains found so far are played first and new ones are added to the file
  const at = process.argv.indexOf('--chains'), file = at > 0 ? process.argv[at + 1]! : '';
  const until = Date.now() + arg('seconds', 80) * 1000, chains: Action[][] = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Action[][] : [];
  let save = s.start(), level = 1;
  if (chains.length) ({ save, level } = s.replay(chains));
  // `--avoid level:square,...`: arrivals found to lead nowhere
  const av = process.argv.indexOf('--avoid'), avoid = new Set(av > 0 ? process.argv[av + 1]!.split(',') : []);
  // `--hop`: a search that runs out goes on from its frontier, with what it did to get there kept
  const hop = process.argv.includes('--hop');
  // `--memory FILE`: the search of the level reached is taken up where the last run left it (FILE is large: keep it in build/)
  const mi = process.argv.indexOf('--memory'), memFile = mi > 0 ? process.argv[mi + 1]! : '';
  const memory: Partial<Memory> = memFile && existsSync(memFile) ? JSON.parse(readFileSync(memFile, 'utf8')) as Memory : {};
  while (level < arg('to', 13) && Date.now() < until) {
    const f = await s.descend(save, arg('nodes', 4000), until, trace, avoid, memFile ? memory : undefined);
    if (memFile) writeFileSync(memFile, JSON.stringify(memory));
    if (!f.save) {
      console.log(`level ${level}: no way down found (${f.nodes} tries, ${f.best})`);
      if (trace) console.log(f.stuck!.join('\n'));
      if (!hop || !f.frontier?.chain.length) break;
      chains.push(f.frontier.chain);
      save = f.frontier.save;
      if (file) writeFileSync(file, JSON.stringify(chains));
      continue;
    }
    console.log(`level ${level} -> ${f.levels[1]}: ${f.chain.length} actions, ${f.nodes} tries`);
    if (trace) console.log(JSON.stringify(f.chain));
    chains.push(f.chain);
    level = f.levels[1]!;
    save = f.save;
    if (file) writeFileSync(file, JSON.stringify(chains));
  }
  if (chains.length) console.log(`replayed from a new game: ${s.verify(chains, save) ? 'same place' : 'DIFFERENT'}`);
  for (const [what, n] of s.errors) console.log(`${what} x${n}`);
}
