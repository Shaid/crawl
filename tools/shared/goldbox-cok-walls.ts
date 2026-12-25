/**
 * Champions of Krynn (Amiga) wall composition, as the game's own routines do
 * it (file offsets in docs/championsofkrynn/amiga/data-structure.md
 * "Wall addressing").
 *
 * A WALLDEF byte is a symbol number:
 *   0        nothing
 *   1..45    the universal set (`8x8d` block 203), tile n-1
 *   46..115  tile set in slot 1, 116..185 slot 2, 186..255 slot 3
 * A WALLDEF block of n wall sets of 780 bytes (5 slices each) loads n tile
 * sets into consecutive slots: `8x8d` blocks `id*10+1..n`, or block `id` when
 * n = 1. When it is loaded above slot 1 the game adds 70 per slot to every
 * byte from 45 up, so the bytes are written as for slot 1.
 *
 * Tiles are drawn through a mask: colour 13 is transparent.
 */
import { decodeWallSlices, type WallView } from './goldbox-walltiles.ts';
import { readAmigaDaaDirectory, decompressDosDaxEntry } from './goldbox-dosdax.ts';
import { decodeChampionsWallTileSurface, buildDaaColorTiles } from './goldbox-daa-tiles.ts';

export const COK_SYMBOL_BASE = [1, 46, 116, 186] as const;
export const COK_SET_TILES = 70;
export const COK_TRANSPARENT = 13;
const WALLSET_BYTES = 780;

/** The tile sets of one `8X8D<n>.DAA`, by block id, colour 13 cleared. */
export function loadCokTileSets(file: Uint8Array, palette: number[]): Map<number, Uint8Array[]> {
  const { dataOffset, entries } = readAmigaDaaDirectory(file);
  const sets = new Map<number, Uint8Array[]>();
  for (const entry of entries) {
    // Block 201 is an all-zero stub on the disks and does not unpack.
    if (entry.id === 201) continue;
    const raw = decompressDosDaxEntry(file, dataOffset, entry);
    const surface = decodeChampionsWallTileSurface(raw, palette);
    const marked = buildDaaColorTiles(surface, Array.from({ length: 16 }, (_, i) => (i === COK_TRANSPARENT ? 0x000 : 0xfff)));
    const tiles = buildDaaColorTiles(surface, palette);
    tiles.forEach((tile, t) => {
      for (let o = 0; o < tile.length; o += 4) if (marked[t][o] === 0) tile[o + 3] = 0;
    });
    sets.set(entry.id, tiles);
  }
  return sets;
}

/** Block ids of the tile sets a WALLDEF entry loads, one per wall set. */
export function cokTileSetIds(wallId: number, walldef: Uint8Array): number[] {
  const n = walldef.length / WALLSET_BYTES;
  if (!Number.isInteger(n) || n < 1) throw new Error(`walldef ${wallId}: ${walldef.length} bytes is not a multiple of ${WALLSET_BYTES}`);
  return n === 1 ? [wallId] : Array.from({ length: n }, (_, k) => wallId * 10 + k + 1);
}

export interface CokWallView {
  wallNumber: number;
  view: number;
  width: number;
  height: number;
  pixels: Uint8Array;
  /** Cells that name a slot this entry does not fill itself (they hold another binding's tiles in play). */
  foreign: number;
}

function composeView(view: WallView, universal: Uint8Array[], slots: Uint8Array[][]): Omit<CokWallView, 'wallNumber' | 'view'> {
  const width = view.cols * 8;
  const height = view.rows * 8;
  const pixels = new Uint8Array(width * height * 4);
  let foreign = 0;
  view.tileIndices.forEach((row, r) => {
    row.forEach((symbol, c) => {
      if (symbol === 0) return;
      let tile: Uint8Array | undefined;
      if (symbol < COK_SYMBOL_BASE[1]) tile = universal[symbol - 1];
      else {
        const slot = Math.floor((symbol - COK_SYMBOL_BASE[1]) / COK_SET_TILES);
        tile = slots[slot]?.[(symbol - COK_SYMBOL_BASE[1]) % COK_SET_TILES];
      }
      if (!tile) {
        foreign++;
        return;
      }
      for (let y = 0; y < 8; y++) pixels.set(tile.subarray(y * 32, y * 32 + 32), ((r * 8 + y) * width + c * 8) * 4);
    });
  });
  return { width, height, pixels, foreign };
}

/** Every view of every slice of a WALLDEF entry loaded at slot 1. */
export function composeCokWalls(wallId: number, walldef: Uint8Array, sets: Map<number, Uint8Array[]>, universal: Uint8Array[]): CokWallView[] {
  const slots = cokTileSetIds(wallId, walldef).map((id) => {
    const tiles = sets.get(id);
    if (!tiles) throw new Error(`walldef ${wallId}: no 8x8d block ${id}`);
    return tiles;
  });
  return decodeWallSlices(walldef).flatMap((slice) =>
    slice.views.map((view) => ({ wallNumber: slice.wallNumber, view: view.view, ...composeView(view, universal, slots) })),
  );
}
