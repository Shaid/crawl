/**
 * The program's text: the strings' packing (`212a:00e5`, `212a:0005`), its font and the drawing of a line
 * (`1f6c:0006`, `1e07:00ff`), the text printer's line breaking and scrolling (`14b3:0284`, `14b3:0731`) and the answer
 * buttons' places (`13e8:0903`). Checked against the program on made-up text and fonts (`__tests__/text.test.ts`).
 */

const s16 = (n: number) => (n << 16) >> 16;

/** a byte with the high bit is two characters out of two tables of the program (16 first ones, 8 x 16 second ones) */
export function unpackString(raw: ArrayLike<number>, firsts: ArrayLike<number>, seconds: ArrayLike<number>): Uint8Array {
  const pairs: number[] = [];
  for (let i = 0; i < raw.length && raw[i]; i++) {
    const b = raw[i]!;
    if (b & 0x80) pairs.push(firsts[(b & 0x78) >> 3]!, seconds[b & 0x7f]!);
    else pairs.push(b);
  }
  // an escape byte makes the byte after it one of the characters from 128 up
  const out: number[] = [];
  for (let i = 0; i < pairs.length && pairs[i]; i++) out.push(pairs[i] === 0x1b ? ((pairs[++i] ?? 0) + 0x7f) & 0xff : pairs[i]!);
  return Uint8Array.from(out);
}

/** string `n` of a text file: a table of word offsets, then the strings, each ended by a 0 */
export function packedString(file: Uint8Array, n: number): Uint8Array | null {
  const count = (file[0]! | (file[1]! << 8)) >> 1;
  if (n < 0 || n >= count) return null;
  const at = file[2 * n]! | (file[2 * n + 1]! << 8);
  const end = file.indexOf(0, at);
  return file.subarray(at, end < 0 ? file.length : end);
}

/** a `.FNT` file: the program's glyphs are 4 bits a pixel, low nibble first, mapped through 16 colours */
export interface Font { height: number; maxWidth: number; width(c: number): number; top(c: number): number; rows(c: number): number; glyph(c: number): number; data: Uint8Array }

export function parseFont(data: Uint8Array): Font {
  const u16 = (o: number) => data[o]! | (data[o + 1]! << 8);
  const info = u16(4), offsets = u16(6), widths = u16(8), heights = u16(12);
  return {
    height: data[info + 4]!, maxWidth: data[info + 5]!, data,
    width: c => data[widths + c] ?? 0,
    top: c => data[heights + 2 * c] ?? 0,
    rows: c => data[heights + 2 * c + 1] ?? 0,
    glyph: c => u16(offsets + 2 * c),
  };
}

/** how glyphs and lines are spaced (DS:3624, 3626) */
export interface Spacing { letter: number; line: number }

/** the width of a string up to its end or a carriage return (`1e64:002b`) */
export function textWidth(font: Font, text: ArrayLike<number>, sp: Spacing): number {
  let w = 0;
  for (let i = 0; i < text.length && text[i] && text[i] !== 13; i++) w += font.width(text[i]!) + sp.letter;
  return w;
}

/** `1f6c:0006` on a 320 x 200 screen. `colours` is the program's 16 at 1e07:000e (held there once for the low and once
 *  for the high nibble, set together); entries 0 and 1 are replaced by the background and the letter colour */
export function drawText(screen: Uint8Array, font: Font, text: ArrayLike<number>, x: number, y: number, fg: number, bg: number,
  sp: Spacing, colours: ArrayLike<number>): void {
  const map = Uint8Array.from({ length: 16 }, (_, i) => colours[i]!);
  map[0] = bg; map[1] = fg;
  const left = Math.max(0, x);
  let cx = left, cy = Math.max(0, y);
  if (cx >= 320 || cy >= 200) return;
  for (let i = 0; i < text.length && text[i]; i++) {
    const c = text[i]!;
    if (c === 13) { cx = left; cy += font.height + sp.line; continue; }
    const w = font.width(c), advance = w + sp.letter;
    if (cx + advance > 320) {
      cx = left;
      cy += font.height + sp.line;
      if (cy >= 200) break;
    }
    glyph(screen, font, c, cx, cy, map);
    cx += advance;
  }
}

function glyph(screen: Uint8Array, font: Font, c: number, x: number, y: number, map: Uint8Array): void {
  const at = font.glyph(c), w = font.width(c);
  if (!at || x + w > 320 || y >= 200 || y + font.height > 200) return;
  const top = font.top(c), rows = font.rows(c), below = font.height - top - rows;
  let row = y;
  const blank = (n: number) => {
    for (let i = 0; i < n; i++, row++) if (map[0]) screen.fill(map[0], 320 * row + x, 320 * row + x + w);
  };
  blank(top);
  let pos = at;
  for (let r = 0; r < rows; r++, row++) {
    for (let i = 0; i < w; i += 2) {
      const b = font.data[pos++]!;
      const a = map[b & 15]!, d = map[b >> 4]!;
      if (a) screen[320 * row + x + i] = a;
      if (i + 1 < w && d) screen[320 * row + x + i + 1] = d;
    }
  }
  if (below > 0) blank(below);
}

/** a window of the program's table (DS:1f3b): column, row, columns (of 8), rows, the two colours, the place in it */
export interface TextWindow { x: number; y: number; w: number; h: number; fg: number; bg: number; curX: number; curLine: number }

export type PrintOp =
  | { op: 'print'; text: Uint8Array; x: number; y: number; fg: number; bg: number }
  /** the box moves up a line */
  | { op: 'scroll' }
  /** the program waits for the reader before going on */
  | { op: 'more' }
  | { op: 'clear' };

/** the text printer's state, as `14b3:0122` sets it up for a window */
export interface Printer {
  /** DS:ab49: the tab column; the program keeps it from window to window */
  col: number;
  win: TextWindow; font: Font; sp: Spacing;
  /** DS:3644: a full box asks before it moves on; DS:284f: the characters kept free for that */
  asks: boolean; moreChars: number;
  line: number; x: number; fg: number; bg: number;
  /** DS:284c: lines since the last wait */
  shown: number;
}

export function openPrinter(win: TextWindow, font: Font, sp: Spacing, asks = true, moreChars = 7): Printer {
  return { win, font, sp, asks, moreChars, col: 0, line: win.curLine, x: win.curX, fg: win.fg, bg: win.bg, shown: 0 };
}

/** `14b3:0284`: `text` with its `%d` / `%s` replaced by `args`; returns what is drawn, in order */
export function printText(p: Printer, text: Uint8Array, args: (number | Uint8Array)[] = []): PrintOp[] {
  const ops: PrintOp[] = [];
  const { font, sp } = p;
  const pixels = s16(p.win.w << 3);
  const maxLines = Math.trunc(((p.win.h - sp.line) & 0xffff) / (font.height + sp.line));
  const chars: number[] = [];
  let width = 0, forced = false;
  const charWidth = (c: number) => font.width(c) + sp.letter;

  // `14b3:062d`: the box moves up; a full page waits first
  const scroll = () => {
    if (maxLines - 1 <= p.shown && p.asks) { p.shown = 0; ops.push({ op: 'more' }); }
    ops.push({ op: 'scroll' });
  };
  const printLine = (depth: number): void => {
    if (depth > 64) return;
    while (p.line >= maxLines) {
      scroll();
      if (p.line >= maxLines) p.line--;
      if (p.line <= 0) break;
    }
    const x = (p.win.x << 3) + p.x, y = (font.height + sp.line) * p.line + p.win.y;
    let at = chars.length;
    if (p.x + width > pixels) {
      let room = pixels;
      if (maxLines - 1 <= p.shown && p.asks) room -= (font.maxWidth + sp.letter) * p.moreChars;
      room = s16(room - p.x);
      let brk = 0;
      let i = at - 1;
      for (; i > 0; i--) {
        const c = chars[i]!;
        width = s16(width - charWidth(c));
        if (!brk && width <= room) brk = i;
        if (brk && c === 32) { at = i; forced = false; break; }
      }
      if (i <= 0) {
        if (p.x && !forced) { width = 0; at = 0; forced = true; }
        else at = brk;
      }
    }
    const c = chars[at] ?? 0;
    ops.push({ op: 'print', text: Uint8Array.from(chars.slice(0, at)), x, y, fg: p.fg, bg: p.bg });
    p.x = s16(p.x + width);
    let rest = at;
    if (c === 32) rest++;
    if (chars[rest] === 32) rest++;
    chars.splice(0, rest);
    width = textWidth(font, chars, sp);
    if (chars.length || p.x >= pixels) {
      p.x = 0;
      p.col = 0;
      p.line++;
      p.shown++;
      printLine(depth + 1);
    }
  };

  const feed = (c: number) => {
    if (c === 13) { printLine(0); p.shown++; p.x = 0; p.line++; return; }
    if (c === 12) { ops.push({ op: 'clear' }); p.x = 0; p.line = 0; p.shown = 0; return; }
    // 9: what is pending goes out, then the next of the columns eight characters apart (`14b3` +0x467)
    if (c === 9) {
      printLine(0);
      const cell = font.maxWidth + sp.letter;
      p.col = (((p.col + 8) & 0xfff8) - 1) & 0xffff;
      if (s16(p.col) >= Math.trunc((p.win.w * 8) / cell)) p.col = 0;
      p.x = s16(p.col * cell);
      return;
    }
    // the colour, cursor and pause codes are not ported (none is in the levels' text); every other low code is a glyph
    if ([1, 2, 6, 19, 24, 25, 29].includes(c)) return;
    chars.push(c);
    width = s16(width + charWidth(c));
    if (p.x + width > pixels) printLine(0);
  };

  let next = 0;
  for (let i = 0; i < text.length && text[i]; i++) {
    const c = text[i]!, k = text[i + 1];
    if (c === 27) { i++; feed((0x7f + (k ?? 0)) & 0xff); continue; }
    if (c === 37 && (k === 100 || k === 115)) {
      const a = args[next++];
      i++;
      const value = typeof a === 'number' ? Uint8Array.from(String(s16(a)), d => d.charCodeAt(0)) : a ?? new Uint8Array(0);
      value.forEach(feed);
      continue;
    }
    feed(c);
  }
  if (chars.length) printLine(0);
  return ops;
}

/** `13e8:0903`: where the answer buttons stand, 74 x 9 each, along the bottom of the text window */
export function buttonPlaces(count: number, win: { x: number; y: number; w: number; h: number }): { x: number; y: number }[] {
  const y = (win.y + win.h - 9) & 0xffff;
  const step = count === 1 ? 0 : Math.trunc(win.w / count);
  const first = count === 1 ? win.x + win.w - 0x4d : win.x + (step >> 1) - 0x25;
  return Array.from({ length: count }, (_, i) => ({ x: (first + i * step) & 0xffff, y }));
}
export const BUTTON = { w: 0x4a, h: 9 } as const;
