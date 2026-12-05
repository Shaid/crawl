/**
 * The typed-word, letter, combination and DEMON gates (docs/mm1-on-mm2/design.md 2.5; MM1 game-rules table 15.1). The translator never lifts them: a
 * gate handler is graded `gate` by its address before any decode, and every fetch / memory access of the lifter is checked against the word ranges
 * **before** the byte is read, so no byte of a word, letter pair or combination is ever read, stored or compared by this project's code.
 * The integers are the same code constants `tools/mm1/__tests__/vector-scrub.test.ts` holds (a test checks they agree); the words themselves are not here.
 */

/** gate handlers by overlay: the entry addresses of game-rules 15.1 (typed words, the letter pair, the combination) */
export const GATE_HANDLERS: Record<string, number[]> = {
  AREAE3: [0xf56f], AREAB4: [0xf6a3], RWL1: [0xf4ed], CAVE7: [0xf4dd, 0xf6f4], AREAB2: [0xf4e0], AREAD4: [0xf698], CAVE8: [0xf4e3],
};
/** DEMON.OVR has no dispatcher table (its typed-word gate is the whole overlay): never decoded */
export const GATE_OVERLAYS = ['DEMON'];

/** [overlay, DS start, length]: the stored word data the gates compare with (never read) */
export const WORD_DS: [string, number, number][] = [
  ['RWL1', 0xcb1d, 10], ['AREAB2', 0xc9e7, 4], ['AREAD4', 0xc983, 22], ['CAVE7', 0xcbbc, 9], ['CAVE7', 0xcbc2, 2], ['CAVE8', 0xcb10, 9],
  ['DEMON', 0xca52, 16], ['AREAE3', 0xca7d, 0x31], ['AREAB4', 0xc993, 0x26], ['AREAE3', 0xcaae, 14], ['AREAB4', 0xcabd, 10],
];
/** [overlay, CS start, length]: immediates in gate code that hold letters (never fetched) */
export const WORD_CS: [string, number, number][] = [['CAVE7', 0xf70c, 1], ['CAVE7', 0xf713, 1]];

export class GateTouch extends Error { constructor(where: string) { super(`gate data: ${where}`); } }

export const isGateHandler = (ovr: string, addr: number) => (GATE_HANDLERS[ovr] ?? []).includes(addr);
/** throws `GateTouch` when DS address `a` is gate word data of overlay `ovr` (call before reading it) */
export function guardDs(ovr: string, a: number): void {
  for (const [o, s, n] of WORD_DS) if (o === ovr && a >= s && a < s + n) throw new GateTouch(`${ovr} DS:${a.toString(16)}`);
}
/** throws `GateTouch` when code byte CS:`a` is a gate immediate of overlay `ovr` (call before fetching it) */
export function guardCs(ovr: string, a: number): void {
  for (const [o, s, n] of WORD_CS) if (o === ovr && a >= s && a < s + n) throw new GateTouch(`${ovr} CS:${a.toString(16)}`);
}
