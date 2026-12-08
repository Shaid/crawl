/**
 * Might & Magic II (Amiga): routines the town services' ports share (inventory phase M4, `services.ts`; harness `rules_oracle/rules17.py` `pic*`). Each is a port
 * of the named CODE routine over the game's memory and the memory-faithful text layer (`textlayer.ts`), reading and writing what the routine reads and writes.
 * Retail text and tables are never in this file.
 */
import { g } from './rules-mem.ts';
import { type Xp, codeStr, charOf, encounterOff } from './explore.ts';

const A = g;
export const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
export const ESC = 0x1b;
export const toupper = (c: number) => { c &= 0xffff; return c >= 0x61 && c <= 0x7a ? c - 0x20 : c; };

/** CODE+0x2117E: the libc read_file(name, buf, offset, len) (Open / Seek / Read / Close, as the oracle's stub): the file's bytes at offset..offset+len into buf;
 * the count read */
export function readFile(X: Xp, namePtr: number, buf: number, off: number, len: number): number {
  const { m } = X;
  const name = String.fromCharCode(...Array.from(codeStr(X, namePtr)));   // the name lives in the CODE hunk (or the memory)
  const f = X.file?.(name) ?? null;
  const data = f ? f.subarray(off & 0xffff, (off & 0xffff) + (len & 0xffff)) : new Uint8Array(0);
  for (let i = 0; i < data.length; i++) m.w8(buf + i, data[i]);
  return data.length;
}
/** CODE+0x09666(n): str.dat block n (offsets A4-29160[n], 0x924 bytes) into the text buffer A4-3794, each byte + 0x1C (0x1D: a NUL): from the resident copy
 * A4-3798 when there is one, else read from the file A4-30670 (block n's own length, then the whole buffer decoded); the read position A4-29162 = 0 */
export function strBlock(X: Xp, n: number) {
  const { m } = X;
  const tbl = (i: number) => m.r16(A(-29160) + 2 * s16(i));
  const dec = (b: number) => { b = (b + 0x1c) & 0xff; return b === 0x1d ? 0 : b; };
  if (m.r32(A(-3798))) {
    let j = 0;
    for (let i = tbl(n); i < ((tbl(n) + 0x924) & 0xffff); i = (i + 1) & 0xffff) {
      const b = dec(m.r8((m.r32(A(-3798)) + s16(i)) >>> 0));
      m.w8(A(-3794) + s16(j), b); j = (j + 1) & 0xffff;
    }
    m.w16(A(-29162), 0);
    return;
  }
  readFile(X, m.r32(A(-30670)), A(-3794), tbl(n), (tbl(n + 1) - tbl(n)) & 0xffff);
  for (let i = 0; i < 0x924; i++) m.w8(A(-3794) + i, dec(m.r8(A(-3794) + i)));
  m.w16(A(-29162), 0);
}
/** CODE+0x0976E: the next NUL-terminated string of the text buffer (its address; the read position A4-29162 moves past it) */
export function nextStr(X: Xp): number {
  const { m } = X;
  const p = (A(-3794) + s16(m.r16(A(-29162)))) >>> 0;
  for (;;) {
    const i = m.r16(A(-29162));
    m.w16(A(-29162), i + 1);
    if (!m.r8(A(-3794) + s16(i))) break;
  }
  return p;
}
/** CODE+0x1E8B0: the services' text set-up: str.dat block 4, then the string pointers in order: A4-22382 [5][3], A4-22322 [5][3], A4-22262 [4],
 * A4-22246 [7], A4-22218 [3], A4-22182 [28] */
export function svcText(X: Xp) {
  const { m } = X;
  strBlock(X, 4);
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) m.w32(A(-22382) + i * 12 + j * 4, nextStr(X));
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) m.w32(A(-22322) + i * 12 + j * 4, nextStr(X));
  for (let i = 0; i < 4; i++) m.w32(A(-22262) + 4 * i, nextStr(X));
  for (let i = 0; i < 7; i++) m.w32(A(-22246) + 4 * i, nextStr(X));
  for (let i = 0; i < 3; i++) m.w32(A(-22218) + 4 * i, nextStr(X));
  for (let i = 0; i < 28; i++) m.w32(A(-22182) + 4 * i, nextStr(X));
}
/** CODE+0x06D32(long): an amount right-aligned in 1 cell at least: 1000 and up in thousands with a 'K' */
export function money(X: Xp, v: number) {
  v >>>= 0;
  const k = v >= 1000;
  if (k) v = Math.floor(v / 1000) >>> 0;
  X.t.number(v, 1, 0x20);
  if (k) X.t.putc(0x4b);
}
/** CODE+0x06D86: the bottom-row line at (9, 23) (the string pointer A4-30832) */
export function bottom6D86(X: Xp) { X.t.gotoxy(9, 0x17); X.t.puts(codeStr(X, X.m.r32(A(-30832)))); }
/** CODE+0x06DA6: the bottom row's back-out line at (11, 23) (the string pointer A4-30836) */
export function back6DA6(X: Xp) { X.t.gotoxy(0x0b, 0x17); X.t.puts(codeStr(X, X.m.r32(A(-30836)))); }
/** CODE+0x043A8: the frame's joints: side glyphs (0x0B) at (0, 18) and (39, 18), top glyphs (5) at (12, 16), (21, 16), (31, 16) in the frame pen; the text pen after */
export function joints43A8(X: Xp) {
  const { m, t } = X;
  t.pen(m.r8(A(-31313)));
  t.gotoxy(0, 0x12); t.putc(0x0b);
  t.gotoxy(0x27, 0x12); t.putc(0x0b);
  t.gotoxy(0x0c, 0x10); t.putc(5);
  t.gotoxy(0x15, 0x10); t.putc(5);
  t.gotoxy(0x1f, 0x10); t.putc(5);
  t.pen(m.r8(A(-31314)));
}
/** CODE+0x15D3C(raw): the door's yes / no: keys (the readers are the host's) until Y or N, case folded; A4-31057 = 1 for Y. The key */
export function yesNo(X: Xp, ctx: string): number {
  const { m } = X;
  m.w8(A(-31057), 0);
  let k: number;
  do k = toupper(X.io.key(ctx)); while (k !== 0x59 && k !== 0x4e);
  if (k === 0x59) m.w8(A(-31057), m.r8(A(-31057)) + 1);
  return k;
}
/** CODE+0x15D9A: the door prompt (A4-29148 = 0xFD, then CODE+0x15D3C(1)) */
export function door(X: Xp, ctx: string): number { X.m.w8(A(-29148), 0xfd); return yesNo(X, ctx); }
/** CODE+0x03266(-1, 0, 0): the encounter picture off (explore.ts `encounterOff`: the empty case is ported; another throws, never guessed) */
export const encOff = encounterOff;
/** CODE+0x051C2: the battle (a host call, as in the oracle's stub): logged with the eleven bytes from A4-4574 and A4-30654 / A4-31083, then the outcome the host
 * gives written to A4-30653 */
export function battle(X: Xp) {
  const { m } = X;
  X.io.call('battle', [...Array.from({ length: 11 }, (_, k) => m.r8(A(-4574) + k)), m.r8(A(-30654)), m.r8(A(-31083))]);
  if (!X.battle) throw new Error('mm2 services: a battle and no host for it');
  m.w8(A(-30653), X.battle());
}

// ---- helpers the service routines share (one copy each; 2026-12-08) ----------------------------------------------------------------------------------------------------------
/** party place `i`'s roster index (A4-31082[i], signed word); 0x18 and up = a hireling */
export const pword = (X: Xp, i: number) => s16(X.m.r16(A(-31082) + 2 * s16(i)));
/** the party size A4-31066 (signed word) */
export const psize = (X: Xp) => s16(X.m.r16(A(-31066)));
/** CODE+0x07F68(me): G, gather the real members' gold (+102 of each record, hirelings skipped) into member `me`'s; nothing when `me` is a hireling. 1 = gathered */
export function gatherGold(X: Xp, me: number): number {
  const { m } = X;
  if (pword(X, me) >= 0x18) return 0;
  let sum = 0;
  for (let i = 0; i < psize(X); i++) {
    if (pword(X, i) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; m.w32(charOf(m, i) + 102, 0);
  }
  m.w32(charOf(m, me) + 102, sum);
  return 1;
}
/** CODE+0x22586 until a key that is not 0 */
export function anyKey(X: Xp, ctx: string) { while (!(X.io.key(ctx) & 0xffff)) { /* again */ } }
/** a member digit `k` naming another real member than `me` (in the party, not a hireling): its index, else -1 */
export function otherMember(X: Xp, k: number, me: number): number {
  const n = s16(k - 0x31);
  if (n < 0 || n >= psize(X) || n === me || pword(X, n) >= 0x18) return -1;
  return n;
}
