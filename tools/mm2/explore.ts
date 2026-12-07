/**
 * Might & Magic II (Amiga): the main loop's explore commands as TypeScript ports (docs/remake-runtime-interpreter-inventory.md phase M3, game-rules 24.3 / 30).
 * The dispatch CODE+0x1482 (rules10) hands C, D, E, M and Q / a member digit to these routines; each was recorded WHOLE in the oracle with only the
 * operating system stubbed (`rules_oracle/rules17.py` units `exp*`; `rules19.py` `exptrade`). Ported so far: C (options, `expopts`) and E (exchange,
 * `expexchange`); D, M and the sheet still run on the interpreter (inventory R1, TODO `rt-port-mm2-explore`). The ports run
 * on the game's memory through the memory-faithful text layer `textlayer.ts`, so they read only what the game read, write the same bytes (the layer's own included),
 * consume the same keys, log the same host calls and draw the same cells on both pages at every key wait (`__tests__/explore.test.ts`).
 *
 * Key waits are named (the `ctx` handed to `XIo.key`): the engine's 'command' mode stops at the first key it has no answer for and reports that name, so the
 * remaster reads the open question from the port itself (`sheet-wait.ts`; inventory R9).
 *
 * Retail text and tables are never in this file: strings come from the user's executable (`FeText`) or the game's memory.
 */
import { g, type Mem } from './rules-mem.ts';
import type { FeText, FeTty, Fe } from './rules9.ts';
import { TextLayer } from './textlayer.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
export const ESC = 0x1b;
const CODE_BASE = 0x100000, CODE_LEN = 0x2593c;

/** the keys and host calls of a routine */
export interface XIo {
  /** the next key at the named wait (throw to stop the routine there) */
  key(ctx: string): number;
  /** a logged host call (`goto` the map loader, `sound`, ...): the host may act on it on the routine's memory */
  call(name: string, args: number[]): void;
}
export interface Xp { m: Mem; t: TextLayer; s: FeText; io: XIo;
  /** the bytes the routines patch inside the executable's strings (a digit, a letter: CODE+0x20DE0's prompts), by CODE address; made on first use */
  patch?: Map<number, number> }
/** a byte write that may land in the executable's strings (kept in `X.patch`, never in the image) */
function wCode(X: Xp, a: number, v: number) {
  if (a >= CODE_BASE && a < CODE_BASE + CODE_LEN) (X.patch ??= new Map()).set(a, v & 0xff); else X.m.w8(a, v);
}

/** the rules9 front-end context over this text layer (its routines draw through `FeTty`, which the layer implements as the game's own routines) */
export function feOf(X: Xp, ctx: string): Fe {
  return { m: X.m, t: X.t as unknown as FeTty, s: X.s, io: { key: () => X.io.key(ctx), call: (n, a) => { X.io.call(n, a); return 0; } } };
}
/** the bytes a game pointer points at: the executable's CODE hunk, or the memory */
export function codeStr(X: Xp, p: number): ArrayLike<number> {
  if (p >= CODE_BASE && p < CODE_BASE + CODE_LEN) {
    const raw = X.s.code(p) ?? [];
    if (!X.patch?.size) return raw;
    const out = Array.from(raw);
    for (const [a, v] of X.patch) { const i = a - p; if (i >= 0 && i < out.length) out[i] = v; }
    return out;
  }
  const out: number[] = [];
  for (let q = p; ; q++) { const b = X.m.r8(q); if (b === 0) break; out.push(b); }
  return out;
}
export const ptrStr = (X: Xp, d: number) => codeStr(X, X.m.r32(A(d)));
export const tblStr = (X: Xp, d: number, i: number) => codeStr(X, X.m.r32(A(d) + 4 * i));
export const putsPea = (X: Xp, site: number) => X.t.puts(X.s.pea(site));

/** CODE+0x042AA: raw keys (CODE+0x22586) until Esc or one in lo..hi (unsigned bytes); the byte */
export function keyRange(X: Xp, lo: number, hi: number, ctx: string): number {
  for (;;) { const k = X.io.key(ctx) & 0xff; if (k === ESC || (k >= (lo & 0xff) && k <= (hi & 0xff))) return k; }
}
/** CODE+0x0428A: raw keys until `k` (an odd key also flushes the input, CODE+0x22B7A: quiet) */
export function keyWait(X: Xp, k: number, ctx: string) { while ((X.io.key(ctx) & 0xffff) !== (k & 0xffff)) { /* again */ } }
/** CODE+0x2408E: toupper of a byte */
export const toupper = (c: number) => { c &= 0xffff; return c >= 0x61 && c <= 0x7a ? c - 0x20 : c; };

// ---- C: the options screen CODE+0x13CCE ----------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x13CCE: the options screen in a pop-up window (9, 3)-(30, 20): 1 sounds A4-31152, 2 step sound A4-31151, 3 difficulty A4-31150 (0..3), 4 delay A4-31149 (0..9) */
export function optionsScreen(X: Xp): number {
  const { m, t } = X;
  let f1 = 1, f2 = 1, f3 = 1, f4 = 1;
  t.page(0);
  const w = t.open(9, 3, 0x1e, 0x14);
  m.w8(w + 8, 1);
  m.w8(w + 7, m.r8(A(-31308)));
  t.select(w);
  t.pen(m.r8(A(-31312))); t.box425A();
  t.gotoxy(7, 1); putsPea(X, 0x13d52);
  t.gotoxy(1, 3); putsPea(X, 0x13d6a);
  t.gotoxy(1, 4); putsPea(X, 0x13d82);
  t.gotoxy(1, 6); putsPea(X, 0x13d9a);
  t.gotoxy(1, 0x0c); putsPea(X, 0x13db2);
  t.gotoxy(1, 0x0e); putsPea(X, 0x13dca);
  t.gotoxy(2, 0x10); t.puts(ptrStr(X, -30836));
  let k: number;
  do {
    if (f1) {
      t.gotoxy(0x0f, 3); t.inverse(m.r8(A(-31152)) !== 0); putsPea(X, 0x13e0e);
      t.gotoxy(0x12, 3); t.inverse((m.r8(A(-31152)) ^ 1) !== 0); putsPea(X, 0x13e38);
    }
    if (f2) {
      t.gotoxy(0x0f, 4); t.inverse(m.r8(A(-31151)) !== 0); putsPea(X, 0x13e64);
      t.gotoxy(0x12, 4); t.inverse((m.r8(A(-31151)) ^ 1) !== 0); putsPea(X, 0x13e8e);
    }
    if (f3) for (let i = 0; i <= 3; i++) { t.gotoxy(6, i + 7); t.inverse(m.r8(A(-31150)) === i); t.puts(tblStr(X, -28016, i)); }
    if (f4) { t.gotoxy(0x0a, 0x0c); for (let i = 0; i < 10; i++) { t.inverse(m.r8(A(-31149)) === i); t.putc(i + 0x30); } }
    f1 = f2 = f3 = f4 = 0;
    k = keyRange(X, 0x31, 0x34, 'options');
    if (k === 0x31) { m.w8(A(-31152), m.r8(A(-31152)) ^ 1); f1++; }
    else if (k === 0x32) { m.w8(A(-31151), m.r8(A(-31151)) ^ 1); f2++; }
    else if (k === 0x33) { m.w8(A(-31150), m.r8(A(-31150)) + 1); if (m.r8(A(-31150)) > 3) m.w8(A(-31150), 0); f3++; }
    else if (k === 0x34) { m.w8(A(-31149), m.r8(A(-31149)) + 1); if (m.r8(A(-31149)) > 9) m.w8(A(-31149), 0); f4++; }
  } while (k !== ESC);
  t.close(w);
  t.page(1);
  return 1;   // D0 = what CODE+0x21EAE left (the page)
}

// ---- small shared routines ---------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x0477E: the roster record of party member `i` (A4-10814 + 130 * A4-31082[i]) */
export const charOf = (m: Mem, i: number) => (A(-10814) + Math.imul(s16(m.r16(A(-31082) + 2 * s16(i))), 130)) >>> 0;
/** CODE+0x03D8C: a key with the cursor. The explore vectors (rules17 `KEY_READERS`) and the interpreter the engine ran before (cpu.ts `KEY_READERS`) take the
 * whole routine as the key reader, so its blank at the cursor and its advance-word save are not drawn / written here either */
export function keyCursor(X: Xp, ctx: string): number { return X.io.key(ctx) & 0xffff; }
/** CODE+0x03E02(lo, hi): cursor keys until Esc or one in lo..hi (unsigned bytes) */
export function keyRangeCursor(X: Xp, lo: number, hi: number, ctx: string): number {
  for (;;) { const k = keyCursor(X, ctx) & 0xff; if (k === ESC || (k >= (lo & 0xff) && k <= (hi & 0xff))) return k; }
}
/** CODE+0x06150: the party lines, eight slots in two columns (1 / 20) on rows 19..22: the digit, the name (inverse with a condition), '/', the hit points */
export function partyLines(X: Xp) {
  const { m, t } = X;
  let col = 1;
  for (let i = 0; i < 8; i++) {
    const row = (i >> 1) + 0x13;
    if (m.r16(A(-31082) + 2 * i) === 0xffff) t.clear(col, row, col + 0x12, row);
    else {
      const ch = charOf(m, i);
      t.gotoxy(col, row); t.putc(0x20); t.putc(i + 0x31); t.putc(0x29);
      t.inverse(m.r8(ch + 38) !== 0); t.putc(0x20); t.puts(codeStr(X, ch)); t.putc(0x20); t.inverse(0); t.putc(0x2f);
      const hp = m.r16(ch + 94);
      if (hp > 999) putsPea(X, 0x625a);
      else { t.number(hp, 1, 0x20); if (hp < 100) t.putc(0x20); if (hp < 10) t.putc(0x20); }
    }
    col = col === 1 ? 0x14 : 1;
  }
}

// ---- E: exchange CODE+0x20F58 -------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x20DE0(size digit, first): the exchange pop-up (a save-under window (9, 8)-(30, 13)): the first place (the member, or a digit when `first` is 0xFF), then
 * the second; both 0..size-1, or Esc */
export function exchangePopup(X: Xp, last: number, first: number): [number, number] {
  const { m, t } = X;
  let b = ESC, a: number;
  wCode(X, m.r32(A(-25730)) + 14, last); wCode(X, m.r32(A(-25726)) + 10, last);
  t.page(0);
  const w = t.open(9, 8, 0x1e, 0x0d);
  m.w8(w + 8, 1); m.w8(w + 7, m.r8(A(-31308)));
  t.select(w);
  t.pen(m.r8(A(-31312))); t.box425A();
  t.gotoxy(2, 1); t.puts(ptrStr(X, -25730));
  t.gotoxy(6, 2); t.puts(ptrStr(X, -25726));
  t.gotoxy(2, 4); t.puts(ptrStr(X, -30836));
  t.gotoxy(0x13, 1);
  a = (first & 0xff) === 0xff ? keyRangeCursor(X, 0x31, last, 'exchange') : (first + 0x31) & 0xff;
  if (a !== ESC) {
    t.putc(a);
    t.gotoxy(0x13, 2);
    b = keyRangeCursor(X, 0x31, last, 'exchange');
    if (b !== ESC) { t.putc(b); a = (a - 0x31) & 0xff; b = (b - 0x31) & 0xff; }
  }
  t.close(w);
  return [a, b];
}
/** CODE+0x20F58: E, exchange two places of the party order (A4-31082) and redraw the party lines */
export function exchangeCmd(X: Xp): number {
  const { m } = X;
  const [a, b] = exchangePopup(X, (m.r8(A(-31065)) + 0x30) & 0xff, 0xff);
  if (a !== ESC && b !== ESC) {
    const pa = A(-31082) + 2 * a, pb = A(-31082) + 2 * b;
    const v = m.r16(pa);
    m.w16(pa, m.r16(pb)); m.w16(pb, v);
    if (a !== b) partyLines(X);
  }
  X.t.page(1);
  return 1;
}
