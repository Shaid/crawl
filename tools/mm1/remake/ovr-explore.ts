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
import { expect } from 'vitest';
import { W, K, withImage, digest, clock } from './ml-parity';
import { ovrDbg, ovrSwitch, loadedOverlay, isOverlayWait, decision, type OvrModule } from './ovr-rt';
import { OVR } from './handlers/index';
import { tableLayout, OVR_CODE, OVR_DATA, type Ovr } from '../ovr';
import { decode } from '../../mm1-on-mm2/translate/x86-decode';
import { GATE_HANDLERS, guardCs } from '../../mm1-on-mm2/translate/gates';

export interface Cell { cell: number; mask: number }
export interface Scenario { name: string; seed: number; cell: number; facing: number; prep: number; pre: number; cmds: Mm1Cmd[]; hits: number[] }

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
const cellPrep = (cell: number, k: number) => (st: Mm1State) => { if (k >= PREPS.length) return; st.mem.w8(0x3dfa + cell, st.mem.r8(0x3dfa + cell) | 0x80); PREPS[k](st); };

/** the keys the code after a key wait compares AL with (`cmp al, imm8`; scanned forward along the straight line and taken branches, bounded) */
export function keysAt(st: Mm1State, at: number): number[] {
  const cs = st.mem.cs, out = new Set<number>([0x1b, 0x0d, 0x5a]);
  const name = loadedOverlay(st.mem), gate = GATE_HANDLERS[name] ?? [];
  const seen = new Set<number>(), q = [at];
  while (q.length && seen.size < 60) {
    const a = q.pop()!;
    if (seen.has(a) || a < OVR_CODE || gate.includes(a)) continue;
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
    for (const k of [0x1b, 0x4e, 0x0d, 0x1b, 0x59, 0x31, 0x1b, 0x0d]) {
      if (st.mode === 'explore') break;
      if (st.mode !== 'event') return null;
      const c = K(k, 2); prefix.push(c); Mm1Engine.step(st, [c]);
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

/** coverage-guided scripts for every cell of overlay `name`: per cell and facing, seeds and party states are tried in turn until the handler's segments
 *  are all reached */
export function explore(name: string, o: { seeds?: number[]; depth?: number; max?: number } = {}): Scenario[] {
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
  for (const { cell, mask } of [...cells, ...misses]) {
    for (let f = 0; f < 4; f++) {
      if (!(mask & FACE[f])) continue;
      const t = targetOf(st0, cell, f);
      const want = t === null || t === 'nomask' ? [] : nodes.get(t) ?? [];
      for (const seed of seeds) for (let pk = 0; pk <= PREPS.length; pk++) {
        if ((seed !== seeds[0] || pk > 0) && want.every(n => all.has(n))) continue;
        const prep = cellPrep(cell, pk);
        // the start (with the keys the start square asks for), then prep while exploring: both paths take it there (an image event replays from its snapshot);
        // the last party state is a tour: every other cell of the table visited first (flags one handler leaves for another)
        const b = base(seed);
        if (!b) continue;
        const sp = Mm1Engine.restore(W(), b.bytes); prep(sp);
        let s0 = { bytes: Mm1Engine.save(sp), prefix: b.prefix, hits: b.hits };
        if (pk === PREPS.length) {
          // one tour of every cell per seed (from the plain start), shared by the cells
          if (!tours.has(seed)) tours.set(seed, tour(name, seed, b.bytes, cells));
          const t = tours.get(seed)!;
          s0 = { bytes: t.bytes, prefix: [...b.prefix, ...t.cmds], hits: new Set([...b.hits, ...t.hits]) };
        }
        const q: { bytes: Uint8Array; cmds: Mm1Cmd[]; hits: Set<number>; again?: boolean }[] = [];
        const visit = (cmds: Mm1Cmd[], step: { hits: Set<number>; st: Mm1State }, path: Set<number>) => {
          const h = new Set([...path, ...step.hits]);
          const fresh = [...step.hits].filter(x => !all.has(x));
          if (fresh.length) { for (const x of fresh) all.add(x); out.push({ name, seed, cell, facing: f, prep: pk, pre: b.prefix.length, cmds, hits: [...h] }); }
          if (cmds.length > depth + s0!.prefix.length) return;
          if (!fresh.length && cmds.length > s0!.prefix.length + 1) return;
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
            const c = K(k, (n.cmds.length * 3 + k + seed) % 7);
            visit([...n.cmds, c], stepFrom(n.bytes, c), n.hits);
          }
        }
      }
    }
  }
  return out;
}

const BOUND = (e: Mm1Event) => e.what === 'encounter' || e.what === 'battle' || (e.what === 'prompt' && (e.kind === 'greeting' || e.kind === 'battle'));
/** the scenario on both paths, compared after every command as ml-parity.ts `play` does (events, memory, video, frames, view, key wait, roster, the clock
 *  offset, sounds); party state `prep` goes in once the start's keys are in. Bound: a fight a handler starts is compared up to its start (the battle driver
 *  is graded by its own tests, battle-driver.test / port-parity.test). Throws on the first difference. */
export function parity(s: Scenario) {
  const o = { screen: screenOf(s.name) }, prep = cellPrep(s.cell, s.prep);
  const a = Mm1Engine.newGame(W(), s.seed, o), b = withImage(() => Mm1Engine.newGame(W(), s.seed, o));
  const tag = `${s.name} cell ${s.cell} facing ${s.facing} seed ${s.seed} prep ${s.prep}`;
  if (s.pre === 0) { prep(a); prep(b); }
  expect(digest(a), tag).toEqual(digest(b));
  const d0 = clock(a) - clock(b);
  for (const [i, c] of s.cmds.entries()) {
    if (c.kind === 'goto' && i >= s.pre) { const x = (c.y << 4) | c.x; for (const st of [a, b]) st.mem.w8(0x3dfa + x, st.mem.r8(0x3dfa + x) | 0x80); }
    const ea = Mm1Engine.step(a, [c]), eb = withImage(() => Mm1Engine.step(b, [c]));
    const ka = ea.findIndex(BOUND), kb = eb.findIndex(BOUND);
    if (ka >= 0 || kb >= 0) {
      const k = Math.min(...[ka, kb].filter(x => x >= 0));
      expect(JSON.stringify(ea.slice(0, k)), `${tag} events at ${i}`).toBe(JSON.stringify(eb.slice(0, k)));
      return { a, b, bound: true };
    }
    expect(JSON.stringify(ea), `${tag} events at ${i}`).toBe(JSON.stringify(eb));
    expect(digest(a), `${tag} state at ${i}`).toEqual(digest(b));
    expect(Math.abs(clock(a) - clock(b) - d0), `${tag} clock offset at ${i}`).toBeLessThan(1);
    expect(JSON.stringify(a.clips?.plays ?? []), `${tag} sounds at ${i}`).toBe(JSON.stringify(b.clips?.plays ?? []));
    if (i + 1 === s.pre) { prep(a); prep(b); }
  }
  return { a, b, bound: false };
}
/** a scenario with the generated handlers off on the TypeScript path too (a null control: both run the image) */
export function bothImage<T>(f: () => T): T { ovrSwitch.off = true; try { return f(); } finally { ovrSwitch.off = false; } }
export { withImage };
