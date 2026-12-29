/**
 * A playthrough explorer for EOB2: from a new game, with the commands a player has (step, turn, click, press, throw),
 * which levels can be reached, and what stops it. The method is the first game's walk (`tools/eotb/remake/solver.ts`):
 * breadth-first over the states of one level, a level change being an outcome; things on the floor are fetched first
 * and then tried on the walls; a conversation is tried with every answer.
 *
 * Debug aids, which a player does not have: the party is the saved or stand-in one (`party: 'ready'`), hit points and
 * food are topped up before every action, and the monsters die at once (and drop what they carry). It reads the maze to choose what to try.
 * Its routes go to `--routes FILE`, which belongs under `build/`; nothing printed tells a way or an answer.
 *
 *   npx tsx tools/eotb2/remake/solver.ts [--seconds N] [--states N] [--seed N] [--warp LEVEL] [--routes FILE] [--saves DIR] [--from SAVE] [--record FILE]
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CH, H } from '../items.ts';
import { M, removeMonster } from '../monsters.ts';
import { extract } from './extract.ts';
import { makeEotb2Engine, type Eotb2Cmd, type Eotb2State } from './engine.ts';
import { recorder } from './record.ts';
import { button, LISTS, listed } from './party-state.ts';
import { B } from './rules.ts';
import { run, S } from './script.ts';
import { parseGfx, parseLevels } from './shell-entry.ts';

const PACK = 2, PACK_END = 16, FLOOR = [6, 7, 8, 9], UPPER = 57;
const STEPS = ['forward', 'right', 'back', 'left'] as const;

/** a state of one level: the bytes that differ from the level as it was entered, and the engine's two clocks */
interface Node { diff: Int32Array; tick: number; due: number }

export async function makeExplorer(dir: string, seed: number) {
  const out = mkdtempSync(join(tmpdir(), 'eotb2x-'));
  extract(dir, out);
  const levels = parseLevels(JSON.parse(readFileSync(join(out, 'levels.json'), 'utf8')));
  const gfx = parseGfx(JSON.parse(readFileSync(join(out, 'gfx.json'), 'utf8')));
  rmSync(out, { recursive: true, force: true });
  const engine = makeEotb2Engine(levels, gfx);
  const files = { has: () => true, size: () => 1, read: (n: string) => (existsSync(join(dir, n)) ? new Uint8Array(readFileSync(join(dir, n))) : undefined) };
  const world = await engine.load(files, 'dosvga');
  /** what stopped a script, said a piece is missing, or went wrong, with how often */
  const met = new Map<string, number>();
  let st!: Eotb2State;
  const record = recorder(2500);
  const g = () => st.g;
  const here = () => `${g().u16(B.level)}.${g().u16(B.sub)}`;
  const send = (c: Eotb2Cmd | null) => {
    for (const e of engine.step(st, c ? [c] : [])) {
      if (e.type === 'unported' || e.type === 'error') {
        const what = `${e.type} (level ${here()}): ${e.text}`;
        met.set(what, (met.get(what) ?? 0) + 1);
      }
    }
  };
  const press = (i: number) => { const r = button(world.ds, i); send({ kind: 'press', x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) }); };
  const member = (c: number) => CH.records + CH.size * c;
  const present = [0, 1, 2, 3, 4, 5];
  /** the debug aids: a whole, fed party and no monsters */
  const aid = () => {
    for (const c of present) {
      const m = member(c);
      if (!(g().u8(m + 1) & 1)) continue;
      g().w16(m + 0x1b, g().u16(m + 0x1d));
      g().w8(m + 1, 1);
      g().w8(m + 0x25, 100);
    }
  };
  const clear = () => {
    // each dies as if the party had killed it: it drops what it carries, and squares hear of its going
    for (let i = 0; i < M.count; i++) {
      const m = M.base + M.size * i;
      if (g().s16(m + 0xe) <= 0 || !g().u16(m + 2)) continue;
      removeMonster(g(), m, (b, f) => { try { run(g(), b, f); } catch { /* a script that would ask is not asked */ } });
    }
  };
  const doorsMoving = () => [0, 1, 2].some(k => g().u16(B.doors + 3 * k));
  const settle = () => { send(null); for (let i = 0; i < 60 && doorsMoving(); i++) send(null); };

  const itemsOn = (b: number) => g().u16(g().block(b) + 6) !== 0;
  const inPack = (): Set<number> => {
    const set = new Set<number>();
    for (const c of present) for (let s = 0; s < 27; s++) { const it = g().u16(member(c) + CH.inventory + 2 * s); if (it) set.add(it); }
    return set;
  };
  /** the gear the party sets out with: never set down or thrown, or the states multiply without end */
  let kit = new Set<number>();
  /** what has been picked up since */
  const found = () => [...inPack()].filter(it => !kit.has(it));
  const kindOf = (item: number) => g().s8(B.items + 14 * item + 4) | (g().u8(B.items + 14 * item + 13) << 8);
  /** what is on the pointer into the first pack that takes it, by the presses of the member's page */
  function stow() {
    for (const c of present) {
      if (!g().u16(H.hand)) return;
      if (!(g().u8(member(c) + 1) & 1)) continue;
      const portrait = listed(world.ds, LISTS.main).find(i => (i >= 10 && i <= 13 || i === 79 || i === 80) && button(world.ds, i).arg === c);
      if (portrait === undefined) continue;
      press(portrait);
      if (!g().u8(0xee3a)) continue;
      for (const i of listed(world.ds, LISTS.page)) {
        const slot = button(world.ds, i).arg;
        if (i >= 22 && i <= 46 && slot >= PACK && slot < PACK_END && !g().u16(member(c) + CH.inventory + 2 * slot) && g().u16(H.hand)) press(i);
      }
      press(49);
    }
  }
  /** a thing of a kind from a pack to the pointer */
  function hold(kind: number): boolean {
    for (const c of present) {
      for (let s = 0; s < 27; s++) {
        const it = g().u16(member(c) + CH.inventory + 2 * s);
        if (!it || kindOf(it) !== kind) continue;
        const portrait = listed(world.ds, LISTS.main).find(i => (i >= 10 && i <= 13 || i === 79 || i === 80) && button(world.ds, i).arg === c);
        if (portrait === undefined) return false;
        press(portrait);
        const at = listed(world.ds, LISTS.page).find(i => i >= 22 && i <= 46 && button(world.ds, i).arg === s);
        if (at !== undefined) press(at);
        press(49);
        return g().u16(H.hand) !== 0;
      }
    }
    return false;
  }

  function pickUp() {
    stow();
    for (let k = 0; k < 8 && itemsOn(g().u16(B.party)) && !g().u16(H.hand); k++) for (const f of FLOOR) { press(f); if (g().u16(H.hand)) stow(); }
  }

  /**
   * One action: facing `d`, and `what`: 0-3 a step (ahead, right, back, left), 4 a click, 5 take what lies here, 6 click
   * holding a thing, 7 throw it, 8 put it down here, 9 strike ahead with what the front members hold. False when it
 * cannot be tried
   */
  function act(d: number, what: number, kind: number): boolean {
    aid();
    clear();
    if (what === 5) pickUp();
    else {
      for (let i = 0; i < 3 && g().u16(B.dir) !== d; i++) send({ kind: 'turn', dir: ((d - g().u16(B.dir)) & 3) === 3 ? 'left' : 'right' });
      if (what >= 6) { stow(); if (!hold(kind)) return false; }
      if (what < 4) send({ kind: 'move', dir: STEPS[what]! });
      else if (what === 4 || what === 6) send({ kind: 'click' });
      else if (what === 7) press(UPPER);
      else if (what === 9) for (const member of [0, 1]) for (const hand of [0, 1]) send({ kind: 'use', member, hand });
      else press(FLOOR[0]!);
    }
    settle();
    if (what === 7) for (let i = 0; i < 40; i++) send(null);
    stow();
    // what lies where the party has stepped is picked up at once: leaving it would only multiply the states
    if (what < 4 && !st.talk.length && itemsOn(g().u16(B.party))) pickUp();
    return true;
  }

  /** the squares' walls, the level's flags, where the party is and what kinds of thing it has: what tells states apart */
  function key(): string {
    const d = g().d;
    let h = 2166136261, k = 2166136261;
    const mix = (v: number) => { h = Math.imul(h ^ v, 16777619) >>> 0; k = Math.imul(k ^ (v + 7), 2246822519) >>> 0; };
    for (let b = 0; b < 1024; b++) { const at = g().block(b); for (let s = 0; s < 4; s++) mix(d[at + s]!); }
    // what lies on a square with a script counts too: its script may ask what is there, or move it on
    for (let b = 0; b < 1024; b++) {
      if (!g().u16(g().block(b) + 8)) continue;
      const first = g().u16(g().block(b) + 6), kinds: number[] = [];
      for (let it = first, n = 0; it && n < 16; n++) { kinds.push(kindOf(it)); it = g().u16(B.items + 14 * it + 10); if (it === first) break; }
      if (!kinds.length) continue;
      mix(b);
      for (const v of kinds.sort((p, q) => p - q)) mix(v);
    }
    for (let i = 0; i < 0x48; i++) mix(d[S.levelFlags + i]!);
    const kinds: number[] = [];
    for (const it of found()) kinds.push(kindOf(it));
    for (const v of kinds.sort((p, q) => p - q)) mix(v);
    mix(g().u16(B.party));
    return `${h.toString(36)}:${k.toString(36)}`;
  }

  /** walk one level from the state now held; returns the exits (the states that left it) */
  async function walk(maxStates: number, until: number, goal?: (block: number, held: number[]) => boolean) {
    const level = here();
    clear();
    const base = g().d.slice(), script = g().script, shapes = st.shapes, left = { ...st.left };
    const take = (): Node => {
      const d = g().d, diff: number[] = [];
      for (let i = 0; i < 0x10000; i++) if (d[i] !== base[i]) diff.push((i << 8) | d[i]!);
      return { diff: Int32Array.from(diff), tick: st.tick, due: st.due };
    };
    const put = (n: Node) => {
      const d = g().d;
      d.set(base);
      for (const x of n.diff) d[x >>> 8] = x & 0xff;
      g().script = script;
      Object.assign(st, { tick: n.tick, due: n.due, shapes, left: { ...left }, talk: [], asked: null, camp: null, rest: null, slot: null, choosing: false, log: [], cursor: 0 });
    };
    const before = new Map<string, [string, number[]] | null>(), first = key();
    before.set(first, null);
    const queue: { k: string; node: Node; fresh: number }[] = [{ k: first, node: take(), fresh: 0 }];
    const squares = new Set<number>([g().u16(B.party)]);
    const exits: { to: string; block: number; save: Uint8Array; path: number[][]; kinds: string }[] = [];
    const carried = () => [...new Set(found().map(kindOf))].sort((p, q) => p - q).join();
    let most = 0;
    const pathTo = (k: string) => { const p: number[][] = []; for (let s = before.get(k); s; s = before.get(s[0])) p.unshift(s[1]); return p; };
    let states = 0, held = Date.now(), tried = 0;
    while (queue.length && states < maxStates && Date.now() < until) {
      const { k, node } = queue.shift()!;
      states++;
      put(node);
      const block = g().u16(B.party);
      const kinds = new Map<number, number>();
      for (const it of found()) kinds.set(kindOf(it), it);
      const jobs: number[][] = [];
      for (let d = 0; d < 4; d++) jobs.push([d, 0, 0]);
      for (let d = 0; d < 4; d++) {
        put(node);
        const ahead = g().step(block, d), wall = g().s8(g().block(ahead) + (d ^ 2)), special = g().s8(B.wallSpecial + wall);
        if (special > 0 || (g().flagsOf(wall) & 8)) {
          jobs.push([d, 4, 0]);
          if (special > 0) for (const kind of kinds.keys()) jobs.push([d, 6, kind]);
        }
        if (!(g().flagsOf(wall) & 1) && g().u16(g().block(ahead) + 8)) for (const kind of kinds.keys()) jobs.push([d, 7, kind]);
        // a wall a blow can break, or whose script hears one
        const hears = g().u16(g().block(ahead) + 8) !== 0 && (((g().u16(g().block(ahead) + 4) & 0xfff8) >> 3) & 0x100) !== 0;
        if (special === 8 || special === 9 || special === -1 || hears) jobs.push([d, 9, 0]);
      }
      put(node);
      if (itemsOn(block)) jobs.push([0, 5, 0]);                  // after a niche or a script left something here
      if (g().u16(g().block(block) + 8)) for (const kind of kinds.keys()) jobs.push([0, 8, kind]);
      for (const [d, what, kind] of jobs as [number, number, number][]) {
        if (Date.now() >= until) break;
        if (Date.now() - held > 500) { await new Promise<void>(r => setImmediate(r)); held = Date.now(); }
        // every answer a question offers is its own way on
        const answers: number[][] = [[]];
        for (let a = 0; a < answers.length && a < 12; a++) {
          put(node);
          tried++;
          if (!act(d, what, kind)) break;
          let n = 0;
          for (let guard = 0; st.talk.length && guard < 40; guard++) {
            const buttons = engine.view(st).talk!.answers;
            const chosen = n < answers[a]!.length ? answers[a]![n]! : 0;
            if (n >= answers[a]!.length && buttons.length > 1) for (let other = 1; other < buttons.length; other++) answers.push([...answers[a]!.slice(0, n), ...Array(n - Math.min(n, answers[a]!.length)).fill(0), other]);
            const b = buttons[Math.min(chosen, buttons.length - 1)]!;
            send({ kind: 'press', x: b.x + 4, y: b.y + 4 });
            n++;
          }
          settle();
          const path = [d, what, kind, ...answers[a]!];
          most = Math.max(most, new Set(found().map(kindOf)).size);
          if (here() !== level) {
            const to = here(), at = g().u16(B.party), kinds = carried();
            if (!exits.some(e => e.to === to && e.block === at && e.kinds === kinds)) { aid(); exits.push({ to, block: at, kinds, save: engine.save(st), path: [...pathTo(k), path] }); }
            continue;
          }
          const next = key();
          if (before.has(next)) continue;
          before.set(next, [k, path]);
          const at = g().u16(B.party), fresh = squares.has(at) ? 0 : 1;
          // a square asked for: the walk ends there, so that the next one can set out from it
          if (goal?.(at, found().map(it => g().u8(B.items + 14 * it + 4) * 256 + g().u8(B.items + 14 * it + 13)))) { aid(); return { exits, states, tried, squares: squares.size, visited: [...squares, at], most, left: queue.length, reached: engine.save(st) }; }
          squares.add(at);
          const entry = { k: next, node: take(), fresh };
          // new ground, and changes to the level, are followed first
          if (fresh || what >= 4) queue.unshift(entry); else queue.push(entry);
        }
      }
    }
    return { exits, states, tried, squares: squares.size, visited: [...squares], most, left: queue.length, reached: null };
  }

  return {
    world, engine, met, record,
    newGame(warp?: number) { st = engine.newGame(world, seed, { party: 'ready', ...(warp ? { level: warp } : {}) }); kit = inPack(); record.attach(st.g); return here(); },
    restore(save: Uint8Array) { st = engine.restore(world, save); record.attach(st.g); return here(); },
    /** what is carried now counts as gear: not set down or thrown, so that a walk after other levels stays small */
    keepKit(spare: number[] = []) { kit = new Set([...inPack()].filter(it => !spare.includes(g().u8(B.items + 14 * it + 4)))); },
    walk,
    get state() { return st; },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name: string, d: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
  const at = process.argv.indexOf('--routes'), routes = at > 0 ? process.argv[at + 1]! : '';
  const warp = arg('warp', 0), x = await makeExplorer(resolve(import.meta.dirname, '../../../data/eotb2/dosvga'), arg('seed', 1));
  const until = Date.now() + arg('seconds', 120) * 1000, perLevel = arg('states', 3000);
  let level = x.newGame(warp || undefined);
  interface Arrival { level: string; save: Uint8Array | null; from: number[][][]; kinds: string }
  const queue: Arrival[] = [{ level, save: null, from: [], kinds: '' }], done = new Set<string>(), reached = new Set<string>([level]);
  const found: { level: string; from: number[][][] }[] = [], walks = new Map<string, number>();
  const si = process.argv.indexOf('--saves'), saves = si > 0 ? process.argv[si + 1]! : '', saved = new Map<string, number>();
  const fi = process.argv.indexOf('--from');
  if (fi > 0) {
    const save = new Uint8Array(readFileSync(process.argv[fi + 1]!));
    x.newGame(warp || undefined);
    level = x.restore(save);
    queue[0] = { level, save, from: [], kinds: '' };
    reached.add(level);
  }
  while (queue.length && Date.now() < until) {
    // a level not walked yet goes first, then the arrival that brings the most kinds of thing not yet brought there
    const count = (p: Arrival) => (p.kinds ? p.kinds.split(',').length : 0);
    queue.sort((p, q) => Number([...done].some(d => d.startsWith(`${p.level}:`))) - Number([...done].some(d => d.startsWith(`${q.level}:`))) || count(q) - count(p));
    const i = 0;
    const a = queue.splice(i, 1)[0]!;
    if (a.save) x.restore(a.save); else x.newGame(warp || undefined);
    const mark = `${a.level}:${x.state.g.u16(B.party)}:${a.kinds}`;
    if (done.has(mark) || (walks.get(a.level) ?? 0) >= arg('walks', 3)) continue;
    walks.set(a.level, (walks.get(a.level) ?? 0) + 1);
    done.add(mark);
    const share = Math.min(until, Date.now() + arg('each', 60) * 1000);
    const r = await x.walk(perLevel, share);
    const fresh = [...new Set(r.exits.map(e => e.to).filter(t => !reached.has(t)))];
    console.log(`level ${a.level}: ${r.squares} squares, ${r.states} states, ${r.tried} actions, ${r.left ? `${r.left} states not tried` : 'all tried'}; leads to ${[...new Set(r.exits.map(e => e.to))].join(' ') || 'nowhere'}${fresh.length ? ` (new: ${fresh.join(' ')})` : ''}; kinds of thing picked up: ${r.most}`);
    for (const e of r.exits) {
      reached.add(e.to);
      const from = [...a.from, e.path];
      // the arrival with the most in hand at each way in is kept, for going on from in a later run (`--from`)
      const where = `${e.to}-${e.block}`;
      if (saves && (saved.get(where) ?? -1) < e.kinds.length) { saved.set(where, e.kinds.length); writeFileSync(join(saves, `level${where}.save`), e.save); }
      found.push({ level: e.to, from });
      queue.push({ level: e.to, save: e.save, from, kinds: e.kinds });
    }
    if (routes) writeFileSync(routes, JSON.stringify({ seed: arg('seed', 1), warp, found }));
  }
  const ri = process.argv.indexOf('--record');
  if (ri > 0) {
    writeFileSync(process.argv[ri + 1]!, JSON.stringify(x.record.records));
    console.log(`script runs and wall hits seen ${x.record.runs}, kept ${x.record.records.length} (rules_oracle/replay.py)`);
  }
  console.log(`levels reached: ${[...reached].sort((p, q) => parseFloat(p) - parseFloat(q)).join(' ')}; arrivals not walked: ${queue.length}`);
  for (const [what, n] of x.met) console.log(`${what} x${n}`);
}
