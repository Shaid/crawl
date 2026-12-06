/**
 * MM1 on the MM2 engine, round R3 (`m1m2-gates-by-ref`, docs/mm1-on-mm2/design.md 2.5): the typed-word, letter and combination gates run **by
 * reference**. At run time the extension call XGATE hands the player's keys, one by one as the original asks for them, to the original handler on the
 * user's own overlay bytes (MM1 x86 interpreter, tools/mm1/x86.ts), and reads back one bit: did the run reach the handler's match address.
 *
 * What this file holds: handler addresses and match-path addresses (code constants, the same `forbid` integers as tools/mm1/rules_oracle/units_gates.py).
 * Never a word, a letter, a digit of a combination, its length, encoding or a transform of it: the run compares the keys with the user's file inside
 * the interpreter; this code never reads the word ranges (gates.ts), never prints a text of the run, and keeps only the match bit and the overlay scratch
 * the run wrote (CAVE7's letters typed at other squares are the game's own state, kept as the game keeps them, in the extension state at run time).
 *
 * The match address is the **completion** address of each `forbid` pair (the second: the whole word / combination matched); the first of each pair (one
 * character matched) is a forbidden address for tests (`GATE_FORBID`): tests run wrong paths with made-up keys and fail when a run reaches any of them.
 */
import { X86, SENT } from '../mm1/x86.ts';
import { imageFetch, OVR_CODE, OVR_DATA, DISPATCH } from '../mm1/ovr.ts';
import { Mm1Mem, setFacing, MAZE0 } from '../mm1/remake/image.ts';
import type { Mm1Data } from './world.ts';
import { H, UI_HELPERS, SERVICE_OF } from './translate/lift.ts';

/** per overlay: the match (completion) addresses of its gates */
export const GATE_MATCH: Record<string, number[]> = {
  AREAE3: [0xf5d9], AREAB4: [0xf747], RWL1: [0xf582], CAVE7: [0xf5cc, 0xf716], AREAB2: [0xf551], AREAD4: [0xf72c], CAVE8: [0xf53f],
};
/** per overlay: every match-path address (units_gates.py `forbid`); a test run reaching one fails */
export const GATE_FORBID: Record<string, number[]> = {
  AREAE3: [0xf5d3, 0xf5d9], AREAB4: [0xf73b, 0xf747], RWL1: [0xf555, 0xf582], CAVE7: [0xf5c8, 0xf5cc, 0xf716], AREAB2: [0xf54a, 0xf551],
  AREAD4: [0xf725, 0xf72c], CAVE8: [0xf527, 0xf53f],
};

export interface GateRun {
  /** the screen, the square and the facing (0..3) the party stands on */
  screen: number; cell: number; facing: number;
  /** the overlay scratch (DS:0xC940.., data + bss) the run starts from; the run's writes come back in `od` */
  od: Uint8Array;
  /** party: count and each member's 128-byte MM1 record (the bridge fills it) */
  nparty: number; record(k: number): Uint8Array;
  /** a key (may throw: the engine replays the call with one more answer) */
  key(): number;
  /** MM1 `random(n)`: 1..n */
  rand(n: number): number;
  /** test mode: these addresses stop the run too (reported in `hit`) */
  forbid?: number[];
  /** R8 (`m1m2-gate-exit`), remake only: when the original asks for another key after it was given Esc, the run ends there as "no match" (the
   *  player walks away). A gate that ends on Esc by itself is unchanged (it never asks again). Off = the original's own behaviour (tests, R3). */
  escExit?: boolean;
}
export interface GateResult { match: boolean; od: Uint8Array; end: 'match' | 'end' | 'stop' | 'forbid' | 'steps' | 'esc'; hit?: number }

/** the key that, given once, lets the next key request end the run (R8) */
export const GATE_ESC = 0x1b;
const ESC_EXIT = 'gate esc exit';

/** run the gate cell's handler from the overlay's dispatcher with the player's keys; the result is the match bit (and the scratch) */
export function runGate(d: Mm1Data, g: GateRun): GateResult {
  const scr = d.screens[g.screen], o = scr.ovr, name = o.name.replace('.OVR', '');
  const m = new Mm1Mem(d.mem.ds.slice(), d.mem.cs.slice());
  m.w16(0x138, (g.screen << 9) & 0xffff);
  for (let i = 0; i < 256; i++) { m.w8(MAZE0 + i, scr.page0[i]); m.w8(MAZE0 + 256 + i, scr.page1[i]); }
  m.cs.set(o.code, OVR_CODE);
  m.ds.set(g.od.subarray(0, o.data.length + o.bss), OVR_DATA);
  m.w16(0x132, OVR_DATA); m.w16(0x134, DISPATCH);
  m.w8(0x3bc0, g.nparty);
  for (let k = 0; k < 6; k++) { m.w16(0x3ca8 + 2 * k, 0x45fc + 0x80 * k); m.ds.set(k < g.nparty ? g.record(k).subarray(0, 0x80) : new Uint8Array(0x80), 0x45fc + 0x80 * k); }
  m.w8(0x3c38, g.cell & 15); m.w8(0x3c39, g.cell >> 4); m.w8(0x3c3a, g.cell);
  setFacing(m, g.facing);
  const stubs = new Map<number, { name: string; fn?: (x: X86) => void }>();
  // screen, text and sound layers: nothing is drawn or read back (the run's texts are not shown: open item `m1m2-gate-text`)
  for (const a of UI_HELPERS) stubs.set(a, { name: 'ui' });
  for (const a of [H.noises, H.dosound, H.stanp, H.stanp2, H.ph2, H.ptext, H.ph2one, H.erase]) stubs.set(a, { name: 'quiet' });
  let escGiven = false;
  stubs.set(H.wait_, { name: 'key', fn: x => {
    if (g.escExit && escGiven) throw new Error(ESC_EXIT);
    const k = g.key() & 0xff;
    escGiven = k === GATE_ESC;
    x.ax = (x.ax & 0xff00) | k;
  } });
  stubs.set(H.random, { name: 'random', fn: x => { x.ax = (x.ax & 0xff00) | (g.rand(Math.max(1, x.ax & 0xff)) & 0xff); } });
  const match = new Set(GATE_MATCH[name] ?? []), forbid = new Set(g.forbid ?? []);
  const terms = [H.encountr, H.encounter, H.loadnext, H.draw, H.wait1, H.inwait, H.statue, H.getinfo, ...Object.keys(SERVICE_OF).map(Number)];
  const x = new X86({ mem: m, fetch: imageFetch(a => m.cs[a & 0xffff]), stubs, stops: [...match, ...forbid, ...terms] });
  try { x.run(DISPATCH, 2_000_000); }
  catch (e) {
    if ((e as Error).message === 'step limit') return { match: false, od: g.od.slice(), end: 'steps' };
    // R8: Esc then another key request = the player left; the scratch the run wrote so far is kept (the game's own state, as at any key wait)
    if ((e as Error).message === ESC_EXIT) return { match: false, od: m.ds.slice(OVR_DATA, OVR_DATA + o.data.length + o.bss), end: 'esc' };
    throw e;
  }
  const od = m.ds.slice(OVR_DATA, OVR_DATA + o.data.length + o.bss);
  const at = x.stop;
  if (forbid.has(at)) return { match: false, od, end: 'forbid', hit: at };
  if (match.has(at)) return { match: true, od, end: 'match' };
  if (at === -1 || x.ip === SENT) return { match: false, od, end: 'end' };
  return { match: false, od, end: 'stop' };
}
