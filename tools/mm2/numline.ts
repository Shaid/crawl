/**
 * The game's typed-number reader CODE+0x3EE0(maxlen), ported (game-rules 27; harness `rules_oracle/rules19.py` unit `numline`, checked in
 * `__tests__/rules19.test.ts` against every vector and against the routine on the 68000 interpreter key by key). Since 2026-12-08 this port is the remake's
 * run-time reader (`typedRead`: the bribe, service 126's x / y); the interpreter stays a test oracle (docs/remake-runtime-interpreter-inventory.md R2). The rule:
 * - maxlen above 5 is 5; with maxlen 5 the FIRST digit must be 1-5 (a second and later digit may be 0-9);
 * - a digit is kept (and echoed) while fewer than maxlen are held; Backspace 0x08 or cursor-left 0xF0 drops the last one; Esc drops them all and ends;
 *   Enter 0x0D ends; every other key is ignored;
 * - the value is the digits read as a decimal number in 16 bits (MULU by the word powers of ten at A4-29840: 1, 10, 100, 1000, 10000); none = 0.
 */
const POW = [1, 10, 100, 1000, 10000];
/** the reader's entry, and the return address of its key reader call (CODE+0x3D8C from CODE+0x3EFE): a key wait there is the reader's */
export const NUM_ENTRY = 0x3ee0, NUM_KEY_RET = 0x3f02;

export interface TypedNumber {
  /** the digits held now */
  text: string;
  /** Enter or Esc ended the reader */
  done: boolean;
  /** keys consumed (up to and including the ending key) */
  used: number;
  /** the routine's return value (when done) or the number the digits so far make */
  value: number;
}

export function typedNumber(keys: number[], maxlen: number): TypedNumber {
  const max = maxlen > 5 ? 5 : maxlen;
  let buf: number[] = [], used = 0, done = false;
  for (const k0 of keys) {
    const k = k0 & 0xffff;
    used++;
    const ok = buf.length === 0 && max === 5 ? k >= 0x31 && k <= 0x35 : k >= 0x30 && k <= 0x39;
    if (ok) { if (buf.length < max) buf.push(k & 0xff); }
    else if ((k === 0x08 || k === 0xf0) && buf.length) buf.pop();
    else if (k === 0x1b) { buf = []; done = true; break; }
    if (k === 0x0d) { done = true; break; }
  }
  let v = 0;
  for (let j = 0; j < buf.length; j++) v = (v + (buf[buf.length - 1 - j] - 0x30) * POW[j]) & 0xffff;
  return { text: String.fromCharCode(...buf), done, used, value: v };
}

/**
 * The reader at run time over the raw keys typed so far: done = Enter or Esc ended it (`value` its return value, `used` the keys it took); otherwise it waits for
 * a key with `text` held. Same result as the routine (`__tests__/numline-runtime.test.ts`).
 */
export function typedRead(maxlen: number, keys: number[]): { done: boolean; value: number; used: number; text: string; max: number } {
  const t = typedNumber(keys, maxlen), max = maxlen > 5 ? 5 : maxlen;
  return t.done ? { done: true, value: t.value, used: t.used, text: '', max } : { done: false, value: 0, used: t.used, text: t.text, max };
}
