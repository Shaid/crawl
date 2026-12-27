/**
 * Is there a way from a new game to the ending call? The connected parts of all levels, and everything that joins them,
 * searched from a new game over the user's own files. Output goes only to the gitignored `build/lol-remake/`.
 *
 *   npx tsx tools/landsoflore/remake/partsgraph.ts [--cut walls|levels|moves|doors] [--out FILE]
 *
 * The search is a relaxation: whatever has once been had stays had (a flag set, a thing held, every state a wall has
 * ever been in), monsters and money do not count, and a script's test is met if some value had so far meets it. A thing's
 * own script runs once a thing of a kind that names it is had. So
 * "not reachable" means an edge is missing from what is searched; "reachable" is only necessary, and the way it names
 * has to be walked. Passability is the port's own (`LolRules.testWall`: the wall of the square entered, on the side
 * the party comes from). Script effects are read from the code (`questgraph.ts`), not run. A door's button opens its
 * door unless the square's script has no way through, as things are, that leaves the button working (function 134).
 *
 * Edges a person read from the scripts and the graph lacks may be given in `build/lol-remake/parts-manual.json`
 * (a list of graph sites); each is counted.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMBINED } from '../inventory.ts';
import { startGoods } from '../party.ts';
import { L } from '../rules.ts';
import { CHAMPION_IDS, makeLolEngine, type LolState } from './engine.ts';
import { assets, graph, type Atom, type Effect, type Site, type Val } from './questgraph.ts';

const EXE = 'data/landsoflore/dosvga/MAIN.EXE';
const OUT = 'build/lol-remake/parts.json', MANUAL = 'build/lol-remake/parts-manual.json';
/** event bits: the square entered or left, turned on, or struck from (a blow runs the party's own square, `attack.ts`);
 *  a click or a spell from the square next to it */
const HERE = 1 | 2 | 4 | 8 | 0x10 | 0x400 | 0x4000, AHEAD = 0x40 | 0x20;
const DOOR_WALL = 8, DOOR_OPEN = 0x10, BLOCKS_PARTY = 1;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;

/** how a thing came to be had: the effect (null: from the start) and what it took */
export interface Why { seq: number; kind: 'start' | 'step' | 'effect' | 'button' | 'lever'; from?: number; level?: number; site?: number; effect?: string; uses: string[] }

export interface Level { n: number; flags: Uint8Array; special: Uint8Array; shut: Uint8Array; walls: Set<number>[]; first: number[] }

export interface Options { cut?: 'walls' | 'levels' | 'moves' | 'doors' }

export interface Found {
  /** the facts had: `sq:L:B`, `wall:L:B:S:V`, `flag:N`, `global:L:N:V`, `has:N`, `member:N`, `ending` */
  why: Map<string, Why>;
  sites: Site[]; levels: Map<number, Level>; start: string;
  /** effects whose argument the walk left open, by kind */
  open: Record<string, number>; manual: number;
}

export interface Loaded { levels: Map<number, Level>; start: [number, number]; assets: Awaited<ReturnType<typeof assets>>; /** kinds a new game carries */ goods: number[] }

export async function levelsAsLoaded(): Promise<Loaded> {
  const a = await assets();
  const engine = makeLolEngine(a.levels, a), exe = new Uint8Array(readFileSync(EXE));
  const world = engine.load({ has: () => true, read: n => (n === 'MAIN.EXE' ? exe : undefined), size: () => exe.length }, 'dosvga') as Parameters<typeof engine.newGame>[0];
  const levels = new Map<number, Level>();
  let start: [number, number] = [1, 0];
  for (const files of a.levels) {
    const s = engine.newGame(world, 1, { level: files.level }) as LolState, g = s.g;
    if (files.level === 1) start = [1, g.u16(L.party)];
    const walls: Set<number>[] = [], first: number[] = [];
    const shut = new Uint8Array(1024);
    for (let b = 0; b < 1024; b++) {
      shut[b] = g.u8(g.block(b) + 9) & 0x10 ? 1 : 0;
      for (let side = 0; side < 4; side++) { walls.push(new Set([g.wall(b, side)])); first.push(g.wall(b, side)); }
    }
    levels.set(files.level, {
      n: files.level, shut, walls, first,
      flags: Uint8Array.from({ length: 256 }, (_, w) => g.u8(L.wallFlags + s8(w))),
      special: Uint8Array.from({ length: 256 }, (_, w) => g.f8(L.wallSpecial + s8(w))),
    });
  }
  return { levels, start, assets: a, goods: startGoods(exe).kinds };
}

const next = (b: number, d: number) => (b + [-32, 1, 32, -1][d]! + 1024) & 0x3ff;
/** may the party step from a square next to `b` into `b`, going in direction `d` (with any state the wall has had) */
const enterable = (l: Level, b: number, d: number) =>
  !l.shut[b] && [...l.walls[4 * b + (d ^ 2)]!].some(w => !(l.flags[w]! & BLOCKS_PARTY));

export async function search(o: Options = {}): Promise<Found> {
  const { levels, start, assets: a, goods } = await levelsAsLoaded();
  const sites = graph(a, true);
  let manual = 0;
  if (existsSync(MANUAL)) for (const s of JSON.parse(readFileSync(MANUAL, 'utf8')) as Site[]) { sites.push(s); manual++; }
  const why = new Map<string, Why>(), open: Record<string, number> = {};
  const reached = new Map<number, Set<number>>([...levels.keys()].map(n => [n, new Set<number>()]));
  const queue: [number, number][] = [];
  let seq = 0, changed = false;
  /** the kinds of thing had, and the values each global word has been given, for the tests that ask over all of them */
  const things: number[] = [], words = new Map<string, number[]>();
  const have = (key: string, w: Omit<Why, 'seq'>) => {
    if (why.has(key)) return false;
    why.set(key, { seq: seq++, ...w }); changed = true;
    const [kind, x, y, z] = key.split(':');
    if (kind === 'has') things.push(Number(x));
    if (kind === 'global' && z !== 'any') (words.get(`${x}:${y}`) ?? words.set(`${x}:${y}`, []).get(`${x}:${y}`)!).push(Number(z));
    return true;
  };
  const reach = (n: number, b: number, w: Omit<Why, 'seq'>) => {
    const set = reached.get(n);
    if (!set || set.has(b)) return;
    set.add(b); have(`sq:${n}:${b}`, w); queue.push([n, b]);
  };
  const addWall = (n: number, b: number, side: number, v: number, w: Omit<Why, 'seq'>) => {
    const l = levels.get(n)!, set = l.walls[4 * b + side]!;
    v &= 0xff;
    // the wall tables are 80 long: a counting wall does not run on past them
    if (set.has(v) || v >= 80) return;
    set.add(v); have(`wall:${n}:${b}:${side}:${v}`, w);
    // the square may now be entered from a square already had
    for (let d = 0; d < 4; d++) if (reached.get(n)!.has(next(b, d))) queue.push([n, next(b, d)]);
  };
  const openDoor = (n: number, b: number, w: Omit<Why, 'seq'>) => {
    const l = levels.get(n)!;
    for (const v of [...l.walls[4 * b]!, ...l.walls[4 * b + 1]!]) {
      if (!(l.flags[v]! & DOOR_WALL)) continue;
      const side = [...l.walls[4 * b]!].some(x => l.flags[x]! & DOOR_WALL) ? 0 : 1;
      for (let k = 1, x = (v + 1) & 0xff; k <= 8; k++, x = (x + 1) & 0xff) {
        addWall(n, b, side, x, w); addWall(n, b, side ^ 2, x, w);
        if (l.flags[x]! & DOOR_OPEN) break;
      }
    }
  };
  // the squares whose script hears a click, and those of them where some way leaves the door's button working
  const clicked = new Set<string>(), free = new Map<string, string[]>();
  for (const s of sites) if (s.level && s.block >= 0 && s.block < 0x400 && s.bit === 0x40) clicked.add(`${s.level}:${s.block}`);

  const walk = () => {
    while (queue.length) {
      const [n, b] = queue.pop()!, l = levels.get(n)!;
      for (let d = 0; d < 4; d++) {
        const to = next(b, d);
        if (enterable(l, to, d)) {
          const key = `wall:${n}:${to}:${d ^ 2}:`, side = l.walls[4 * to + (d ^ 2)]!;
          // the state of the wall that lets the party through: the first one had
          const v = [...side].find(x => !(l.flags[x]! & BLOCKS_PARTY))!;
          reach(n, to, { kind: 'step', level: n, from: b, uses: why.has(key + v) ? [`sq:${n}:${b}`, key + v] : [`sq:${n}:${b}`] });
        }
        // the wall on the far side of `to`'s near face: a door's button, or a lever
        const face = l.walls[4 * to + (d ^ 2)]!;
        for (const v of [...face]) {
          const special = l.special[v]!, uses = [`sq:${n}:${b}`];
          if (why.has(`wall:${n}:${to}:${d ^ 2}:${v}`)) uses.push(`wall:${n}:${to}:${d ^ 2}:${v}`);
          const through = clicked.has(`${n}:${to}`) ? free.get(`${n}:${to}`) : [];
          if (special === 5 && o.cut !== 'doors' && through) openDoor(n, to, { kind: 'button', level: n, from: b, uses: [...uses, ...through] });
          if ((special === 2 || special === 3) && o.cut !== 'walls') addWall(n, to, d ^ 2, v + (special === 2 ? 1 : -1), { kind: 'lever', level: n, from: b, uses });
        }
      }
    }
  };

  /** squares the party may stand on while the site runs, or null if it cannot run yet */
  const stands = (s: Site): { squares: number[] | null; uses: string[] } | null => {
    if (!s.level) {                                                 // a thing's own script: of some kind had
      const k = a.kinds?.findIndex((kind, i) => kind?.[7] === s.block && why.has(`has:${i}`)) ?? -1;
      return k < 0 ? null : { squares: null, uses: [`has:${k}`] };
    }
    const set = reached.get(s.level)!;
    if (!set.size) return null;
    const any = () => ({ squares: null, uses: [`sq:${s.level}:${set.values().next().value!}`] });
    if (s.block < 0 || s.block >= 0x400) return any();
    const here = set.has(s.block) ? [s.block] : [];
    const around = [0, 1, 2, 3].map(d => next(s.block, d)).filter(b => set.has(b));
    let squares: number[];
    if (s.bit & HERE) squares = here;
    else if (s.bit & AHEAD) squares = around;
    else {
      // a thing or a monster comes to lie there: from the square, next to it, or thrown along a straight line
      squares = [...here, ...around];
      for (let d = 0; d < 4; d++) for (let k = 0, b = next(s.block, d); k < 8; k++, b = next(b, d)) if (set.has(b)) { squares.push(b); break; }
    }
    return squares.length ? { squares, uses: [] } : null;
  };

  const holds = (v: number, a: Atom) => (a.op === 'eq' ? v === a.value : a.op === 'ne' ? v !== a.value : a.op === 'lt' ? v < a.value
    : a.op === 'ge' ? v >= a.value : a.op === 'le' ? v <= a.value : v > a.value);

  /** can the needs of an effect be met with what is had: every test of one fact by one value */
  const meets = (s: Site, needs: Atom[], squares: number[] | null): string[] | null => {
    const byKey = new Map<string, Atom[]>();
    for (const n of needs) (byKey.get(n.key) ?? byKey.set(n.key, []).get(n.key)!).push(n);
    const uses: string[] = [];
    for (const [key, atoms] of byKey) {
      const [kind, x, y] = key.split(':'), id = Number(x);
      const values: [number, string | null][] = [];
      if (kind === 'flag') { values.push([0, null]); if (why.has(`flag:${id}`)) values.push([1, `flag:${id}`]); }
      else if (kind === 'member') { values.push([0, null]); if (why.has(`member:${id}`)) values.push([1, `member:${id}`]); }
      else if (kind === 'has') { values.push([0, null]); if (why.has(`has:${id}`)) for (let v = 1; v <= 4; v++) values.push([v, `has:${id}`]); }
      else if (kind === 'global') {
        if (why.has(`global:${s.level}:${id}:any`)) continue;
        values.push([0, null]);
        for (const x of words.get(`${s.level}:${id}`) ?? []) values.push([s16(x), `global:${s.level}:${id}:${x}`]);
      }
      else if (kind === 'wall') {
        const l = levels.get(s.level);
        if (!l) continue;
        for (const v of l.walls[4 * (id & 0x3ff) + Number(y)]!) values.push([s8(v), `wall:${s.level}:${id & 0x3ff}:${y}:${v}`]);
      }
      else if (kind === 'party') { for (const b of squares ?? reached.get(s.level) ?? []) values.push([b, `sq:${s.level}:${b}`]); if (!s.level) continue; }
      else if (kind === 'hand') {
        values.push([0, null]);
        if (things.length) values.push([1, `has:${things[0]}`]);
      }
      else if (kind === 'handkind') { values.push([-1, null]); for (const k of things) values.push([s16(k), `has:${k}`]); }
      else continue;
      const hit = values.find(([v]) => atoms.every(a => holds(v, a)));
      if (!hit) return null;
      if (hit[1] && why.has(hit[1])) uses.push(hit[1]);
    }
    return uses;
  };

  /** the walls a value is worked out from, as `b:side` */
  const refs = (v: Val, out: Set<string>): boolean => {
    if (typeof v === 'number') return true;
    if (v[0] === 'c') {
      const [, fn, a] = v;
      if (fn !== 1 || typeof a[0] !== 'number' || typeof a[1] !== 'number') return false;
      out.add(`${a[0] & 0x3ff}:${a[1] & 3}`);
      return true;
    }
    return v[0] === 'u' ? refs(v[2], out) : v[0] === 'o' && refs(v[2], out) && refs(v[3], out);
  };
  const evaluate = (v: Val, at: Map<string, number>): number => {
    if (typeof v === 'number') return v;
    if (v[0] === 'c') return at.get(`${(v[2][0] as number) & 0x3ff}:${(v[2][1] as number) & 3}`)!;
    if (v[0] === 'u') { const x = evaluate(v[2], at); return s16(v[1] === 0 ? +!x : v[1] === 1 ? -x : ~x); }
    if (v[0] !== 'o') return 0;
    const a = evaluate(v[2], at), b = evaluate(v[3], at);
    return s16([+(!!a && !!b), +(!!a || !!b), +(a === b), +(a !== b), +(a < b), +(a <= b), +(a > b), +(a >= b), a + b, a - b,
      Math.imul(a, b), b ? Math.trunc(a / b) : 0, a >> (b & 15), a << (b & 15), a & b, a | b, b ? a % b : 0, a ^ b][v[1]] ?? 0);
  };
  /** every value a written wall can come to, from each value had of the walls it is worked out from (at most two) */
  const values = (level: number, v: Val, needs: Atom[]): { v: number; uses: string[] }[] => {
    const set = new Set<string>();
    if (!refs(v, set) || set.size > 2) return [];
    let rows: { at: Map<string, number>; uses: string[] }[] = [{ at: new Map(), uses: [] }];
    for (const ref of set) {
      const [b, side] = ref.split(':').map(Number) as [number, number];
      const atoms = needs.filter(n => { const [k, x, y] = n.key.split(':'); return k === 'wall' && (Number(x) & 0x3ff) === b && Number(y) === side; });
      const had = [...levels.get(level)!.walls[4 * b + side]!].map(x => s8(x)).filter(x => atoms.every(n => holds(x, n)));
      rows = rows.flatMap(r => had.map(x => {
        const key = `wall:${level}:${b}:${side}:${x & 0xff}`;
        return { at: new Map(r.at).set(ref, x), uses: why.has(key) ? [...r.uses, key] : r.uses };
      }));
    }
    const out = new Map<number, { v: number; uses: string[] }>();
    for (const r of rows) { const x = evaluate(v, r.at); if (!out.has(x)) out.set(x, { v: x, uses: r.uses }); }
    return [...out.values()];
  };

  const lying: { kind: number; level: number; block: number; w: Omit<Why, 'seq'> }[] = [];
  const done = new Set<string>();
  const apply = (i: number, s: Site, e: Effect, uses: string[]): void => {
    const w = { kind: 'effect' as const, level: s.level, site: i, effect: e.key, uses };
    const arg = (k: number) => (e.args[k] === null || e.args[k] === undefined ? null : e.args[k]! & 0xffff);
    const skip = () => { open[e.fn] = (open[e.fn] ?? 0) + 1; };
    switch (e.fn) {
      case -1: {
        const at = `${s.level}:${s.block}`;
        if (s.bit === 0x40 && !free.has(at)) { free.set(at, uses); changed = true; for (let d = 0; d < 4; d++) { const b = next(s.block, d); if (reached.get(s.level)?.has(b)) queue.push([s.level, b]); } }
        return;
      }
      case 7: if (arg(0) === null) skip(); else if (arg(1) !== 0) have(`flag:${arg(0)}`, w); return;
      case 46: if (arg(0) === null) skip(); else have(`global:${s.level}:${arg(0)}:${arg(1) ?? 'any'}`, w); return;
      case 17: {
        // kind, two flags, level, square: the thing lies there until somebody comes
        if (arg(0) === null) skip();
        else if (arg(3) === null || arg(4) === null) have(`has:${arg(0)}`, w);
        else { lying.push({ kind: arg(0)!, level: arg(3)!, block: arg(4)! & 0x3ff, w }); changed = true; }
        return;
      }
      case 15: case 73: case 76: if (arg(0) === null) skip(); else have(`has:${arg(0)}`, w); return;
      case 75: if (arg(0) === null) skip(); else have(`member:${arg(0)}`, w); return;
      case 105: have('ending', w); return;
      case 60: if (o.cut === 'levels') return; if (arg(0) === null || arg(1) === null) skip(); else reach(arg(0)!, arg(1)! & 0x3ff, w); return;
      case 48: if (o.cut === 'moves') return; if (arg(2) === null || !s.level) skip(); else reach(s.level, arg(2)! & 0x3ff, w); return;
    }
    if (o.cut === 'walls' || !s.level) return;
    const b = arg(0);
    if (e.fn === 49) { if (o.cut === 'doors') return; if (b === null) skip(); else openDoor(s.level, b & 0x3ff, w); return; }
    const put = (side: number | null, v: number | null) => {
      if (b === null || side === null || v === null) { skip(); return; }
      for (const k of side === 0xffff ? [0, 1, 2, 3] : [side & 3]) addWall(s.level, b & 0x3ff, k, v, w);
    };
    if (e.fn === 0 && e.expr !== undefined) {
      for (const x of values(s.level, e.expr, e.needs)) {
        if (b === null || arg(1) === null) { skip(); return; }
        for (const k of arg(1) === 0xffff ? [0, 1, 2, 3] : [arg(1)! & 3]) addWall(s.level, b & 0x3ff, k, x.v, { ...w, uses: [...w.uses, ...x.uses] });
      }
    }
    else if (e.fn === 0) put(arg(1), arg(2));
    else if (e.fn === 52) { put(arg(1), arg(2)); put(arg(1), arg(3)); }
    else if (e.fn === 132) { const n = arg(3); if (n === null) skip(); else for (let k = 0; k < n && k < 0x61; k++) put(arg(1), arg(4 + k)); }
  };

  for (const k of goods) have(`has:${k}`, { kind: 'start', uses: [] });
  for (const id of CHAMPION_IDS) have(`member:${id & 0xffff}`, { kind: 'start', uses: [] });
  reach(start[0], start[1], { kind: 'start', uses: [] });
  do {
    changed = false;
    walk();
    for (const t of lying) {
      if (why.has(`has:${t.kind}`)) continue;
      const at = [t.block, ...[0, 1, 2, 3].map(d => next(t.block, d))].find(b => reached.get(t.level)?.has(b));
      if (at !== undefined) have(`has:${t.kind}`, { ...t.w, level: t.level, uses: [...t.w.uses, `sq:${t.level}:${at}`] });
    }
    const [one, other] = COMBINED.pair;
    if (why.has(`has:${one}`) && why.has(`has:${other}`)) have(`has:${COMBINED.makes}`, { kind: 'start', uses: [`has:${one}`, `has:${other}`] });
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i]!, at = stands(s);
      if (!at) continue;
      s.effects.forEach((e, j) => {
        const id = `${i}:${j}`;
        if (done.has(id) && e.expr === undefined) return;
        const uses = meets(s, e.needs, at.squares);
        if (!uses) return;
        done.add(id);
        if (at.squares && !uses.some(u => u.startsWith('sq:'))) uses.push(`sq:${s.level}:${at.squares[0]}`);
        apply(i, s, e, [...at.uses, ...uses]);
      });
    }
  } while (changed || queue.length);
  return { why, sites, levels, start: `sq:${start[0]}:${start[1]}`, open, manual };
}

/** everything a fact rests on, in the order it was had: the way, as the search found it */
export function support(f: Found, key: string): [string, Why][] {
  const seen = new Set<string>(), todo = [key];
  while (todo.length) {
    const k = todo.pop()!, w = f.why.get(k);
    if (!w || seen.has(k)) continue;
    seen.add(k); todo.push(...w.uses);
  }
  return [...seen].map(k => [k, f.why.get(k)!] as [string, Why]).sort((a, b) => a[1].seq - b[1].seq);
}

/** squares that reach each other with the walls as a level is loaded (one way where the rule is): a part's number for
 *  every square that can be left, -1 for the rest */
export function parts(l: Level): Int16Array {
  const open = (b: number, d: number) => { const to = next(b, d); return !l.shut[to] && !(l.flags[l.first[4 * to + (d ^ 2)]!]! & BLOCKS_PARTY); };
  const out = new Int16Array(1024).fill(-1), index = new Int32Array(1024).fill(-1), low = new Int32Array(1024);
  const stack: number[] = [], on = new Uint8Array(1024);
  let n = 0, part = 0;
  const visit = (b: number) => {
    index[b] = low[b] = n++; stack.push(b); on[b] = 1;
    for (let d = 0; d < 4; d++) {
      if (!open(b, d)) continue;
      const to = next(b, d);
      if (index[to]! < 0) { visit(to); low[b] = Math.min(low[b]!, low[to]!); }
      else if (on[to]) low[b] = Math.min(low[b]!, index[to]!);
    }
    if (low[b] !== index[b]) return;
    const members: number[] = [];
    let x: number;
    do { x = stack.pop()!; on[x] = 0; members.push(x); } while (x !== b);
    if (members.length > 1) { for (const m of members) out[m] = part; part++; }
  };
  for (let b = 0; b < 1024; b++) if (index[b]! < 0 && [0, 1, 2, 3].some(d => open(b, d))) visit(b);
  return out;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2), after = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  const f = await search({ cut: after('--cut') as Options['cut'] });
  const out = after('--out') ?? OUT;
  const way = support(f, 'ending');
  const squares = [...f.why.keys()].filter(k => k.startsWith('sq:'));
  const levels = new Set(squares.map(k => k.split(':')[1]));
  let all = 0, had = 0;
  const perLevel = [...f.levels.values()].map(l => {
    const p = parts(l), count = Math.max(...p) + 1;
    const got = new Set<number>();
    for (let b = 0; b < 1024; b++) if (p[b]! >= 0 && f.why.has(`sq:${l.n}:${b}`)) got.add(p[b]!);
    all += count; had += got.size;
    return { level: l.n, parts: count, reached: got.size, unreached: Array.from({ length: count }, (_, i) => i).filter(i => !got.has(i)).map(i => Array.from(p.keys()).filter(b => p[b] === i)) };
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ ending: f.why.has('ending'), perLevel, way: way.map(([k, w]) => ({ key: k, ...w, block: w.site === undefined ? undefined : f.sites[w.site]!.block, bit: w.site === undefined ? undefined : f.sites[w.site]!.bit })), why: [...f.why] }));
  console.log('levels', f.levels.size, 'sites', f.sites.length, 'cut short', f.sites.filter(s => s.truncated).length, 'edges read by hand', f.manual);
  console.log('parts of levels as loaded', all, 'reached', had, 'levels reached', levels.size, 'squares reached', squares.length);
  console.log('ending call reachable:', f.why.has('ending'), 'facts it rests on', way.filter(([, w]) => w.kind !== 'step').length, 'steps', way.filter(([, w]) => w.kind === 'step').length);
  console.log('effects with an argument left open, by function', JSON.stringify(f.open));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
