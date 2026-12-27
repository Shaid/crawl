/**
 * The game's picture animations (`.WSA`): a header, one offset per frame (two extra: the end, and a frame back to the
 * first), an optional 768-byte palette, and for each frame a packed difference from the frame before. The difference
 * format is the one of `1e76:0029`, checked against it (`__tests__/wsa.test.ts`).
 */
import { decompressLCW } from '../eotb/lcw.ts';

export interface Wsa { x: number; y: number; width: number; height: number; palette: Uint8Array | null; /** the pictures, colour 0 where nothing was drawn */ frames: Uint8Array[] }

/** `1e76:0029`: the difference is XOR-ed onto the picture (`copy`: its bytes are written as they are, what it skips stays) */
export function xorDelta(out: Uint8Array, d: Uint8Array, copyOnly = false): void {
  let at = 0, to = 0;
  const word = () => d[at++]! | (d[at++]! << 8);
  const put = copyOnly ? (v: number) => { out[to++] = v; } : (v: number) => { out[to++]! ^= v; };
  const fill = (n: number) => { const v = d[at++]!; while (n--) put(v); };
  const copy = (n: number) => { while (n--) put(d[at++]!); };
  while (at < d.length) {
    const c = d[at++]!;
    if (c === 0) fill(d[at++]!);
    else if (c < 0x80) copy(c);
    else if (c > 0x80) to += c - 0x80;
    else {
      const w = word();
      if (w === 0) return;
      if (w < 0x8000) to += w;
      else if (w & 0x4000) fill(w - 0xc000);
      else copy(w - 0x8000);
    }
  }
}

export function decodeWsa(file: Uint8Array): Wsa {
  const u16 = (at: number) => file[at]! | (file[at + 1]! << 8);
  const count = u16(0), x = u16(2), y = u16(4), width = u16(6), height = u16(8), deltaSize = u16(10), flags = u16(12);
  const offs = Array.from({ length: count + 2 }, (_, i) => (u16(14 + 4 * i) | (u16(16 + 4 * i) << 16)) >>> 0);
  const skip = flags & 1 ? 0x300 : 0;
  const at = 14 + 4 * (count + 2);
  const canvas = new Uint8Array(width * height);
  const frames: Uint8Array[] = [];
  for (let k = 0; k < count; k++) {
    // no offset for the first frame: it is the picture that is there already
    if (offs[k]) xorDelta(canvas, decompressLCW(file.subarray(offs[k]! + skip, offs[k + 1]! + skip), deltaSize + 0x40));
    frames.push(canvas.slice());
  }
  return { x, y, width, height, palette: skip ? file.slice(at, at + 0x300) : null, frames };
}
