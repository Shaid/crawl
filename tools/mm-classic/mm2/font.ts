/**
 * An AmigaOS bitmap font file (`fonts/<name>/<size>`: a load file whose code hunk holds `MOVEQ #-1,D0; RTS`, a DiskFontHeader and a TextFont, pointers relocated
 * from the hunk start). Read from the user's own `fonts/mm2/8` at load; MM2 draws every cell of its text screen with it (8 x 8, baseline 6, characters 0-127, the
 * frame and rule glyphs at codes 1-21). Only the fixed-width part of the format is needed: CharLoc gives each glyph's bit offset and width in the strike.
 */
export interface AmigaFont {
  ySize: number; xSize: number; baseline: number; loChar: number; hiChar: number; flags: number;
  /** glyph code -> rows of booleans packed as bits (bit 7 - x of byte x >> 3), `ySize` rows of `xSize` pixels; empty for codes outside lo..hi */
  glyph(code: number): Uint8Array | null;
}

export function parseAmigaFont(file: Uint8Array): AmigaFont {
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (dv.getUint32(0) !== 0x3f3) throw new Error('font: not an AmigaDOS load file');
  const first = dv.getUint32(12), last = dv.getUint32(16);
  let p = 20 + 4 * (last - first + 1);
  if ((dv.getUint32(p) & 0x3fffffff) !== 0x3e9) throw new Error('font: first hunk is not code');
  const n = dv.getUint32(p + 4) * 4; p += 8;
  const h = new DataView(file.buffer, file.byteOffset + p, n);
  // +0 MOVEQ #-1,D0 / RTS; +4 DiskFontHeader: Node 14, FileID 2, Revision 2, Segment 4, Name 32 -> TextFont at +0x3A (Message 20 bytes first)
  const tf = 4 + 14 + 2 + 2 + 4 + 32;
  if (h.getUint16(4 + 14) !== 0x0f80) throw new Error('font: DiskFontHeader file id is not 0x0F80');
  const ySize = h.getUint16(tf + 20), flags = h.getUint8(tf + 23), xSize = h.getUint16(tf + 24), baseline = h.getUint16(tf + 26);
  const loChar = h.getUint8(tf + 32), hiChar = h.getUint8(tf + 33);
  const charData = h.getUint32(tf + 34), modulo = h.getUint16(tf + 38), charLoc = h.getUint32(tf + 40);
  const cache = new Map<number, Uint8Array>();
  const bpr = (xSize + 7) >> 3;
  return {
    ySize, xSize, baseline, loChar, hiChar, flags,
    glyph(code) {
      if (code < loChar || code > hiChar) return null;
      let g = cache.get(code); if (g) return g;
      const i = code - loChar, off = h.getUint16(charLoc + 4 * i), w = h.getUint16(charLoc + 4 * i + 2);
      g = new Uint8Array(bpr * ySize);
      for (let y = 0; y < ySize; y++) for (let x = 0; x < Math.min(w, xSize); x++) {
        const bit = off + x, byte = h.getUint8(charData + y * modulo + (bit >> 3));
        if (byte & (0x80 >> (bit & 7))) g[y * bpr + (x >> 3)] |= 0x80 >> (x & 7);
      }
      cache.set(code, g); return g;
    },
  };
}
