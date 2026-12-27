/**
 * The sprite painter `R+0x2398` (single sprite `R+0x249A`) over a chunky 320x200 colour-index picture, from a picture
 * file's own bytes. Compared by pixels with the program on made-up sheets (rules_oracle/paint.py, __tests__/paint.test.ts).
 *
 * Flags, high byte: 0x80 = six raw planes, 0x40 = one mask row and five planes, 0..3 = run-length planes drawn full,
 * three quarters, half, quarter size. Low byte: bit 0 mirrors, any of bits 0-6 clips to columns 8..223, bit 7 draws
 * the last prepared cell of the same file again. Nothing clips rows. The scaling tables are the program's (`data`).
 */

/** one cell as the blitter gets it: a mask plane then five colour planes, `stride` bytes a row */
export interface Cell { ox: number; oy: number; h: number; stride: number; bytes: number; width: number; planes: Uint8Array; oneMask: boolean }

const u16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32 = (b: Uint8Array, at: number) => ((u16(b, at) << 16) | u16(b, at + 2)) >>> 0;
const s16 = (v: number) => (v << 16) >> 16;

/** the run-length planes: a count of words to copy, or its complement to skip; 0xFFFF ends */
function unpack(sheet: Uint8Array, at: number, out: Uint8Array) {
  let to = 0;
  while (at + 2 <= sheet.length) {
    const n = u16(sheet, at);
    at += 2;
    if (n & 0x8000) {
      const skip = ~n & 0xffff;
      if (!skip) return;
      to += 2 * skip;
    } else {
      for (let i = 0; i < 2 * n; i++) if (to + i < out.length) out[to + i] = sheet[at + i] ?? 0;
      to += 2 * n;
      at += 2 * n;
    }
  }
}

/** the mirrored row: bytes in reverse order, each bit-reversed */
function flip(planes: Uint8Array, stride: number) {
  const rev = (v: number) => { let r = 0; for (let k = 0; k < 8; k++) r |= ((v >> k) & 1) << (7 - k); return r; };
  for (let at = 0; at + stride <= planes.length; at += stride) {
    for (let i = 0, j = stride - 1; i <= j; i++, j--) {
      const a = planes[at + i]!, b = planes[at + j]!;
      planes[at + j] = rev(a);
      planes[at + i] = rev(b);
    }
  }
}

/** `0x2738..0x2B94`: shrink the six planes to 3/4 (mode 1), 1/2 (2) or 1/4 (3) */
function shrink(planes: Uint8Array, h: number, row: number, mode: number, data: Uint8Array) {
  const groups = row >> 2, rest = (row & 3) !== 0;
  const newH = mode === 1 ? (h * 3) >> 2 : mode === 2 ? (h + 1) >> 1 : h >> 2;
  const bytes = mode === 1 ? groups * 3 + (rest ? 2 : 0) : mode === 2 ? row >> 1 : groups + (rest ? 1 : 0);
  const stride = bytes + (bytes & 1);
  const out = new Uint8Array(6 * newH * stride);
  const t = (base: number, i: number) => data[base + i] ?? 0;
  // Mode 1's index register: the two-byte tail never clears it, so on a cell narrower than 32 pixels (tail only) the
  // table index carries high bits from the byte before and reads further into the tables.
  let d0 = newH;
  const at0 = (base: number) => data[base + s16(d0)] ?? 0;
  for (let p = 0; p < 6; p++) {
    for (let y = 0; y < newH; y++) {
      // the source row: three rows of four, every other row, or every fourth
      let at = p * h * row + row * (mode === 1 ? y + Math.floor(y / 3) : mode === 2 ? 2 * y : 4 * y);
      let to = (p * newH + y) * stride;
      const src = () => planes[at++] ?? 0;
      if (mode === 1) {
        for (let k = 0; k < groups; k++) {
          const b0 = src(), b1 = src(), b2 = src(), b3 = src();
          out[to++] = t(0xe20, b0) | t(0xf20, 2 * b1);
          out[to++] = t(0xf20, 2 * b1 + 1) | t(0x1120, 2 * b2);
          out[to++] = t(0x1120, 2 * b2 + 1) | t(0x1320, b3);
          d0 = b3;
        }
        if (rest) {
          d0 = (d0 & 0xff00) | src();
          const first = at0(0xe20);
          d0 = (((d0 & 0xff00) | src()) << 1) & 0xffff;
          out[to++] = first | at0(0xf20);
          out[to++] = at0(0xf21);
        }
      } else if (mode === 2) {
        for (let k = 0; k < bytes; k++) { const a = src(), b = src(); out[to++] = ((t(0xd20, a) << 4) | t(0xd20, b)) & 0xff; }
      } else {
        for (let k = 0; k < groups; k++) out[to++] = t(0x920, src()) | t(0xa20, src()) | t(0xb20, src()) | t(0xc20, src());
        if (rest) out[to++] = t(0x920, src()) | t(0xa20, src());
      }
    }
  }
  return { planes: out, h: newH, stride, bytes };
}

/** the cell as it goes to the blitter; null = the program draws nothing */
export function prepare(sheet: Uint8Array, frame: number, flags: number, data: Uint8Array): Cell | null {
  const at = u32(sheet, 2 + 8 * frame);
  let ox = s16(u16(sheet, at)), oy = s16(u16(sheet, at + 2)), h = u16(sheet, at + 4);
  const width = u16(sheet, at + 6);
  const row = (width >> 4) * 2 + (width & 15 ? 2 : 0);
  // an empty picture (outdoor lists name some that are empty or missing in the sheet): nothing to draw, and nothing to mirror (ours)
  if (row > 0x28 || row === 0) return null;
  const high = flags >> 8, mirror = (flags & 1) !== 0, oneMask = !(high & 0x80) && (high & 0x40) !== 0;
  let planes: Uint8Array, stride = row, bytes = row;
  if (high & 0x80 || oneMask) {
    const size = oneMask ? row + 5 * h * row : 6 * h * row;
    planes = new Uint8Array(size);
    planes.set(sheet.subarray(at + 8, at + 8 + size));
  } else {
    planes = new Uint8Array(6 * h * row);
    unpack(sheet, at + 8, planes);
    const over = u32(sheet, 6 + 8 * frame);
    if (over) unpack(sheet, over + 8, planes);
    if (high >= 1 && high <= 3) {
      ({ planes, h, stride, bytes } = shrink(planes, h, row, high, data));
      const q = (v: number) => (high === 1 ? ((v * 3) & 0xffff) >> 2 : high === 2 ? (v + 1) >> 1 : v >> 2);
      ox = s16(q(ox & 0xffff));
      oy = s16(q(oy & 0xffff));
    }
  }
  if (mirror && !oneMask) flip(planes, stride);
  // the mirrored rows are padded on the wrong side; the program moves left by the padding of the full width
  return { ox: mirror && !oneMask ? s16(ox - (stride * 8 - width)) : ox, oy, h, stride, bytes, width, planes, oneMask };
}

/** put a prepared cell at (x, y) with this item's flags */
export function paintCell(screen: Uint8Array, c: Cell, x: number, y: number, flags: number): void {
  const left = s16(x + c.ox), top = s16(y + c.oy);
  const clip = (flags & 0x7f) !== 0;
  if (c.h > 200 || (c.stride >> 1) > 20) return;
  const maskSize = c.oneMask ? c.stride : c.h * c.stride;
  for (let yy = 0; yy < c.h; yy++) {
    const m = c.oneMask ? 0 : yy * c.stride, col = maskSize + yy * c.stride;
    for (let xx = 0; xx < c.stride * 8; xx++) {
      const bit = 0x80 >> (xx & 7), i = xx >> 3;
      if (!(c.planes[m + i]! & bit)) continue;
      const sx = left + xx;
      if (clip && (sx < 8 || sx >= 224)) continue;
      const to = (top + yy) * 320 + sx;
      if (to < 0 || to >= screen.length) continue;
      let v = 0;
      for (let p = 0; p < 5; p++) if (c.planes[col + p * c.h * c.stride + i]! & bit) v |= 1 << p;
      screen[to] = v;
    }
  }
}
