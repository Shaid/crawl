/**
 * Lands of Lore `.VCN` wall tiles (our own code, from the files; the layout `scripts/kyralib/vcn.py` reads).
 *
 * The common packed-picture header around: u16 tile count, one byte per tile, a 128-byte colour table, 128 colours of
 * 6-bit VGA components, then 32 bytes per 8 x 8 tile (4 bits a pixel, left pixel in the high nibble). A pixel's colour
 * is the table entry at the tile's own byte plus the nibble (0 where that runs past the table).
 */
import { decompressLCW } from '../eotb/lcw.ts';

export interface VcnData {
  numTiles: number;
  palette: [number, number, number][];
  /** 64 palette indices per tile, row by row */
  tiles: Uint8Array[];
}

const TABLE = 128;
const COLOURS = 128;
const TILE_BYTES = 32;

export function decodeVcn(data: Uint8Array): VcnData {
  const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
  const type = u16(data, 2);
  const size = (u16(data, 4) | (u16(data, 6) << 16)) >>> 0;
  const body = data.subarray(10 + u16(data, 8));
  if (type !== 0 && type !== 4) throw new Error(`decodeVcn: compression type ${type}, only 0 (raw) and 4 (LCW) are known`);
  const raw = type === 0 ? body.subarray(0, size) : decompressLCW(body, size);
  if (raw.length < size) throw new Error(`decodeVcn: unpacked ${raw.length} bytes, the header says ${size}`);

  const numTiles = u16(raw, 0);
  const tableAt = 2 + numTiles;
  const paletteAt = tableAt + TABLE;
  const tilesAt = paletteAt + 3 * COLOURS;
  const needed = tilesAt + numTiles * TILE_BYTES;
  if (raw.length < needed) throw new Error(`decodeVcn: ${numTiles} tiles need ${needed} bytes, there are ${raw.length}`);

  const vga = (v: number) => ((v & 0x3f) << 2) | (v & 3);
  const palette = Array.from({ length: COLOURS }, (_, i): [number, number, number] =>
    [vga(raw[paletteAt + 3 * i]!), vga(raw[paletteAt + 3 * i + 1]!), vga(raw[paletteAt + 3 * i + 2]!)]);
  const table = raw.subarray(tableAt, paletteAt);
  const tiles = Array.from({ length: numTiles }, (_, t) => {
    const base = raw[2 + t]!;
    const pixels = new Uint8Array(64);
    for (let i = 0; i < TILE_BYTES; i++) {
      const b = raw[tilesAt + t * TILE_BYTES + i]!;
      pixels[2 * i] = table[base + (b >> 4)] ?? 0;
      pixels[2 * i + 1] = table[base + (b & 15)] ?? 0;
    }
    return pixels;
  });
  return { numTiles, palette, tiles };
}
