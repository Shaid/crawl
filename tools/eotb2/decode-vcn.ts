/**
 * Eye of the Beholder II (DOS) `.VCN` wall tiles (our own code, from the files and the game's loader).
 *
 * The common packed-picture header (u16, u16 compression: 0 raw or 4 LCW, u32 unpacked size, u16 palette size,
 * palette) around: u16 tile count, two tables of 16 palette indices, then 32 bytes per 8 x 8 tile (4 bits a pixel,
 * left pixel in the high nibble). The first table colours the backdrop and the second the walls: that is what the
 * first game's loader and tile drawer do with the same layout (`EOB.EXE` 65e5:07a5, tile drawer at load offset
 * 0x17dde onwards).
 */
import { decompressLCW } from '../eotb/lcw.ts';

export interface VcnData {
  numTiles: number;
  /** both tables, 32 bytes */
  colMap: Uint8Array;
  /** 64 palette indices per tile, in the backdrop's colours */
  tiles: Uint8Array[];
  /** the same tiles in the walls' colours */
  wallTiles?: Uint8Array[];
}

const TABLE = 16;
const TILES_AT = 2 + 2 * TABLE;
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
  const needed = TILES_AT + numTiles * TILE_BYTES;
  if (raw.length < needed) throw new Error(`decodeVcn: ${numTiles} tiles need ${needed} bytes, there are ${raw.length}`);
  const colMap = raw.slice(2, TILES_AT);
  const coloured = (table: number) => Array.from({ length: numTiles }, (_, t) => {
    const pixels = new Uint8Array(64);
    for (let i = 0; i < TILE_BYTES; i++) {
      const b = raw[TILES_AT + t * TILE_BYTES + i]!;
      pixels[2 * i] = colMap[table + (b >> 4)]!;
      pixels[2 * i + 1] = colMap[table + (b & 15)]!;
    }
    return pixels;
  });
  return { numTiles, colMap, tiles: coloured(0), wallTiles: coloured(TABLE) };
}
