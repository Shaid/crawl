/**
 * Test / grading helpers for the generated special-cell handlers (no run-time use; Node only): the cells an overlay's dispatcher table lists, a coverage-guided
 * search for key scripts on the TypeScript path (every segment `$.n` of a handler is a node; a script is kept when it reaches a node no earlier script did),
 * and the parity of each kept script against the image (ml-parity.ts `play`: events, memory, video, frames, view, key wait, sounds, the clock offset).
 *
 * The search's inputs: the cell and every facing its mask allows, the game's seed (the RNG), the keys at each key wait - the bytes the code right after the
 * wait compares AL with (read off the user's overlay at test time with the decoder; never written anywhere), Esc, Enter and one key no compare names, and a
 * few party states (prep): as the town start leaves it, everyone's flags and quest bytes set, the gold and gems spent. The cell's special bit is forced on
 * (both paths), so a cell the map does not mark is still graded.
 */
import { Mm1Engine, type Mm1Cmd, type Mm1State, type Mm1Event } from './engine';
import { deepStrictEqual, strictEqual, ok } from 'node:assert';
import { W, K, withImage, digest, clock } from './ml-parity';
import { ovrDbg, ovrSwitch, loadedOverlay, isOverlayWait, decision, Cpu, EXT, type OvrModule } from './ovr-rt';
import { OVR } from './handlers/index';
import { tableLayout, OVR_CODE, OVR_DATA, DISPATCH, type Ovr } from '../ovr';
import { decode } from '../../mm1-on-mm2/translate/x86-decode';
import { GATE_HANDLERS, WORD_DS, guardCs } from '../../mm1-on-mm2/translate/gates';

export interface Cell { cell: number; mask: number }
export interface Scenario { name: string; seed: number; cell: number; facing: number; prep: number; pre: number; cmds: Mm1Cmd[]; hits: number[]; /** phase 2: DS pokes applied with the party state (test runs only) */ pokes?: Poke[] }

export const modules = OVR as unknown as Record<string, OvrModule>;
export const screenOf = (name: string): number => W().files.slugs.findIndex(s => s.toUpperCase() === name);

/** the dispatcher table's cells (from the loaded overlay in memory, as the dispatcher reads them) */
export function cellsOf(st: Mm1State): Cell[] {
  const m = st.mem, o = { code: m.cs.subarray(OVR_CODE), data: m.ds.subarray(OVR_DATA) } as unknown as Ovr;
  const lay = tableLayout(o);
  if (!lay) return [];
  const n = Math.max(1, m.r8(lay.countAddr)), out: Cell[] = [], seen = new Set<string>();
  for (let i = 0; i < n; i++) {
    const c = { cell: m.r8(lay.cells + i), mask: m.r8(lay.masks + i) };
    const k = `${c.cell}:${c.mask}`;
    if (!seen.has(k)) { seen.add(k); out.push(c); }
  }
  return out;
}
const FACE = [0xc0, 0x30, 0x0c, 0x03];
/** party states the search tries (applied to both paths) */
export const PREPS: ((st: Mm1State) => void)[] = [
  () => {},
  st => { const m = st.mem; for (let i = 0; i < m.r8(0x3bc0); i++) { const p = m.r16(0x3ca8 + 2 * i); for (let o = 0x6d; o <= 0x7d; o++) m.w8(p + o, 0xff); } },
  st => { const m = st.mem; for (let i = 0; i < m.r8(0x3bc0); i++) { const p = m.r16(0x3ca8 + 2 * i); for (const o of [0x39, 0x3a, 0x3b, 0x31, 0x32]) m.w8(p + o, 0); } },
];
/** the party's member records (the pointer table DS:0x3CA8, the count DS:0x3BC0) */
const members = (st: Mm1State): number[] => { const m = st.mem; return [...Array(m.r8(0x3bc0)).keys()].map(i => m.r16(0x3ca8 + 2 * i)); };
/** the item record `getinfo` 0x46CB copies for item `id` (sheet.ts `getinf`: two tables of 0x18-byte records) */
const itemRec = (id: number) => (id < 0x56 ? 0x917a + 0x18 * ((id - 1) & 0xff) : 0x9972 + 0x18 * ((id - 0x56) & 0xff)) & 0xffff;
/** phase 3's party states (Scenario.prep = XP + index; phase 1 and 2 never use them): a veteran party (level, hit points: the rolls and stat compares
 *  a level-1 party cannot reach), and full backpacks of items with distinct values of the record byte `getinfo` leaves at DS:0x3CEA (scans for a free
 *  slot or an item kind; the items are read off the item table in memory at test time, largest value first, nothing about them kept) */
export const XP = 10;
const veteran = (st: Mm1State) => { const m = st.mem; for (const p of members(st)) { m.w8(p + 0x23, 15); m.w8(p + 0x24, 15); for (const o of [0x33, 0x35, 0x37]) m.w16(p + o, 150); } };
const packs = (st: Mm1State) => {
  const m = st.mem, by = new Map<number, number>();
  for (let id = 1; id < 256; id++) { const v = m.r8((itemRec(id) + 0x0f) & 0xffff); if (!by.has(v)) by.set(v, id); }
  const ids = [...by].sort((x, y) => y[0] - x[0]).map(([, id]) => id);
  for (const p of members(st)) for (let o = 0; o < 6; o++) m.w8(p + 0x46 + o, ids[o % ids.length]);
};
/** (each alone, then each on top of PREPS[1]: the quest and flag bytes set, which many handlers test before anything else) */
export const XPREPS: ((st: Mm1State) => void)[] = [veteran, packs, st => { PREPS[1](st); veteran(st); }, st => { PREPS[1](st); packs(st); }];
const prepOf = (k: number) => (k >= XP ? XPREPS[k - XP] : k < PREPS.length ? PREPS[k] : undefined);
const cellPrep = (cell: number, k: number, pokes?: Poke[]) => (st: Mm1State) => {
  const f = prepOf(k);
  if (!f) return;
  st.mem.w8(0x3dfa + cell, st.mem.r8(0x3dfa + cell) | 0x80); f(st);
  for (const [a, v, w] of pokes ?? []) {
    // width 3 / 4: a byte / word at offset `a` of every member's record (a party-wide state)
    if (w >= 3) { for (const p of members(st)) { if (w === 4) st.mem.w16(p + a, v); else st.mem.w8(p + a, v); } continue; }
    if (w === 2) st.mem.w16(a, v); else st.mem.w8(a, v);
  }
};
/** search switches (phase 3) */
export const explorer = { rangeKeys: false };

/** the keys the code after a key wait compares AL with (`cmp al, imm8`; scanned forward along the straight line and taken branches, bounded) */
export function keysAt(st: Mm1State, at: number): number[] {
  const cs = st.mem.cs, out = new Set<number>([0x1b, 0x0d, 0x5a]);
  const name = loadedOverlay(st.mem), inGate = gateSpan(st);
  // a wait inside a gate's code (a run handed over at a gate exit): Esc only, the code there is never decoded and no other key is typed
  if (inGate(at)) return [0x1b];
  const seen = new Set<number>(), q = [at];
  while (q.length && seen.size < 60) {
    const a = q.pop()!;
    if (seen.has(a) || a < OVR_CODE || inGate(a)) continue;
    seen.add(a);
    let i;
    try { i = decode(x => { guardCs(name, x & 0xffff); return cs[x & 0xffff]; }, a); } catch { continue; }
    if (i.op === 'cmp' && i.dst?.k === 'r' && i.dst.r === 0 && !i.dst.w && i.src?.k === 'i') {
      out.add(i.src.v);
      // phase 3: a range compare (jb / jae: the key below; ja / jbe: the key above) also offers the key on the compare's other side
      if (explorer.rangeKeys) {
        let j;
        try { j = decode(x => { guardCs(name, x & 0xffff); return cs[x & 0xffff]; }, (a + i.len) & 0xffff); } catch { j = undefined; }
        if (j?.op === 'jcc' && (j.cc === 2 || j.cc === 3)) out.add((i.src.v - 1) & 0xff);
        if (j?.op === 'jcc' && (j.cc === 6 || j.cc === 7)) out.add((i.src.v + 1) & 0xff);
      }
    }
    if (i.op === 'call' && i.target! < OVR_CODE) { if (i.target === 0x4582) continue; }
    if (i.op === 'ret' || (i.op === 'jmp' && i.target! < OVR_CODE)) continue;
    if (i.target !== undefined && i.target >= OVR_CODE && i.op !== 'call') q.push(i.target);
    if (i.op !== 'jmp') q.push((a + i.len) & 0xffff);
  }
  return [...out];
}

/** the loaded overlay's gate spans (gen-handlers.ts: a gate handler's entry up to the next handler entry of the table, or the segment's end), as a test */
export function gateSpan(st: Mm1State): (a: number) => boolean {
  const m = st.mem, name = loadedOverlay(m), gates = GATE_HANDLERS[name] ?? [];
  if (!gates.length) return () => false;
  const o = { code: m.cs.subarray(OVR_CODE), data: m.ds.subarray(OVR_DATA) } as unknown as Ovr, lay = tableLayout(o);
  const starts = new Set<number>([DISPATCH, ...gates]);
  if (lay) for (let i = 0; i < Math.max(1, m.r8(lay.countAddr)); i++) starts.add(m.r16(lay.handlers + 2 * i));
  const s = [...starts].sort((x, y) => x - y);
  const spans = gates.map(g => [g, s.find(x => x > g) ?? 0x10000]);
  return a => spans.some(([g, e]) => a >= g && a < e);
}
const atOverlayWait = (st: Mm1State) => st.mode === 'event' && st.event?.ml !== undefined && st.event.waitAt !== undefined && isOverlayWait(st.event.waitAt);
/** one command on a restored state, with the segments it hit */
function stepFrom(bytes: Uint8Array, c: Mm1Cmd): { hits: Set<number>; st: Mm1State } {
  const hits = new Map<number, number>();
  ovrDbg.hits = hits;
  try {
    const st = Mm1Engine.restore(W(), bytes);
    if (c.kind === 'goto') { const x = (c.y << 4) | c.x; st.mem.w8(0x3dfa + x, st.mem.r8(0x3dfa + x) | 0x80); }
    Mm1Engine.step(st, [c]); return { hits: new Set(hits.keys()), st }; } finally { ovrDbg.hits = undefined; }
}
/** a new game on the overlay's screen, then keys until the game is exploring (the start square may be a special cell that asks) */
function start(name: string, seed: number): { bytes: Uint8Array; prefix: Mm1Cmd[]; hits: Set<number> } | null {
  const hits = new Map<number, number>();
  ovrDbg.hits = hits;
  try {
    const st = Mm1Engine.newGame(W(), seed, { screen: screenOf(name) });
    const prefix: Mm1Cmd[] = [];
    // the start square's questions get the keys below in turn; a fight there (also one a question starts) is run from (R) until the party is away
    // (some seeds never get away)
    const ks = [0x1b, 0x4e, 0x0d, 0x1b, 0x59, 0x31, 0x1b, 0x0d];
    for (let n = 0, i = 0; n < 80 && st.mode !== 'explore'; n++) {
      if (st.mode === 'battle' || st.mode === 'greeting') { const c = K(0x52, 2); prefix.push(c); Mm1Engine.step(st, [c]); continue; }
      if (st.mode !== 'event' || i >= ks.length || st.event?.kind === 'dead') break;
      const c = K(ks[i++], 2); prefix.push(c); Mm1Engine.step(st, [c]);
    }
    if (st.mode !== 'explore' || loadedOverlay(st.mem) !== name) return null;
    return { bytes: Mm1Engine.save(st), prefix, hits: new Set(hits.keys()) };
  } finally { ovrDbg.hits = undefined; }
}

/** visit `cells` in turn from `bytes` (exploring), answering each wait with the first key the code compares with (else Esc), up to 6 keys a cell; a cell that
 *  ends anywhere but exploring this overlay is left out */
function tour(name: string, seed: number, bytes: Uint8Array, cells: Cell[]): { bytes: Uint8Array; cmds: Mm1Cmd[]; hits: Set<number> } {
  const cmds: Mm1Cmd[] = [], hits = new Set<number>();
  for (const { cell, mask } of cells) {
    const f = FACE.findIndex(x => x & mask);
    if (f < 0) continue;
    const goto: Mm1Cmd = { kind: 'goto', x: cell & 15, y: cell >> 4, facing: f };
    const st = Mm1Engine.restore(W(), bytes);
    st.mem.w8(0x3dfa + cell, st.mem.r8(0x3dfa + cell) | 0x80);
    const mine: Mm1Cmd[] = [goto], hs = new Map<number, number>();
    ovrDbg.hits = hs;
    try {
      Mm1Engine.step(st, [goto]);
      for (let k = 0; k < 6 && atOverlayWait(st); k++) {
        const ks = keysAt(st, st.event!.waitAt!), c = K(ks[3] ?? 0x1b, (k + seed) % 7);
        mine.push(c); Mm1Engine.step(st, [c]);
      }
    } finally { ovrDbg.hits = undefined; }
    if (st.mode !== 'explore' || loadedOverlay(st.mem) !== name) continue;
    cmds.push(...mine); for (const x of hs.keys()) hits.add(x);
    bytes = Mm1Engine.save(st);
  }
  return { bytes, cmds, hits };
}

/** the handler (or 'miss' / 'nomask') the dispatcher picks for `cell` facing `f`, on the overlay as it is in memory */
function targetOf(st: Mm1State, cell: number, f: number) {
  const m = st.mem.clone();
  m.w8(0x3c3a, cell); m.w8(0x3c3d, FACE[f]);
  return decision(m);
}

/** coverage-guided scripts for every cell of overlay `name`. Phase 1: per cell and facing, seeds and party states are tried in turn until the handler's
 *  segments are all reached. Phase 2 (`widen`, for what phase 1 left), per target: (a) more cells and every facing (the miss path), (b) seeds spread over
 *  the RNG's 32 bits (the rolls at the arrival), (c) memory pokes read off the compares the target ran (`TraceCpu`: the operand read from DS set to the
 *  value it was compared with, or one either side; for a bit test, the bits set or clear; compares whose jump has a successor not reached go first; three
 *  rounds, each on the runs the previous one took down a new path), (d) other poll counts at the keys (the RNG reseeded at a key). Phase 3 (`steer`, for
 *  what phase 2 left; phases 1 and 2 unchanged by it): (e) every cell and facing of the miss path, (f) XPREPS, (g) party-wide pokes, (g2) sites from the
 *  compares on the position bytes, (h) the RNG at the arrival steered (`steerRng`, a GF(2) solve), (i) every poll count at a key; keys on the other side
 *  of a range compare throughout. */
export function explore(name: string, o: { seeds?: number[]; depth?: number; max?: number; widen?: boolean; steer?: boolean } = {}): Scenario[] {
  const seeds = o.seeds ?? [11, 12, 13], depth = o.depth ?? 6, max = o.max ?? 400;
  const mod = modules[name];
  const nodes = new Map<number | string, number[]>(mod.HANDLERS.map(([e, ns]) => [e, ns]));
  nodes.set('miss', mod.MISS);
  const bases = new Map<number, ReturnType<typeof start>>();
  const base = (seed: number) => { if (!bases.has(seed)) bases.set(seed, start(name, seed)); return bases.get(seed)!; };
  const b0 = base(seeds[0]);
  const st0 = b0 ? Mm1Engine.restore(W(), b0.bytes) : Mm1Engine.newGame(W(), seeds[0], { screen: screenOf(name) });
  const cells = cellsOf(st0);
  const all = new Set<number>(), out: Scenario[] = [];
  const tours = new Map<number, ReturnType<typeof tour>>();
  // the table's cells at every facing their mask allows, then a few cells the table does not list (the dispatcher's miss path)
  const inTable = new Set(cells.map(c => c.cell));
  const misses = [0x77, 0x88, 0x33, 0x00, 0xff].concat([...Array(256).keys()]).filter(c => !inTable.has(c)).slice(0, 3).map(cell => ({ cell, mask: 0xc0 }));
  /** one search from a start state: the arrival on `cell` facing `f`, then the keys the code compares with, breadth first */
  const search = (cell: number, f: number, seed: number, pk: number, x: { pokes?: Poke[]; pv?: number; local?: boolean; depth?: number; keep?: (s: Scenario) => void;
    /** phase 3: go on from a step already taken (its commands from the new game, the step, the segments before it) instead of the arrival */
    from?: { cmds: Mm1Cmd[]; step: { hits: Set<number>; st: Mm1State }; path: Set<number> } } = {}) => {
    const b = base(seed);
    if (!b) return;
    const prep = cellPrep(cell, pk, x.pokes);
    // the start (with the keys the start square asks for), then prep while exploring: both paths take it there (an image event replays from its snapshot);
    // the last party state is a tour: every other cell of the table visited first (flags one handler leaves for another)
    const sp = Mm1Engine.restore(W(), b.bytes); prep(sp);
    let s0 = { bytes: Mm1Engine.save(sp), prefix: b.prefix, hits: b.hits };
    if (pk === PREPS.length) {
      // one tour of every cell per seed (from the plain start), shared by the cells
      if (!tours.has(seed)) tours.set(seed, tour(name, seed, b.bytes, cells));
      const t = tours.get(seed)!;
      s0 = { bytes: t.bytes, prefix: [...b.prefix, ...t.cmds], hits: new Set([...b.hits, ...t.hits]) };
    }
    // phase 1 prunes on the overlay's coverage so far, phase 2 on this search's own (a poke's new branch may lie behind segments already reached)
    const seen = x.local ? new Set<number>() : all, dep = x.depth ?? depth;
    const q: { bytes: Uint8Array; cmds: Mm1Cmd[]; hits: Set<number>; again?: boolean }[] = [];
    const visit = (cmds: Mm1Cmd[], step: { hits: Set<number>; st: Mm1State }, path: Set<number>) => {
      const h = new Set([...path, ...step.hits]);
      const fresh = [...step.hits].filter(y => !all.has(y));
      const sc: Scenario = { name, seed, cell, facing: f, prep: pk, pre: b.prefix.length, cmds, hits: [...h], ...(x.pokes?.length ? { pokes: x.pokes } : {}) };
      if (fresh.length) { for (const y of fresh) all.add(y); out.push(sc); }
      x.keep?.(sc);
      const novel = x.local ? [...step.hits].filter(y => !seen.has(y)) : fresh;
      for (const y of novel) seen.add(y);
      if (cmds.length > dep + s0!.prefix.length) return;
      if (!novel.length && cmds.length > s0!.prefix.length + 1) return;
      // back to exploring: the cell once more (state a first visit leaves: a flag in the overlay's data, a counter)
      if (step.st.mode === 'explore' && cmds.slice(s0.prefix.length).filter(c => c.kind === 'goto').length < 3 && loadedOverlay(step.st.mem) === name) {
        const st2 = step.st; st2.mem.w8(0x3dfa + cell, st2.mem.r8(0x3dfa + cell) | 0x80);
        q.push({ bytes: Mm1Engine.save(st2), cmds, hits: h, again: true });
        return;
      }
      if (!atOverlayWait(step.st)) return;
      q.push({ bytes: Mm1Engine.save(step.st), cmds, hits: h });
    };
    const goto: Mm1Cmd = { kind: 'goto', x: cell & 15, y: cell >> 4, facing: f };
    if (x.from) visit(x.from.cmds, x.from.step, x.from.path);
    else visit([...s0.prefix, goto], stepFrom(s0.bytes, goto), s0.hits);
    while (q.length && out.length < max) {
      const n = q.shift()!;
      if (n.again) { visit([...n.cmds, goto], stepFrom(n.bytes, goto), n.hits); continue; }
      const st = Mm1Engine.restore(W(), n.bytes);
      for (const k of keysAt(st, st.event!.waitAt!)) {
        const c = K(k, (n.cmds.length * 3 + k + seed + 7 * (x.pv ?? 0)) % (x.pv ? 61 : 7));
        visit([...n.cmds, c], stepFrom(n.bytes, c), n.hits);
      }
    }
  };
  const want = (cell: number, f: number) => { const t = targetOf(st0, cell, f); return t === null || t === 'nomask' ? [] : nodes.get(t) ?? []; };
  const done = (cell: number, f: number) => want(cell, f).every(n => all.has(n));
  for (const { cell, mask } of [...cells, ...misses]) {
    for (let f = 0; f < 4; f++) {
      if (!(mask & FACE[f])) continue;
      for (const seed of seeds) for (let pk = 0; pk <= PREPS.length; pk++) {
        if ((seed !== seeds[0] || pk > 0) && done(cell, f)) continue;
        search(cell, f, seed, pk);
      }
    }
  }
  if (o.widen === false || out.length >= max) return out;

  // ---- phase 2: the targets (a handler, the miss path) with segments not reached ----
  const left = [...nodes].filter(([, ns]) => ns.some(n => !all.has(n))).map(([t]) => t);
  if (!left.length) return out;
  // the miss path: more cells the table does not list (a distinct map byte pair each), every facing
  const extra: Cell[] = [];
  if (left.includes('miss')) {
    const pairs = new Set<string>();
    for (const c of [...Array(256).keys()].filter(c => !inTable.has(c))) {
      const k = `${st0.mem.r8(0x3cfa + c)}:${st0.mem.r8(0x3dfa + c) & 0x7f}`;
      if (pairs.has(k)) continue;
      pairs.add(k); extra.push({ cell: c, mask: 0xff });
      if (extra.length >= 12) break;
    }
  }
  const sites = [...cells, ...misses.map(c => ({ ...c, mask: 0xff })), ...extra].flatMap(({ cell, mask }) => [0, 1, 2, 3].filter(f => mask & FACE[f]).map(f => ({ cell, f })));
  for (const t of left) {
    const ns = nodes.get(t)!;
    const doneT = () => ns.every(n => all.has(n));
    const at = sites.filter(({ cell, f }) => { const d = targetOf(st0, cell, f); return d === t; });
    let budget = 500;
    // (a) every facing and cell of the target with the plain start (the miss path's new cells)
    for (const { cell, f } of at) { if (doneT() || out.length >= max) break; if (!out.some(s => s.cell === cell && s.facing === f)) { search(cell, f, seeds[0], 0, { local: true }); budget--; } }
    // (b) the RNG at the arrival: seeds spread over all 32 bits (a small seed leaves the shift register's top bytes 0, so its first rolls are all 1),
    //     on the first three sites, then 100 more on the first (a 1-in-100 roll after a 1-in-20 one)
    for (let i = 1; i <= 130 && !doneT() && budget > 0 && out.length < max; i++) {
      const seed = Math.imul(i, 0x9e3779b1) >>> 0;
      for (const { cell, f } of at.slice(0, i <= 30 ? 3 : 1)) { if (doneT()) break; search(cell, f, seed, 0, { local: true }); budget--; }
    }
    // (c) pokes from the compares the target's scripts ran, three rounds (a poke on top of an earlier one that took the run down a path not seen before)
    const paths = new Set(out.filter(s => s.hits.some(h => ns.includes(h))).map(s => [...s.hits].sort().join()));
    let mine = out.filter(s => s.hits.some(h => ns.includes(h)) && !s.pokes);
    const tried = new Set<string>();
    for (let round = 0; round < 3 && !doneT() && budget > 0 && mine.length; round++) {
      const next: Scenario[] = [];
      const keep = (sc: Scenario) => { if (!sc.hits.some(h => ns.includes(h))) return; const k = [...sc.hits].sort().join(); if (paths.has(k)) return; paths.add(k); if (next.length < 24) next.push(sc); };
      // every scenario's candidates at a jump with an unreached successor first, then the others (bounded per scenario)
      // (one poke per value and party state: the same poke from another script of the same state is left out; scripts taken in turn)
      const lists = mine.map(s => { const p = pokesOf(s, ns, all); return { s, first: p.first.slice(0, 30), rest: p.rest.slice(0, 30) }; });
      const order: [Scenario, Poke][] = [], once = new Set<string>();
      for (const part of ['first', 'rest'] as const) for (let i = 0; i < 30; i++) for (const l of lists) {
        const pk = l[part][i];
        if (!pk) continue;
        const k = `${l.s.prep}:${JSON.stringify(l.s.pokes ?? [])}:${pk.join(':')}`;
        if (!once.has(k)) { once.add(k); order.push([l.s, pk]); }
      }
      for (const [s, pk] of order) {
        {
          if (doneT() || budget <= 100 || out.length >= max) break;
          const pokes = [...(s.pokes ?? []), pk];
          const key = `${s.cell}:${s.facing}:${s.seed}:${s.prep}:${JSON.stringify(pokes)}`;
          if (tried.has(key)) continue;
          tried.add(key); budget--;
          search(s.cell, s.facing, s.seed, s.prep >= PREPS.length ? 0 : s.prep, { pokes, local: true, depth: depth + 2, keep });
        }
      }
      mine = next;
    }
    // (d) the RNG after a key: other poll counts at the keys (`wait_` reseeds from them)
    for (let pv = 1; pv <= 6 && !doneT() && budget > 0 && out.length < max; pv++) for (const { cell, f } of at) { if (doneT()) break; for (const seed of seeds) { search(cell, f, seed, 0, { pv, local: true, depth: depth + 2 }); budget--; } }
  }
  if (o.steer === false) return out;

  // ---- phase 3 (steering, for what phase 2 left): every cell and facing of the miss path, phase 3's party states, party-wide pokes, the RNG at the
  // arrival steered (a linear solve for the rolls a compare wants), the poll count at each key (the reseed's top byte: every roll after it), and keys on
  // the other side of a range compare ----
  const left3 = [...nodes].filter(([, ns]) => ns.some(n => !all.has(n))).map(([t]) => t);
  if (!left3.length) return out;
  explorer.rangeKeys = true;
  let rs = 0x2545f491;
  const rnd = () => { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return rs >>> 0; };
  const step0 = (cell: number, f: number, seed: number, pk: number, pokes?: Poke[]) => {
    const b = base(seed);
    if (!b) return new Set<number>();
    const sp = Mm1Engine.restore(W(), b.bytes); cellPrep(cell, pk, pokes)(sp);
    return stepFrom(Mm1Engine.save(sp), { kind: 'goto', x: cell & 15, y: cell >> 4, facing: f }).hits;
  };
  // the scenarios phase 3 builds on: the kept ones and those its own searches ran (a veteran party's run reaches nothing new by itself, but its rolls
  // are the ones to steer)
  const pool: Scenario[] = [];
  const sc3 = (ns: number[], withPool = false) => [...out, ...(withPool ? pool : [])].filter(s => s.hits.some(h => ns.includes(h)));
  const key3 = (s: Scenario) => `${s.cell}:${s.facing}:${s.seed}:${s.prep}:${JSON.stringify(s.pokes ?? [])}`;
  try {
    for (const t of left3) {
      const ns = nodes.get(t)!;
      const doneT = () => ns.every(n => all.has(n)) || out.length >= max;
      // the miss path: a scenario whose own site misses the table (its path may touch the miss path elsewhere: the start square, a tour); a handler: any
      // scenario that runs it (a chained arrival enters a handler from another cell)
      const isT = (sc: Scenario) => t !== 'miss' || targetOf(st0, sc.cell, sc.facing) === t;
      const sc3t = (withPool = false) => sc3(ns, withPool).filter(isT);
      const fresh = (h: Set<number>) => ns.some(n => h.has(n) && !all.has(n));
      // each step its own budget (searches run), so an early step cannot starve the later ones
      let budget = 0;
      const keep = (sc: Scenario) => { if (pool.length < 400 && sc.prep >= XP && sc.hits.some(h => ns.includes(h)) && isT(sc)) pool.push(sc); };
      const run = (cell: number, f: number, seed: number, pk: number, pokes?: Poke[]) => { budget--; search(cell, f, seed, pk, { pokes, local: true, depth: depth + 2, keep }); };
      // (e) the miss path: every cell the table does not list, every facing (position compares), probed by the arrival alone
      if (t === 'miss') {
        for (let cell = 0; cell < 256 && !doneT(); cell++) {
          if (inTable.has(cell)) continue;
          for (let f = 0; f < 4 && !doneT(); f++) if (fresh(step0(cell, f, seeds[0], 0))) run(cell, f, seeds[0], 0);
        }
      }
      // (f) phase 3's party states at the target's sites (and the cells the probe found)
      const sites = new Map<string, [number, number]>();
      for (const s of sc3t()) sites.set(`${s.cell}:${s.facing}`, [s.cell, s.facing]);
      for (const [cell, f] of [...sites.values()].slice(0, 6)) for (let k = 0; k < XPREPS.length && !doneT(); k++) run(cell, f, seeds[0], XP + k);
      // (g) party-wide pokes from the compares the target's scripts ran (a field of every member)
      budget = 120;
      {
        const tried = new Set<string>();
        for (const s of sc3t().filter(s => !s.pokes).slice(0, 8)) {
          if (doneT() || budget <= 0) break;
          const p = pokesOf(s, ns, all, { party: true });
          for (const pk of [...p.first, ...p.rest].slice(0, 24)) {
            if (doneT() || budget <= 0) break;
            const k = `${s.cell}:${s.facing}:${s.prep}:${pk.join(':')}`;
            if (tried.has(k)) continue;
            tried.add(k); run(s.cell, s.facing, s.seed, s.prep >= PREPS.length && s.prep < XP ? 0 : s.prep, [pk]);
          }
        }
      }
      // (g2) sites from the compares on the party's position (a cell, x, y or facing the code tests after a key)
      budget = 60;
      {
        const tried = new Set<string>();
        for (const s of sc3t().slice(0, 12)) {
          if (doneT() || budget <= 0) break;
          for (const [cell, f] of sitesOf(s, ns, all)) {
            if (doneT() || budget <= 0) break;
            const k = `${cell}:${f}:${s.prep}`;
            if (tried.has(k) || (cell === s.cell && f === s.facing)) continue;
            tried.add(k); run(cell, f, s.seed, s.prep === PREPS.length ? 0 : s.prep, s.pokes);
          }
        }
      }
      // (h) the RNG at the arrival, steered; rounds (a roll the first steer reached may be followed by another the next one steers)
      budget = 150;
      {
        const tried = new Set<string>();
        for (let round = 0; round < 4 && !doneT() && budget > 0; round++) {
          // the newest first, steered ones and phase 3's party states before the others (a roll after a steered roll; a roll a level-1 party cannot make)
          const score = (s: Scenario) => (s.pokes?.some(([a, , w]) => w === 2 && a === RNG) ? 2 : 0) + (s.prep >= XP ? 1 : 0);
          // one per site, party state and pokes (the shortest script: the rolls steered are those before the first key)
          const one = new Map<string, Scenario>();
          for (const c of sc3t(true).reverse()) { const k = key3(c); if (!tried.has(k) && c.prep !== PREPS.length && (!one.has(k) || one.get(k)!.cmds.length > c.cmds.length)) one.set(k, c); }
          const cand = [...one.values()].sort((a, b) => score(b) - score(a)).slice(0, 24);
          if (!cand.length) break;
          for (const s of cand) {
            tried.add(key3(s));
            for (const pokes of steerRng(s, ns, all, rnd)) {
              if (doneT() || budget <= 0) break;
              if (fresh(step0(s.cell, s.facing, s.seed, s.prep, pokes))) run(s.cell, s.facing, s.seed, s.prep, pokes);
            }
          }
        }
      }
      // (i) the poll count at each key of the target's scripts (the reseed sets the RNG's top byte from it): every value, probed by that key alone
      budget = 150;
      {
        const tried = new Set<string>();
        for (const s of sc3t(true).slice(0, 12)) {
          for (let i = s.pre; i < s.cmds.length && !doneT() && budget > 0; i++) {
            const c = s.cmds[i];
            if (c.kind !== 'key') continue;
            const k = `${key3(s)}:${JSON.stringify(s.cmds.slice(0, i + 1).map(x => x.kind === 'key' ? x.key : x.kind))}`;
            if (tried.has(k)) continue;
            tried.add(k);
            const pre = trace(s, i), bytes = Mm1Engine.save(pre.st);
            for (let pv = 0; pv < 256 && !doneT() && budget > 0; pv++) {
              const kc: Mm1Cmd = { kind: 'key', key: c.key, polls: pv };
              const step = stepFrom(bytes, kc);
              if (!fresh(step.hits)) continue;
              budget--;
              search(s.cell, s.facing, s.seed, s.prep, { pokes: s.pokes, local: true, depth: depth + 2, from: { cmds: [...s.cmds.slice(0, i), kc], step, path: pre.hits } });
            }
          }
        }
      }
    }
  } finally { explorer.rangeKeys = false; }
  return out;
}

/** a memory poke the search applies with the party state: [DS address, value, width 1 / 2], or [offset in every member's record, value, width 3 (byte)
 *  / 4 (word)] */
export type Poke = [number, number, number];

// ---- RNG steering (phase 3) ----
// `random` 0x451B's state is a 32-bit shift register (rules.ts `step`): each step shifts left by one and puts bit 27 xor bit 30 in bit 0, so every state
// bit after t steps is a fixed GF(2) combination of the state bits at a start point. A roll of n reads the low k bits (k = n's bit length) after k steps
// and takes value + 1 when value < n (else more steps and a new read). A start state that gives chosen roll values at chosen times is a linear system.
const RNG = 0x3bce;
export const rngOf = (m: Mm1State['mem']) => (m.r16(RNG) | (m.r16(RNG + 2) << 16)) >>> 0;
const rngStep = (x: number) => ((x << 1) | (((x >>> 27) ^ (x >>> 30)) & 1)) >>> 0;
const bitLen = (n: number) => 32 - Math.clz32(n & 0xff || 2);
/** the reads of a roll that starts `t` steps after the start (state `x` there): [time, value read] for each try, the last one accepted */
function readsOf(x: number, t: number, n: number, retry: number): [number, number][] {
  const k = bitLen(n), nn = (n & 0xff) || 2, mask = 0xff >> (8 - k), out: [number, number][] = [];
  for (let i = 0; i < k; i++) x = rngStep(x);
  t += k;
  for (let tries = 0; tries < 64; tries++) {
    const v = x & mask;
    out.push([t, v]);
    if (v < nn) return out;
    const c = retry || 0x10000;
    for (let i = 0; i < c; i++) x = rngStep(x);
    t += c;
  }
  return out;
}
/** a start state (32 bits) meeting `eqs` (state bit `i` after `t` steps = `b`), free bits from `rnd`; null when the system has no solution */
function solveRng(eqs: { t: number; i: number; b: number }[], rnd: () => number): number | null {
  const rows: [number, number][] = [];
  const ts = [...new Set(eqs.map(e => e.t))].sort((a, b) => a - b);
  // symbolic state: bit p = a mask over the start state's bits
  const st = [...Array(32).keys()].map(p => (1 << p) >>> 0);
  let t = 0;
  const at = new Map<number, number[]>();
  for (const want of ts) {
    if (want > 200000) return null;
    for (; t < want; t++) { const nb = (st[27] ^ st[30]) >>> 0; for (let p = 31; p > 0; p--) st[p] = st[p - 1]; st[0] = nb; }
    at.set(want, [...st]);
  }
  for (const e of eqs) rows.push([at.get(e.t)![e.i], e.b]);
  // Gaussian elimination over GF(2)
  const piv: [number, number, number][] = [];
  for (let [m, b] of rows) {
    for (const [pb, pm, pr] of piv) if ((m >>> pb) & 1) { m = (m ^ pm) >>> 0; b ^= pr; }
    if (m === 0) { if (b) return null; continue; }
    const pb = 31 - Math.clz32(m);
    for (const q of piv) if ((q[1] >>> pb) & 1) { q[1] = (q[1] ^ m) >>> 0; q[2] ^= b; }
    piv.push([pb, m, b]);
  }
  let x = rnd() >>> 0;
  // set each pivot bit so its row holds (back substitution over the reduced rows: each row's pivot appears in no other row)
  for (const [pb, m, b] of piv) {
    const rest = (m & ~(1 << pb)) >>> 0;
    let par = 0;
    for (let v = (x & rest) >>> 0; v; v &= v - 1) par ^= 1;
    x = (par ^ b) ? (x | (1 << pb)) >>> 0 : (x & ~(1 << pb)) >>> 0;
  }
  return x >>> 0;
}
/** the sites (cell, facing) the compares of scenario `s` on the party's position suggest (the cell DS:0x3C3A, x 0x3C38, y 0x3C39, the facing mask 0x3C3D:
 *  the value compared with or one either side), for compares in `segs` whose jump has a successor not in `reached`; the arrival writes these bytes, so a
 *  poke would not hold: the search goes to the site instead */
export function sitesOf(s: Scenario, segs: number[], reached: Set<number>): [number, number][] {
  const { st, recs } = trace(s);
  const cs = st.mem.cs, out = new Map<string, [number, number]>(), useful = new Map<number, boolean>();
  for (const c of recs) {
    if ((c.op !== 7 && c.op !== 5 && c.op !== 4) || !segs.includes(c.seg)) continue;
    const src = c.sa.k === 'm' ? c.sa : c.sb.k === 'm' ? c.sb : null;
    if (!src || src.w || ![0x3c3a, 0x3c38, 0x3c39, 0x3c3d].includes(src.a!)) continue;
    if (!useful.has(c.seg)) useful.set(c.seg, branchSucc(cs, s.name, c.seg).some(y => !reached.has(y)));
    if (!useful.get(c.seg)) continue;
    const other = (c.sa === src ? c.b : c.a) & 0xff;
    const add = (cell: number, f: number) => { if (cell >= 0 && cell < 256 && f >= 0) out.set(`${cell}:${f}`, [cell, f]); };
    if (src.a === 0x3c3d) { for (let f = 0; f < 4; f++) if (c.op === 4 ? (FACE[f] & other) : FACE[f] === other) add(s.cell, f); continue; }
    for (const v of [other, other + 1, other - 1]) {
      if (v < 0 || v > 255) continue;
      if (src.a === 0x3c3a) add(v, s.facing);
      else if (src.a === 0x3c38 && v < 16) add((s.cell & 0xf0) | v, s.facing);
      else if (src.a === 0x3c39 && v < 16) add((v << 4) | (s.cell & 15), s.facing);
    }
  }
  return [...out.values()];
}
/** RNG start states for scenario `s` that give its overlay rolls before the first key other values for a compare on the roll (first those whose jump
 *  has a successor not in `reached`; each earlier roll's reads kept as they were, so the times hold): poke lists ready for `search` (the scenario's pokes with the RNG words
 *  replaced) */
export function steerRng(s: Scenario, segs: number[], reached: Set<number>, rnd: () => number, cap = 8): Poke[][] {
  const { st, recs, rolls, s0 } = trace(s);
  const cs = st.mem.cs;
  // each roll's start time (steps after s0), while the state can be followed from s0 (a key's reseed ends it)
  const times: number[] = [];
  let x = s0, t = 0;
  for (const r of rolls) {
    let k = 0;
    while (x !== r.s && k < 200000) { x = rngStep(x); t++; k++; }
    if (x !== r.s) break;
    times.push(t);
  }
  const base = (s.pokes ?? []).filter(([a, , w]) => !(w <= 2 && a >= RNG && a < RNG + 4));
  const out: Poke[][] = [], seen = new Set<number>();
  const useful = new Map<number, boolean>();
  // compares whose jump has a successor not reached first, then the others (a roll already made once, now under another party state or after
  // another steered roll)
  const ranked: CmpRec[] = [];
  for (const pass of [true, false]) for (const c of recs) {
    if (c.op !== 7 && c.op !== 5) continue;
    if (!useful.has(c.seg)) useful.set(c.seg, branchSucc(cs, s.name, c.seg).some(y => !reached.has(y)));
    if (useful.get(c.seg) === pass) ranked.push(c);
  }
  for (const c of ranked) {
    if (out.length >= cap) break;
    const src = c.sa.k === 'rnd' ? c.sa : c.sb.k === 'rnd' ? c.sb : null;
    if (!src || src.i === undefined || src.i >= times.length || !segs.includes(c.seg)) continue;
    const j = src.i, other = (c.sa === src ? c.b : c.a) & 0xff, roll = rolls[j], nn = roll.n || 2;
    // the reads of the earlier rolls stay as they were (the same tries, so the same times)
    const eqs: { t: number; i: number; b: number }[] = [];
    let xx = s0, tt = 0;
    for (let q = 0; q < j; q++) {
      for (; tt < times[q]; tt++) xx = rngStep(xx);
      for (const [rt, v] of readsOf(xx, tt, rolls[q].n, rolls[q].retry)) for (let i = 0; i < bitLen(rolls[q].n); i++) eqs.push({ t: rt, i, b: (v >> i) & 1 });
    }
    for (const want of [other, other + 1, other - 1]) {
      if (want < 1 || want > nn || want === roll.r || out.length >= cap) continue;
      const e2 = [...eqs];
      for (let i = 0; i < bitLen(nn); i++) e2.push({ t: times[j] + bitLen(nn), i, b: ((want - 1) >> i) & 1 });
      const sol = solveRng(e2, rnd);
      if (sol === null || seen.has(sol)) continue;
      seen.add(sol);
      out.push([...base, [RNG, sol & 0xffff, 2], [RNG + 2, sol >>> 16, 2]]);
    }
  }
  return out;
}

/** the compare log (tests): operands' sources (a DS address read, an immediate, the RNG) and values */
interface Src { k: 'm' | 'i' | 'x' | 'rnd'; a?: number; w?: boolean; v?: number; /** rnd: the roll's index in TraceCpu.rolls */ i?: number }
/** an overlay `random` call: AL (n), the RNG state and DS:0x3BD3 (the retry count) at its entry, AL on return */
interface Roll { n: number; s: number; retry: number; r: number }
interface CmpRec { op: number; w: boolean; a: number; b: number; sa: Src; sb: Src; /** the segment it ran in (set at the segment's count) */ seg: number }
const NONE: Src = { k: 'x' };
/** the generated code's CPU with a log of its compares and tests (the operand sources by the order the generated code evaluates them) */
class TraceCpu extends Cpu {
  static log: CmpRec[] | null = null;
  static rolls: Roll[] | null = null;
  private st: Src[] = [];
  private t16: (Src | null)[] = [null, null, null, null, null, null, null, null];
  private t8: (Src | null)[] = [null, null, null, null, null, null, null, null];
  override ib(a: number) { const v = super.ib(a); this.st.push({ k: 'i', v }); return v; }
  override iw(a: number) { const v = super.iw(a); this.st.push({ k: 'i', v }); return v; }
  override ix(a: number) { const v = super.ix(a); this.st.push({ k: 'i', v }); return v; }
  override g16(r: number) { this.st.push(this.t16[r] ?? NONE); return super.g16(r); }
  override g8(r: number) { this.st.push(this.t8[r] ?? NONE); return super.g8(r); }
  private take(): Src { const s = this.st.length ? this.st[this.st.length - 1] : NONE; this.st.length = 0; return s.k === 'i' ? NONE : s; }
  override p16(r: number, v: number) { const s = this.take(); this.t16[r] = s.k === 'x' ? null : s; if (r < 4) { this.t8[r] = null; this.t8[r + 4] = null; } super.p16(r, v); }
  override p8(r: number, v: number) { const s = this.take(); this.t8[r] = s.k === 'x' ? null : s; this.t16[r & 3] = null; super.p8(r, v); }
  /** an address operand: the displacement / direct address immediate just read is not an operand */
  private addr(a: number) { const t = this.st[this.st.length - 1]; if (t && t.k === 'i' && t.v === (a & 0xffff)) this.st.pop(); }
  override ea(rm: number, d: number) { const t = this.st[this.st.length - 1]; if (t && t.k === 'i' && t.v === d) this.st.pop(); return super.ea(rm, d); }
  override m8(a: number) { this.addr(a); const v = super.m8(a); this.st.push((a & 0xffff) < 0xf000 ? { k: 'm', a: a & 0xffff, w: false } : NONE); return v; }
  override m16(a: number) { this.addr(a); const n = this.st.length; const v = super.m16(a); this.st.length = n; this.st.push((a & 0xffff) < 0xf000 ? { k: 'm', a: a & 0xffff, w: true } : NONE); return v; }
  override pop() { const n = this.st.length; const v = super.pop(); this.st.length = n; return v; }
  override w8(a: number, v: number) { this.st.length = 0; super.w8(a, v); }
  override w16(a: number, v: number) { this.st.length = 0; super.w16(a, v); }
  private rec(op: number, a: number, b: number, w: boolean) {
    const sb = this.st.pop() ?? NONE, sa = this.st.pop() ?? NONE;
    if ([1, 4, 5, 7].includes(op) && (sa.k === 'm' || sb.k === 'm' || sa.k === 'rnd' || sb.k === 'rnd')) TraceCpu.log?.push({ op, w, a, b, sa, sb, seg: -1 });
    // the result keeps its source through an `and` / `or` with an immediate or with itself (`or al, al`; a masked byte compared later)
    this.st.push((op === 4 || op === 1) && (sb.k === 'i' || sb === sa) ? sa : NONE);
  }
  override a8(op: number, a: number, b: number) { this.rec(op, a, b, false); return super.a8(op, a, b); }
  override a16(op: number, a: number, b: number) { this.rec(op, a, b, true); return super.a16(op, a, b); }
  override n(at: number, k: number) { const l = TraceCpu.log; if (l) for (let i = l.length - 1; i >= 0 && l[i].seg < 0; i--) l[i].seg = at; super.n(at, k); }
  override cc(c: number) { this.st.length = 0; return super.cc(c); }
  override x(a: number) {
    this.st.length = 0;
    const m = this.h.m, rl = TraceCpu.rolls, roll = a === EXT.random && rl ? { n: this.R[0] & 255, s: rngOf(m), retry: m.r8(0x3bd3), r: 0 } : null;
    super.x(a);
    if (a === EXT.random) { this.t8[0] = { k: 'rnd', ...(roll ? { i: rl!.length } : {}) }; this.t16[0] = null; }
    if (roll) { roll.r = this.R[0] & 255; rl!.push(roll); }
  }
}
/** the pokes the compares of scenario `s` suggest: each DS operand set to the other operand's value or one either side (a compare), or with the tested
 *  bits set / clear (a test); gate word data is never touched, and nothing about the values is kept beyond the run */
/** the successors of the conditional jump that ends segment `seg` of overlay `name` (decoded at test time from the loaded overlay; none when the segment
 *  ends otherwise) */
function branchSucc(cs: Uint8Array, name: string, seg: number): number[] {
  let a = seg;
  for (let k = 0; k < 64; k++) {
    let i;
    try { i = decode(x => { guardCs(name, x & 0xffff); return cs[x & 0xffff]; }, a); } catch { return []; }
    const nx = (a + i.len) & 0xffff;
    if (i.op === 'jcc' || i.op === 'loop' || i.op === 'loope' || i.op === 'loopne') return [i.target!, nx];
    if (['jmp', 'call', 'ret', 'calli', 'jmpi', 'retf', 'iret'].includes(i.op)) return [];
    a = nx;
  }
  return [];
}
/** the pokes the compares of scenario `s` suggest (only compares in `segs` whose conditional jump has a successor not in `reached`): each DS operand set
 *  to the other operand's value or one either side (a compare), or with the tested bits set / clear (a test); gate word data is never touched, and nothing
 *  about the values is kept beyond the run */
/** scenario `s` replayed on the TypeScript path up to command `upto` (all by default), as `parity` runs it, with the compare log and the overlay's rolls;
 *  `s0` = the RNG state once the party state is in (where the RNG pokes go); `hits` = the segments reached */
function trace(s: Scenario, upto = s.cmds.length) {
  const recs: CmpRec[] = [], rolls: Roll[] = [], hits = new Map<number, number>();
  const o = { screen: screenOf(s.name) }, prep = cellPrep(s.cell, s.prep, s.pokes);
  const st = Mm1Engine.newGame(W(), s.seed, o);
  let s0 = 0;
  if (s.pre === 0) { prep(st); s0 = rngOf(st.mem); }
  ovrDbg.cpu = TraceCpu; TraceCpu.log = recs; TraceCpu.rolls = rolls; ovrDbg.hits = hits;
  try {
    for (const [i, c] of s.cmds.slice(0, upto).entries()) {
      if (c.kind === 'goto' && i >= s.pre) { const x = (c.y << 4) | c.x; st.mem.w8(0x3dfa + x, st.mem.r8(0x3dfa + x) | 0x80); }
      // rolls before the party state is in are not steerable (the state is poked after them)
      if (i === s.pre) { rolls.length = 0; s0 = rngOf(st.mem); }
      Mm1Engine.step(st, [c]);
      if (i + 1 === s.pre) prep(st);
    }
  } finally { ovrDbg.cpu = undefined; TraceCpu.log = null; TraceCpu.rolls = null; ovrDbg.hits = undefined; }
  return { st, recs, rolls, s0, hits: new Set(hits.keys()) };
}
export function pokesOf(s: Scenario, segs?: number[], reached?: Set<number>, o: { party?: boolean } = {}): { first: Poke[]; rest: Poke[] } {
  const { st, recs } = trace(s);
  const word = WORD_DS.filter(([n]) => n === s.name);
  const ok = (a: number) => a < 0xf000 && !word.some(([, b, n]) => a + 1 >= b && a < b + n);
  const out = new Map<string, Poke>();
  // compares whose jump has a successor not reached yet first, the rest after them
  const first = new Map<string, Poke>();
  let pri = false;
  // o.party: a compared byte / word inside a member's record becomes the same field of every member (width 3 / 4), the only pokes made
  const recs0 = o.party ? members(st) : [];
  const add = (a: number, v: number, w: boolean) => {
    if (!ok(a)) return;
    const mask = w ? 0xffff : 0xff;
    let p: Poke = [a, v & mask, w ? 2 : 1];
    if (o.party) { const base = recs0.find(b => a >= b && a < b + 0x7f); if (base === undefined) return; p = [a - base, v & mask, w ? 4 : 3]; }
    (pri ? first : out).set(p.join(':'), p);
  };
  const cs = st.mem.cs, useful = new Map<number, boolean>();
  // straight-line compares before those a loop repeats (fewer records at a segment first)
  const per = new Map<number, number>();
  for (const r of recs) per.set(r.seg, (per.get(r.seg) ?? 0) + 1);
  recs.sort((x, y) => per.get(x.seg)! - per.get(y.seg)!);
  for (const r of recs) {
    if (segs && !segs.includes(r.seg)) continue;
    if (reached && !useful.has(r.seg)) useful.set(r.seg, branchSucc(cs, s.name, r.seg).some(x => !reached.has(x)));
    pri = !!useful.get(r.seg);
    const mask = r.w ? 0xffff : 0xff;
    for (const [src, cur, other] of [[r.sa, r.a, r.b], [r.sb, r.b, r.a]] as [Src, number, number][]) {
      if (src.k !== 'm') continue;
      const w = !!src.w;
      if (r.op === 7 || r.op === 5) { for (const v of [other, other + 1, other - 1]) if ((v & mask) !== cur) add(src.a!, v, w); }
      else if (r.sa === r.sb || (r.sa.k === 'm' && r.sb.k === 'm' && r.sa.a === r.sb.a)) { for (const v of [0, 1, r.w ? 0x8000 : 0x80, mask]) if (v !== cur) add(src.a!, v, w); }
      else { add(src.a!, cur | other, w); add(src.a!, cur & ~other, w); }
    }
  }
  for (const k of first.keys()) out.delete(k);
  return { first: [...first.values()], rest: [...out.values()] };
}

const BOUND = (e: Mm1Event) => e.what === 'encounter' || e.what === 'battle' || (e.what === 'prompt' && (e.kind === 'greeting' || e.kind === 'battle'));
/** the scenario on both paths, compared after every command as ml-parity.ts `play` does (events, memory, video, frames, view, key wait, roster, the clock
 *  offset, sounds); party state `prep` goes in once the start's keys are in. Bound: a fight a handler starts is compared up to its start (the battle driver
 *  is graded by its own tests, battle-driver.test / port-parity.test). Throws on the first difference. */
export function parity(s: Scenario) {
  const o = { screen: screenOf(s.name) }, prep = cellPrep(s.cell, s.prep, s.pokes);
  const a = Mm1Engine.newGame(W(), s.seed, o), b = withImage(() => Mm1Engine.newGame(W(), s.seed, o));
  const tag = `${s.name} cell ${s.cell} facing ${s.facing} seed ${s.seed} prep ${s.prep}`;
  if (s.pre === 0) { prep(a); prep(b); }
  // a fight on the start square (a handler's, at the arrival): compared once the start's keys are in, as below
  const fight = s.pre > 0 && [a, b].some(st => st.mode === 'battle' || st.mode === 'greeting');
  if (!fight) deepStrictEqual(digest(a), digest(b), tag);
  let d0 = clock(a) - clock(b), lax = fight;
  for (const [i, c] of s.cmds.entries()) {
    // the start's keys after a fight on the start square (the battle driver is graded by its own tests, its clock within a bound): compared once they are in
    if (lax && i < s.pre) {
      Mm1Engine.step(a, [c]); withImage(() => Mm1Engine.step(b, [c]));
      if (i + 1 === s.pre) { deepStrictEqual(digest(a), digest(b), `${tag} start`); prep(a); prep(b); d0 = clock(a) - clock(b); }
      continue;
    }
    if (c.kind === 'goto' && i >= s.pre) { const x = (c.y << 4) | c.x; for (const st of [a, b]) st.mem.w8(0x3dfa + x, st.mem.r8(0x3dfa + x) | 0x80); }
    const ea = Mm1Engine.step(a, [c]), eb = withImage(() => Mm1Engine.step(b, [c]));
    const ka = ea.findIndex(BOUND), kb = eb.findIndex(BOUND);
    if ((ka >= 0 || kb >= 0) && i < s.pre) {
      const k = Math.min(...[ka, kb].filter(x => x >= 0));
      strictEqual(JSON.stringify(ea.slice(0, k)), JSON.stringify(eb.slice(0, k)), `${tag} events at ${i}`);
      lax = true;
      if (i + 1 === s.pre) { deepStrictEqual(digest(a), digest(b), `${tag} start`); prep(a); prep(b); d0 = clock(a) - clock(b); }
      continue;
    }
    if (ka >= 0 || kb >= 0) {
      const k = Math.min(...[ka, kb].filter(x => x >= 0));
      strictEqual(JSON.stringify(ea.slice(0, k)), JSON.stringify(eb.slice(0, k)), `${tag} events at ${i}`);
      return { a, b, bound: true };
    }
    strictEqual(JSON.stringify(ea), JSON.stringify(eb), `${tag} events at ${i}`);
    deepStrictEqual(digest(a), digest(b), `${tag} state at ${i}`);
    ok(Math.abs(clock(a) - clock(b) - d0) < 1, `${tag} clock offset at ${i}`);
    strictEqual(JSON.stringify(a.clips?.plays ?? []), JSON.stringify(b.clips?.plays ?? []), `${tag} sounds at ${i}`);
    if (i + 1 === s.pre) { prep(a); prep(b); }
  }
  return { a, b, bound: false };
}
/** a scenario with the generated handlers off on the TypeScript path too (a null control: both run the image) */
export function bothImage<T>(f: () => T): T { ovrSwitch.off = true; try { return f(); } finally { ovrSwitch.off = false; } }
export { withImage };
