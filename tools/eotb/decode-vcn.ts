/**
 * Eye of the Beholder (Amiga) `.VCN` wall tiles (our own code, from the files).
 *
 * u16 LE tile count, 32 bytes of which the first five BE colour words are used (the rest is zero), then 40 bytes per
 * 8 x 8 tile: eight rows of five bytes, one byte per bit plane, plane 0 the lowest bit, leftmost pixel in bit 7. The
 * five colours replace entries 1..5 of the base palette.
 */
import { eobAmigaWordToRGB, readBEWords } from './palette.ts';

const HEADER = 34;
const PLANES = 5;
const TILE_BYTES = 8 * PLANES;

export interface VcnData {
  numTiles: number;
  patchColors: [number, number, number][];
  /** 64 palette indices per tile, row by row */
  tiles: Uint8Array[];
  /** the same tiles in the colours the walls use, where they differ from the backdrop's (the DOS files); else absent */
  wallTiles?: Uint8Array[];
}

export function decodeVcn(data: Uint8Array): VcnData {
  const numTiles = data[0]! | (data[1]! << 8);
  const expected = HEADER + numTiles * TILE_BYTES;
  if (data.length !== expected) throw new Error(`decodeVcn: ${numTiles} tiles need ${expected} bytes, the file has ${data.length}`);
  const patchColors = readBEWords(data, 2, 5).map(eobAmigaWordToRGB);
  const tiles = Array.from({ length: numTiles }, (_, t) => {
    const pixels = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      const row = HEADER + t * TILE_BYTES + (i >> 3) * PLANES;
      for (let p = 0; p < PLANES; p++) pixels[i]! |= ((data[row + p]! >> (7 - (i & 7))) & 1) << p;
    }
    return pixels;
  });
  return { numTiles, patchColors, tiles };
}

/** the base palette with the wall set's colours in entries 1..5; the argument is not changed */
export function applyVcnPalette(basePalette: [number, number, number][], vcn: VcnData): [number, number, number][] {
  const out = basePalette.slice();
  vcn.patchColors.forEach((c, i) => { out[1 + i] = c; });
  return out;
}
