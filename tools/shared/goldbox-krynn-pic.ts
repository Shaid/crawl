/**
 * Champions / Death Knights of Krynn (Amiga) monster sprites and pictures
 * (`SPRIT*.DAA`, `pic*.daa`).
 *
 * Read from the games' own loader (Champions hunk 42: LoadSequence, the frame
 * getter and its ByteRun1 routine), original code; spec in
 * docs/championsofkrynn/amiga/data-structure.md "SPRIT / PIC".
 *
 *   file:   u16 BE headerLen, (headerLen-2)/6 x { u8 id, u8 0, u32 BE offset },
 *           offsets relative to headerLen.
 *   entry:  u16 BE n, n bytes ByteRun1 -> picture header
 *           (u16 height, u16 width/8, u16 x, u16 y, u16 frames, 32 x u16
 *           palette, u16 packedLength[6 | 10]), then per frame
 *           { packedLength bytes ByteRun1, u16 word }.
 *   frame:  5 bitplanes one after the other, rows padded to 16 pixels.
 *           Frames 2.. are XOR deltas against frame 1, except Death Knights
 *           `SPRIT*` files (the game compares the file name).
 */

export interface KrynnPicture {
  id: number;
  width: number;
  height: number;
  x: number;
  y: number;
  /** 32 amiga12 (0x0RGB) words. */
  palette: number[];
  /** Palette indices, width*height per frame, deltas already applied. */
  frames: Uint8Array[];
  /** The u16 after each stored frame (meaning not decoded; looks like a delay). */
  frameWords: number[];
}

const PLANES = 5;
const PALETTE_AT = 10;
const LENGTHS_AT = 74;

/** ByteRun1: n 0..127 = n+1 literals, -1..-127 = next byte 1-n times, -128 = nothing. */
export function unpackByteRun1(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let p = 0;
  while (p < src.length) {
    const c = src[p++];
    if (c === 128) continue;
    if (c < 128) {
      if (p + c + 1 > src.length) throw new Error('byterun1: literal run past end of input');
      for (let i = 0; i <= c; i++) out.push(src[p++]);
    } else {
      if (p >= src.length) throw new Error('byterun1: repeat run past end of input');
      const v = src[p++];
      for (let i = 0; i < 257 - c; i++) out.push(v);
    }
  }
  return Uint8Array.from(out);
}

export function readKrynnPictureDirectory(data: Uint8Array): Array<{ id: number; data: Uint8Array }> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const headerLen = view.getUint16(0);
  if ((headerLen - 2) % 6 !== 0 || headerLen > data.length) throw new Error(`krynn picture file: bad header length ${headerLen}`);
  const offsets: Array<{ id: number; at: number }> = [];
  for (let p = 2; p < headerLen; p += 6) offsets.push({ id: data[p], at: headerLen + view.getUint32(p + 2) });
  return offsets.map((e, i) => {
    const end = i + 1 < offsets.length ? offsets[i + 1].at : data.length;
    if (e.at >= end || end > data.length) throw new Error(`krynn picture file: entry ${e.id} has a bad span`);
    return { id: e.id, data: data.subarray(e.at, end) };
  });
}

/**
 * Decode one entry. `deltaFrames` is false only for Death Knights' `SPRIT*`
 * files. Throws unless every declared length is consumed exactly.
 */
export function decodeKrynnPicture(id: number, entry: Uint8Array, deltaFrames = true): KrynnPicture {
  const view = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
  const headerPacked = view.getUint16(0);
  const header = unpackByteRun1(entry.subarray(2, 2 + headerPacked));
  if (header.length !== 86 && header.length !== 94) throw new Error(`krynn picture ${id}: header is ${header.length} bytes`);
  const h = new DataView(header.buffer);
  const height = h.getUint16(0);
  const widthBytes = h.getUint16(2);
  const count = h.getUint16(8);
  const palette = Array.from({ length: 32 }, (_, i) => h.getUint16(PALETTE_AT + 2 * i));
  const slots = (header.length - LENGTHS_AT) / 2;
  if (count < 1 || count > slots) throw new Error(`krynn picture ${id}: ${count} frames, ${slots} slots`);
  const width = widthBytes * 8;
  const rowBytes = Math.ceil(widthBytes / 2) * 2;
  const planeBytes = rowBytes * height;

  let p = 2 + headerPacked;
  const frames: Uint8Array[] = [];
  const frameWords: number[] = [];
  for (let f = 0; f < count; f++) {
    const length = h.getUint16(LENGTHS_AT + 2 * f);
    const planes = unpackByteRun1(entry.subarray(p, p + length));
    if (planes.length !== PLANES * planeBytes) throw new Error(`krynn picture ${id} frame ${f}: ${planes.length} bytes`);
    p += length;
    frameWords.push(view.getUint16(p));
    p += 2;
    const indices = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let v = 0;
        for (let plane = 0; plane < PLANES; plane++) {
          v |= ((planes[plane * planeBytes + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1) << plane;
        }
        indices[y * width + x] = v;
      }
    }
    if (f > 0 && deltaFrames) for (let i = 0; i < indices.length; i++) indices[i] ^= frames[0][i];
    frames.push(indices);
  }
  if (p !== entry.length) throw new Error(`krynn picture ${id}: ${entry.length - p} bytes left over`);
  return { id, width, height, x: h.getUint16(4), y: h.getUint16(6), palette, frames, frameWords };
}
