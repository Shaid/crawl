/**
 * The image block of a Gold Box GLIB "TILE" container (Amiga). Used by every
 * GLIB title; checked here on Gateway, Treasures and Dark Queen.
 *
 *   0  u16 height (0 = palette block: 8-byte header + 32 RGB888)
 *   2  s16 hotY, 4 s16 hotX: drawn at (x - hotX, y - hotY)
 *   6  u8  width / 8
 *   7  u8  flags: bit 0 mask, bit 1 packed, bits 5-7 set = 5 colour planes,
 *          clear = 4
 *
 *   flags bit1 clear: (mask plane if bit 0) then colour planes, each whole.
 *   packed, no mask:  ByteRun1, one run of rows; each row is its P planes of
 *                     width/8 bytes one after the other. 0..9 bytes follow
 *                     the last row (meaning unknown).
 *   packed, mask:     u16 maskLength, u16 planeLength, mask stream, then P
 *                     planes of planeLength bytes. The stream is per row:
 *                     tokens ended by 0; the low 6 bits of a token are a byte
 *                     count n, the top 2 bits say what the n bytes are:
 *                       00 transparent
 *                       40 n mask bytes follow, n data bytes
 *                       80 opaque, one data byte repeated
 *                       c0 opaque, n data bytes
 *                     (read from the Dark Queen blitter, one call per plane).
 *
 * The mask plane of an unpacked block is 1 where transparent.
 */
import { unpackByteRun1 } from './goldbox-krynn-pic.ts';

export interface GlibImage {
  width: number;
  height: number;
  /** Hotspot: the game draws the image at (x - hotX, y - hotY). */
  hotX: number;
  hotY: number;
  planes: number;
  masked: boolean;
  packed: boolean;
  /** Colour index per pixel, -1 where transparent. */
  pixels: Int8Array;
  /** Bytes of the block not used by the decode. */
  unused: number;
}

export function isGlibPaletteBlock(block: Uint8Array): boolean {
  return block.length === 104 && block[0] === 0 && block[1] === 0;
}

export function readGlibPalette(block: Uint8Array): Array<[number, number, number]> {
  if (!isGlibPaletteBlock(block)) throw new Error('glib image: not a palette block');
  return Array.from({ length: 32 }, (_, i) => [block[8 + 3 * i], block[9 + 3 * i], block[10 + 3 * i]]);
}

function putByte(pixels: Int8Array, at: number, mask: number, value: number, plane: number): void {
  for (let bit = 0; bit < 8; bit++) {
    if (!(mask & (0x80 >> bit))) continue;
    if (pixels[at + bit] < 0) pixels[at + bit] = 0;
    pixels[at + bit] |= ((value >> (7 - bit)) & 1) << plane;
  }
}

export function decodeGlibImage(block: Uint8Array): GlibImage {
  if (block.length < 8) throw new Error(`glib image: ${block.length}-byte block`);
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const height = view.getUint16(0);
  const widthBytes = block[6];
  const flags = block[7];
  if (height === 0 || widthBytes === 0) throw new Error('glib image: empty header');
  const planes = flags & 0xe0 ? 5 : 4;
  const masked = (flags & 1) !== 0;
  const packed = (flags & 2) !== 0;
  const width = widthBytes * 8;
  const pixels = new Int8Array(width * height).fill(masked ? -1 : 0);
  const image = { width, height, hotX: view.getInt16(4), hotY: view.getInt16(2), planes, masked, packed, pixels };
  const body = block.subarray(8);

  if (!packed) {
    const planeBytes = widthBytes * height;
    const stored = planes + (masked ? 1 : 0);
    if (body.length !== stored * planeBytes) throw new Error(`glib image: ${body.length} bytes, expected ${stored * planeBytes}`);
    for (let p = 0; p < planes; p++) {
      const base = (p + (masked ? 1 : 0)) * planeBytes;
      for (let i = 0; i < planeBytes; i++) {
        const mask = masked ? ~body[i] & 0xff : 0xff;
        putByte(pixels, i * 8, mask, body[base + i], p);
      }
    }
    return { ...image, unused: 0 };
  }

  if (!masked) {
    let at = 0;
    const rowBytes = planes * widthBytes;
    // Runs never cross a row; decode row by row so trailing bytes are not read.
    for (let y = 0; y < height; y++) {
      const start = at;
      let have = 0;
      while (have < rowBytes) {
        if (at >= body.length) throw new Error('glib image: packed rows run past the block');
        const c = body[at++];
        if (c < 128) { have += c + 1; at += c + 1; }
        else if (c > 128) { have += 257 - c; at++; }
      }
      if (have !== rowBytes || at > body.length) throw new Error(`glib image: row ${y} does not end on a run`);
      const row = unpackByteRun1(body.subarray(start, at));
      for (let p = 0; p < planes; p++) {
        for (let i = 0; i < widthBytes; i++) putByte(pixels, (y * widthBytes + i) * 8, 0xff, row[p * widthBytes + i], p);
      }
    }
    return { ...image, unused: body.length - at };
  }

  const maskLength = view.getUint16(8);
  const planeLength = view.getUint16(10);
  const mask = body.subarray(4, 4 + maskLength);
  const data = body.subarray(4 + maskLength);
  if (data.length < planes * planeLength) throw new Error('glib image: plane data short');
  let maskUsed = 0;
  let dataUsed = 0;
  for (let p = 0; p < planes; p++) {
    let m = 0;
    let d = p * planeLength;
    for (let y = 0; y < height; y++) {
      let x = 0;
      for (;;) {
        if (m >= mask.length) throw new Error('glib image: mask stream short');
        const c = mask[m++];
        if (c === 0) break;
        const n = c & 0x3f;
        const kind = c & 0xc0;
        if (x + n > widthBytes) throw new Error(`glib image: row ${y} is wider than the header`);
        for (let i = 0; i < n; i++, x++) {
          const at = (y * widthBytes + x) * 8;
          if (kind === 0x40) putByte(pixels, at, mask[m++], data[d++], p);
          else if (kind === 0xc0) putByte(pixels, at, 0xff, data[d++], p);
          else if (kind === 0x80) putByte(pixels, at, 0xff, data[d], p);
        }
        if (kind === 0x80) d++;
      }
    }
    maskUsed = m;
    dataUsed = d - p * planeLength;
  }
  // Both lengths are rounded up to even by the packer.
  if (maskLength - maskUsed > 1 || planeLength - dataUsed > 1 || dataUsed > planeLength) {
    throw new Error(`glib image: mask ${maskUsed}/${maskLength}, data ${dataUsed}/${planeLength}`);
  }
  return { ...image, unused: data.length - planes * planeLength };
}
