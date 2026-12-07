/**
 * Might and Magic II (Amiga): the game's text screen, the model its draw routines write into (game-rules 18). The screen is a 40 x 24 grid of 8 x 8 cells drawn with the
 * game's own font (`fonts/mm2/8`, baseline 6) on a 320 x 200, 5-plane screen; a cell (col, row) has its top-left pixel at (8 * col, 8 * row + 8) (the 192-row pixel window
 * starts at y = 8). Windows are cell rectangles with a cursor, a pen, a fill pen and flags (the window records the game allocates with CODE+0x21624, read through
 * A4-24984). What each primitive does is code-read from the routines named below; the composed result is harness-verified against the game (`uiscreen` vectors,
 * `screen.test.ts`).
 */

/** one cell: character code, foreground pen, background pen, draw mode (1 = JAM2, 5 = JAM2 | INVERSVID, 0 = JAM1: the background is not drawn) */
export interface Cell { ch: number; fg: number; bg: number; mode: number }

export interface TextWindow { x0: number; y0: number; x1: number; y1: number; cx: number; cy: number; pen: number; bpen: number; flags: number }

export const COLS = 40, ROWS = 24;
const POW = [1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 1410065408];
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
/** screen pixel of a cell's top-left corner */
export const cellX = (col: number) => col * 8;
export const cellY = (row: number) => row * 8 + 8;

export class TextScreen {
  /** the two pages the game draws on (graphics driver CODE+0x22C24 command 1 picks one; 8 and 9 copy between them through BltBitMap); page 0 is the one on screen */
  readonly pages: (Cell | null)[][][] = [0, 1].map(() => Array.from({ length: ROWS }, () => new Array<Cell | null>(COLS).fill(null)));
  /** the visible page */
  get cells(): (Cell | null)[][] { return this.pages[0]; }
  /** the page the text layer draws on (A4-24974) */
  page = 0;
  win: TextWindow;
  /** A4-24966: putc advances the cursor (the box drawer clears it for its last corner) */
  advance = 1;
  /** A4-854: the background pen last handed to the rastports (0xFF = draw without background) and their BPen */
  private bcache = 0;
  private rpB = 0;
  /** each page's rastport APen, and the pixel window's fill pen byte (+0x12) that Text() compares the window pen with before it sets the APen (CODE+0x222CC) */
  private apen = [0, 0];
  private fillField = 0;

  constructor(win?: Partial<TextWindow>) {
    // the overlay's start-up window (OVL+0x618: CODE+0x21624(0, 0, 39, 23)): pen 1, fill pen 0
    this.win = { x0: 0, y0: 0, x1: 39, y1: 23, cx: 0, cy: 0, pen: 1, bpen: 0, flags: 0, ...win };
  }
  /** the text layer's pen caches as the game's memory and rastports hold them (a routine drawn from the middle of play: `tools/mm2/remake/lines.ts`):
   * A4-854 (`bcache`), the rastports' BPen (`rpB`) and APen per page, the pixel window's fill pen byte (+0x12) */
  setPens(p: { bcache: number; rpB: number; apen: [number, number]; fillField: number }) {
    this.bcache = p.bcache & 0xff; this.rpB = p.rpB & 0xff; this.apen = [p.apen[0] & 0xff, p.apen[1] & 0xff]; this.fillField = p.fillField & 0xff;
  }
  /** a new current window (CODE+0x21B9A); the cursor starts at its top-left */
  select(w: TextWindow) { this.win = w; }

  /** CODE+0x221DC: draw `codes` at the cursor in one Text() call (no clipping to the window; cells past the screen edge are lost) */
  private draw(codes: number[]) {
    const w = this.win;
    let mode = w.flags & 8 ? 5 : 1;
    if (w.bpen !== this.bcache) { this.bcache = w.bpen; if (this.bcache !== 0xff) this.rpB = this.bcache; }
    if (this.bcache === 0xff) mode = 0;
    if (w.pen !== this.fillField) this.apen[this.page] = w.pen;
    const fg = this.apen[this.page];
    const r = (w.y0 + w.cy) & 0xff, c0 = (w.x0 + w.cx) & 0xff, cells = this.pages[this.page];
    codes.forEach((ch, i) => { if (r < ROWS && c0 + i < COLS) cells[r][c0 + i] = { ch, fg, bg: this.rpB, mode }; });
    // CODE+0x2232C: a pen other than the fill field is handed back to the fill field after the Text() call
    if (w.pen !== this.fillField) this.apen[this.page] = this.fillField;
  }
  /** graphics driver command 2 (CODE+0x22CF0): both rastports' APen */
  private setPen(p: number) { this.apen[0] = this.apen[1] = p & 0xff; }
  /** fill cells of the current page with `pen` (CODE+0x217BA through the pixel window: one Move/Draw per pixel line, command 4) */
  private fill(c0: number, r0: number, c1: number, r1: number, pen: number) {
    this.setPen(pen);
    const cells = this.pages[this.page];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (r >= 0 && r < ROWS && c >= 0 && c < COLS) cells[r][c] = { ch: 0x20, fg: pen, bg: pen, mode: 1 };
  }
  /** CODE+0x21704: the pixel window's fill pen (both rastports' APen) */
  fillPen(p: number) { this.fillField = p & 0xff; this.setPen(p); }
  /** CODE+0x217BA: fill the pixel rectangle (x0, y0)-(x1, y1) of the pixel window (y = 0 is screen line 8) with the current APen: a cell row is covered when its last pixel line is */
  fillPx(x0: number, y0: number, x1: number, y1: number) {
    const cl = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
    x0 = cl(x0, 319); x1 = cl(x1, 319); y0 = cl(y0, 191); y1 = cl(y1, 191);
    const cells = this.pages[this.page], pen = this.apen[this.page];
    for (let r = 0; r < ROWS; r++) {
      const y = 8 * r + 7; if (y < y0 || y > y1) continue;
      for (let c = Math.min(x0, x1) >> 3; c <= Math.max(x0, x1) >> 3; c++) cells[r][c] = { ch: 0x20, fg: pen, bg: pen, mode: 1 };
    }
  }
  /** graphics driver command 1 (CODE+0x22CCC): the page the text layer draws on */
  setPage(p: number) { this.page = p & 1; }
  /** command 9 (CODE+0x22F88): the whole of page `src` onto page `dst` */
  copyPage(src: number, dst: number) { this.pages[dst] = this.pages[src].map(r => r.slice()); }
  /** command 8 (CODE+0x22EAA): the pixel rectangle (x0, y0)-(x1, y1) (pixel window coordinates) of page `src` onto page `dst`: the cells whose top-left pixel is inside */
  copyRect(src: number, dst: number, x0: number, y0: number, x1: number, y1: number) {
    const S = this.pages[src], D = this.pages[dst];
    for (let r = 0; r < ROWS; r++) {
      if (8 * r < y0 || 8 * r > y1) continue;
      for (let c = 0; c < COLS; c++) if (8 * c >= x0 && 8 * c <= x1) D[r][c] = S[r][c];
    }
  }

  /** the pop-up windows' save-under (graphics driver commands 0x0B / 0x0C, CODE+0x2303A / 0x231F6): the cells of the drawing page whose top-left pixel
   * (pixel-window coordinates: a cell row's top is 8 * row) lies in (x0, y0)-(x1, y1), and putting them back on the same page */
  saveCells(x0: number, y0: number, x1: number, y1: number): { page: number; cells: [number, number, Cell | null][] } {
    const P = this.pages[this.page], cells: [number, number, Cell | null][] = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (8 * c >= x0 && 8 * c <= x1 && 8 * r >= y0 && 8 * r <= y1) cells.push([r, c, P[r][c]]);
    return { page: this.page, cells };
  }
  restoreCells(s: unknown) {
    const v = s as { page: number; cells: [number, number, Cell | null][] } | null;
    if (!v) return;
    for (const [r, c, cell] of v.cells) this.pages[v.page][r][c] = cell;
  }

  /** CODE+0x22108 (with CODE+0x21524's clamp to the 40 x 24 screen): cursor to (col, row) of the current window */
  gotoxy(col: number, row: number) { this.win.cx = Math.min(col & 0xff, COLS - 1); this.win.cy = Math.min(row & 0xff, ROWS - 1); }
  /** CODE+0x22076 */
  pen(p: number) { this.win.pen = p & 0xff; }
  /** CODE+0x220BE: inverse video on / off (window flag bit 3) */
  inverse(on: boolean) { this.win.flags = on ? this.win.flags | 8 : this.win.flags & 0xf7; }

  /** CODE+0x218EA */
  putc(ch: number) {
    const w = this.win;
    if (ch === 0x100) { this.fill(w.x0, w.y0, w.x1, w.y1, w.bpen); w.cx = 0; w.cy = 0; this.setPen(this.fillField); }
    else if (ch === 0x0d || ch === 0x0a) { w.cx = 0; if (ch === 0x0a) w.cy = (w.cy + 1) & 0xff; }
    else {
      this.draw([ch & 0xff]);
      if (this.advance) { w.cx = (w.cx + 1) & 0xff; if (w.cx > w.x1 - w.x0) { w.cx = 0; w.cy = (w.cy + 1) & 0xff; } }
    }
    if (w.cy > w.y1 - w.y0) { this.scroll(); w.cy = (w.cy - 1) & 0xff; }
  }
  /** CODE+0x21822: the window scrolls up one row (hyp: the routine's blit, not exercised by the harnessed screens) and the bottom row is filled */
  private scroll() {
    const w = this.win;
    const P = this.pages[this.page];
    for (let r = w.y0; r < w.y1; r++) for (let c = w.x0; c <= w.x1; c++) if (r + 1 < ROWS && c < COLS) P[r][c] = P[r + 1][c];
    this.fill(w.x0, w.y1, w.x1, w.y1, w.bpen);
  }
  /** CODE+0x2215E: `n` times: a blank at the cursor (without advancing), then the cursor one cell back; from column 0 it goes to the previous row at column y1 - y0
   * (the routine subtracts the window's row bytes +3 / +1, not the column bytes: kept as the game does it) */
  backspace(n: number) {
    const w = this.win, a = this.advance; this.advance = 0;
    for (let i = 0; i < n; i++) {
      this.putc(0x20);
      if (w.cx) w.cx = (w.cx - 1) & 0xff;
      else if (w.cy) { w.cx = (w.y1 - w.y0) & 0xff; w.cy = (w.cy - 1) & 0xff; }
    }
    this.advance = a;
  }
  /** CODE+0x220E2: the window's line mode (flags bits 0-1; 2 centres each line); values above 2 are ignored */
  lineMode(v: number) { if (v <= 2) this.win.flags = (this.win.flags & 0xfc) | v; }
  /** CODE+0x22376: a NUL-terminated string; '\n' moves to the next row; window flags & 3 == 2 centres each line */
  puts(s: ArrayLike<number>) {
    const w = this.win;
    let p = 0;
    while (p < s.length && s[p] !== 0) {
      let q = p; while (q < s.length && s[q] !== 0 && s[q] !== 0x0a) q++;
      const len = q - p;
      if ((w.flags & 3) === 2) this.gotoxy(((((w.x1 - w.x0) - (len - 1)) << 16) >> 16) >> 1, w.cy);
      this.draw(Array.from({ length: len }, (_, i) => s[p + i]));
      if (q < s.length && s[q] === 0x0a) { this.putc(0x0a); q++; while (q < s.length && s[q] === 0x0a) { this.putc(0x0a); q++; } }
      else { w.cx = (w.cx + len) & 0xff; if (w.cx > w.x1 - w.x0) { w.cx = 0; w.cy = (w.cy + 1) & 0xff; } }
      p = q;
    }
  }
  /** CODE+0x22480 -> 0x2249C: an unsigned long right-aligned in `width` (at most 24) cells, padded with `pad`. The digit count comes from the power table
   * A4-0x616A, whose eleventh entry is 10^10 mod 2^32 (1410065408): values from there on get eleven digits, the first being value / 1410065408 + '0' */
  number(v: number, width: number, pad: number) {
    v >>>= 0;
    const wd = Math.min(s16(width), 24);
    let n = 1; for (let i = 1; i <= 10; i++) if (v >= POW[i]) n++;
    const out: number[] = new Array<number>(Math.max(0, wd - n)).fill(pad & 0xff);
    for (let k = n - 1; k >= 0; k--) { const q = Math.floor(v / POW[k]) >>> 0; out.push((q + 0x30) & 0xff); v = (v - Math.imul(q, POW[k])) >>> 0; }
    this.puts(out);
  }
  /** CODE+0x042DC: clear the cell rectangle (col0, row0)-(col1, row1) of the current window with its fill pen (the APen goes back to the pixel window's fill pen after) */
  clear(c0: number, r0: number, c1: number, r1: number) { const w = this.win; this.fill(w.x0 + c0, w.y0 + r0, w.x0 + c1, w.y0 + r1, w.bpen); this.setPen(this.fillField); }
  /** CODE+0x0410A: a box on the current window's border: corners tl, tr, bl, br, then top, bottom, left, right edge codes */
  box(tl: number, tr: number, bl: number, br: number, top: number, bottom: number, left: number, right: number) {
    const w = this.win, wd = (w.x1 - w.x0) & 0xff, ht = (w.y1 - w.y0) & 0xff;
    this.gotoxy(0, 0); this.putc(tl);
    for (let i = 1; i < wd; i++) this.putc(top);
    this.putc(tr);
    for (let i = 1; i < ht; i++) { this.gotoxy(0, i); this.putc(left); this.gotoxy(wd, i); this.putc(right); }
    this.putc(bl);   // the cursor is on the bottom row after the last right edge's wrap (hyp: as the routine relies on)
    for (let i = 1; i < wd; i++) this.putc(bottom);
    const a = this.advance; this.advance = 0; this.putc(br); this.advance = a;
  }
  /** CODE+0x04032: a horizontal rule on `row` from col0 to col1 (left junction, line, right junction) */
  hline(col0: number, col1: number, row: number) {
    this.gotoxy(col0, row); this.putc(0x06);
    for (let c = col0 + 1; c < col1; c++) this.putc(0x05);
    this.putc(0x07);
  }
  /** CODE+0x04088: a vertical rule in `col` from row0 to row1 (top junction, line, bottom junction) */
  vline(row0: number, row1: number, col: number) {
    this.gotoxy(col, row0); this.putc(0x09);
    for (let r = row0 + 1; r < row1; r++) { this.gotoxy(col, r); this.putc(0x0b); }
    this.gotoxy(col, row1); this.putc(0x08);
  }
}
