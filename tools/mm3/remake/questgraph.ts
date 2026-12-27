/**
 * What the game's squares need and give, worked out from the user's own event files (never by playing).
 *
 *   npx tsx tools/mm3/remake/questgraph.ts
 *
 * Every square's script is run symbolically (all ways through its tests and choices), then the needs of the ending are
 * closed backwards to a new game. Counts are printed; anything that names a place or a number of the game goes to the
 * gitignored `build/mm3-longplay/graph.json`. No typed answer is read: a line behind one is only marked "typed".
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { g } from '../rules-mem.ts';
import { flagSet } from '../rules4.ts';
import { CHAR0, CHAR_SIZE } from '../rules.ts';
import { loadEngine } from './longplay.ts';
import type { Mm3State, Mm3World } from './engine.ts';

/** field numbers that stand for something a party has or has not */
export const BOOL = { skill: 0x0d, award: 0x0f, condition: 0x12, spell: 0x13, flag: 0x14, item: 0x15, party: 0x17, partySkill: 0x63 } as const;
const BOOLEAN = new Set<number>(Object.values(BOOL));
export const factKey = (f: number, v: number) => `${f === BOOL.partySkill ? BOOL.skill : f === 0x43 ? BOOL.spell : f}:${v}`;

/** `count`: the line asks for at least so many of an award that is counted */
export interface Need { key: string; field: number; value: number; want: boolean; count?: number }
/** fields that read one of the counted awards: field number -> award */
export const COUNTERS: Record<number, number> = { 0x5f: 18, 0x60: 7, 0x61: 9, 0x62: 8 };
export interface Effect {
  kind: 'give' | 'take' | 'move' | 'gate' | 'won' | 'service' | 'fight' | 'wall';
  key?: string; field?: number; value?: number; map?: number; x?: number; y?: number; service?: number;
  needs: Need[]; typed: boolean;
}
export interface Square { map: number; x: number; y: number; side: number }
export interface Path { at: Square; effects: Effect[] }

interface Rec { x: number; y: number; side: number; line: number; op: number; p: Uint8Array }

export function records(ev: Uint8Array): Rec[] {
  const out: Rec[] = [];
  for (let at = 0; at < ev.length;) {
    const size = (ev[at]! << 24) >> 24;
    if (size < 0) break;
    const r = ev.subarray(at, at + size + 1);
    at += size + 1;
    if (r.length >= 6) out.push({ x: r[1]!, y: r[2]!, side: r[3]!, line: r[4]!, op: r[5]!, p: r.subarray(6) });
  }
  return out;
}

const s8 = (v: number) => (v << 24) >> 24;
function value(p: Uint8Array, type: number, at: number): { v: number; n: number } {
  const b = (i: number) => p[at + i] ?? 0;
  if (type === 0x10 || type === 0x22) return { v: ((b(3) << 24) | (b(2) << 16) | (b(1) << 8) | b(0)) >>> 0, n: 4 };
  if (type === 0x19 || type === 0x23) return { v: (b(1) << 8) + b(0), n: 2 };
  return { v: b(0), n: 1 };
}
function pairs(p: Uint8Array) {
  const out: { t: number; v: number }[] = [];
  let at = 0;
  for (let k = 0; k < 3; k++) {
    const t = s8(p[at] ?? 0);
    const { v, n } = value(p, t, at + 1);
    out.push({ t, v });
    at += 1 + n;
  }
  return out;
}

/** what the test of a boolean field says when the party has it and when it has not (the program's comparisons) */
function truth(field: number, v: number, mode: number, has: boolean): boolean {
  const x = has ? v : field === BOOL.item ? 0x64 : field === BOOL.flag || field === BOOL.partySkill ? 0xffffffff : -1;
  if (x < 0) return false;
  return mode === 0 ? x >= v : mode === 1 ? x === v : x <= v;
}

interface Walk { x: number; y: number; line: number; stack: { x: number; y: number; line: number }[]; needs: Need[]; typed: boolean; /** what a line has taken away since: a later test of it may go either way */ gone: string[] }

/**
 * Every effect the scripts of one square can have, seen from one facing. A place in a script reached twice with the same
 * needs is walked once: what an effect needs depends only on the tests passed, not on what was done on the way.
 */
export function squarePaths(recs: Rec[], at: Square, dests: { map: number; x: number; y: number }[], limit = 200_000): Path[] {
  const found = new Map<string, Effect>();
  const seen = new Set<string>();
  const add = (...list: Effect[]) => { for (const e of list) found.set(JSON.stringify(e), e); };
  const todo: Walk[] = [{ x: at.x, y: at.y, line: 0, stack: [], needs: [], typed: false, gone: [] }];
  const fork = (w: Walk, change: Partial<Walk>): Walk => ({ ...w, needs: [...w.needs], stack: [...w.stack], gone: [...w.gone], ...change });
  const need = (w: Walk, field: number, v: number, want: boolean): Walk | null => {
    const key = factKey(field, v);
    const known = w.needs.find(n => n.key === key);
    if (known) return known.want === want ? w : null;
    return fork(w, { needs: [...w.needs, { key, field, value: v, want }] });
  };
  let steps = 0;
  while (todo.length) {
    const w = todo.pop()!;
    if (++steps > limit) throw new Error(`square ${at.map}(${at.x},${at.y}): too many ways through`);
    const i = recs.findIndex(r => r.x === w.x && r.y === w.y && (r.side === at.side || r.side === 4) && r.line === w.line);
    const mark = `${w.x},${w.y},${w.line},${w.needs.map(n => n.key + Number(n.want) + (n.count ?? '')).sort().join()},${w.typed},${w.gone.join()},${w.stack.map(k => `${k.x}.${k.y}.${k.line}`).join()}`;
    if (i < 0 || w.stack.length > 8 || seen.has(mark)) continue;
    seen.add(mark);
    const r = recs[i]!;
    // another line of the square may change what this line does (opcode 0x18): both ways are taken
    const ops = new Set([r.op, ...recs.filter(o => o.op === 0x18 && o.x === r.x && o.y === r.y && (o.p[0] ?? 0) === r.line).map(o => o.p[1]!)]);
    const effect = (e: Omit<Effect, 'needs' | 'typed'>, extra: Need[] = []): Effect => ({ ...e, needs: [...w.needs, ...extra], typed: w.typed });
    const next = (o: Partial<Walk> = {}) => todo.push(fork(w, { line: w.line + 1, ...o }));
    const goto = (line: number, from: Walk = w) => todo.push(fork(from, { line }));
    const give = (field: number, v: number, extra: Need[] = []): Effect[] => (field === 0 ? [] : [effect({ kind: 'give', key: factKey(field, v), field, value: v }, extra)]);
    const take = (field: number, v: number): Effect[] => (BOOLEAN.has(field) ? [effect({ kind: 'take', key: factKey(field, v), field, value: v })] : []);
    const cond = (field: number, v: number): Need[] => (BOOLEAN.has(field) ? [{ key: factKey(field, v), field, value: v, want: true }] : []);
    for (const op of ops) {
      const p = r.p;
      switch (op) {
        case 0x08: case 0x09: case 0x0a: {
          const type = s8(p[0] ?? 0), v = value(p, type, 1), target = s8(p[1 + v.n] ?? 0), mode = op - 8;
          const counted = COUNTERS[type];
          if (counted !== undefined && !(mode === 0 && v.v === 0)) {
            // the jump asks for the count; going on asks for nothing
            const key = factKey(BOOL.award, counted), had = w.needs.find(n => n.key === key);
            next();
            if (mode !== 2) goto(target, fork(w, { needs: [...w.needs.filter(n => n !== had), { key, field: BOOL.award, value: counted, want: true, count: Math.max(v.v, had?.count ?? 0) }] }));
            else goto(target);
          } else if (BOOLEAN.has(type) && w.gone.includes(factKey(type, v.v))) { next(); goto(target); }
          else if (BOOLEAN.has(type)) {
            const yes = truth(type, v.v, mode, true), no = truth(type, v.v, mode, false);
            if (yes === no) { if (yes) goto(target); else next(); break; }
            for (const has of [true, false]) {
              const f = need(w, type, v.v, has);
              if (!f) continue;
              if ((has ? yes : no)) goto(target, f); else todo.push(fork(f, { line: w.line + 1 }));
            }
          } else if (mode === 0 && v.v === 0) goto(target);   // "at least nothing": the scripts' plain jump
          else { next(); goto(target); }
          break;
        }
        case 0x07: case 0x1f: {
          const map = s8(p[0] ?? 0);
          const list = map !== 0 ? [{ map, x: s8(p[1] ?? 0), y: s8(p[2] ?? 0) }] : dests;
          for (const d of list) {
            add(effect({ kind: 'move', map: d.map, x: d.x, y: d.y }));
          }
          break;
        }
        case 0x0c: case 0x1c: case 0x1d: case 0x21: {
          const [a, b, c] = pairs(p) as [{ t: number; v: number }, { t: number; v: number }, { t: number; v: number }];
          if (op === 0x0c) {
            // a take of an item or of money that cannot be made ends the script
            let f: Walk | null = w;
            if (a.t === BOOL.item) f = need(w, a.t, a.v, true);
            if (f) { add(...take(a.t, a.v), ...give(b.t, b.v, a.t === BOOL.item ? cond(a.t, a.v) : [])); next({ needs: f.needs, gone: !BOOLEAN.has(a.t) || w.gone.includes(factKey(a.t, a.v)) ? w.gone : [...w.gone, factKey(a.t, a.v)].sort() }); }
          } else if (op === 0x1d) {
            add(...give(c.t, c.v, [...cond(a.t, a.v), ...cond(b.t, b.v)]));
            next();
          } else {
            add(...give(b.t, b.v, cond(a.t, a.v)));
            next();
          }
          break;
        }
        case 0x14: {
          const acts = pairs(p);
          const effects = acts.flatMap(({ t, v }) => (t === 0x15 ? give(BOOL.item, v) : t === 0x42 || t === 0x22 || t === 0x23 ? [] : give(t, v)));
          add(...effects);
          next();
          break;
        }
        case 0x1b: {
          const type = s8(p[0] ?? 0), v = value(p, type, 1).v;
          if (BOOLEAN.has(type)) add(...give(type, v));
          next();
          break;
        }
        case 0x0e: next(); break;
        case 0x10: add(effect({ kind: 'fight', value: p[0] })); next(); break;
        case 0x11: add(effect({ kind: 'service', service: s8(p[0] ?? 0) })); break;
        case 0x05: {
          // a speaker whose question is answered yes jumps (a zero fourth parameter asks)
          next();
          if ((p[3] ?? 0) === 0) goto(s8(p[4] ?? 0));
          break;
        }
        case 0x12: break;
        case 0x13: add(effect({ kind: 'wall', map: at.map, x: s8(p[0] ?? 0), y: s8(p[1] ?? 0), value: p[3] })); next(); break;
        case 0x15: {
          // the answer is never read: a wrong one goes on, a right one jumps (7 ends the game)
          next({ typed: true });
          todo.push(fork(w, { line: s8(p[1] ?? 0), typed: true }));
          if ((p[0] ?? 0) === 0) add({ kind: 'won', needs: [...w.needs], typed: true });
          break;
        }
        case 0x17: next(); goto(s8(p[2] ?? 0)); break;
        case 0x19: next({ x: s8(p[0] ?? 0), y: s8(p[1] ?? 0), line: s8(p[2] ?? 0), stack: [...w.stack, { x: w.x, y: w.y, line: w.line }] }); break;
        case 0x1a: {
          const back = w.stack[w.stack.length - 1];
          if (back) next({ x: back.x, y: back.y, line: back.line + 1, stack: w.stack.slice(0, -1) }); 
          break;
        }
        case 0x1e: add(effect({ kind: 'gate' })); break;
        default: next();
      }
    }
  }
  return [{ at, effects: [...found.values()] }];
}

export interface Graph {
  world: Mm3World;
  /** every distinct effect of every square, with what it needs */
  gives: (Effect & { at: Square })[];
  start: Set<string>;
  gateItems: number[];
  startMap: number;
  /** maps joined by walking over the edge (maps above 0x21) */
  edges: [number, number][];
}

export function buildGraph(st: Mm3State): Graph {
  const { m, world } = st;
  const dests = Array.from({ length: 13 }, (_, k) => ({ map: m.r8(g(-0x3dc8) + k), x: m.r8(g(-0x3dbb) + k), y: m.r8(g(-0x3dae) + k) })).filter((_, k) => k !== 6);
  const gives: (Effect & { at: Square })[] = [];
  const seen = new Set<string>();
  for (const [map, ev] of world.events) {
    const recs = records(ev);
    const squares = new Map<string, Square>();
    for (const r of recs) {
      for (const side of r.side === 4 ? [0, 1, 2, 3] : [r.side]) squares.set(`${r.x},${r.y},${side}`, { map, x: r.x, y: r.y, side });
    }
    for (const at of squares.values()) {
      // records off the map, or north at (0,0) (the runner skips it), are only reached by a call from another square
      if (at.x > 31 || at.y > 31 || (at.x === 0 && at.y === 0 && at.side === 0)) continue;
      for (const path of squarePaths(recs, at, dests)) {
        for (const e of path.effects) {
          const k = JSON.stringify([at.map, at.x, at.y, e.kind, e.key, e.map, e.x, e.y, e.service, e.needs.map(n => n.key + Number(n.want) + (n.count ?? '')).sort(), e.typed]);
          if (!seen.has(k)) { seen.add(k); gives.push({ ...e, at }); }
        }
      }
    }
  }
  const start = new Set<string>();
  const count = m.r8(g(-0x1672));
  for (let i = 0; i < count; i++) {
    const c = g(CHAR0) + i * CHAR_SIZE;
    for (let s = 0; s < 18; s++) if (m.r8(c + 0xdc + s)) start.add(factKey(BOOL.item, m.r8(c + 0xdc + s)));
    for (let k = 0; k < 18; k++) if (m.r8(c + 0x27 + k)) start.add(factKey(BOOL.skill, k));
    for (let k = 0; k < 0x50; k++) if (m.r8(c + 0x39 + k)) start.add(factKey(BOOL.award, k));
  }
  for (let k = 0; k < 0x80; k++) if (flagSet(m, g(-0x12fc), k)) start.add(factKey(BOOL.flag, k));
  for (let k = 0; k < 8; k++) if (m.r8(g(-0x1331) + k)) start.add(factKey(BOOL.party, k));
  const edges: [number, number][] = [];
  for (const [id, rec] of world.mazes) {
    if (id <= 0x21) continue;
    for (const at of [0x308, 0x309, 0x30a, 0x30b]) if (rec[at]) edges.push([id, rec[at]!]);
  }
  return { world, gives, start, gateItems: [0, 1, 2, 3, 4, 5].map(k => m.r8(g(-0x3d99) + k)), startMap: m.r8(g(-0x1665)), edges };
}

export interface Closure {
  facts: Set<string>; maps: Set<number>;
  /** in the order they became possible: the fact or map, and the line that does it */
  order: { what: string; by: (Effect & { at: Square }) | { kind: 'edge'; from: number; map: number } }[];
}

/** what can be had at all, from a new game, taking "not yet" conditions as met at the start */
export function reach(gr: Graph, o: { noTyped?: boolean; noEdges?: boolean; /** edges `a>b` that cannot be walked over */ closed?: ReadonlySet<string> } = {}): Closure {
  const facts = new Set(gr.start), maps = new Set([gr.startMap]);
  const order: Closure['order'] = [];
  for (let again = true; again;) {
    again = false;
    for (const e of gr.gives) {
      if (!maps.has(e.at.map) || (o.noTyped && e.typed) || e.needs.some(n => n.want && !facts.has(n.key))) continue;
      if (e.kind === 'give' && !facts.has(e.key!)) { facts.add(e.key!); order.push({ what: e.key!, by: e }); again = true; }
      if (e.kind === 'move' && !maps.has(e.map!) && gr.world.mazes.has(e.map!)) { maps.add(e.map!); order.push({ what: `map:${e.map}`, by: e }); again = true; }
    }
    if (o.noEdges) continue;
    for (const [a, b] of gr.edges) if (maps.has(a) && !maps.has(b) && gr.world.mazes.has(b) && !o.closed?.has(`${a}>${b}`)) { maps.add(b); order.push({ what: `map:${b}`, by: { kind: 'edge', from: a, map: b } }); again = true; }
  }
  return { facts, maps, order };
}

/**
 * What the ending stands on, closed backwards: for each fact and each map on the way, the first line that gives or
 * leads to it, and that line's needs. `wanted` names them as `reach` orders them.
 */
export function goals(gr: Graph, cl: Closure): { facts: Map<string, Effect & { at: Square }>; unmet: string[]; ends: (Effect & { at: Square })[]; wanted: Set<string> } {
  const ends = gr.gives.filter(e => e.kind === 'gate' || e.kind === 'won');
  const first = new Map(cl.order.map(o => [o.what, o.by]));
  const facts = new Map<string, Effect & { at: Square }>(), unmet: string[] = [], seen = new Set<string>(), wanted = new Set<string>();
  const needs = (e: Effect & { at: Square }) => { for (const n of e.needs) if (n.want) want(n.key); toMap(e.at.map); };
  const want = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    if (gr.start.has(key)) return;
    const by = first.get(key) as (Effect & { at: Square }) | undefined;
    if (!by) { unmet.push(key); return; }
    needs(by);
    facts.set(key, by);
    wanted.add(key);
  };
  const toMap = (map: number) => {
    const what = `map:${map}`;
    if (seen.has(what) || map === gr.startMap) return;
    seen.add(what);
    const by = first.get(what);
    if (!by) { unmet.push(what); return; }
    if (by.kind === 'edge') toMap((by as { from: number }).from); else needs(by as Effect & { at: Square });
    wanted.add(what);
  };
  for (const v of gr.gateItems) want(factKey(BOOL.item, v));
  // the gate is one of the two endings; the lines behind typed answers are the other
  for (const e of ends) if (e.kind === 'gate' && cl.maps.has(e.at.map)) needs(e);
  return { facts, unmet, ends, wanted };
}

const kindOf = (key: string) => Object.entries(BOOL).find(([, v]) => v === Number(key.split(':')[0]))?.[0] ?? key.split(':')[0]!;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { engine, world } = loadEngine();
  const gr = buildGraph(engine.newGame(world, 1));
  const cl = reach(gr);
  const goal = goals(gr, cl);
  const tally = (keys: Iterable<string>) => { const t: Record<string, number> = {}; for (const k of keys) t[kindOf(k)] = (t[kindOf(k)] ?? 0) + 1; return t; };
  const needed = new Set(gr.gives.flatMap(e => e.needs.filter(n => n.want).map(n => n.key)));
  const given = new Set(gr.gives.filter(e => e.kind === 'give').map(e => e.key!));
  console.log('effects', gr.gives.length, 'maps with a maze', world.mazes.size, 'reached', cl.maps.size, 'by typed only', cl.maps.size - reach(gr, { noTyped: true }).maps.size);
  console.log('ending lines', goal.ends.map(e => `${e.kind}${e.typed ? '(typed)' : ''}`).join(' '), 'gate numbers', new Set(gr.gateItems).size, 'obtainable', gr.gateItems.filter(v => cl.facts.has(factKey(BOOL.item, v))).length);
  console.log('facts the ending stands on', goal.facts.size, tally(goal.facts.keys()), 'typed-gated', [...goal.facts.values()].filter(e => e.typed).length, 'nothing gives', goal.unmet.length, tally(goal.unmet));
  console.log('facts needed anywhere', needed.size, 'never given by a square and not held at start', tally([...needed].filter(k => !given.has(k) && !gr.start.has(k))));
  console.log('facts needed anywhere but not reachable', tally([...needed].filter(k => !cl.facts.has(k))));
  mkdirSync('build/mm3-longplay', { recursive: true });
  writeFileSync('build/mm3-longplay/graph.json', JSON.stringify({
    gateItems: gr.gateItems, ends: goal.ends, goals: [...goal.facts], unmet: goal.unmet, unreached: [...world.mazes.keys()].filter(k => !cl.maps.has(k)),
    unreachable: [...needed].filter(k => !cl.facts.has(k)).map(k => ({ k, givers: gr.gives.filter(e => e.key === k), users: gr.gives.filter(e => e.needs.some(n => n.key === k)).slice(0, 4) })),
  }, null, 1));
}
