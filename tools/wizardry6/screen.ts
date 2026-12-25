/**
 * Wizardry 6 (Amiga) play screen: a port of Bane's text-cell window system and the routines that draw the exploration screen
 * around the 3D view (game-rules section 15, pass 10). Harness-checked against the game's own code under Unicorn
 * (`oracle/screen.py`, `__tests__/screen.test.ts`): the whole 320x200 display, pixel for pixel.
 *
 * The screen is a 40 x 25 grid of 8 x 8 cells. Every window (`W6Win`, the game's 16-byte header + 2 bytes per cell) owns the cells of
 * its outer rectangle that no higher window covers; an owner map (one byte per cell: bit 7 = needs drawing, low 7 bits = the 1-based
 * place of the owner in the z-ordered window list) says who draws each cell. Cells are drawn by the CPU into the display BitMap:
 *  - attribute low nibble 0: a WFONT0 glyph (1 bpp, 8 bytes), the high nibble is the colour (plane p gets the glyph when bit 4+p is set),
 *  - attribute 1..4: a 4-plane tile of WFONT1..4 (32 bytes, plane-major); portraits are installed into font 2 at tile 72 + 9 * position,
 *  - a "raw" window (flag bit 1, no cell buffer) copies its cells from the drawing BitMap (where the maze view is rendered),
 *  - a cell nobody owns is filled with colour 8.
 * Names follow the disassembly labels (LAB_xxxx, CODE offsets of `Bane`).
 */

export const COLS = 40, ROWS = 25, PLANE = 8000;

/** the 16 colours the screen is shown in: the .PIC palette (pic-format.ts PIC_PALETTE, `palettes/pic.json`); that the play screen uses it is hyp (no capture of the copper list in play) */
export const SCREEN_PALETTE: readonly { r: number; g: number; b: number }[] = [0x000, 0xfff, 0x55f, 0xf5f, 0xf55, 0xff5, 0x5f5, 0x5ff, 0x555, 0xaaa, 0x00a, 0xa0a, 0xa00, 0xa50, 0x0a0, 0x0aa]
  .map(v => ({ r: ((v >> 8) & 15) * 17, g: ((v >> 4) & 15) * 17, b: (v & 15) * 17 }));

export interface W6Win {
  w: number; h: number; x: number; y: number; prio: number; flags: number; cx: number; cy: number;
  /** +8..+15: top-left, top, top-right, left, right, bottom-left, bottom, bottom-right border tiles (WFONT1), 0 = none */
  border: number[];
  /** +16: w*h cells of [char, attribute]; empty for a raw window */
  cells: Uint8Array;
}

/** WFONT0 (1,024 bytes) and WFONT1..4 (4,096 each) laid out as the game allocates them (CODE+0x1688 table), so an index past one font reads the next. */
export class W6Fonts {
  readonly mem = new Uint8Array(1024 + 4 * 4096 + 8192);
  constructor(files?: { wfont: Uint8Array[] }) {
    if (files) files.wfont.forEach((f, k) => this.load(k, f));
  }
  /** LAB_0125 (CODE+0x1e38): font k's file into its buffer */
  load(k: number, data: Uint8Array): void {
    const n = k === 0 ? 1024 : 4096;
    this.mem.set(data.subarray(0, n), this.base(k));
  }
  base(k: number): number { return k === 0 ? 0 : 1024 + (Math.min(Math.max(k, 1), 4) - 1) * 4096; }
  /** LAB_012C (CODE+0x1e9a): copy `count` 32-byte tiles into font `font` (1..4) from tile `first` */
  install(font: number, first: number, src: Uint8Array, count: number): void {
    const f = font === 1 || font === 2 || font === 3 ? font : 4;
    this.mem.set(src.subarray(0, count * 32), this.base(f) + first * 32);
  }
  copy(): W6Fonts { const c = new W6Fonts(); c.mem.set(this.mem); return c; }
}

/**
 * Remake addition (not the game's): one bit a pixel for each drawing BitMap, set where the cel drawer (combat-screen.ts `drawCels`) put a picture, so that the shell
 * can tell a figure from the 3D view behind it (remake/monster-art.ts). Nothing of the game reads it.
 */
export const coverOf = new WeakMap<Uint8Array, Uint8Array>();
export class W6Screen {
  /** display BitMap, 4 planes of 40 x 200 bytes */
  readonly disp = new Uint8Array(4 * PLANE);
  /** drawing BitMap (the view and full-screen pictures are drawn here, raw windows copy from it) */
  readonly draw = new Uint8Array(4 * PLANE);
  readonly owner = new Uint8Array(COLS * ROWS);
  readonly list: W6Win[] = [];
  /** LAB_00CB: inverse flag of the next text glyph */
  private inverse = false;
  readonly fonts: W6Fonts;
  /** the cover bits of `draw`; and, as last presented, the cover bits and the picture */
  readonly cover = new Uint8Array(PLANE); readonly shownCover = new Uint8Array(PLANE); readonly shown = new Uint8Array(4 * PLANE);
  constructor(fonts: W6Fonts) { this.fonts = fonts; coverOf.set(this.draw, this.cover); }
  /** the 3D view was drawn again over this rectangle (pixels, x and w in eights) */
  uncover(x: number, y: number, w: number, h: number): void { for (let r = y; r < y + h; r++) this.cover.fill(0, r * 40 + (x >> 3), r * 40 + ((x + w) >> 3)); }

  private index(win: W6Win): number { const i = this.list.indexOf(win); return i < 0 ? 0 : i + 1; }

  /** whether the cell (x, y) of the screen is `win`'s (no higher window covers it): for the shell's layers, which paint outside this system */
  owns(win: W6Win, x: number, y: number): boolean {
    const idx = this.index(win);
    return idx > 0 && (this.owner[y * COLS + x]! & 0x7f) === idx;
  }

  /** LAB_01F3: the outer rectangle (window plus the border sides it has) */
  private outer(win: W6Win): { x: number; y: number; w: number; h: number } {
    let x = win.x, y = win.y, w = win.w, h = win.h;
    if (win.border[1]) { y--; h++; }
    if (win.border[3]) { x--; w++; }
    if (win.border[6]) h++;
    if (win.border[4]) w++;
    return { x, y, w, h };
  }

  /** LAB_000E (CODE+0x13c): window(x, y, w, h, prio, border, flags, flush) */
  create(x: number, y: number, w: number, h: number, prio: number, border: number, flags: number, flush = 0): W6Win {
    const win: W6Win = { w: w & 0xff, h: h & 0xff, x: x & 0xff, y: y & 0xff, prio: prio & 0xff, flags: flags & 0xff, cx: 0, cy: 0, border: [0, 0, 0, 0, 0, 0, 0, 0], cells: new Uint8Array(flags & 2 ? 0 : w * h * 2) };
    const b = border << 16 >> 16;
    if (b === -2) win.border = [0x1b, 0x1b, 0x1c, 0x1b, 0x1c, 0x1b, 0x1b, 0x1c];
    else if (b === -3) win.border = [0x1a, 0x1b, 0x1b, 0x1a, 0x1b, 0x1a, 0x1b, 0x1b];
    else if (b === -4) win.border = [0, 0, 0x1c, 0, 0x1c, 0, 0, 0x1c];
    else if (b === -5) win.border = [0x23, 0x23, 0x23, 0, 0, 0, 0, 0];
    else if (b !== -1) win.border = Array.from({ length: 8 }, (_, k) => (border + k) & 0xff);
    this.insert(win);
    if (!(win.flags & 2)) this.fill(win, 0x20, 0, 0);
    if (flush) this.flush();
    return win;
  }

  /** LAB_01E7 (CODE+0x3100): insert by priority (after every window of equal or higher priority), renumber the map, claim the free and lower cells */
  private insert(win: W6Win): void {
    const p = win.prio << 24 >> 24;
    let i = 0;
    while (i < this.list.length && !(p > (this.list[i]!.prio << 24 >> 24))) i++;
    this.list.splice(i, 0, win);
    const idx = i + 1;
    for (let k = 0; k < this.owner.length; k++) if ((this.owner[k]! & 0x7f) >= idx) this.owner[k] = (this.owner[k]! + 1) & 0xff;
    if (win.flags & 1) return;
    const o = this.outer(win);
    for (let r = 0; r < o.h; r++) for (let c = 0; c < o.w; c++) {
      const k = (o.y + r) * COLS + o.x + c, v = this.owner[k]! & 0x7f;
      if (v === 0 || !(idx > v)) this.owner[k] = 0x80 | idx;
    }
  }

  /** LAB_0219 (CODE+0x34b0): fill every cell with one character; marks the window's cells for drawing, cursor home */
  fill(win: W6Win, ch: number, font: number, colour: number): void {
    if (win.flags & 2) return;
    const idx = this.index(win);
    if (!idx) return;
    win.cx = 0; win.cy = 0;
    for (let k = 0; k < this.owner.length; k++) if ((this.owner[k]! & 0x7f) === idx) this.owner[k] = 0x80 | idx;
    const attr = font & 0xffff ? font & 0xff : (colour << 4) & 0xff;
    for (let k = 0; k < win.w * win.h; k++) { win.cells[2 * k] = ch & 0xff; win.cells[2 * k + 1] = attr; }
  }

  /** LAB_001F (CODE+0x3ae): cursor = (x mod w, y mod h), unsigned 16-bit */
  gotoxy(win: W6Win, x: number, y: number): void { win.cx = (x & 0xffff) % win.w; win.cy = (y & 0xffff) % win.h; }

  private advance(win: W6Win): void {
    let cx = (win.cx + 1) & 0xff;
    if (!((cx << 24 >> 24) < (win.w << 24 >> 24))) { cx = 0; win.cy = (win.cy + 1) & 0xff; }
    win.cx = cx;
    if (!((win.cy << 24 >> 24) < (win.h << 24 >> 24))) win.cy = 0;
  }

  /** LAB_013B (CODE+0x1ff6): a tile of font 1..4 at the cursor */
  putTile(win: W6Win, ch: number, font: number): void {
    const idx = this.index(win);
    if (!idx) return;
    const c = 2 * (win.cy * win.w + win.cx);
    win.cells[c] = ch & 0xff; win.cells[c + 1] = font & 0xff;
    if (!(win.flags & 1)) {
      const k = (win.y + win.cy) * COLS + win.x + win.cx;
      if ((this.owner[k]! & 0x7f) === idx) { this.owner[k] = idx; this.drawTile((win.y + win.cy) * 320 + win.x + win.cx, ch & 0xff, font & 0xff); }
    }
    this.advance(win);
  }

  /** LAB_0133 (CODE+0x1eee): a WFONT0 glyph in `colour` at the cursor (a negative colour draws it inverse, once) */
  putText(win: W6Win, ch: number, colour: number): void {
    let col = colour & 0xffff;
    if (col & 0x8000) { this.inverse = !this.inverse; col = (-col) & 0xffff; }
    const idx = this.index(win);
    if (!idx) { this.inverse = false; return; }
    const c = 2 * (win.cy * win.w + win.cx), attr = (col << 4) & 0xff;
    win.cells[c] = ch & 0xff; win.cells[c + 1] = attr;
    if (!(win.flags & 1)) {
      const k = (win.y + win.cy) * COLS + win.x + win.cx;
      if ((this.owner[k]! & 0x7f) === idx) {
        this.owner[k] = idx | (this.inverse ? 0x80 : 0);
        this.drawText((win.y + win.cy) * 320 + win.x + win.cx, ch & 0xff, attr);
      }
    }
    this.advance(win);
    this.inverse = false;
  }

  /** LAB_0144 (CODE+0x2106) */
  putsTile(win: W6Win, s: Uint8Array | string, font: number): void { for (const ch of bytesOf(s)) { if (!ch) break; this.putTile(win, ch, font); } }
  /** LAB_0141 (CODE+0x20d4) */
  putsText(win: W6Win, s: Uint8Array | string, colour: number): void { for (const ch of bytesOf(s)) { if (!ch) break; this.putText(win, ch, colour); } }

  /** LAB_0205 (CODE+0x3328): defer the window; its cells go back to whoever is below */
  begin(win: W6Win): void {
    win.flags |= 1;
    const idx = this.index(win);
    if (!idx) return;
    for (let k = 0; k < this.owner.length; k++) if ((this.owner[k]! & 0x7f) === idx) this.owner[k] = 0x80;
    for (let j = idx; j < this.list.length; j++) {
      const w = this.list[j]!;
      if (w.flags & 1) continue;
      const o = this.outer(w);
      for (let r = 0; r < o.h; r++) for (let c = 0; c < o.w; c++) {
        const k = (o.y + r) * COLS + o.x + c;
        if (!(this.owner[k]! & 0x7f)) this.owner[k] = 0x80 | (j + 1);
      }
    }
  }

  /** LAB_0210 (CODE+0x33f8): undefer; the window takes back its cells (drawn at the next flush) */
  end(win: W6Win): void {
    win.flags &= 0xfe;
    const idx = this.index(win);
    if (!idx) return;
    const o = this.outer(win);
    for (let r = 0; r < o.h; r++) for (let c = 0; c < o.w; c++) {
      const k = (o.y + r) * COLS + o.x + c, v = this.owner[k]! & 0x7f;
      if (v === 0 || !(v < idx)) this.owner[k] = 0x80 | idx;
    }
  }

  /** LAB_01A7 (CODE+0x2b8c): draw the window's cells (and border) that are marked */
  redraw(win: W6Win): void {
    const i0 = this.index(win);
    if (!i0) return;
    const d4 = 0x80 | i0;
    for (let r = 0; r < win.h; r++) for (let c = 0; c < win.w; c++) {
      const k = (win.y + r) * COLS + win.x + c;
      if (this.owner[k] !== d4) continue;
      this.owner[k] = d4 & 0x7f;
      const a6 = (win.y + r) * 320 + win.x + c;
      if (win.flags & 2) { this.copyRaw(a6); continue; }
      const ch = win.cells[2 * (r * win.w + c)]!, attr = win.cells[2 * (r * win.w + c) + 1]!;
      const lo = attr & 0x0f;
      if (lo === 0) this.drawText(a6, ch, attr);
      else if (lo <= 4) this.drawTile(a6, ch, attr);
    }
    const b = win.border;
    if (!b[1] && !b[3] && !b[4] && !b[6]) return;
    const o = this.outer(win);
    // the game's walk over the border (pointers carried from row to row as LAB_01AF..LAB_01BF do)
    let rowK = o.y * COLS + o.x, rowA = o.y * 320 + o.x, k = rowK, a6 = rowA, hLeft = o.h;
    const put = (ch: number) => { if (this.owner[k] === d4) { this.owner[k] = d4 & 0x7f; this.drawTile(a6, ch, 1); } a6++; k++; };
    if (b[1]) {
      let n = o.w; hLeft--;
      if (b[0]) { n--; put(b[0]); }
      if (b[2]) n--;
      do { put(b[1]); n--; } while (n !== 0);
      if (b[2]) put(b[2]);
      rowK += COLS; k = rowK; rowA += 320; a6 = rowA;
    }
    const inner = o.w - 1;
    if (b[3] || b[4]) {
      if (b[6]) hLeft--;
      do {
        let n = inner;
        if (b[3]) { put(b[3]); n--; }
        if (b[4]) { a6 += n; k += n; put(b[4]); }
        rowK += COLS; k = rowK; rowA += 320; a6 = rowA;
        hLeft--;
      } while (hLeft !== 0);
    }
    if (b[6]) {
      let n = o.w;
      if (b[5]) { put(b[5]); n--; }
      if (b[7]) n--;
      do { put(b[6]); n--; } while (n !== 0);
      if (b[7]) put(b[7]);
    }
  }

  /** LAB_019E (CODE+0x2ad2): redraw every window in list order, then fill the marked cells nobody owns with colour 8 */
  flush(): void {
    for (const w of [...this.list]) this.redraw(w);
    for (let k = 0; k < this.owner.length; k++) {
      if (this.owner[k] !== 0x80) continue;
      this.owner[k] = 0;
      const a6 = Math.floor(k / COLS) * 320 + (k % COLS);
      for (let p = 0; p < 4; p++) for (let r = 0; r < 8; r++) this.disp[p * PLANE + a6 + r * 40] = p === 3 ? 0xff : 0;
    }
  }

  /**
   * LAB_01F8 (CODE+0x3238): take the window out of the list. Owner places after it move up one, its own cells become unowned-and-marked (0x80), and every
   * later window that is not deferred claims the unowned cells of its outer rectangle (marked, drawn at the next flush).
   */
  remove(win: W6Win): void {
    const idx = this.index(win);
    if (!idx) return;
    this.list.splice(idx - 1, 1);
    for (let k = 0; k < this.owner.length; k++) {
      const v = this.owner[k]! & 0x7f;
      if (v > idx) this.owner[k] = (this.owner[k]! - 1) & 0xff;
      else if (v === idx) this.owner[k] = 0x80;
    }
    for (let j = idx - 1; j < this.list.length; j++) {
      const w = this.list[j]!;
      if (w.flags & 1) continue;
      const o = this.outer(w);
      for (let r = 0; r < o.h; r++) for (let c = 0; c < o.w; c++) {
        const k = (o.y + r) * COLS + o.x + c;
        if (!(this.owner[k]! & 0x7f)) this.owner[k] = 0x80 | (j + 1);
      }
    }
  }

  /** LAB_001B (CODE+0x366): remove the window (and free it); flush when asked */
  destroy(win: W6Win, flush: number): void { this.remove(win); if (flush) this.flush(); }

  /** LAB_001D (CODE+0x38c): fill the window with blanks (LAB_0218: character 0x20, WFONT0 colour 0); redraw it when asked */
  clear(win: W6Win, redraw: number): void { this.fill(win, 0x20, 0, 0); if (redraw) this.redraw(win); }

  /** LAB_0286 (CODE+0x40d0): the window's inner rectangle from the drawing BitMap to the display (the game's custom-blitter copy) */
  present(win: W6Win): void {
    for (let p = 0; p < 4; p++) for (let r = win.y * 8; r < (win.y + win.h) * 8; r++) {
      const o = p * PLANE + r * 40 + win.x;
      this.disp.set(this.draw.subarray(o, o + win.w), o); this.shown.set(this.draw.subarray(o, o + win.w), o);
    }
    for (let r = win.y * 8; r < (win.y + win.h) * 8; r++) { const o = r * 40 + win.x; this.shownCover.set(this.cover.subarray(o, o + win.w), o); }
  }

  /** LAB_0066 (CODE+0xbba): fill with the divider tile (28 in the row-18 window, else 30) of font 3 and draw */
  fillDivider(win: W6Win, row18: W6Win, keep = 0): void {
    if (!keep) this.begin(win);
    this.fill(win, win === row18 ? 28 : 30, 3, 0);
    this.redraw(win);
    if (!keep) this.end(win);
  }

  /** LAB_006B (CODE+0xc10): one divider tile (29 in the row-18 window, else 31) at column 19 */
  dividerMark(win: W6Win, row18: W6Win, keep = 0): void {
    if (!keep) this.begin(win);
    this.gotoxy(win, 0x13, 0);
    this.putTile(win, win === row18 ? 29 : 31, 3);
    if (!keep) this.end(win);
  }

  /** LAB_01D6: a 4-plane tile */
  private drawTile(a6: number, ch: number, font: number): void {
    const f = font === 1 || font === 2 || font === 3 ? font : 4;
    const src = this.fonts.base(f) + ch * 32;
    for (let p = 0; p < 4; p++) for (let r = 0; r < 8; r++) this.disp[p * PLANE + a6 + r * 40] = this.fonts.mem[src + p * 8 + r] ?? 0;
  }

  /** LAB_01C5: a WFONT0 glyph; plane p takes it when bit 4+p of the attribute is set (inverted while the inverse flag is on), else 0 */
  private drawText(a6: number, ch: number, attr: number): void {
    const src = ch * 8;
    for (let p = 0; p < 4; p++) {
      const on = (attr >> (4 + p)) & 1;
      for (let r = 0; r < 8; r++) {
        const g = this.fonts.mem[src + r] ?? 0;
        this.disp[p * PLANE + a6 + r * 40] = on ? (this.inverse ? ~g & 0xff : g) : 0;
      }
    }
  }

  /** LAB_01E2: a raw window's cell from the drawing BitMap */
  private copyRaw(a6: number): void {
    for (let p = 0; p < 4; p++) for (let r = 0; r < 8; r++) this.disp[p * PLANE + a6 + r * 40] = this.draw[p * PLANE + a6 + r * 40]!;
  }

  /** the display as one palette index per pixel (320 x 200) */
  indices(): Uint8Array {
    const out = new Uint8Array(320 * 200);
    for (let p = 0; p < 4; p++) for (let i = 0; i < PLANE; i++) {
      const v = this.disp[p * PLANE + i]!;
      if (!v) continue;
      for (let b = 0; b < 8; b++) if (v & (0x80 >> b)) out[i * 8 + b]! |= 1 << p;
    }
    return out;
  }

  /** put a 320 x 200 index picture (or a rectangle of one) into the drawing BitMap */
  setDraw(pix: Uint8Array, x0 = 0, y0 = 0, w = 320, h = 200): void {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const X = x0 + x, Y = y0 + y, v = pix[y * w + x]!, o = Y * 40 + (X >> 3), m = 0x80 >> (X & 7);
      for (let p = 0; p < 4; p++) { if ((v >> p) & 1) this.draw[p * PLANE + o]! |= m; else this.draw[p * PLANE + o]! &= ~m & 0xff; }
    }
  }
}

function bytesOf(s: Uint8Array | string): Uint8Array {
  if (typeof s !== 'string') return s;
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The play screen's windows and routines

export interface W6PlayWindows {
  back: W6Win; msg: W6Win; left: W6Win; right: W6Win; row18: W6Win; row24: W6Win; view: W6Win; top: W6Win; cmd?: W6Win;
}

/** LAB_0300's background window (CODE+0x4de0) and LAB_032B's play windows (CODE+0x5816..0x5984), in the game's order */
export function setupWindows(s: W6Screen): W6PlayWindows {
  const back = s.create(0, 0, 40, 25, 1, -1, 2, 0);
  const msg = s.create(0, 0x13, 0x28, 5, 4, -1, 0, 0);
  s.fill(msg, 0x1a, 3, 0);
  const left = s.create(1, 5, 7, 0xc, 6, -2, 0, 0);
  s.fill(left, 0x20, 3, 0);
  const right = s.create(0x20, 5, 7, 0xc, 7, -3, 0, 0);
  s.fill(right, 0x20, 3, 0);
  const row18 = s.create(0, 0x12, 0x28, 1, 0xe, -1, 0, 0);
  s.fillDivider(row18, row18);
  const row24 = s.create(0, 0x18, 0x28, 1, 3, -1, 0, 0);
  s.fillDivider(row24, row18);
  const view = s.create(9, 4, 0x16, 0xe, 2, -1, 2, 0);
  const top = s.create(2, 0, 0x24, 3, 5, -1, 2, 0);
  return { back, msg, left, right, row18, row24, view, top };
}

/** LAB_0360 (CODE+0x6046): a 2 x 2 icon of font 2 */
export function icon2(s: W6Screen, win: W6Win, x: number, y: number, t1: number, t2: number, t3: number, t4: number): void {
  s.gotoxy(win, x, y); s.putTile(win, t1, 2); s.putTile(win, t2, 2);
  s.gotoxy(win, x, y + 1); s.putTile(win, t3, 2); s.putTile(win, t4, 2);
}

/** LAB_0361 (CODE+0x60ce): a 4 x 2 icon of font 2, tiles t..t+3 over t+4..t+7 */
export function icon4(s: W6Screen, win: W6Win, x: number, y: number, t: number): void {
  s.gotoxy(win, x, y); for (let k = 0; k < 4; k++) s.putTile(win, t + k, 2);
  s.gotoxy(win, x, y + 1); for (let k = 0; k < 4; k++) s.putTile(win, t + k + 4, 2);
}

/** LAB_0052 (CODE+0x9ae): message `id` at the cursor; colour >= 16 = tiles of font colour-15, else WFONT0 text */
export function printMessage(s: W6Screen, id: number, win: W6Win, colour: number, msg: (id: number) => string | undefined): void {
  const t = msg(id) ?? '';
  const c = colour << 16 >> 16;
  if (c >= 16) s.putsTile(win, t, c - 15); else s.putsText(win, t, colour);
}

/** the exploration command window's icons: LAB_03C7 (CODE+0x7440) */
export const EXPLORE_ICONS = {
  forward: { x: 13, y: 1, w: 2, h: 2 }, left: { x: 10, y: 3, w: 2, h: 2 }, turn: { x: 12, y: 3, w: 4, h: 2 }, right: { x: 16, y: 3, w: 2, h: 2 },
} as const;

/** LAB_03C7 (CODE+0x7440): the exploration screen's bottom: the message window's divider, rows 18 / 24, the command window */
export function exploreScreen(s: W6Screen, ws: W6PlayWindows, msg: (id: number) => string | undefined): void {
  s.begin(ws.msg);
  for (let r = 0; r < 5; r++) { s.gotoxy(ws.msg, 0x13, r); s.putTile(ws.msg, 0x1b, 3); }
  s.end(ws.msg);
  s.fillDivider(ws.row18, ws.row18);
  s.dividerMark(ws.row24, ws.row18);
  const cmd = s.create(0x14, 0x13, 0x14, 5, 8, -1, 0, 0);
  ws.cmd = cmd;
  s.fill(cmd, 0x20, 3, 0);
  s.begin(cmd);
  icon2(s, cmd, 13, 1, 5, 6, 7, 8);
  icon2(s, cmd, 10, 3, 1, 0xd, 3, 0xe);
  icon4(s, cmd, 12, 3, 0x11);
  icon2(s, cmd, 16, 3, 0xf, 0xa, 0x10, 0xc);
  for (let i = 0; i < 4; i++) { s.gotoxy(cmd, 1, i + 1); printMessage(s, 0x514 + i, cmd, 0x12, msg); }
  s.end(cmd);
}

/** the status-icon tables: A4-30602 (condition -> WFONT1 icon - 0x25) and A4-30590 (status timer k -> icon), signed words */
export interface W6StatusTables { cond: (c: number) => number; timer: (k: number) => number }
export function statusTablesFrom(words: ArrayLike<number>): W6StatusTables {
  // the condition table is read at A4-30602 + 2 * condition; a condition past 5 reads into the timer table, as in the game
  const w = (i: number) => ((words[i] ?? 0) << 16) >> 16;
  return { cond: c => w(c), timer: k => w(6 + k) };
}

const s16 = (r: Uint8Array, o: number) => (((r[o]! << 8) | r[o + 1]!) << 16) >> 16;
const trunc = (a: number, b: number) => Math.trunc(a / b);

/** LAB_03D1 (CODE+0x76e0): a 3-tile vertical bar of font 1, 10 steps (bottom tile 3, middle 4, top 3), `base` = the empty bottom tile */
export function bar(s: W6Screen, win: W6Win, x: number, y: number, cur: number, max: number, base: number): void {
  let n = trunc(trunc(cur * 100, max), 10) + 1;
  if (n > 10) n = 10;
  if (cur === 0) n = 0;
  let top = base + 9, mid = base + 4, bot = base;
  if (n <= 3) bot = base + n;
  else {
    bot = base + 3; n -= 3;
    if (n <= 4) mid = base + n + 4;
    else { mid = base + 8; n -= 4; top = base + n + 9; }
  }
  [top, mid, bot].forEach((t, k) => { s.gotoxy(win, x, y + k); s.putTile(win, t & 0xff, 1); });
}

/** LAB_03D8 (CODE+0x77da): member i's box (7 x 4 cells) in the left (even i) or right (odd i) party window */
export function memberBox(s: W6Screen, ws: W6PlayWindows, i: number, rec: Uint8Array, pos: number, tables: W6StatusTables,
  top?: (win: W6Win) => void): void {
  memberBoxAt(s, i % 2 === 0 ? ws.left : ws.right, 0, Math.trunc(i / 2) * 4, rec, pos, tables, top);
}

/** the box itself at (x, row) of `win`: LAB_03D8, and the sheet's member pick LAB_12B0 (CODE+0x31042), which draws the same box */
export function memberBoxAt(s: W6Screen, win: W6Win, x: number, row: number, rec: Uint8Array, pos: number, tables: W6StatusTables,
  top?: (win: W6Win) => void): void {
  s.gotoxy(win, x, row);
  if (top) top(win);   // the NPC meeting's copy LAB_1749 prints the member's gold here in its trade mode (npc-trade.ts `memberLine`)
  else {
    let len = 0;
    while (rec[len]) len++;
    s.putsTile(win, rec.subarray(0, len), 3);
    for (let n = len; n < 7; n++) s.putTile(win, 0x20, 3);
  }
  const base = pos * 9 + 0x48;
  for (let r = 0; r < 3; r++) { s.gotoxy(win, x, row + r + 1); for (let c = 0; c < 3; c++) s.putTile(win, (r * 3 + base + c) & 0xff, 2); }
  let d6 = tables.cond(rec[417]!);
  if (d6 === 0 && rec[292]) d6 = 1;
  if (d6 < 2 && rec[293]) d6 = 2;
  s.gotoxy(win, x + 3, row + 3);
  s.putTile(win, (d6 + 0x25) & 0xff, 1);
  d6 = -1;
  for (let k = 0; k < 10; k++) if (rec[290 + k] && tables.timer(k) > d6) d6 = tables.timer(k);
  if (d6 !== -1) s.putTile(win, (d6 + 0x25) & 0xff, 1); else s.putTile(win, 0x20, 3);
  s.gotoxy(win, x + 3, row + 2);
  for (let k = 0; k < 2; k++) s.putTile(win, (rec[415]! * 2 + k + 0x3a) & 0xff, 1);
  s.gotoxy(win, x + 3, row + 1);
  for (let k = 0; k < 2; k++) {
    const slot = rec[272 + k]!;
    if (slot !== 0xff && s16(rec, 64 + slot * 8) > 0) s.putTile(win, (rec[69 + slot * 8]! + 1) & 0xff, 4);
    else s.putTile(win, (k + 0x25) & 0xff, 4);
  }
  bar(s, win, x + 5, row + 1, s16(rec, 24), s16(rec, 26), 0x56);
  bar(s, win, x + 6, row + 1, s16(rec, 28), s16(rec, 30), 0x63);
}

/** LAB_0371 (CODE+0x6692): portrait `id` (WPORT1..3, 14 x 288 bytes) into font 2 at tile 72 + 9 * position */
export function loadPortrait(fonts: W6Fonts, wport: Uint8Array[], id: number, pos: number): void {
  const file = wport[Math.trunc(id / 14)];
  const rec = new Uint8Array(288);
  if (file) rec.set(file.subarray((id % 14) * 288, (id % 14) * 288 + 288));
  fonts.install(2, pos * 9 + 0x48, rec, 9);
}

/** the member-box rectangles in screen cells (for pointer regions): party window i % 2, rows (i / 2) * 4 .. +3 */
export function memberRect(i: number): { x: number; y: number; w: number; h: number } {
  return { x: i % 2 === 0 ? 1 : 0x20, y: 5 + Math.trunc(i / 2) * 4, w: 7, h: 4 };
}

export interface W6PlayInput {
  fonts: W6Fonts;
  wport: Uint8Array[];
  /** the party records (432 bytes each) in party order and their formation positions (A4-15318) */
  party: { rec: Uint8Array; pos: number }[];
  tables: W6StatusTables;
  msg: (id: number) => string | undefined;
  /** draw the exploration bottom (LAB_03C7); default true */
  explore?: boolean;
  /** the drawing BitMap's picture (indices, 320 x 200), e.g. the 3D view at (72, 32); default all 0 */
  draw?: Uint8Array;
}

/** The play screen as the game builds it at the start of play: windows, portraits, exploration bottom, member boxes, flush. */
export function renderPlayScreen(inp: W6PlayInput): { screen: W6Screen; windows: W6PlayWindows } {
  const fonts = inp.fonts.copy();
  const s = new W6Screen(fonts);
  if (inp.draw) s.setDraw(inp.draw);
  const ws = setupWindows(s);
  inp.party.forEach(m => loadPortrait(fonts, inp.wport, m.rec[412]!, m.pos));
  if (inp.explore !== false) exploreScreen(s, ws, inp.msg);
  inp.party.forEach((m, i) => memberBox(s, ws, i, m.rec, m.pos, inp.tables));
  s.flush();
  return { screen: s, windows: ws };
}

/**
 * The exploration loop's TURN icon (CODE+0x14124, case 2 of the switch at CODE+0x14280): A4-18310 flips, and the command window's icons are redrawn,
 * turn arrows + "TURN" (0) or side-step arrows + the other label (1). Code reading; the same icon routines (LAB_08A3 / LAB_08A4 are copies of LAB_0360 / LAB_0361).
 */
export function commandIcons(s: W6Screen, cmd: W6Win, sidestep: boolean): void {
  s.begin(cmd);
  icon2(s, cmd, 13, 1, 5, 6, 7, 8);
  if (!sidestep) { icon2(s, cmd, 10, 3, 1, 0xd, 3, 0xe); icon4(s, cmd, 12, 3, 0x11); icon2(s, cmd, 16, 3, 0xf, 0xa, 0x10, 0xc); }
  else { icon2(s, cmd, 10, 3, 1, 2, 3, 4); icon4(s, cmd, 12, 3, 0x19); icon2(s, cmd, 16, 3, 9, 0xa, 0xb, 0xc); }
  s.end(cmd);
  s.redraw(cmd);
}

/**
 * The exploration loop's pointer regions (CODE+0x13fde: five calls of the region setter jt -32610 (id, x1, y1, x2, y2), screen cells, inclusive), and what the switch
 * at CODE+0x14280 does with each id: 0 step forward (LAB_07C0(0)), 1 / 3 turn right / left (facing + 1 / + 3 mod 4) or, with A4-18310 set, side-step (LAB_07C0(+-1)),
 * 2 the TURN icon (above), 4 the options menu (LAB_0898). Code reading.
 */
export const EXPLORE_REGIONS: readonly { id: number; x1: number; y1: number; x2: number; y2: number }[] = [
  { id: 0, x1: 0x21, y1: 0x14, x2: 0x22, y2: 0x15 },
  { id: 1, x1: 0x24, y1: 0x16, x2: 0x25, y2: 0x17 },
  { id: 2, x1: 0x20, y1: 0x16, x2: 0x23, y2: 0x17 },
  { id: 3, x1: 0x1e, y1: 0x16, x2: 0x1f, y2: 0x17 },
  { id: 4, x1: 0x15, y1: 0x14, x2: 0x1b, y2: 0x17 },
];
/** the region id under screen pixel (x, y), or -1 */
export function exploreRegionAt(x: number, y: number): number {
  const cx = Math.floor(x / 8), cy = Math.floor(y / 8);
  const r = EXPLORE_REGIONS.find(q => cx >= q.x1 && cx <= q.x2 && cy >= q.y1 && cy <= q.y2);
  return r ? r.id : -1;
}
