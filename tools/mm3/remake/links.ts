/**
 * The links of `questgraph.ts`, tried one at a time with the engine by a player's commands.
 *
 *   npx tsx tools/mm3/remake/links.ts fire|facts|maps|ending [--from N] [--to N] [--limit EXPANSIONS]
 *
 * `fire`: every line of every square that gives something, the party set on the square (a warp) - does the engine carry
 * the giving out? `facts`: every obtainable fact walked to from the entrance of its map. `maps`: every connection between
 * two maps. `ending`: the six things and then the gate, in one game. Debug aids are tried in order and the one used is
 * counted: A a warp to the map's entrance only; B also monsters removed; C also every skill, high level, money and full
 * health; S also the three spells that move past walls, given to one member and cast with the program's keys; D a warp beside the square (or onto it). What a square asks for beforehand is put into memory (that is its own
 * link). A typed answer is never read or made: the party is walked to the question and the result is set as an aid.
 * Counts are printed; what names places goes to the gitignored `build/mm3-longplay/`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ImageMem } from '../image-mem.ts';
import { g } from '../rules-mem.ts';
import { flagSet } from '../rules4.ts';
import { CHAR0, CHAR_SIZE, SEED } from '../rules.ts';
import { W, TURN_RIGHT } from '../walk.ts';
import { putOnMap, type Mm3Cmd, type Mm3State } from './engine.ts';
import { toEntrance } from '../fight.ts';
import { loadEngine } from './longplay.ts';
import { BYTE } from '../stats.ts';
import { BOOL, buildGraph, goals, reach, records, type Effect, type Graph, type Need, type Square } from './questgraph.ts';

const { engine, world } = loadEngine();
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const u8 = (m: ImageMem, d: number) => m.r8(g(d));

export const clone = (s: Mm3State): Mm3State => {
  const m = new ImageMem();
  m.bytes.set(s.m.bytes);
  return { ...s, m, roster: s.roster.slice(), log: [...s.log], told: [...s.told], kept: { ...s.kept }, pictures: [...s.pictures] };
};
const party = (st: Mm3State) => Array.from({ length: u8(st.m, W.count) }, (_, i) => chr(i));

export function has(st: Mm3State, field: number, v: number): boolean {
  const m = st.m;
  switch (field) {
    case BOOL.item: return party(st).some(c => Array.from({ length: 18 }, (_, s) => m.r8(c + 0xdc + s)).includes(v));
    case BOOL.flag: return flagSet(m, g(-0x12fc), v);
    case BOOL.skill: case BOOL.partySkill: return party(st).some(c => m.r8(c + 0x27 + v) !== 0);
    case BOOL.award: return party(st).some(c => m.r8(c + 0x39 + v) !== 0);
    case BOOL.party: return m.r8(g(-0x1331) + v) !== 0;
    default: return false;
  }
}

function addItem(st: Mm3State, id: number) {
  for (const c of party(st)) for (let s = 0; s < 18; s++) if (!st.m.r8(c + 0xdc + s)) { st.m.w8(c + 0xdc + s, id); return; }
}
/** an aid: what a line asks for beforehand is written into the party */
function give(st: Mm3State, n: Need) {
  const m = st.m, f = n.field, v = n.value;
  if (f === BOOL.item) {
    if (!n.want) { for (const c of party(st)) for (let s = 0; s < 18; s++) if (m.r8(c + 0xdc + s) === v) m.w8(c + 0xdc + s, 0); return; }
    if (!has(st, f, v)) addItem(st, v);
  } else if (f === BOOL.flag) {
    const at = g(-0x12fc) + (v >> 3), bit = 0x80 >> (v & 7);
    m.w8(at, n.want ? m.r8(at) | bit : m.r8(at) & ~bit);
  } else if (n.count !== undefined) for (const c of party(st)) m.w8(c + 0x39 + v, n.count);
  else if (f === BOOL.skill || f === BOOL.partySkill) for (const c of party(st)) m.w8(c + 0x27 + v, n.want ? 1 : 0);
  else if (f === BOOL.award) for (const c of party(st)) m.w8(c + 0x39 + v, n.want ? 1 : 0);
  else if (f === BOOL.party) m.w8(g(-0x1331) + v, n.want ? 1 : 0);
  else if (f === BOOL.spell) for (const c of party(st)) for (let s = 0; s < 36; s++) m.w8(c + 0x53 + s, n.want ? 1 : 0);
  else if (f === BOOL.condition && v < 16) {
    // one member only: a whole party in some of these states is a lost game
    for (const [i, c] of party(st).entries()) if (!n.want || i === 0) m.w8(c + 0x113 + v, n.want ? 1 : 0);
  }
}

export type Aid = 'A' | 'B' | 'C' | 'S' | 'D';
/** the skill a tried line is meant to give: the aids must not hand it over themselves */
let withheld = -1;
/** a line that raises an attribute usually asks that it be low: the aid then leaves them low */
let low = false;
function aids(st: Mm3State, aid: Aid) {
  const m = st.m;
  if (aid === 'A') return;
  const n = u8(m, 0x1f72);
  for (let i = 0; i < n; i++) { m.w16(g(0xf42 + 2 * i), 0x80); m.w16(g(0xdee + 2 * i), 0x80); }
  if (aid === 'B') return;
  m.w32(g(-0x1304), 100_000);
  for (const c of party(st)) {
    for (let k = 0; k < 18; k++) if (k !== withheld) m.w8(c + 0x27 + k, 1);
    m.w8(c + 0x23, 100);                        // level: what the hardest locks ask of a thief
    m.w16(c + 0x126, 500);
    for (let k = 0x14; k < 0x22; k++) m.w8(c + k, low ? 0 : 100);   // attributes, for the lines that test one
  }
  m.w32(g(-0x1308), 10_000_000); m.w32(g(-0x1304), 100_000); m.w16(g(-0x1318), 200);
}

/** the three spells that move the party past a wall, by the program's handler numbers: two squares over, N ahead, one through */
const TRAVEL = [[17, 0], [61, 0], ...Array.from({ length: 9 }, (_, i) => [45, i + 1])] as [number, number][];
/** an aid: the first member has the spell chosen and the points for it, and casts it with the program's keys */
function cast(st: Mm3State, [spell, n]: [number, number]) {
  const m = st.m, c = chr(0);
  m.w8(c + 0x7b, spell); m.w8(c + 0x7a, 1); m.w16(c + 0x128, 1000); m.w8(g(-0x33a4), 0);
  const key = (code: number) => engine.step(st, [{ kind: 'fight', code }]);
  key(67);
  let typed = false;
  for (let i = 0; i < 8 && st.sub; i++) {
    const kind = st.sub.kind;
    if (kind === 'spell') key(typed ? 27 : 67);
    else if (kind === 'number' && !typed) { key(48 + n); key(13); typed = true; }
    else key(kind === 'message' ? 13 : 27);
  }
}

/** what to try at a question; a typed one gets an empty line */
function answers(st: Mm3State): Mm3Cmd[] {
  const a = st.ask!;
  if (a.kind === 'yesno') return [{ kind: 'yes', yes: true }, { kind: 'yes', yes: false }];
  if (a.kind === 'pick') return Array.from({ length: u8(st.m, W.count) }, (_, who) => ({ kind: 'pick' as const, who }));
  if (a.kind === 'text') return [{ kind: 'type', text: '' }];
  return [{ kind: 'fight', code: 27 }];
}

const hash = (st: Mm3State) => {
  const m = st.m;
  let h = 2166136261;
  const mix = (v: number) => { h = Math.imul(h ^ v, 16777619) >>> 0; };
  for (let i = 0; i < 4; i++) for (let k = 0; k < 0x200; k++) mix(m.r8(g(-0xde) + i * 0x340 + k));
  for (let k = 0; k < 32; k++) mix(m.r8(g(-0x12fc) + k));
  for (const c of party(st)) for (let k = 0x27; k < 0x8f; k++) mix(m.r8(c + k));
  for (const c of party(st)) for (let k = 0xdc; k < 0xee; k++) mix(m.r8(c + k));
  return h;
};

export interface Found { st: Mm3State; keys: number; absent: string[] }
/** best-first search over the engine's own states, towards a square */
export function search(from: Mm3State, goal: (s: Mm3State) => boolean, towards: Square | null, aid: Aid, limit: number, watch?: (s: Mm3State) => void): Found | null {
  interface Node { st: Mm3State; keys: number; absent: string[]; score: number }
  const score = (s: Mm3State, keys: number) => {
    if (!towards) return keys;
    const d = u8(s.m, W.map) === towards.map ? Math.abs(u8(s.m, W.x) - towards.x) + Math.abs(u8(s.m, W.y) - towards.y) : 40;
    return 4 * d + keys;
  };
  const queue: Node[] = [{ st: from, keys: 0, absent: [], score: 0 }];
  const seen = new Set<string>();
  if (goal(from)) return { st: from, keys: 0, absent: [] };
  for (let n = 0; queue.length && n < limit; n++) {
    let best = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i]!.score < queue[best]!.score) best = i;
    const node = queue.splice(best, 1)[0]!;
    const cmds: Mm3Cmd[] = node.st.ask ? answers(node.st) : [{ kind: 'move', code: 0xf2 }, { kind: 'move', code: 0xf0 }, { kind: 'move', code: 0xf1 }];
    const moves: (Mm3Cmd | [number, number])[] = aid === 'S' && !node.st.ask ? [...cmds, ...TRAVEL] : cmds;
    for (const cmd of moves) {
      const s = clone(node.st);
      aids(s, aid);
      watch?.(s);
      let out: ReturnType<typeof engine.step> = [];
      if (Array.isArray(cmd)) {
        cast(s, cmd);
        if (u8(s.m, W.x) === u8(node.st.m, W.x) && u8(s.m, W.y) === u8(node.st.m, W.y) && u8(s.m, W.map) === u8(node.st.m, W.map) && !s.ask) continue;
      } else out = engine.step(s, [cmd]);
      const absent = [...node.absent, ...out.flatMap(e => (e.type === 'message' && /not (yet )?in the|in the remake/i.test(e.text) ? [e.text] : []))];
      const keys = node.keys + 1;
      if (goal(s)) return { st: s, keys, absent };
      if (engine.view === undefined || s.m.r8(g(-0x3307)) !== 0 || s.m.r8(g(-0x104a)) === 2 || s.sub) continue;
      const at = `${u8(s.m, W.map)},${u8(s.m, W.x)},${u8(s.m, W.y)},${u8(s.m, W.facing)},${s.ask ? `${s.ask.label}|${s.ask.answers.join()}` : ''},${hash(s)}`;
      if (!seen.has(at)) { seen.add(at); queue.push({ st: s, keys, absent, score: score(s, keys) }); }
    }
  }
  return null;
}

const base = engine.newGame(world, 1);
/** a fresh game with what a line wants, put on a map at its entrance */
function onMap(map: number, needs: Need[], of: Mm3State = base): Mm3State {
  // what a game carries on: the party's records and the party block (place, flags, purse); not the last map's fight
  const st = clone(base);
  if (of !== base) {
    for (const [from, to] of [[CHAR0, CHAR0 + 8 * CHAR_SIZE], [-0x1672, -0x12dc]] as const) {
      for (let d = from; d < to; d++) st.m.w8(g(d), of.m.r8(g(d)));
    }
    st.m.w8(g(W.map), base.m.r8(g(W.map)));
    st.roster = of.roster.slice();
  }
  putOnMap(st, map);
  toEntrance(st.m);
  for (const n of needs) give(st, n);
  return st;
}
/** the party set down facing `side`, the arrival run by the turn that faces it (a warp: debug aid D) */
function warp(of: Mm3State, at: Square, aid: Aid, back = false, watch?: (s: Mm3State) => void): { st: Mm3State; absent: string[] } {
  const st = clone(of);
  if (u8(st.m, W.map) !== at.map) putOnMap(st, at.map);
  const dx = [0, 0, 1, -1][at.side]!, dy = [1, -1, 0, 0][at.side]!;
  st.m.w8(g(W.x), back ? at.x - dx : at.x);
  st.m.w8(g(W.y), back ? at.y - dy : at.y);
  st.m.w8(g(W.facing), back ? at.side : TURN_RIGHT[at.side]!);
  st.ask = null;
  st.m.w8(g(0x6fdc), at.side);            // the way the party came in: an object on the square looks at it
  aids(st, aid);
  watch?.(st);
  const out = engine.step(st, [{ kind: 'move', code: back ? 0xf2 : 0xf0 }]);
  return { st, absent: out.flatMap(e => (e.type === 'message' && /not (yet )?in the|in the remake/i.test(e.text) ? [e.text] : [])) };
}

/** the engine's own words for the end (both flags the ending sets are already up in the shipped state) */
export const ended = (s: Mm3State) => s.window.some(l => l.startsWith('The quest is done'));
/** the number a field that is not a yes / no stands for, over the party (the places `takeGive` writes) */
function amount(st: Mm3State, field: number): number {
  const m = st.m, sum = (f: (c: number) => number) => party(st).reduce((t, c) => t + f(c), 0);
  const words: Record<number, number> = { 0x11: -0x131c, 0x46: -0x1324, 0x47: -0x1322, 0x48: -0x1320, 0x49: -0x131e, 0x55: -0x1326, 0x41: -0x1318 };
  const bytes: Record<number, number> = { 0x45: -0x1660, 0x4a: -0x1660, 0x4f: -0x165e, 0x5e: -0x165d, 0x4c: -0x1327 };
  if (field in words) return m.r16(g(words[field]!));
  if (field in bytes) return m.r8(g(bytes[field]!));
  if (field === 0x22) return m.r32(g(-0x1308));
  if (field === 0x23) return m.r32(g(-0x1304));
  if (field === 0x10) return sum(c => m.r32(c + 0x12c));
  if (field === 0x08) return sum(c => m.r16(c + 0x126));
  if (field === 0x09) return sum(c => m.r16(c + 0x128));
  if (field === 0x52) return -sum(c => m.r16(c + 0x126));                  // harm
  if (field === 0x42) return sum(c => Array.from({ length: 18 }, (_, s) => (m.r8(c + 0xdc + s) ? 1 : 0)).reduce((a: number, b) => a + b, 0));
  if (field === 0x0a) return sum(c => m.r8(c + 0x22));
  if (field === 0x0b) return sum(c => m.r8(c + 0x24));
  if (field === 0x0c) return sum(c => m.r8(c + 0x26));
  return field in BYTE ? sum(c => m.r8(c + BYTE[field]!)) : 0;
}
/** the fields the program's give writes anything for */
const GIVEN = new Set<number>([...Object.keys(BYTE).map(Number), ...Object.values(BOOL), 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x10, 0x11, 0x19, 0x22, 0x23, 0x41, 0x42, 0x43, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x4c, 0x4f, 0x52, 0x55, 0x5e]);
/** does the effect hold in `s`, having started from `from` */
function done(from: Mm3State, e: Effect): (s: Mm3State) => boolean {
  if (e.kind === 'move') return s => u8(s.m, W.map) === e.map;
  if (e.kind === 'gate') return ended;
  const f = e.field!, v = e.value!;
  if (f === BOOL.spell || f === 0x43) {
    const known = (s: Mm3State) => party(s).reduce((t, c) => { for (let k = 0; k < 36; k++) t += s.m.r8(c + 0x53 + k) ? 1 : 0; return t; }, 0);
    const was = known(from);
    return s => known(s) > was;
  }
  if (f === BOOL.condition) {
    const of = (s: Mm3State) => party(s).map(c => Array.from({ length: 16 }, (_, k) => s.m.r8(c + 0x113 + k)).join()).join(';');
    const was = of(from);
    return s => of(s) !== was;
  }
  // a thing or an award may be asked for by the very line that gives it: one more of it has to appear
  if (f === BOOL.item || f === BOOL.award) {
    const held = (s: Mm3State) => party(s).reduce((t, c) => {
      if (f === BOOL.award) return t + s.m.r8(c + 0x39 + v);
      for (let k = 0; k < 18; k++) t += s.m.r8(c + 0xdc + k) === v ? 1 : 0;
      return t;
    }, 0);
    const was = held(from);
    return s => held(s) > was;
  }
  if (BOOLS.has(f)) return s => has(s, f, v);
  // assigned fields may already hold the value
  if (f >= 3 && f <= 6) return s => party(s).some(c => s.m.r8(c + BYTE[f]!) === v);
  const was = amount(from, f);
  return s => amount(s, f) !== was;
}
const BOOLS = new Set<number>([BOOL.item, BOOL.flag, BOOL.skill, BOOL.partySkill, BOOL.award, BOOL.party]);

export interface Result { name: string; aid: Aid | null; keys: number; typed: boolean; absent: string[]; said?: string[]; lent?: number }

/** the aids' own gifts are put in before an effect is measured, and the skill under test is taken away */
function ready(from: Mm3State, aid: Aid, e: Effect) {
  withheld = e.kind === 'give' && e.field === BOOL.skill ? e.value! : -1;
  low = e.kind === 'give' && e.field! >= 0x25 && e.field! <= 0x33;
  aids(from, aid);
  if (withheld >= 0) for (const c of party(from)) from.m.w8(c + 0x27 + withheld, 0);
}
/** a flag the next line takes back was still given: every write of a run is watched */
function seen(holds: (s: Mm3State) => boolean, typed: boolean) {
  let was = false;
  const watch = (s: Mm3State) => {
    const m = s.m, w8 = m.w8.bind(m), w16 = m.w16.bind(m);
    m.w8 = (a, v) => { w8(a, v); if (!was && !typed && holds(s)) was = true; };
    m.w16 = (a, v) => { w16(a, v); if (!was && !typed && holds(s)) was = true; };
  };
  return { goal: (s: Mm3State) => was || holds(s), watch };
}
/** a line's effect, started by warping onto its square: what the engine does with it */
function fire(gr: Graph, e: Effect & { at: Square }, limit: number): Result {
  const needs = e.needs.filter(n => n.want || n.field === BOOL.flag || n.field === BOOL.item);
  const said = new Set<string>();
  // a thing to be given is taken away first, so that the giving can be seen
  const clear: Need[] = e.kind === 'give' && !needs.some(n => n.key === e.key) ? [{ key: e.key!, field: e.field!, value: e.value!, want: false }] : [];
  // several dice: a line behind a random jump or a lock is tried under more than one seed
  // several dice, and the days of the year this map's scripts ask for
  const days = records(gr.world.events.get(e.at.map)!).flatMap(r => (r.op >= 8 && r.op <= 10 && r.p[0] === 0x4c ? [r.p[1]!] : []));
  const tries: [Aid, number, number?, number?][] = [['A', 1], ...Array.from({ length: 8 }, (_, i): [Aid, number] => ['C', i + 1]),
    ...[...new Set(days)].map((d): [Aid, number, number] => ['C', 1, d]),
    // a line for one class (or a spell of a school the shipped party lacks): one member's class is changed
    ...Array.from({ length: 10 }, (_, cls): [Aid, number, undefined, number] => ['C', 1, undefined, cls]),
    // and lines behind a rare roll
    ...Array.from({ length: 24 }, (_, i): [Aid, number] => ['C', 9 + i])];
  // a counted award may be raised by the same script before it is tested: a little less than asked is tried too
  const counted = needs.some(n => n.count !== undefined) ? [0, 1, 2, 3, 4] : [0];
  for (const [aid, seed, day, cls, less] of counted.flatMap(d => tries.map(t => [t[0], t[1], t[2], t[3], d] as const))) {
    const from = clone(base);
    from.m.w32(g(SEED), Math.imul(seed, 0x9e3779b1) >>> 0);
    putOnMap(from, e.at.map);
    for (const n of [...clear, ...needs]) give(from, n.count === undefined ? n : { ...n, count: Math.max(0, n.count - less) });
    // some lines hand the same thing in several times over: a few copies of what is asked for
    for (const n of needs) if (n.want && n.field === BOOL.item) for (let k = 0; k < 4; k++) addItem(from, n.value);
    if (day !== undefined) from.m.w8(g(-0x1327), day);
    if (cls !== undefined) from.m.w8(chr(0) + 0x13, cls);
    // null control: with the map's event index empty nothing may be given
    if (process.argv.includes('--null')) from.m.w16(g(0x334a), 0);
    if (e.kind === 'give' && (e.field === BOOL.spell || e.field === 0x43)) for (const c of party(from)) for (let k = 0; k < 36; k++) from.m.w8(c + 0x53 + k, 0);
    // a line that cures everything needs something to cure
    if (e.field === BOOL.condition && e.value === 16) from.m.w8(chr(1) + 0x113 + 3, 1);
    ready(from, aid, e);
    // a typed line is done when its question stands
    const holds = e.typed ? (s: Mm3State) => s.ask?.kind === 'text' : done(from, e);
    const { goal, watch } = seen(holds, e.typed);
    const w = warp(from, e.at, aid, false, watch);
    const f = goal(w.st) ? { st: w.st, keys: 1, absent: [] as string[] } : w.st.ask ? search(w.st, goal, null, aid, Math.min(limit, 120), watch) : null;
    if (f) return { name: nameOf(e), aid, keys: f.keys, typed: e.typed, absent: [...w.absent, ...f.absent] };
    for (const a of w.absent) said.add(a);
    said.add(...[w.st.log.slice(-2).join(' / ')] as [string]);
  }
  return { name: nameOf(e), aid: null, keys: 0, typed: e.typed, absent: [], said: [...said].slice(0, 3) };
}
const nameOf = (e: Effect & { at: Square }) => `${e.at.map}(${e.at.x},${e.at.y},${e.at.side}) ${e.kind} ${e.key ?? e.map ?? ''} [${e.needs.map(n => n.key + (n.want ? '' : '!')).join(' ')}]`;

/** one link walked from the entrance of its map, with the least aid that will do */
function walkTo(gr: Graph, e: Effect & { at: Square }, limit: number, of: Mm3State = base): { r: Result; st: Mm3State | null } {
  const needs = e.needs.filter(n => n.want || n.field === BOOL.flag);
  // the squares other maps' scripts put the party on, then the map's own entrance square
  const doors = [...new Map(gr.gives.filter(t => t.kind === 'move' && t.map === e.at.map && t.at.map !== e.at.map && t.x !== -1).map(t => [`${t.x},${t.y}`, t])).values()].slice(0, 3);
  const starts = [() => onMap(e.at.map, needs, of), ...doors.map(d => () => {
    const st = onMap(e.at.map, needs, of);
    st.m.w8(g(W.x), d.x!); st.m.w8(g(W.y), d.y!);
    return st;
  })];
  const ways: [Aid, () => Mm3State][] = [];
  for (const a of RANK) for (const f of a === 'D' ? [starts[0]!] : starts) ways.push([a, f]);
  const counted = needs.some(n => n.count !== undefined) ? [0, 1, 2, 3, 4] : [0];
  // a line for one day of the year: with the full aid the day is set, as a player would rest until it
  const days = [...new Set(records(gr.world.events.get(e.at.map)!).flatMap(r => (r.op >= 8 && r.op <= 10 && r.p[0] === 0x4c ? [r.p[1]!] : [])))];
  // the days come last: they multiply the searches
  const tries = [...counted.flatMap(d => ways.map(w => [w[0], w[1], d, undefined as number | undefined] as const)),
    ...counted.flatMap(d => ways.filter(w => w[0] === 'C').flatMap(w => days.map(day => [w[0], w[1], d, day] as const)))];
  for (const [aid, start, less, day] of tries) {
    const from = start();
    if (day !== undefined) from.m.w8(g(-0x1327), day);
    for (const n of needs) if (n.count !== undefined) give(from, { ...n, count: Math.max(0, n.count - less) });
    // (a game carried on keeps its own packs: copies there would fill them)
    if (of === base) for (const n of needs) if (n.want && n.field === BOOL.item) for (let k = 0; k < 4; k++) addItem(from, n.value);
    ready(from, aid === 'D' ? 'C' : aid, e);
    const holds = done(from, e);
    const { goal, watch } = seen(holds, e.typed);
    if (holds(from)) return { r: { name: nameOf(e), aid: 'A', keys: 0, typed: e.typed, absent: [] }, st: from };
    // a typed line: the walk ends at its question, then the result is set
    const asked = e.typed ? (s: Mm3State) => s.ask?.kind === 'text' && u8(s.m, W.x) === e.at.x && u8(s.m, W.y) === e.at.y && u8(s.m, W.map) === e.at.map : goal;
    let f: Found | null = null;
    if (aid !== 'D') f = search(from, asked, e.at, aid, aid === 'S' ? Math.ceil(limit / 3) : limit, watch);
    else {
      for (const back of [true, false]) {
        const w = warp(from, e.at, 'C', back, watch);
        if (asked(w.st)) f = { st: w.st, keys: 1, absent: w.absent };
        else f = search(w.st, asked, e.at, 'C', 200, watch);
        if (f) break;
      }
    }
    if (f) {
      if (e.typed) {
        f.st.ask = null;
        if (e.kind === 'give') give(f.st, { key: e.key!, field: e.field!, value: e.value!, want: true });
        if (e.kind === 'move') putOnMap(f.st, e.map!);
      }
      return { r: { name: nameOf(e), aid, keys: f.keys, typed: e.typed, absent: f.absent }, st: f.st };
    }
  }
  return { r: { name: nameOf(e), aid: null, keys: 0, typed: e.typed, absent: [] }, st: null };
}

function summary(results: Result[]) {
  const t: Record<string, number> = { total: results.length, failing: 0, typed: 0 };
  for (const r of results) {
    if (r.aid === null) t.failing!++; else t[r.aid] = (t[r.aid] ?? 0) + 1;
    if (r.typed) t.typed!++;
    if (r.absent.length) t.saidAbsent = (t.saidAbsent ?? 0) + 1;
  }
  return t;
}
function write(name: string, data: unknown) {
  mkdirSync('build/mm3-longplay', { recursive: true });
  writeFileSync(`build/mm3-longplay/links-${name}.json`, JSON.stringify(data, null, 1));
}

const RANK: Aid[] = ['A', 'B', 'C', 'S', 'D'];
/** over the edge of a map: walked from its entrance, else stepped over from each square of that side (a warp) */
function walkEdge(a: number, b: number, of: Mm3State, limit: number): { r: Result; st: Mm3State | null } {
  const name = `edge ${a}>${b}`;
  for (const aid of ['A', 'B', 'C'] as const) {
    const f = search(onMap(a, [], of), s => u8(s.m, W.map) === b, null, aid, limit);
    if (f) return { r: { name, aid, keys: f.keys, typed: false, absent: f.absent }, st: f.st };
  }
  const rec = world.mazes.get(a)!;
  const side = [0x308, 0x309, 0x30a, 0x30b].findIndex(at => rec[at] === b);
  for (let k = 0; k < 16; k++) {
    const at: Square = [{ map: a, x: k, y: 15, side: 0 }, { map: a, x: 15, y: k, side: 2 }, { map: a, x: k, y: 0, side: 1 }, { map: a, x: 0, y: k, side: 3 }][side]!;
    const from = onMap(a, [], of);
    from.m.w8(g(W.x), at.x); from.m.w8(g(W.y), at.y); from.m.w8(g(W.facing), at.side);
    aids(from, 'C');
    engine.step(from, [{ kind: 'move', code: 0xf2 }]);
    if (u8(from.m, W.map) === b) return { r: { name, aid: 'D', keys: 1, typed: false, absent: [] }, st: from };
  }
  return { r: { name, aid: null, keys: 0, typed: false, absent: [] }, st: null };
}
/** the map edges `links.ts edges` could not step over from any square */
function closedEdges(gr: Graph): Set<string> {
  const file = 'build/mm3-longplay/links-edges-0.json';
  if (!existsSync(file)) { console.log('run `links.ts edges` first: every edge is taken as open'); return new Set(); }
  const all = JSON.parse(readFileSync(file, 'utf8')) as Result[];
  return new Set(all.flatMap(r => (r.aid === null ? [r.name.replace('edge ', '')] : [])).filter(k => gr.edges.some(([a, b]) => `${a}>${b}` === k)));
}
/** the first line that works, of those that could: failing only if none does */
function firstOf(gr: Graph, list: (Effect & { at: Square })[], limit: number, tries = 4): Result {
  const order = [...list].sort((a, b) => Number(a.typed) - Number(b.typed) || a.needs.length - b.needs.length);
  let last: Result | null = null, best: Result | null = null;
  for (const e of order.slice(0, tries)) {
    const { r } = walkTo(gr, e, limit);
    last = r;
    if (r.aid && (!best || RANK.indexOf(r.aid) < RANK.indexOf(best.aid!))) best = r;
    if (best && (best.aid === 'A' || best.aid === 'B')) break;
  }
  return best ?? last!;
}

export function mapLinks(gr: Graph, reached: Set<number>): { from: number; to: number; lines: (Effect & { at: Square })[] }[] {
  const out = new Map<string, { from: number; to: number; lines: (Effect & { at: Square })[] }>();
  for (const e of gr.gives) {
    if (e.kind !== 'move' || !reached.has(e.at.map) || !gr.world.mazes.has(e.map!) || e.map === e.at.map) continue;
    const k = `${e.at.map}>${e.map}`;
    (out.get(k) ?? out.set(k, { from: e.at.map, to: e.map!, lines: [] }).get(k)!).lines.push(e);
  }
  return [...out.values()].sort((a, b) => a.from - b.from || a.to - b.to);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const what = process.argv[2] ?? 'ending';
  const arg = (n: string, d: number) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : Number(process.argv[i + 1]); };
  const limit = arg('limit', 1500), lo = arg('from', 0), hi = arg('to', 1e9);
  const gr = buildGraph(base);
  const cl = reach(gr);
  const results: Result[] = [];
  const began = Date.now(), budget = arg('seconds', 540) * 1000;
  const run = <T>(list: T[], one: (t: T) => Result) => {
    let i = lo;
    for (; i < Math.min(list.length, hi) && Date.now() - began < budget; i++) {
      try { results.push(one(list[i]!)); } catch (e) { results.push({ name: `#${i} threw ${(e as Error).message}`, aid: null, keys: 0, typed: false, absent: ['exception'] }); }
      if (what !== 'fire') write(`${what}-${lo}`, results);                  // a run cut short keeps what it did
    }
    console.log(what, `${lo}..${i} of ${list.length}`, JSON.stringify(summary(results)));
    write(`${what}-${lo}`, results);
  };
  if (what === 'fire') {
    const only = process.argv.indexOf('--only') < 0 ? '' : process.argv[process.argv.indexOf('--only') + 1]!;
    const lines = gr.gives.filter(e => e.kind === 'give' && cl.maps.has(e.at.map) && e.needs.every(n => !n.want || cl.facts.has(n.key)) && nameOf(e).includes(only));
    console.log('lines that give a field the program writes nothing for, left out:', lines.filter(e => !GIVEN.has(e.field!)).length);
    run(lines.filter(e => GIVEN.has(e.field!)), e => fire(gr, e, limit));
    console.log('lines that did nothing', JSON.stringify(results.filter(r => r.aid === null).length));
  } else if (what === 'facts') {
    const keys = [...new Set(gr.gives.flatMap(e => e.needs.filter(n => n.want).map(n => n.key)))].filter(k => cl.facts.has(k) && !gr.start.has(k)).sort();
    run(keys, k => firstOf(gr, gr.gives.filter(e => e.kind === 'give' && e.key === k && cl.maps.has(e.at.map) && e.needs.every(n => !n.want || cl.facts.has(n.key))), limit));
  } else if (what === 'maps') {
    run(mapLinks(gr, cl.maps), l => firstOf(gr, l.lines.filter(e => e.needs.every(n => !n.want || cl.facts.has(n.key))).length ? l.lines.filter(e => e.needs.every(n => !n.want || cl.facts.has(n.key))) : l.lines, limit, 3));
  } else if (what === 'edges') {
    // over the edge of a map: walked from each side's entrance
    const list = gr.edges.filter(([a, b]) => cl.maps.has(a) && cl.maps.has(b));
    run(list, ([a, b]) => walkEdge(a, b, base, limit).r);
  } else {
    // the ending in one game, in the order the things become possible: every thing and every way into a map that the
    // gate stands on, each from the entrance of its map. Edges no square of which can be stepped over are closed.
    const closed = closedEdges(gr);
    const way = reach(gr, { closed });
    const goal = goals(gr, way);
    // the game and the links done so far are saved after each link, so `--from K` goes on where a run stopped
    const saved = 'build/mm3-longplay/ending-game';
    let game = lo ? engine.restore(world, readFileSync(`${saved}.bin`)) : clone(base);
    if (lo) results.push(...(JSON.parse(readFileSync('build/mm3-longplay/links-ending.json', 'utf8')) as Result[]).slice(0, lo));
    const keep = (k: number) => {
      mkdirSync('build/mm3-longplay', { recursive: true });
      writeFileSync(`${saved}.bin`, engine.save(game));
      write('ending', results);
      console.log('link', k, results[results.length - 1]!.aid, results[results.length - 1]!.keys, `${Math.round((Date.now() - began) / 1000)}s`);
    };
    const steps = way.order.filter(o => goal.wanted.has(o.what));
    console.log('the gate stands on', goal.facts.size, 'things and', steps.length - goal.facts.size, 'maps; typed', steps.filter(o => o.by.kind !== 'edge' && o.by.typed).length,
      'counted', steps.reduce((n, o) => n + (o.by.kind === 'edge' ? 0 : o.by.needs.filter(x => x.count).length), 0), 'unmet', goal.unmet.length, 'closed edges', closed.size);
    let k = lo;
    for (; k < steps.length && Date.now() - began < budget; k++) {
      const by = steps[k]!.by;
      if (by.kind === 'edge') {
        const e = walkEdge(by.from, by.map, game, limit);
        results.push(e.r);
        if (e.st) game = e.st;
        keep(k);
        continue;
      }
      // what the line wants and the game has not earned by now is written in: counted as lent
      const lent = by.needs.filter(n => n.want && (n.count !== undefined || !has(game, n.field, n.value))).length;
      const { r, st } = walkTo(gr, by, limit, game);
      results.push({ ...r, lent });
      if (st) game = st;
      keep(k);
    }
    if (k < steps.length) { console.log('stopped before link', k, 'of', steps.length); process.exit(0); }
    console.log('wants written in (lent) over', results.filter(r => r.lent).length, 'links,', results.reduce((n, r) => n + (r.lent ?? 0), 0), 'wants');
    const held = gr.gateItems.filter(v => has(game, BOOL.item, v)).length;
    const gates = goal.ends.filter(e => e.kind === 'gate');
    // null control: with one of the things gone the gate must not end the game
    const short = clone(game);
    give(short, { key: '', field: BOOL.item, value: gr.gateItems[0]!, want: false });
    const early = gates.some(e => { const { st } = walkTo(gr, e, limit, short); return st !== null && ended(st); });
    console.log('null control: ends without one of the things', early);
    let over = false;
    for (const e of gates) {
      const { r, st } = walkTo(gr, e, limit, game);
      if (st && ended(st)) { results.push(r); game = st; over = true; break; }
      if (e === gates[gates.length - 1]) results.push(r);
    }
    console.log('ending', JSON.stringify(summary(results)), 'gate things held', held, 'of', gr.gateItems.length, 'game ended', over);
    write('ending', results);
  }
}
