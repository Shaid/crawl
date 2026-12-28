/** One picture frame of either version as a small bitmap placed relative to the point it is drawn at. Browser safe. */
import { prepare, type Cell } from '../paint.ts';
import { cellsOf, paintDos, SEGMENT, type Patterns } from './paint.ts';

/** `x`, `y`: where the drawn pixels begin, from the draw point; `pix`: colour index, -1 = nothing there */
export interface Bitmap { x: number; y: number; w: number; h: number; pix: Int16Array }

const u16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32 = (b: Uint8Array, at: number) => u16(b, at) * 0x10000 + u16(b, at + 2);

export const amigaFrames = (sheet: Uint8Array) => u16(sheet, 0);

/**
 * How an Amiga cell is stored (the flag bits that draw it). The run lengths are tried first: some packed cells happen to
 * have exactly the size of an unpacked one, but no unpacked cell reads as run lengths that fill it and end where it ends.
 */
export function amigaForm(sheet: Uint8Array, frame: number): number | null {
  const starts = Array.from({ length: amigaFrames(sheet) * 2 }, (_, i) => u32(sheet, 2 + 4 * i)).filter(v => v).sort((a, b) => a - b);
  const at = u32(sheet, 2 + 8 * frame), next = starts.find(v => v > at) ?? sheet.length;
  const h = u16(sheet, at + 4), row = 2 * Math.ceil(u16(sheet, at + 6) / 16), size = next - at - 8;
  let words = 0;
  for (let p = at + 8; p + 2 <= next;) {
    const n = u16(sheet, p);
    p += 2;
    if (n === 0xffff) {
      if (words === 3 * row * h && p === next) return 0;
      break;
    }
    if (n & 0x8000) words += ~n & 0xffff;
    else { words += n; p += 2 * n; }
  }
  if (size === 6 * h * row) return 0x8000;
  if (size === row + 5 * h * row) return 0x4000;
  return null;
}

/** pixels at (left + column, top + row) for every set entry of a `w` by `h` field, cut to what is drawn */
function trimmed(field: Int16Array, w: number, h: number, left: number, top: number): Bitmap {
  let l = w, t = h, r = -1, b = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (field[y * w + x]! < 0) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      b = y;
    }
  }
  if (r < 0) return { x: 0, y: 0, w: 0, h: 0, pix: new Int16Array(0) };
  const out = new Int16Array((r - l + 1) * (b - t + 1));
  for (let y = t; y <= b; y++) out.set(field.subarray(y * w + l, y * w + r + 1), (y - t) * (r - l + 1));
  return { x: left + l, y: top + t, w: r - l + 1, h: b - t + 1, pix: out };
}

/** a prepared Amiga cell (see `paintCell`) */
export function cellBitmap(c: Cell): Bitmap {
  const w = c.stride * 8, field = new Int16Array(w * c.h).fill(-1), maskSize = c.oneMask ? c.stride : c.h * c.stride;
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < w; x++) {
      const bit = 0x80 >> (x & 7), i = x >> 3;
      if (!(c.planes[(c.oneMask ? 0 : y * c.stride) + i]! & bit)) continue;
      let v = 0;
      for (let p = 0; p < 5; p++) if (c.planes[maskSize + y * c.stride + p * c.h * c.stride + i]! & bit) v |= 1 << p;
      field[y * w + x] = v;
    }
  }
  return trimmed(field, w, c.h, c.ox, c.oy);
}

export function amigaBitmap(sheet: Uint8Array, frame: number, flags: number, tables: Uint8Array): Bitmap | null {
  const cell = prepare(sheet, frame, flags, tables);
  return cell ? cellBitmap(cell) : null;
}

/** a DOS frame drawn unclipped by the driver's rules; `flags` = mirror bit and shrink level only */
export function dosBitmap(sheet: Uint8Array, frame: number, flags: number, patterns: Patterns): Bitmap {
  const screen = new Uint8Array(SEGMENT), cover = new Uint8Array(SEGMENT), field = new Int16Array(64000).fill(-1);
  if (cellsOf(sheet, frame).length) paintDos(screen, sheet, frame, 0, 0, flags & 0x301, patterns, cover);
  for (let at = 0; at < 64000; at++) if (cover[at]) field[at] = screen[at]!;
  return trimmed(field, 320, 200, 0, 0);
}

/** the part of a bitmap between two columns (both counted in) */
export function columns(b: Bitmap, from: number, to: number): Bitmap {
  const field = b.pix.slice();
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.x + x < from || b.x + x > to) field[y * b.w + x] = -1;
  return trimmed(field, b.w, b.h, b.x, b.y);
}
