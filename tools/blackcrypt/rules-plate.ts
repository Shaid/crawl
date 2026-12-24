/**
 * Black Crypt (Amiga): the TYPED-ANSWER PLATE `+0x15F4C` (viewport hotspot 0x6F, object type 0x21 on the party square). HARNESS (rules_oracle/make_vectors_plate.py: the whole routine in musashi with
 * a scripted event queue, made-up questions, answers and keys; every changed A4 byte and the order of its calls are compared, test `rules-plate.test.ts`). game-rules 38.
 *
 *  - byte +7 = 0: solved, the click does nothing. Else byte +7 - 1 picks the answers and word +0xE - 1 the text (table A4-0x7B90).
 *  - word +0xE - 1 == 0x2D: a question out of the manual. r = rand16(17), byte +7 = r + 5, text 0x31 + r. This kind cannot be left: only Return with something typed, or A4+0x1E9E.
 *  - the text, an input box, then an event loop in which the world goes on (event 1 = the tick +0x8B2). Letters, digits and space, at most 18; Backspace; Return; and for the
 *    first kind Esc or a click (the click only while the party is not held) leave.
 *  - the line is compared, exactly, with one string of each of two tables. Equal to either: TriggerActionsAt(party square, 0x21), byte +7 = 0 and a message. Else: a message, sfx 0xA, effect 6,
 *    party damage 16 w + 2 + rand16(20) with w = word +2, the count of wrong answers so far, which then goes up by one.
 *
 * The answers are the user's own data. They are compared in memory inside `plateMatcher` and never leave it: not in an event, the view, a save, a log, a test or a document.
 */
import type { A4Mem } from './rules-spell';
import type { BcRng } from './rules';
import { OBJ, lookupType } from './rules-spell9';

export const MANUAL = 0x2d;
export const PLATE_MAX = 0x12;
const TXT = (t: number) => -0x7b90 + 6 * t;

/** a plate's dialog: the object, the text (table index, line count, S_1 offset), whether it can be left, and the player's line */
export interface Plate { obj: number; index: number; count: number; off: number; leave: boolean; typed: string }
export interface PlateHooks {
  trigger?: (x: number, y: number, type: number) => void;
  ui?: (off: number, args: number[]) => void;
  /** is the line one of the two answers number `n` (byte +7 - 1)? */
  match?: (n: number, typed: string) => boolean;
  /** the party damage loop +0x4600 (base, n, kind) */
  damage?: (base: number, n: number, kind: number) => void;
}

/** the click up to the event loop; null = no plate here, or a solved one */
export function plateOpen(a: A4Mem, rng: BcRng, h: PlateHooks = {}): Plate | null {
  const obj = lookupType(a, a.w(0x1742), a.w(0x1740), 0x21);
  if (obj === 0 || a.b(OBJ(obj) + 7) === 0) return null;
  let t = (a.w(OBJ(obj) + 0xe) - 1) & 0xffff;
  const leave = t !== MANUAL;
  if (!leave) { const r = rng.rand16(0x11); a.setB(OBJ(obj) + 7, r + 5); t = r + 0x31; }
  const count = a.w(TXT(t)), hi = a.w(TXT(t) + 2), lo = a.w(TXT(t) + 4);
  h.ui?.(0x15c36, [1, hi, lo, count]);
  a.setB(0x1a26, 2);
  return { obj, index: t, count, off: ((hi << 16) | lo) - 0x80058, leave, typed: '' };
}

/** a key by its character (the raw-key table A4-0x7BF1): the line changes, or the dialog ends with an answer or left */
export function plateKey(p: Plate, ch: string): 'answer' | 'leave' | null {
  if (/^[A-Z0-9 ]$/.test(ch)) { if (p.typed.length < PLATE_MAX) p.typed += ch; return null; }
  if (ch === '\r') return p.leave || p.typed ? 'answer' : null;
  if (ch === '\b') { p.typed = p.typed.slice(0, -1); return null; }
  return ch === '\x1b' && p.leave ? 'leave' : null;
}
/** a click outside the box (+0x160AC; events 0x20 and 0x80, +0x1608A, do not test the hold) */
export const plateClick = (a: A4Mem, p: Plate): boolean => p.leave && a.w(0x1756) === 0;

function solve(a: A4Mem, S: number, h: PlateHooks): void {
  h.trigger?.(a.w(0x1742), a.w(0x1740), 0x21);
  a.setB(S + 7, 0);
  h.ui?.(0x1f3a8, [0x1d85c, 2]);
}
/**
 * REMAKE ONLY (the user's decision, 2026-12-24): the question out of the manual is the game's copy protection and the remake does not ask it. A click on that kind of plate does what a right answer does;
 * no question is drawn (the generator is not used) and nothing is compared. False = another kind of plate, a solved one, or none.
 */
export function plateUnasked(a: A4Mem, h: PlateHooks = {}): boolean {
  const obj = lookupType(a, a.w(0x1742), a.w(0x1740), 0x21), S = OBJ(obj);
  if (obj === 0 || a.b(S + 7) === 0 || a.w(S + 0xe) - 1 !== MANUAL) return false;
  solve(a, S, h); return true;
}

/** the end of the dialog; true / false = right / wrong, null = left without an answer */
export function plateClose(a: A4Mem, p: Plate, answered: boolean, h: PlateHooks = {}): boolean | null {
  a.setB(0x1a26, 0); a.setW(0x174a, 1);
  if (!answered || !p.typed) return null;
  const S = OBJ(p.obj);
  if (h.match?.((a.b(S + 7) - 1) & 0xff, p.typed)) {
    solve(a, S, h);
    return true;
  }
  h.ui?.(0x1f3a8, [0x1d864, 1]);
  h.ui?.(0x4ae, [0xa, 0, 0, 0]);
  h.ui?.(0x255da, [6]);
  h.damage?.(((a.w(S + 2) << 4) + 2) & 0xffff, 0x14, 4);
  a.setB(0x1e9e, 0);
  a.setW(S + 2, a.w(S + 2) + 1);
  return false;
}

/** S_1 offsets of the two answer tables (S_2 A4-0x7932 and A4-0x78DE, 21 long pointers each); offsets only */
export function extractPlateTables(s2: Uint8Array): { answers: [number[], number[]] } {
  const col = (o: number) => Array.from({ length: 21 }, (_, i) => { const q = 0x7ffe - o + 4 * i; return (((s2[q] << 24) | (s2[q + 1] << 16) | (s2[q + 2] << 8) | s2[q + 3]) >>> 0) - 0x80058; });
  return { answers: [col(0x7932), col(0x78de)] };
}
/** the comparison over the user's own strings (`messages.json`, keyed by where a run starts: an answer may be the tail of another string). The strings stay inside the closure. */
export function plateMatcher(t: { answers: number[][] }, strings: Record<string, string>): (n: number, typed: string) => boolean {
  const starts = Object.keys(strings).map(Number).sort((x, y) => x - y);
  const at = (off: number) => { let s = -1; for (const k of starts) { if (k > off) break; s = k; } return s < 0 ? '' : strings[String(s)].slice(off - s); };
  return (n, typed) => typed !== '' && t.answers.some(col => col[n] !== undefined && at(col[n]) === typed);
}
