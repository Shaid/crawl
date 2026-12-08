/**
 * Might & Magic II (Amiga): the game's text and window layer as a TypeScript port **over the game's own memory** (docs/remake-runtime-interpreter-inventory.md
 * phase M3). `tools/mm-classic/mm2/textscreen.ts` keeps the layer's state in JavaScript objects (enough for a view); the explore commands' routines run here on the
 * engine's memory image, so the layer's own bytes (the window records, the pens, the page word, the rastport pointer) must change exactly as the game changes them:
 * the explore vectors (`rules17` `exp*`, `rules19` `exptrade`) hold them in their write footprint, and the engine commits the routine's memory.
 *
 * Every routine below is a port of the named CODE routine (C level, LINK A5 frames). The graphics library calls (Move 0x257BA, Draw 0x25778, Text 0x25828, SetAPen
 * 0x257E8, SetBPen 0x257F8, SetDrMd 0x25808, BltBitMap 0x25728, ScrollRaster 0x257CC) go to the oracle's two-page cell model `GfxPages` (`gfx-pages.ts`), the same
 * object the interpreter drew into, so the pictures are the oracle's by construction of the calls. The driver's save-under / restore (commands 0x0B / 0x0C,
 * CODE+0x2303A / 0x231F6) and the clip blit (0x13, CODE+0x2367C) are host calls, as in the oracle (rules17 `pic_emu`).
 *
 * Memory (A4-relative): text windows A4-914 + 20 i (i < 3; +0..3 rectangle, +4 / +5 cursor, +6 pen, +7 fill pen, +8 type, +10 flags, +11 level, +16 save handle),
 * pixel windows A4-996 + 20 i (+0..6 rectangle words, +18 fill pen, +19 level), the current ones A4-24984 / A4-24988, the screen size words A4-24960 / -24958,
 * the cursor advance word A4-24966, the page word A4-24974, the free-memory word A4-24972, the rastports A4-1152 / -1004 and the current one A4-1148, the
 * background pen cache A4-854 and draw mode A4-853, the digit table A4-24938 (11 longs).
 */
import { g, type Mem } from './rules-mem.ts';
import { GfxPages, RP1, BM0, BM1 } from './gfx-pages.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
const W = -24984, PW = -24988, ADV = -24966, PAGE = -24974, FREE = -24972, RP0P = -1152, RP1P = -1004, RPC = -1148, BCACHE = -854, DRMD = -853;
const TXT_POOL = -914, PIX_POOL = -996, SCR_W = -24960, SCR_H = -24958, POW = -24938;

/** what the layer hands to the host: the drawing, the save-under, the logged calls (the oracle's `calls`), the clip blits */
export interface TlHost {
  pages: GfxPages | null;
  calls: [string, number[]][];
  /** a host call the routine makes that the host acts on (the map loader `goto`, ...) */
  onCall?(name: string, args: number[]): void;
  /** every clip blit (driver command 0x13): handle, clip, x, y */
  onBlit?(handle: number, clip: number, x: number, y: number): void;
}

export class TextLayer {
  readonly m: Mem;
  readonly h: TlHost;
  /** the save-under handles the oracle hands out (0x3E0000 + 0x40 n) */
  private hn = 0;
  constructor(m: Mem, h: TlHost) { this.m = m; this.h = h; }
  /** the save-under handle counter (a routine the host runs elsewhere on this memory continues it: `sheet.ts`'s spell dispatcher) */
  get handles() { return this.hn; }
  set handles(n: number) { this.hn = n; }

  // ---- memory helpers -----------------------------------------------------------------------------------------------------------------------------------------------------
  private w() { return this.m.r32(A(W)); }
  private pw() { return this.m.r32(A(PW)); }
  private rp() { return this.m.r32(A(RPC)); }
  private gfx(name: string, rp: number, a1 = 0, a2 = 0, text?: number[]) { this.h.pages?.call(this.m, name, [rp >>> 0, a1 >>> 0, a2 >>> 0], text); }

  // ---- the graphics driver CODE+0x22C24 ----------------------------------------------------------------------------------------------------------------------------------
  /** command 1 (CODE+0x22CCC): the current rastport */
  cmdPage(p: number) { p = s16(p); if (p === 0) this.m.w32(A(RPC), this.m.r32(A(RP0P))); if (p === 1) this.m.w32(A(RPC), this.m.r32(A(RP1P))); }
  /** command 2 (CODE+0x22CF0): both rastports' APen, draw mode JAM2 */
  cmdPen(p: number) {
    const r0 = this.m.r32(A(RP0P)), r1 = this.m.r32(A(RP1P));
    this.gfx('APen', r0, p & 0xff); this.gfx('APen', r1, p & 0xff);
    this.gfx('DrMd', this.m.r32(A(RP0P)), 1); this.gfx('DrMd', this.m.r32(A(RP1P)), 1);
    this.m.w8(A(DRMD), 1);
  }
  /** command 4 (CODE+0x22D68): a horizontal line x0..x1 on pixel-window row y */
  cmdLine(x0: number, y: number, x1: number) {
    this.gfx('Move', this.rp(), s16(x0), s16(s16(y) + 8));
    this.gfx('Draw', this.rp(), s16(x1), s16(s16(y) + 8));
  }
  /** the bitmap of a rastport (its +4 long: the oracle's BM0 / BM1) */
  private bm(rp: number) { return rp === RP1 ? BM1 : BM0; }
  /** command 8 (CODE+0x22EAA): BltBitMap of the rectangle from page `src` to the other */
  cmdCopy(src: number, dst: number, x0: number, y0: number, x1: number, y1: number) {
    y0 = s16(y0 + 8); y1 = s16(y1 + 8);
    const w = s16(x1 - x0 + 1), h = s16(y1 - y0 + 1);
    const b0 = this.bm(this.m.r32(A(RP0P))), b1 = this.bm(this.m.r32(A(RP1P)));
    if (s16(src) === 0 && s16(dst) === 1) this.h.pages?.blit(b0, s16(x0), y0, b1, s16(x0), y0, w, h);
    else this.h.pages?.blit(b1, s16(x0), y0, b0, s16(x0), y0, w, h);
  }
  /** command 9 (CODE+0x22F88): a whole page onto the other; from page 1 the two pending partial copies (A4-30046 view, A4-30155 panel) first */
  cmdCopyPage(src: number, dst: number) {
    const m = this.m;
    if (s16(src) === 1 && m.r8(A(-30046))) { this.cmdCopy(1, 0, 8, 8, 0xd7, 0x7f); m.w8(A(-30046), 0); }
    if (s16(src) === 1 && m.r8(A(-30155))) { this.cmdCopy(1, 0, 0xe8, 0x11, 0x12d, 0x47); m.w8(A(-30155), 0); }
    this.cmdCopy(src, dst, 0, 0, 0x13f, 0xbf);
  }
  /** command 0x0B (CODE+0x2303A, a host call): save the cells under a rectangle; the handle */
  cmdSave(x0: number, y0: number, x1: number, y1: number): number {
    this.hn++;
    const hnd = 0x3e0000 + 0x40 * this.hn;
    this.h.pages?.save(hnd, this.m.r32(A(RPC)) === RP1 ? 1 : 0, x0 & 0xffff, y0 & 0xffff, x1 & 0xffff, y1 & 0xffff);
    this.h.calls.push(['save', [x0 & 0xffff, y0 & 0xffff, x1 & 0xffff, y1 & 0xffff]]);
    return hnd;
  }
  /** command 0x0C (CODE+0x231F6, a host call): put them back */
  cmdRestore(hnd: number) { this.h.pages?.restore(hnd >>> 0); this.h.calls.push(['restore', []]); }
  /** command 0x0E (CODE+0x232D8): ScrollRaster up by `dy` */
  cmdScroll(x0: number, y0: number, x1: number, y1: number, dy: number) {
    this.h.pages?.scroll(this.m, this.rp(), 0, -s16(dy), s16(x0), s16(y0 + 8), s16(x1), s16(y1 + 8));
  }
  /** command 0x13 (CODE+0x2367C, a host call): a clip of a loaded picture (the logged call keeps the oracle's three words) */
  cmdBlit(handle: number, clip: number, x: number, y: number) {
    this.h.calls.push(['blit', [handle & 0xffff, clip & 0xffff, x & 0xffff]]);
    this.h.onBlit?.(handle >>> 0, clip & 0xffff, x & 0xffff, y & 0xffff);
  }
  /** command 0x15 (CODE+0x2387A): one character at the cursor */
  cmdChar(ch: number) { this.text([ch & 0xff]); }

  // ---- clamps ---------------------------------------------------------------------------------------------------------------------------------------------------------------
  /** CODE+0x21396: a pixel point clamped to the screen (words; negative = 0) */
  private clampPx(p: [number, number]) {
    const m = this.m;
    if (s16(p[0]) < 0) p[0] = 0; else if (s16(p[0]) >= s16(m.r16(A(SCR_W)))) p[0] = s16(m.r16(A(SCR_W)) - 1);
    if (s16(p[1]) < 0) p[1] = 0; else if (s16(p[1]) >= s16(m.r16(A(SCR_H)))) p[1] = s16(m.r16(A(SCR_H)) - 1);
  }
  /** CODE+0x213EE: both points clamped, then ordered */
  private orderPx(a: [number, number], b: [number, number]) {
    this.clampPx(a); this.clampPx(b);
    if (s16(a[0]) > s16(b[0])) [a[0], b[0]] = [b[0], a[0]];
    if (s16(a[1]) > s16(b[1])) [a[1], b[1]] = [b[1], a[1]];
  }
  /** CODE+0x21524: a cell clamped to the screen's last column / row (bytes; the routine's TST.B / BCC never clamps a 'negative' byte) */
  private clampCell(c: [number, number]) {
    const m = this.m;
    const lim = (d: number) => (((Math.trunc(s16(m.r16(A(d))) / 8)) & 0xff) - 1) & 0xffff;
    if ((c[0] & 0xff) > lim(SCR_W)) c[0] = lim(SCR_W) & 0xff; else c[0] &= 0xff;
    if ((c[1] & 0xff) > lim(SCR_H)) c[1] = lim(SCR_H) & 0xff; else c[1] &= 0xff;
  }
  /** CODE+0x215B0: both cells clamped, then ordered (unsigned bytes) */
  private orderCell(a: [number, number], b: [number, number]) {
    this.clampCell(a); this.clampCell(b);
    if (a[0] > b[0]) [a[0], b[0]] = [b[0], a[0]];
    if (a[1] > b[1]) [a[1], b[1]] = [b[1], a[1]];
  }
  /** CODE+0x21728: a pixel point made absolute in the current pixel window and clamped to it */
  private clip(p: [number, number]) {
    const m = this.m, pw = this.pw();
    p[0] = s16(p[0] + m.r16(pw)); p[1] = s16(p[1] + m.r16(pw + 2));
    if (p[0] < s16(m.r16(pw))) p[0] = s16(m.r16(pw)); else if (p[0] > s16(m.r16(pw + 4))) p[0] = s16(m.r16(pw + 4));
    if (p[1] < s16(m.r16(pw + 2))) p[1] = s16(m.r16(pw + 2)); else if (p[1] > s16(m.r16(pw + 6))) p[1] = s16(m.r16(pw + 6));
  }

  // ---- windows --------------------------------------------------------------------------------------------------------------------------------------------------------------
  /** CODE+0x2145E: a pixel window from the pool A4-996 (0 when the three are in use) */
  pixOpen(x0: number, y0: number, x1: number, y1: number): number {
    const m = this.m;
    let i = 0; while (i < 3 && m.r8(A(PIX_POOL) + 20 * i + 19)) i++;
    if (i === 3) return 0;
    const p = A(PIX_POOL) + 20 * i;
    const a: [number, number] = [s16(x0), s16(y0)], b: [number, number] = [s16(x1), s16(y1)];
    this.orderPx(a, b);
    m.w16(p, a[0]); m.w16(p + 2, a[1]); m.w16(p + 4, b[0]); m.w16(p + 6, b[1]);
    m.w16(p + 8, 0); m.w16(p + 10, 0); m.w32(p + 12, 0); m.w8(p + 16, 0); m.w8(p + 17, 0); m.w8(p + 18, 0); m.w8(p + 19, 0x80);
    return p;
  }
  /** CODE+0x21B1E: make a pixel window current (its level; a visible one is cleared in its fill pen) */
  pixSelect(p: number) {
    const m = this.m;
    let lv = 1;
    m.w32(A(PW), p);
    for (let i = 0; i < 3; i++) if (m.r8(A(PIX_POOL) + 20 * i + 19)) lv = (lv + 1) & 0xff;
    m.w8(p + 19, lv);
    if (m.r8(p + 16) < 0x80) { this.cmdPen(m.r8(p + 18)); this.fill(0, 0, 0x3e8, 0x3e8); }
  }
  /** CODE+0x21624: a text window from the pool A4-914 (0 when the three are in use) */
  open(x0: number, y0: number, x1: number, y1: number): number {
    const m = this.m;
    let i = 0; while (i < 3 && m.r8(A(TXT_POOL) + 20 * i + 11)) i++;
    if (i === 3) return 0;
    const w = A(TXT_POOL) + 20 * i;
    const a: [number, number] = [x0 & 0xff, y0 & 0xff], b: [number, number] = [x1 & 0xff, y1 & 0xff];
    this.orderCell(a, b);
    m.w8(w, a[0]); m.w8(w + 1, a[1]); m.w8(w + 2, b[0]); m.w8(w + 3, b[1]);
    m.w8(w + 4, 0); m.w8(w + 5, 0); m.w8(w + 6, 1); m.w8(w + 7, 0); m.w8(w + 8, 0); m.w8(w + 9, 0); m.w8(w + 10, 0); m.w8(w + 11, 0x80);
    m.w32(w + 16, 0); m.w32(w + 12, 0);
    return w;
  }
  /** CODE+0x21A24: the save-under of a pop-up window (with the free-memory check CODE+0x054CA / 0x01542) */
  private saveUnder(w: number): number {
    const m = this.m;
    const wd = s16(m.r8(w + 2) - m.r8(w) + 1), ht = s16(m.r8(w + 3) - m.r8(w + 1) + 1);
    let size = s16(Math.imul(Math.imul(s16(ht << 3), wd), 5));
    size = s16((size >> 10) + 10);
    m.w16(A(FREE), (0x80000 >> 10) & 0xffff);   // CODE+0x054CA: AvailMem (the oracle's 0x80000) in KB
    // CODE+0x1542 is unreachable: 512 KB is above every window's need, so A4-31207 (set only there) stays 0 (remake/unreachable.test.ts); kept as a guard
    if (s16(m.r16(A(FREE))) < size && !m.r8(A(-31207))) { throw new Error('mm2 text layer: CODE+0x01542 (free the area pictures) is not ported'); }
    else if (m.r8(A(-31207))) m.w8(A(-24894), m.r8(A(-24894)) + 1);
    return this.cmdSave(m.r8(w) << 3, m.r8(w + 1) << 3, (m.r8(w + 2) << 3) + 7, (m.r8(w + 3) << 3) + 7);
  }
  /** CODE+0x21B9A: make a text window current (a pop-up saves what is under it; its level; a visible one is cleared) */
  select(w: number) {
    const m = this.m;
    let lv = 1;
    m.w32(A(W), w);
    if ((m.r8(w + 8) & 0x7f) === 1) m.w32(w + 16, this.saveUnder(w));
    for (let i = 0; i < 3; i++) if (m.r8(A(TXT_POOL) + 20 * i + 11)) lv = (lv + 1) & 0xff;
    m.w8(w + 11, lv);
    if (m.r8(w + 8) < 0x80) this.putc(0x100);
  }
  /** CODE+0x21C1E: close a text window (a pop-up puts back what was under it); the window of the highest level left is current */
  close(w: number) {
    const m = this.m;
    if ((m.r8(w + 8) & 0x7f) === 1) { this.cmdRestore(m.r32(w + 16)); m.w32(w + 16, 0); m.w32(w + 16, 0); }
    m.w8(w + 11, 0);
    let best = 0, top = 0;
    for (let i = 0; i < 3; i++) { const l = m.r8(A(TXT_POOL) + 20 * i + 11); if (l > top) { top = l; best = i; } }
    m.w32(A(W), A(TXT_POOL) + 20 * best);
    if (m.r8(A(-31207))) {
      if (!m.r8(A(-24894))) throw new Error('mm2 text layer: CODE+0x05080 (reload the area pictures) is not ported');
      m.w8(A(-24894), m.r8(A(-24894)) - 1);
    }
  }

  // ---- pages ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  /** CODE+0x21EAE: the page the layer draws on (and A4-24974) */
  page(p: number) { if (s16(p) >= 0 && s16(p) <= 1) { this.cmdPage(p); this.m.w16(A(PAGE), p); } }
  /** CODE+0x21F5E: a whole page onto the other */
  copyPage(src: number, dst: number) {
    src = s16(src); dst = s16(dst);
    if (src < 0 || src > 1 || dst < 0 || dst > 1 || src === dst) return;
    this.cmdCopyPage(src, dst);
  }
  /** CODE+0x21ED8: a pixel rectangle of one page onto the other (made absolute and clamped by the pixel window) */
  copyRect(src: number, dst: number, x0: number, y0: number, x1: number, y1: number): number {
    src = s16(src); dst = s16(dst);
    if (src < 0 || src > 1 || dst < 0 || dst > 1 || src === dst) return -1;
    const a: [number, number] = [s16(x0), s16(y0)], b: [number, number] = [s16(x1), s16(y1)];
    this.clip(a); this.clip(b); this.orderPx(a, b);
    this.cmdCopy(src, dst, a[0], a[1], b[0], b[1]);
    return 1;   // D0: driver command 8's
  }

  // ---- drawing -------------------------------------------------------------------------------------------------------------------------------------------------------------
  /** CODE+0x21704: the pixel window's fill pen (both APens) */
  fillPen(p: number) { this.m.w8(this.pw() + 18, p); this.cmdPen(p & 0xff); }
  /** CODE+0x217BA: fill a pixel rectangle of the pixel window with the current APen, one line per pixel row */
  fill(x0: number, y0: number, x1: number, y1: number) {
    const a: [number, number] = [s16(x0), s16(y0)], b: [number, number] = [s16(x1), s16(y1)];
    this.clip(a); this.clip(b); this.orderPx(a, b);
    for (let y = a[1]; s16(y) <= b[1]; y = s16(y + 1)) this.cmdLine(a[0], y, b[0]);
  }
  /** command 5 (CODE+0x22DAE): a vertical line x on pixel rows y0..y1 */
  cmdVLine(x: number, y0: number, y1: number) {
    this.gfx('Move', this.rp(), s16(x), s16(s16(y0) + 8));
    this.gfx('Draw', this.rp(), s16(x), s16(s16(y1) + 8));
  }
  /** CODE+0x21D80(x, y0, y1): a vertical line in the pixel window: the window's pen position (+8 / +10, CODE+0x21CCC) = (x, y1), both ends made absolute and
   * clamped (CODE+0x21728), ordered (CODE+0x213EE), then command 5 */
  vlinePx(x: number, y0: number, y1: number) {
    const m = this.m;
    m.w16(this.pw() + 8, x); m.w16(this.pw() + 10, y1);
    const a: [number, number] = [s16(x), s16(y0)], b: [number, number] = [s16(x), s16(y1)];
    this.clip(a); this.clip(b); this.orderPx(a, b);
    this.cmdVLine(a[0], a[1], b[1]);
  }
  /** CODE+0x21728 on a copy: the point made absolute in the current pixel window and clamped to it (the view redraw's star CODE+0x21CE8) */
  clipPoint(x: number, y: number): [number, number] { const p: [number, number] = [s16(x), s16(y)]; this.clip(p); return p; }
  /** CODE+0x2203C: a clip of a loaded picture at (x, y) of the pixel window */
  blit(handle: number, clip: number, x: number, y: number) {
    const p: [number, number] = [s16(x), s16(y)];
    this.clip(p);
    this.cmdBlit(handle, clip, p[0], p[1]);
  }
  /** CODE+0x22076 */
  pen(p: number) { this.m.w8(this.w() + 6, p); }
  /** CODE+0x22088: the window's fill pen, both rastports' BPen */
  bpen(p: number) { this.m.w8(this.w() + 7, p); this.gfx('BPen', this.m.r32(A(RP0P)), p & 0xff); this.gfx('BPen', this.m.r32(A(RP1P)), p & 0xff); }
  /** CODE+0x220BE: inverse video (window flag bit 3) */
  inverse(on: boolean | number) { const w = this.w(); this.m.w8(w + 10, on ? this.m.r8(w + 10) | 8 : this.m.r8(w + 10) & 0xf7); }
  /** CODE+0x220E2: the line mode (flags bits 0-1; 2 centres each line); values above 2 are ignored */
  lineMode(v: number) { if (s16(v) <= 2) { const w = this.w(); this.m.w8(w + 10, (this.m.r8(w + 10) & 0xfc) | (v & 0xff)); } }
  /** CODE+0x22108: the cursor (clamped to the screen's last column / row) */
  gotoxy(col: number, row: number) { const c: [number, number] = [col & 0xff, row & 0xff]; this.clampCell(c); const w = this.w(); this.m.w8(w + 4, c[0]); this.m.w8(w + 5, c[1]); }
  /** CODE+0x22132 / 0x22148 */
  cx() { return this.m.r8(this.w() + 4); }
  cy() { return this.m.r8(this.w() + 5); }
  /** the draw-mode and pen set-up of a Text() call (CODE+0x221DC / 0x2387A), Move to the cursor, the call, the pens back */
  private text(codes: number[]) {
    const m = this.m;
    let w = this.w();
    const md = m.r8(w + 10) & 8 ? 5 : 1;
    this.gfx('DrMd', m.r32(A(RP0P)), md); this.gfx('DrMd', m.r32(A(RP1P)), md); m.w8(A(DRMD), md);
    w = this.w();
    if (m.r8(A(BCACHE)) !== m.r8(w + 7)) {
      m.w8(A(BCACHE), m.r8(this.w() + 7));
      if (m.r8(A(BCACHE)) !== 0xff) { this.gfx('BPen', m.r32(A(RP0P)), m.r8(A(BCACHE))); this.gfx('BPen', m.r32(A(RP1P)), m.r8(A(BCACHE))); }
    }
    if (m.r8(A(BCACHE)) === 0xff) this.gfx('DrMd', m.r32(A(RPC)), 0);
    w = this.w();
    const x = (m.r8(w) + m.r8(w + 4)) & 0xffff, y = (m.r8(w + 1) + m.r8(w + 5)) & 0xffff;
    if (m.r8(this.w() + 6) !== m.r8(this.pw() + 18)) this.gfx('APen', m.r32(A(RPC)), m.r8(this.w() + 6));
    this.gfx('Move', m.r32(A(RPC)), x << 3, (y << 3) + 14);
    this.gfx('Text', m.r32(A(RPC)), 0, codes.length, codes);
    if (m.r8(this.w() + 6) !== m.r8(this.pw() + 18)) this.gfx('APen', m.r32(A(RPC)), m.r8(this.pw() + 18));
    if (m.r8(A(BCACHE)) === 0xff) this.gfx('DrMd', m.r32(A(RPC)), m.r8(A(DRMD)));
  }
  /** CODE+0x21822: the window scrolls up one row and its bottom row is filled */
  private scroll() {
    const m = this.m, w = this.w();
    const x0 = m.r8(w) << 3, y0 = m.r8(w + 1) << 3, x1 = (m.r8(w + 2) << 3) + 7, y1 = (m.r8(this.w() + 3) << 3) + 7;
    this.cmdScroll(x0, y0, x1, y1, -8);
    this.cmdPen(m.r8(this.w() + 7));
    for (let i = 0; i < 8; i++) this.cmdLine(x0, y1 - i, x1);
    if (m.r32(A(PW))) this.cmdPen(m.r8(this.pw() + 18));
  }
  /** CODE+0x218EA: a character (0x100 clears the window, 0x0D / 0x0A new line); D0 */
  putc(ch: number): number {
    const m = this.m;
    ch &= 0xffff;
    if (ch === 0x100) {
      let w = this.w();
      this.cmdPen(m.r8(w + 7));
      w = this.w();
      this.fill(m.r8(w) << 3, m.r8(w + 1) << 3, (m.r8(w + 2) << 3) + 7, (m.r8(w + 3) << 3) + 7);
      m.w8(this.w() + 4, 0); m.w8(this.w() + 5, 0);
      if (m.r32(A(PW))) this.cmdPen(m.r8(this.pw() + 18));
    } else if (ch === 0x0d || ch === 0x0a) {
      m.w8(this.w() + 4, 0);
      if (ch === 0x0a) m.w8(this.w() + 5, m.r8(this.w() + 5) + 1);
    } else {
      this.cmdChar(ch);
      if (m.r16(A(ADV))) {
        const w = this.w();
        m.w8(w + 4, m.r8(w + 4) + 1);
        if (m.r8(w + 4) > ((m.r8(w + 2) - m.r8(w)) & 0xffff)) { m.w8(this.w() + 4, 0); m.w8(this.w() + 5, m.r8(this.w() + 5) + 1); }
      }
    }
    const w = this.w(), row = m.r8(w + 5);
    if (row > ((m.r8(w + 3) - m.r8(w + 1)) & 0xffff)) { this.scroll(); m.w8(this.w() + 5, m.r8(this.w() + 5) - 1); return -1; }
    return row;   // D0: the cursor row the routine compared (when the window did not scroll; -1 = not modelled)
  }
  /** CODE+0x22376: a NUL-terminated string; '\n' to the next row; line mode 2 centres each line */
  puts(s: ArrayLike<number>): number {
    const m = this.m;
    const mode = m.r8(this.w() + 10) & 3;
    let p = 0, d0 = -1;
    while (p < s.length && s[p] !== 0) {
      let q = p, n = 0;
      while (q < s.length && s[q] !== 0 && s[q] !== 0x0a) { q++; n++; }
      if (mode === 2) {
        const w = this.w();
        const d = s8(s16(s16(m.r8(w + 2) - m.r8(w)) - s16(n - 1)));
        this.gotoxy((d >> 1) & 0xffff, this.cy());
      }
      const codes: number[] = []; for (let i = 0; i < n; i++) codes.push(s[p + i] & 0xff);
      this.text(codes);
      if (q < s.length && s[q] === 0x0a) {
        d0 = this.putc(0x0a); q++;
        while (q < s.length && s[q] === 0x0a) { d0 = this.putc(0x0a); q++; }
      } else {
        const w = this.w();
        m.w8(w + 4, m.r8(w + 4) + (n & 0xff));
        d0 = m.r8(w + 4);
        if (m.r8(w + 4) > ((m.r8(w + 2) - m.r8(w)) & 0xffff)) { m.w8(this.w() + 4, 0); m.w8(this.w() + 5, m.r8(this.w() + 5) + 1); }
      }
      p = q;
    }
    return d0;   // D0: the cursor column the last line compared (or the last new line's putc); -1 for an empty string (not modelled)
  }
  /** CODE+0x2249C (CODE+0x22480 for a word): an unsigned long right-aligned in `width` cells (at most 24) padded with `pad`, by the digit table A4-24938 */
  number(v: number, width: number, pad: number): number {
    const m = this.m;
    v >>>= 0;
    let wd = s16(width); if (wd > 24) wd = 24;
    let n = 1;
    for (let i = 1; i < 11; i++) if (v >= m.r32(A(POW) + 4 * i)) n++;
    let k = s16(wd - n);
    const out: number[] = [];
    if (k > 0) for (let i = 0; i < k; i++) out.push(pad & 0xff); else k = 0;
    do {
      const p = m.r32(A(POW) + 4 * (n - 1));
      const q = p ? Math.floor(v / p) >>> 0 : 0;
      out.push((q + 0x30) & 0xff);
      v = (v - Math.imul(q, p)) >>> 0;
      n--;
    } while (n);
    return this.puts(out);   // D0: the puts' (CODE+0x22480 / 0x2249C pass it on)
  }
  /** CODE+0x2215E: n times a blank at the cursor without advancing, then the cursor back (from column 0 to the previous row at column y1 - y0, as the game does) */
  backspace(n: number) {
    const m = this.m;
    const a = m.r16(A(ADV)); m.w16(A(ADV), 0);
    for (let i = 0; s16(i) < s16(n); i++) {
      this.putc(0x20);
      const w = this.w();
      if (m.r8(w + 4)) m.w8(w + 4, m.r8(w + 4) - 1);
      else if (m.r8(w + 5)) { m.w8(w + 4, m.r8(this.w() + 3) - m.r8(this.w() + 1)); m.w8(w + 5, m.r8(w + 5) - 1); }
    }
    m.w16(A(ADV), a);
  }

  // ---- the root hunk's small draw routines -----------------------------------------------------------------------------------------------------------------------------
  /** CODE+0x0410A: a box on the current window's border (corners tl tr bl br, edges top bottom left right) */
  box(tl: number, tr: number, bl: number, br: number, top: number, bottom: number, left: number, right: number) {
    const m = this.m;
    const wd = (m.r8(this.w() + 2) - m.r8(this.w())) & 0xff, ht = (m.r8(this.w() + 3) - m.r8(this.w() + 1)) & 0xff;
    this.gotoxy(0, 0); this.putc(tl & 0xff);
    for (let i = 1; i < wd; i = (i + 1) & 0xff) this.putc(top & 0xff);
    this.putc(tr & 0xff);
    for (let i = 1; i < ht; i = (i + 1) & 0xff) { this.gotoxy(0, i); this.putc(left & 0xff); this.gotoxy(wd, i); this.putc(right & 0xff); }
    this.putc(bl & 0xff);
    for (let i = 1; i < wd; i = (i + 1) & 0xff) this.putc(bottom & 0xff);
    const a = m.r16(A(ADV)); m.w16(A(ADV), 0); this.putc(br & 0xff); m.w16(A(ADV), a);
  }
  /** CODE+0x04032: a horizontal rule on `row` from col0 to col1 */
  hline(col0: number, col1: number, row: number) {
    this.gotoxy(col0 & 0xff, row & 0xff); this.putc(6);
    for (let c = (col0 + 1) & 0xff; c < (col1 & 0xff); c = (c + 1) & 0xff) this.putc(5);
    this.putc(7);
  }
  /** CODE+0x04088: a vertical rule in `col` from row0 to row1 */
  vline(row0: number, row1: number, col: number) {
    this.gotoxy(col & 0xff, row0 & 0xff); this.putc(9);
    for (let r = (row0 + 1) & 0xff; r < (row1 & 0xff); r = (r + 1) & 0xff) { this.gotoxy(col & 0xff, r); this.putc(0x0b); }
    this.gotoxy(col & 0xff, row1 & 0xff); this.putc(8);
  }
  /** CODE+0x0422A / 0x0425A: the screen box and the pop-up box */
  box422A() { this.box(1, 2, 3, 4, 5, 5, 0x0b, 0x0b); }
  box425A() { this.box(0x10, 0x11, 0x12, 0x13, 0x0e, 0x0f, 0x14, 0x15); }
  /** CODE+0x042DC: clear the cell rectangle of the current window in its fill pen, through the main pixel window A4-31294 */
  clear(c0: number, r0: number, c1: number, r1: number) {
    const m = this.m;
    const pw0 = this.pw(), keep = m.r8(pw0 + 18);
    m.w32(A(PW), m.r32(A(-31294)));
    this.cmdPen(m.r8(this.w() + 7));
    const w = this.w();
    const x0 = ((m.r8(w) + (c0 & 0xff)) << 3) & 0xffff, y0 = ((m.r8(w + 1) + (r0 & 0xff)) << 3) & 0xffff;
    const x1 = (((m.r8(w) + (c1 & 0xff)) << 3) + 7) & 0xffff, y1 = (((m.r8(w + 1) + (r1 & 0xff)) << 3) + 7) & 0xffff;
    this.fill(x0, y0, x1, y1);
    m.w8(this.pw() + 18, keep);
    m.w32(A(PW), pw0);
    this.cmdPen(keep);
  }

  // ---- FeTty / BcTty compatibility (rules9 / rules11 / rules15 routines draw through these) -------------------------------------------------------------------------
  get advance() { return this.m.r16(A(ADV)); }
  set advance(v: number) { this.m.w16(A(ADV), v); }
  /** the current window as rules9 reads it (only the cursor column is read there) */
  get win() { const me = this; return { get cx() { return me.cx(); } } as { cx: number }; }
  setPage(p: number) { this.cmdPage(p); }
  fillPx(x0: number, y0: number, x1: number, y1: number) { this.fill(x0, y0, x1, y1); }

  /** the start-up's windows (OVL+0x618..0x65E, rules17 `setupScreen`): the rastport pointers, text window (0, 0)-(39, 23) A4-31302, pixel window (0, 0)-(319, 191)
   * A4-31294, both made current. Drawn with no picture (the oracle records from the routine's entry) */
  setupScreen(rp0: number, rp1: number) {
    const m = this.m, pages = this.h.pages;
    this.h.pages = null;
    m.w32(A(RP0P), rp0); m.w32(A(RP1P), rp1); m.w32(A(RPC), rp0);
    m.w32(A(-31302), this.open(0, 0, 0x27, 0x17));
    const gw = this.pixOpen(0, 0, 0x13f, 0xbf); m.w32(A(-31294), gw);
    this.pixSelect(gw); this.select(m.r32(A(-31302)));
    this.h.pages = pages;
  }
}
