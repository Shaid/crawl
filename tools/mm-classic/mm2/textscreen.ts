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
/** screen pixel of a cell's top-left corner */
export const cellX = (col: number) => col * 8;
export const cellY = (row: number) => row * 8 + 8;

export class TextScreen {
  readonly cells: (Cell | null)[][] = Array.from({ length: ROWS }, () => new Array<Cell | null>(COLS).fill(null));
  win: TextWindow;
  /** A4-24966: putc advances the cursor (the box drawer clears it for its last corner) */
  advance = 1;
  /** A4-854: the background pen last handed to the rastport (0xFF = draw without background) and the rastport's own BPen */
  private bcache = 0;
  private rpB = 0;

  constructor(win?: Partial<TextWindow>) {
    // the overlay's start-up window (OVL+0x618: CODE+0x21624(0, 0, 39, 23)): pen 1, fill pen 0
    this.win = { x0: 0, y0: 0, x1: 39, y1: 23, cx: 0, cy: 0, pen: 1, bpen: 0, flags: 0, ...win };
  }
  /** a new current window (CODE+0x21B9A); the cursor starts at its top-left */
  select(w: TextWindow) { this.win = w; }

  /** CODE+0x221DC: draw `codes` at the cursor in one Text() call (no clipping to the window; cells past the screen edge are lost) */
  private draw(codes: number[]) {
    const w = this.win;
    let mode = w.flags & 8 ? 5 : 1;
    if (w.bpen !== this.bcache) { this.bcache = w.bpen; if (this.bcache !== 0xff) this.rpB = this.bcache; }
    if (this.bcache === 0xff) mode = 0;
    const r = (w.y0 + w.cy) & 0xff, c0 = (w.x0 + w.cx) & 0xff;
    codes.forEach((ch, i) => { if (r < ROWS && c0 + i < COLS) this.cells[r][c0 + i] = { ch, fg: w.pen, bg: this.rpB, mode }; });
  }
  /** fill cells with the fill pen (CODE+0x217BA through the pixel window: one Move/Draw per pixel line) */
  private fill(c0: number, r0: number, c1: number, r1: number, pen: number) {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (r >= 0 && r < ROWS && c >= 0 && c < COLS) this.cells[r][c] = { ch: 0x20, fg: pen, bg: pen, mode: 1 };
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
    if (ch === 0x100) { this.fill(w.x0, w.y0, w.x1, w.y1, w.bpen); w.cx = 0; w.cy = 0; }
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
    for (let r = w.y0; r < w.y1; r++) for (let c = w.x0; c <= w.x1; c++) if (r + 1 < ROWS && c < COLS) this.cells[r][c] = this.cells[r + 1][c];
    this.fill(w.x0, w.y1, w.x1, w.y1, w.bpen);
  }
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
  /** CODE+0x22480 -> 0x2249C: an unsigned number right-aligned in `width` (at most 24) cells, padded with `pad` */
  number(v: number, width: number, pad: number) {
    const digits = String(v >>> 0), wd = Math.min(width, 24);
    const padN = Math.max(0, wd - digits.length);
    this.puts([...new Array<number>(padN).fill(pad & 0xff), ...[...digits].map(d => d.charCodeAt(0))]);
  }
  /** CODE+0x042DC: clear the cell rectangle (col0, row0)-(col1, row1) of the current window with its fill pen */
  clear(c0: number, r0: number, c1: number, r1: number) { const w = this.win; this.fill(w.x0 + c0, w.y0 + r0, w.x0 + c1, w.y0 + r1, w.bpen); }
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
