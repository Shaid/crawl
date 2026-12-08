/**
 * Might & Magic II (Amiga): the main loop's explore commands as TypeScript ports (docs/remake-runtime-interpreter-inventory.md phase M3, game-rules 24.3 / 30).
 * The dispatch CODE+0x1482 (rules10) hands C, D, E, M and Q / a member digit to these routines; each was recorded WHOLE in the oracle with only the
 * operating system stubbed (`rules_oracle/rules17.py` units `exp*`; `rules19.py` `exptrade`). Ported so far: C (options, `expopts`), E (exchange,
 * `expexchange`), D (dismiss, `expdismiss`) and the sheet's last redraw, the protection panel with the mini map (`rules21.py` `exppanel`, not yet called at run
 * time); M and the sheet still run on the interpreter (inventory R1, TODO `rt-port-mm2-explore`). The ports run
 * on the game's memory through the memory-faithful text layer `textlayer.ts`, so they read only what the game read, write the same bytes (the layer's own included),
 * consume the same keys, log the same host calls and draw the same cells on both pages at every key wait (`__tests__/explore.test.ts`).
 *
 * Key waits are named (the `ctx` handed to `XIo.key`): the engine's 'command' mode stops at the first key it has no answer for and reports that name, so the
 * remaster reads the open question from the port itself (`sheet-wait.ts`; inventory R9).
 *
 * Retail text and tables are never in this file: strings come from the user's executable (`FeText`) or the game's memory.
 */
import { g, type Mem } from './rules-mem.ts';
import { type FeText, type FeTty, type Fe, back6DA6, rule44E0, message54F2 } from './rules9.ts';
import { partyRemove } from './rules5.ts';
import { TextLayer } from './textlayer.ts';
import { viewRedraw } from './viewdraw.ts';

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
  patch?: Map<number, number>;
  /** the typed-number reader CODE+0x3EE0 answered by the host (the oracle's `nums` stub, rules17 `expsheet`) instead of run (`sheet.ts` `typedNumberX`) */
  num?: () => number;
  /** the typed-number reader's keys so far while it waits (`sheet.ts` `typedNumberX`) */
  line?: { keys: number[]; max: number };
  /** M's screen CODE+0x223A as the Location spell calls it, when a test hands it elsewhere (rules22's vectors stub it as the host call `mscreen`); absent = the
   * port `automap.ts`; D0 */
  sub?: (off: number, args: number[]) => number;
  /** the view redraw CODE+0x53A0 the services' cleanup CODE+0x171AC calls, when a test hands it elsewhere; absent = the port `viewdraw.ts` (inventory M5); D0 */
  view?: () => number;
  /** the battle CODE+0x51C2 (a host call, as in the oracle): the outcome byte the host writes to A4-30653 (`services.ts`) */
  battle?: () => number;
  /** a file the libc read CODE+0x2117E opens (str.dat for the services' text blocks), null when absent */
  file?: (name: string) => Uint8Array | null }
/** a byte write that may land in the executable's strings (kept in `X.patch`, never in the image) */
export function wCode(X: Xp, a: number, v: number) {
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
export const putsPea = (X: Xp, site: number): number => X.t.puts(X.s.pea(site));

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
export function partyLines(X: Xp): number {
  const { m, t } = X;
  let col = 1, d0 = -1;
  for (let i = 0; i < 8; i++) {
    const row = (i >> 1) + 0x13;
    d0 = -1;
    if (m.r16(A(-31082) + 2 * i) === 0xffff) { t.clear(col, row, col + 0x12, row); d0 = 1; }   // CODE+0x042DC's last call: driver command 2, D0 = 1
    else {
      const ch = charOf(m, i);
      t.gotoxy(col, row); t.putc(0x20); t.putc(i + 0x31); t.putc(0x29);
      t.inverse(m.r8(ch + 38) !== 0); t.putc(0x20); t.puts(codeStr(X, ch)); t.putc(0x20); t.inverse(0); t.putc(0x2f);
      const hp = m.r16(ch + 94);
      if (hp > 999) d0 = putsPea(X, 0x625a);
      else { d0 = t.number(hp, 1, 0x20); if (hp < 100) d0 = t.putc(0x20); if (hp < 10) d0 = t.putc(0x20); }
    }
    col = col === 1 ? 0x14 : 1;
  }
  return d0;   // D0: 1 after an empty last slot, else the last call's of the drawn slot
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

// ---- the main loop's redraws (root hunk) ------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x0560A: the status line: the three separators in the frame pen (CODE+0x060B6), then CODE+0x062C8 in the text pen: the panel key (by the mode byte
 * A4-31154), day and year of the calendar entry A4-31158, the facing letter; A4-31205 cleared. D0: the facing putc's */
export function statusLine(X: Xp): number {
  const { m, t } = X;
  t.pen(m.r8(A(-31313)));
  for (const col of [0x0c, 0x15, 0x1f]) t.vline(0x10, 0x12, col);
  t.pen(m.r8(A(-31314)));
  t.gotoxy(1, 0x11);
  if (m.r8(A(-31154)) === 1) putsPea(X, 0x62e2); else if (m.r8(A(-31154)) === 0) putsPea(X, 0x62f4);
  const idx = s16(m.r16(A(-31158)));
  t.gotoxy(0x0d, 0x11); putsPea(X, 0x630c); t.number(m.r16(A(-31198) + 2 * idx), 3, 0x20); t.putc(0x20);
  t.gotoxy(0x16, 0x11); putsPea(X, 0x634c); t.number(m.r16(A(-31178) + 2 * idx), 4, 0x20);
  t.gotoxy(0x20, 0x11); putsPea(X, 0x6382);
  const d0 = t.putc(((m.r8(A(-31153)) << 24) >> 24) & 0xffff);   // MOVE.B / EXT.W
  m.w8(A(-31205), 0);
  return d0;
}
/** CODE+0x03266(a, b, c) -> graphics driver command 0x17 (CODE+0x23C8C): a = -1 stops the encounter picture: the picture's handle A4-31230 and the composed box
 * A4-852 are freed and cleared. Only the empty case is ported (both 0: nothing to free; the explore commands reach it with no encounter on screen) */
export function encounterOff(X: Xp) {
  const { m } = X;
  m.r32(A(-31230));
  // unreachable in the remake: only the picture's load (never run; the views draw it) sets A4-31230 / -852 (remake/unreachable.test.ts); kept as a guard
  if (m.r32(A(-31230))) throw new Error('mm2 explore: CODE+0x23C8C freeing an encounter picture is not ported');
  m.w32(A(-31230), 0);
  if (m.r32(A(-852))) throw new Error('mm2 explore: CODE+0x23C8C freeing the encounter box is not ported');
  m.w32(A(-852), 0);
  m.w32(A(-31230), 0);   // CODE+0x03286: the argument was -1
}
/** CODE+0x05080(redraw): the area pictures freed for a pop-up's save-under (A4-31207) are loaded again. With nothing freed (A4-31207 = 0, the only case the
 * engine's memory model reaches: AvailMem answers 512 KB, textlayer.ts `saveUnder`) it returns at once */
function reloadPictures(X: Xp, redraw: number) {
  void redraw;
  if (!X.m.r8(A(-31207))) return;
  if (X.m.r32(A(-31230))) return;
  // unreachable: A4-31207 is set only by CODE+0x1542, which the remake never reaches (remake/unreachable.test.ts); kept as a guard
  throw new Error('mm2 explore: CODE+0x05080 (reload the area pictures) is not ported');
}
/** CODE+0x171AC: the end-of-command cleanup: the encounter picture off, A4-21960 = 0xFF, the pictures reloaded, then the redraws by A4-31056 (bits 0+1: the
 * status rule in the frame pen; bit 0 the status line, bit 1 the party lines, bit 2 the view, CODE+0x53A0: `viewdraw.ts`), A4-31056 = 0. D0 */
export function cleanup(X: Xp): number {
  const { m, t } = X;
  encounterOff(X);
  m.w8(A(-21960), 0xff);
  reloadPictures(X, 1);
  let d0 = m.r8(A(-31056)) & 3;
  if (d0 === 3) { t.pen(m.r8(A(-31313))); t.hline(0, 0x27, 0x12); t.pen(m.r8(A(-31314))); d0 = -1; }
  if (m.r8(A(-31056)) & 1) d0 = statusLine(X);
  if (m.r8(A(-31056)) & 2) d0 = partyLines(X);
  if (m.r8(A(-31056)) & 4) {
    // the view redraw CODE+0x53A0 (the port `viewdraw.ts`), an OS-level wait (CODE+0x22E3A, quiet), the view copied to page 0, its pending flag cleared
    if (X.view) X.view(); else viewRedraw(X);
    d0 = t.copyRect(1, 0, 8, 8, 0xd7, 0x7f);
    m.w8(A(-30046), 0);
  }
  m.w8(A(-31056), 0);
  return d0;
}

// ---- D: dismiss CODE+0x141F4 ------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x141F4: D, dismiss a hireling: page 0, the bottom row's Esc line (CODE+0x6DA6), the question on the message line (CODE+0x54F2, the string A4-27960 with
 * the party size's digit patched in at +16), A4-31056 = 1; member digits until Esc or a hireling's (roster index 24 and up: CODE+0x362C takes it out of the
 * party, A4-31056 = 3); then the bottom rule (CODE+0x44E0) and the cleanup CODE+0x171AC. D0 = the cleanup's */
export function dismissCmd(X: Xp): number {
  const { m, t } = X;
  t.page(0);
  back6DA6(feOf(X, 'dismiss'));
  const size = m.r16(A(-31066));
  wCode(X, m.r32(A(-27960)) + 16, (size + 0x30) & 0xff);
  message54F2(feOf(X, 'dismiss'), ptrStr(X, -27960));
  m.w8(A(-31056), 1);
  for (;;) {
    const k = keyRangeCursor(X, 0x31, (m.r16(A(-31066)) + 0x30) & 0xff, 'dismiss');
    if (k === ESC) break;
    const i = k - 0x31, who = m.r16(A(-31082) + 2 * i);
    if (s16(who) >= 0x18) { partyRemove(m, m.r16(A(-31082) + 2 * i)); m.w8(A(-31056), 3); break; }
  }
  rule44E0(feOf(X, 'dismiss'));
  return cleanup(X);
}

// ---- the right panel: protection and mini map (CODE+0x5E28, 0x1E74), the character sheet's last redraw --------------------------------------------------------
/** CODE+0x01D9A(dx, dy): the map byte of the square (x + dx - 2, y + dy - 2) around the party (A4-31217 / -31216; byte arithmetic): indoors only the current page
 * A4-21946 (0 off it); outdoors a column 0x10..0x12 reads the east page A4-20922, above 0xFC the west page A4-20666, a row likewise the north A4-21434 / south
 * A4-21178 page (the row wins) */
function mapByte(m: Mem, dx: number, dy: number): number {
  const x = (m.r8(A(-31217)) + (dx & 0xff) - 2) & 0xff, y = (m.r8(A(-31216)) + (dy & 0xff) - 2) & 0xff;
  let page = -21946;
  if (!m.r8(A(-31202))) { if (x > 0x0f || y > 0x0f) return 0; }
  else {
    if (x > 0x0f && x < 0x13) page = -20922; else if (x > 0xfc) page = -20666;
    if (y > 0x0f && y < 0x13) page = -21434; else if (y > 0xfc) page = -21178;
  }
  return m.r8(A(page) + (y & 15) * 16 + (x & 15));
}
const FACE_CLIP: Record<number, number> = { 0x4e: 0x20, 0x53: 0x21, 0x45: 0x22, 0x57: 0x23 };
/** CODE+0x01E74: the mini map in the right panel's top (cells 28-38 x 2-5 cleared; pixels 232..301 x 17..71): with the wizard-eye flag (A4-31135, outdoors
 * A4-31136) 5 x 5 tiles of the tile picture A4-31258 round the party (indoors through the table A4-30254 by map byte / 4, outdoors the map byte's low five bits),
 * the party's marker (indoors, column < 3: three vertical lines) and the facing's clip; without it the area filled in pen 0x1E (outdoors 0x18). Then its caption.
 * On page 1 a shown map marks the panel copy pending (A4-30155) */
export function miniMap(X: Xp) {
  const { m, t } = X;
  let y0 = 0x11, y1 = 0x47;
  t.clear(0x1c, 2, 0x26, 5);
  const buf = new Uint8Array(25);
  const flag = m.r8(A(-31202)) === 1 ? A(-31136) : A(-31135);
  if (m.r8(flag) && m.r16(A(-24974)) === 1) m.w8(A(-30155), m.r8(A(-30155)) + 1);
  if (m.r8(flag)) {
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const d4 = mapByte(m, j, i);
      buf[i * 5 + j] = !m.r8(A(-31202)) ? m.r8(A(-30254) + (d4 >> 2)) : d4 & 0x1f;
    }
  }
  if (m.r8(flag)) {
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) t.blit(m.r32(A(-31258)), buf[i * 5 + j], 0xe8 + 14 * j, 61 - 11 * i);
  } else {
    t.fillPen(m.r8(A(-31202)) === 1 ? 0x18 : 0x1e);
    for (let y = 0x11; y < 0x48; y++) t.cmdLine(0xe8, y, 0x12d);
    t.fillPen(0);
  }
  if (m.r8(flag)) {
    if (m.r8(A(-31217)) < 3 && !m.r8(A(-31202))) {
      t.fillPen(m.r8(A(-31314)));
      const py = m.r8(A(-31216));
      if (py > 0x0d) y0 = s16(y0 + (((py - 0x0d) & 0xffff) * 11 & 0xffff));
      if (m.r8(A(-31216)) < 3) y1 = s16(y1 - (((2 - m.r8(A(-31216))) & 0xffff) * 11 & 0xffff));
      let x = s16((((2 - m.r8(A(-31217))) & 0xffff) * 14 & 0xffff) + 0xe8);
      for (let k = 0; k < 3; k++) { t.vlinePx(x, y0, y1); x = s16(x + 1); }
      t.fillPen(0);
    }
    const clip = FACE_CLIP[m.r8(A(-31153))];
    if (clip === undefined) throw new Error('mm2 explore: CODE+0x1E74 with a facing other than N E S W blits an uninitialised clip');
    t.blit(m.r32(A(-31258)), clip, 0x104, 0x27);
  }
  t.gotoxy(0x1c, 1);
  if (!m.r8(flag)) putsPea(X, 0x212e); else if (!m.r8(A(-31202))) putsPea(X, 0x2140); else putsPea(X, 0x214c);
}
/** CODE+0x05E28: the protection panel in the right panel (cells 28-38 x 1-15): light, magic and force protection (right-aligned numbers; light in brackets),
 * levitate, guard dog, walk on water; then on page 1 the mini map, copied to page 0 (pixels 224..301 x 8..71; the pending flag A4-30155 cleared); from another
 * mode the status line and the panel key (A4-31154 = 1) */
export function protectionPanel(X: Xp): number {
  const { m, t } = X;
  t.clear(0x1c, 1, 0x26, 0x0f);
  t.pen(m.r8(A(-31313))); t.hline(0x1b, 0x27, 9); t.pen(m.r8(A(-31314)));
  t.gotoxy(0x1c, 0x0a); putsPea(X, 0x5e7e);
  t.gotoxy(0x1c, 0x0b); putsPea(X, 0x5e96);
  t.gotoxy(0x1c, 0x0c); putsPea(X, 0x5eae);
  const col = (d: number, c: number) => { let k = c; if (m.r8(A(d)) >= 10) k--; if (m.r8(A(d)) >= 100) k--; return k; };
  let c = col(-31147, 0x24); t.gotoxy(c, 0x0a); t.putc(0x28); t.number(m.r8(A(-31147)), 1, 0x20);
  c = col(-31146, 0x25); t.gotoxy(c, 0x0b); t.number(m.r8(A(-31146)), 1, 0x20);
  c = col(-31145, 0x25); t.gotoxy(c, 0x0c); t.number(m.r8(A(-31145)), 1, 0x20);
  if (m.r8(A(-31144))) { t.gotoxy(0x1c, 0x0d); putsPea(X, 0x5f9c); }
  if (m.r8(A(-31143))) { t.gotoxy(0x1c, 0x0e); putsPea(X, 0x5fba); }
  if (m.r8(A(-31142))) { t.gotoxy(0x1c, 0x0f); putsPea(X, 0x5fd8); }
  t.page(1);
  t.clear(0x1c, 1, 0x26, 8);
  miniMap(X);
  t.page(0);
  // CODE+0x22E3A(0x47): an OS-level wait (a quiet stub in the oracle, rules17 OS_QUIET): nothing drawn or written
  let d0 = t.copyRect(1, 0, 0xe0, 8, 0x12d, 0x47);
  m.w8(A(-30155), 0);
  if (m.r8(A(-31154)) !== 1) {
    statusLine(X);
    m.w8(A(-31154), 1);
    t.gotoxy(1, 0x11); d0 = putsPea(X, 0x605a);
  }
  return d0;
}
