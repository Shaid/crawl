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
const cellPrep = (cell: number, k: number, pokes?: Poke[]) => (st: Mm1State) => {
  if (k >= PREPS.length) return;
  st.mem.w8(0x3dfa + cell, st.mem.r8(0x3dfa + cell) | 0x80); PREPS[k](st);
  for (const [a, v, w] of pokes ?? []) { if (w === 2) st.mem.w16(a, v); else st.mem.w8(a, v); }
};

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
    if (i.op === 'cmp' && i.dst?.k === 'r' && i.dst.r === 0 && !i.dst.w && i.src?.k === 'i') out.add(i.src.v);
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
 *  rounds, each on the runs the previous one took down a new path), (d) other poll counts at the keys (the RNG reseeded at a key). */
export function explore(name: string, o: { seeds?: number[]; depth?: number; max?: number; widen?: boolean } = {}): Scenario[] {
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
  const search = (cell: number, f: number, seed: number, pk: number, x: { pokes?: Poke[]; pv?: number; local?: boolean; depth?: number; keep?: (s: Scenario) => void } = {}) => {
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
    visit([...s0.prefix, goto], stepFrom(s0.bytes, goto), s0.hits);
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
  return out;
}

/** a memory poke the search applies with the party state: [DS address, value, width 1 / 2] */
export type Poke = [number, number, number];

/** the compare log (tests): operands' sources (a DS address read, an immediate, the RNG) and values */
interface Src { k: 'm' | 'i' | 'x' | 'rnd'; a?: number; w?: boolean; v?: number }
interface CmpRec { op: number; w: boolean; a: number; b: number; sa: Src; sb: Src; /** the segment it ran in (set at the segment's count) */ seg: number }
const NONE: Src = { k: 'x' };
/** the generated code's CPU with a log of its compares and tests (the operand sources by the order the generated code evaluates them) */
class TraceCpu extends Cpu {
  static log: CmpRec[] | null = null;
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
  override x(a: number) { this.st.length = 0; super.x(a); if (a === EXT.random) { this.t8[0] = { k: 'rnd' }; this.t16[0] = null; } }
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
export function pokesOf(s: Scenario, segs?: number[], reached?: Set<number>): { first: Poke[]; rest: Poke[] } {
  const recs: CmpRec[] = [];
  const o = { screen: screenOf(s.name) }, prep = cellPrep(s.cell, s.prep, s.pokes);
  const st = Mm1Engine.newGame(W(), s.seed, o);
  if (s.pre === 0) prep(st);
  ovrDbg.cpu = TraceCpu; TraceCpu.log = recs;
  try {
    for (const [i, c] of s.cmds.entries()) {
      if (c.kind === 'goto' && i >= s.pre) { const x = (c.y << 4) | c.x; st.mem.w8(0x3dfa + x, st.mem.r8(0x3dfa + x) | 0x80); }
      Mm1Engine.step(st, [c]);
      if (i + 1 === s.pre) prep(st);
    }
  } finally { ovrDbg.cpu = undefined; TraceCpu.log = null; }
  const word = WORD_DS.filter(([n]) => n === s.name);
  const ok = (a: number) => a < 0xf000 && !word.some(([, b, n]) => a + 1 >= b && a < b + n);
  const out = new Map<string, Poke>();
  // compares whose jump has a successor not reached yet first, the rest after them
  const first = new Map<string, Poke>();
  let pri = false;
  const add = (a: number, v: number, w: boolean) => { if (!ok(a)) return; const mask = w ? 0xffff : 0xff; const p: Poke = [a, v & mask, w ? 2 : 1]; (pri ? first : out).set(p.join(':'), p); };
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
