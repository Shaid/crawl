/**
 * The sprite blitter of the DOS game's VGA driver (`MM3.CC` entry `vga`, `+0x1D70`), over a picture file's own bytes,
 * into a 64 KiB video segment (the picture is its first 64,000 bytes, 320 a row). Compared by pixels with the driver's own
 * code under Unicorn (`paint_oracle.py`, `__tests__/dos-paint.test.ts`). The format is in docs/mm3/dosvga/data-structure.md.
 *
 * Flags: bit 0 mirrors; bit 1 clips to the view window (columns 8..223); bits 8..9 shrink by dropping rows and columns
 * (16, 11, 7 or 4 of 16 kept); bit 15 enlarges instead (by two, with bit 14 by three; no mirror, no clip). Nothing
 * clips rows except that rows outside 0..199 are not drawn, and unclipped pixels wrap into the neighbouring row.
 *
 * Quirks of the driver that are kept (read in the code, matched under Unicorn): a clipped mirrored row stops one column
 * short at the left (column 9), and one that begins left of the window is not clipped at all; a clipped run that enters
 * the window part way still counts 216 columns from the edge. The enlarging path only works with a left edge of 0..255
 * (the driver keeps its high byte in the count of literal bytes and runs away); it is not ported beyond that range.
 * The clip's "has it reached the window" test is signed, so a picture that starts several hundred columns past the edge
 * on the row where the segment offsets cross 0x8000 copies tens of thousands of bytes (kept; no view does it).
 */

export const SEGMENT = 0x10000;
export const MIRROR = 1, CLIP = 2, ZOOM = 0x8000, ZOOM3 = 0x4000;
/** the driver's four shrink patterns (`vga+0xB6A`); read from the user's driver at extraction, these are only the shapes */
export type Patterns = readonly number[];

const s16 = (v: number) => (v << 16) >> 16;

export function frameCount(sheet: Uint8Array): number { return (sheet[0] ?? 0) | ((sheet[1] ?? 0) << 8); }

const u16 = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);

/** the frame's cells: its picture and, where there is one, the picture drawn over it */
export function cellsOf(sheet: Uint8Array, frame: number): number[] {
  const at = 2 + 4 * frame, over = u16(sheet, at + 2);
  return over ? [u16(sheet, at), over] : [u16(sheet, at)];
}

export interface CellHeader { x: number; width: number; y: number; h: number }
export function cellHeader(sheet: Uint8Array, at: number): CellHeader {
  return { x: u16(sheet, at), width: u16(sheet, at + 2), y: u16(sheet, at + 4), h: u16(sheet, at + 6) };
}

/** a shift register over a shrink pattern: one bit for each source row or column, 1 = keep */
class Bits {
  private v: number; private readonly again: number;
  constructor(pattern: number) { this.v = pattern; this.again = (pattern << 1) & 0xffff; }
  next(): number {
    const carry = this.v >> 15;
    this.v = (this.v << 1) & 0xffff;
    if (this.v === 0) { this.v = this.again; return 1; }
    return carry;
  }
  count(n: number): number { let k = 0; for (let i = 0; i < n; i++) k += this.next(); return k; }
  copy(): Bits { const b = new Bits(0); Object.assign(b, this); return b; }
}

/**
 * Draw frame `frame` at (x, y). `cover`, when given, is set to 1 wherever a pixel is written (for a caller that mixes
 * pictures with different palettes). Returns nothing; reads past the end of the file read as zero.
 */
export function paintDos(screen: Uint8Array, sheet: Uint8Array, frame: number, x: number, y: number, flags: number, patterns: Patterns, cover?: Uint8Array): void {
  const put = (at: number, v: number) => {
    at &= 0xffff;
    screen[at] = v;
    if (cover) cover[at] = 1;
  };
  for (const at of cellsOf(sheet, frame)) {
    if (flags & ZOOM) zoomed(put, sheet, at, x, y, flags & ZOOM3 ? 3 : 2);
    else cell(put, sheet, at, x & 0xffff, y & 0xffff, flags & 0x303, patterns);
  }
}

type Put = (at: number, v: number) => void;

function cell(put: Put, b: Uint8Array, at: number, x: number, y: number, flags: number, patterns: Patterns): void {
  const mirror = (flags & MIRROR) !== 0, clip = (flags & CLIP) !== 0, level = flags >> 8;
  const head = cellHeader(b, at), step = mirror ? -1 : 1;
  let across: Bits | null = null, down: Bits | null = null, origin: number, top: number;
  if (level) {
    const pattern = patterns[level] ?? 0xffff;
    across = new Bits(pattern);
    down = new Bits(pattern);
    origin = x + across.count((mirror ? head.x + head.width : head.x) & 0xffff);
    top = y + down.count(head.y);
  } else {
    origin = mirror ? x + head.x + head.width - 1 : x + head.x;
    top = y + head.y;
  }
  origin &= 0xffff;
  let si = at + 8, row = (top << 1) & 0xffff;
  // the number of rows is a word counted down to zero: a cell of no rows would count 65,536
  for (let n = head.h || SEGMENT; n > 0; n--) {
    const length = u16(b, si);
    si += 2;
    if (down && !down.next()) { si += length; continue; }
    if (!length) { row = (row + 2) & 0xffff; continue; }
    if (row >= 400) { si += length; row = (row + 2) & 0xffff; continue; }
    const end = si + length, base = (row >> 1) * 320;
    let skip = u16(b, si);
    si += 2;
    const h = across ? across.copy() : null;
    if (h) skip = h.count(skip);
    const di = (base + origin + step * skip) & 0xffff;
    if (h) scaledRow(put, b, si, end, di, step, h, clip ? (base + 8) & 0xffff : -1, clip ? (base + 0xdf) & 0xffff : -1);
    else if (!clip) plainRow(put, b, si, end, di, step);
    else if (!mirror) clippedRight(put, b, si, end, di, (base + 8) & 0xffff);
    else clippedLeft(put, b, si, end, di, (base + 0xdf) & 0xffff);
    si = end;
    row = (row + 2) & 0xffff;
  }
}

/** the three opcodes: how many pixels, whether they are drawn, and where their colours are */
function opcode(b: Uint8Array, si: number) {
  const op = b[si] ?? 0;
  if (op < 0x80) return { n: op + 1, literal: true, run: false, data: si + 1, next: si + op + 2 };
  if (op < 0xc0) return { n: (op & 0x3f) + 1, literal: false, run: false, data: si, next: si + 1 };
  return { n: (op & 0x3f) + 3, literal: false, run: true, data: si + 1, next: si + 2 };
}

function draw(put: Put, b: Uint8Array, o: ReturnType<typeof opcode>, di: number, step: number, count: number): void {
  // the source index is a 16-bit register: a cut that "starts" before the data wraps round the sheet's segment
  for (let i = 0; i < count; i++) put(di + step * i, b[(o.literal ? o.data + i : o.data) & 0xffff] ?? 0);
}

// A stream that does not land exactly on the end of its line would run the driver away; here it stops at the end.
function plainRow(put: Put, b: Uint8Array, si: number, end: number, di: number, step: number): void {
  while (si < end) {
    const o = opcode(b, si);
    if (o.literal || o.run) draw(put, b, o, di, step, o.n);
    di = (di + step * o.n) & 0xffff;
    si = o.next;
  }
}

/** shrunk: every source column takes a bit; a kept one is drawn if it lies in left..right (-1 = no window) */
function scaledRow(put: Put, b: Uint8Array, si: number, end: number, di: number, step: number, h: Bits, left: number, right: number): void {
  const inside = (at: number) => left < 0 || (at >= left && at <= right);
  while (si < end) {
    const o = opcode(b, si);
    si = o.next;
    if (o.literal) {
      for (let i = 0; i < o.n; i++) {
        if (!h.next()) continue;
        if (inside(di)) put(di, b[o.data + i] ?? 0);
        di = (di + step) & 0xffff;
      }
      continue;
    }
    const k = h.count(o.n);
    if (o.run) {
      for (let i = 0; i < k; i++) {
        if (inside(di)) put(di, b[o.data] ?? 0);
        di = (di + step) & 0xffff;
      }
    } else di = (di + step * k) & 0xffff;
  }
}

/** draw while the room lasts; the opcode that passes the edge is cut and ends the row */
function inRoom(put: Put, b: Uint8Array, si: number, end: number, di: number, step: number, room: number): void {
  while (si < end) {
    const o = opcode(b, si);
    si = o.next;
    room = s16(room - o.n);
    if (room < 0) {
      if (o.literal || o.run) draw(put, b, o, di, step, o.n + room);
      return;
    }
    if (o.literal || o.run) draw(put, b, o, di, step, o.n);
    di = (di + step * o.n) & 0xffff;
  }
}

function clippedRight(put: Put, b: Uint8Array, si: number, end: number, di: number, left: number): void {
  if (di >= left) {
    const room = (left + 0xd8 - di) & 0xffff;
    if (!(room & 0x8000)) inRoom(put, b, si, end, di, 1, room);
    return;
  }
  // left of the window: pass over opcodes until one reaches it
  while (si < end) {
    const o = opcode(b, si);
    si = o.next;
    di = (di + o.n) & 0xffff;
    if (s16(di) < s16(left)) continue;
    if (s16(di) > s16(left) && (o.literal || o.run)) {
      const over = (di - left) & 0xffff;
      const cut = o.literal ? { ...o, data: o.data + o.n - over } : o;
      draw(put, b, cut, left, 1, over);
    }
    inRoom(put, b, si, end, di, 1, 0xd8);
    return;
  }
}

function clippedLeft(put: Put, b: Uint8Array, si: number, end: number, di: number, right: number): void {
  if (di <= right) {
    inRoom(put, b, si, end, di, -1, (di - right + 0xd7) & 0x7fff);
    return;
  }
  while (si < end) {
    const o = opcode(b, si);
    si = o.next;
    di = (di - o.n) & 0xffff;
    if (s16(di) > s16(right)) continue;
    if (s16(di) < s16(right) && (o.literal || o.run)) {
      const over = (right - di) & 0xffff;
      const cut = o.literal ? { ...o, data: o.data + o.n - over } : o;
      draw(put, b, cut, right, -1, over);
      di = (right - over) & 0xffff;
    }
    inRoom(put, b, si, end, di, -1, 0xd8);
    return;
  }
}

function zoomed(put: Put, b: Uint8Array, at: number, x: number, y: number, z: number): void {
  const head = cellHeader(b, at);
  const left = (x + z * head.x) & 0xffff;
  let si = at + 8, row = ((y + z * head.y) << 1) & 0xffff;
  for (let n = head.h || SEGMENT; n > 0; n--) {
    const length = u16(b, si);
    si += 2;
    for (let again = 0; again < z; again++, row = (row + 2) & 0xffff) {
      if (!length || row >= 400) continue;
      let p = si + 2;
      let di = (row >> 1) * 320 + left + z * u16(b, si);
      while (p < si + length) {
        const o = opcode(b, p);
        p = o.next;
        if (o.literal || o.run) {
          for (let i = 0; i < o.n * z; i++) put(di + i, b[o.literal ? o.data + Math.floor(i / z) : o.data] ?? 0);
        }
        di += o.n * z;
      }
    }
    si += length;
  }
}
