/**
 * The Dark Queen of Krynn (Amiga) wall art, `Disk2/8X8DB.TLB` (ids 1-9) and
 * `8X8DC.TLB` (10-17), composed as the game's own wall routine draws it
 * (file offsets in docs/darkqueenofkrynn/amiga/data-structure.md "Wall art").
 *
 *   block 0       the set's palette
 *   blocks 1-20   styles 0 and 1, ten views each
 *   blocks 21-47  styles 2-4, nine views each (no view 9): overlays drawn
 *                 over the same view of style 0
 *
 * Within ten views the block order is views 9,0,1,..,8 of the 10-view
 * numbering the other Gold Box titles use. At load the game looks at blocks
 * 4, 7, 10, 14, 17, .. 47; one that is only a stub is filled with the block
 * before it, mirrored.
 * Views below 8 (after that rotation) are drawn 8 pixels down.
 */
import { decodeGlibImage, readGlibPalette, type GlibImage } from './goldbox-glib-image.ts';
import type { WallsetBinding } from './goldbox-script.ts';

export const DQK_VIEW_COLS = [1, 1, 1, 3, 2, 2, 7, 2, 2, 1];
export const DQK_VIEW_ROWS = [2, 4, 4, 4, 8, 8, 8, 11, 11, 2];
export const DQK_STYLES = 5;
const MIRRORED = new Set([4, 7, 10, 14, 17, 20, 23, 26, 29, 32, 35, 38, 41, 44, 47]);

/** Block index of one (style, view), and the base block under it for overlay styles. */
export function dqkPieceBlocks(style: number, view: number): { base: number | null; piece: number } {
  const slot = (view + 1) % 10;
  // View 9 of an overlay style has no overlay block: style 0 is drawn alone.
  const s = slot === 0 && style >= 2 ? 0 : style;
  if (s <= 1) return { base: null, piece: s * 10 + slot + 1 };
  return { base: slot + 1, piece: s * 9 + slot + 2 };
}

function mirrored(image: GlibImage): GlibImage {
  const pixels = new Int8Array(image.pixels.length);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) pixels[y * image.width + x] = image.pixels[y * image.width + image.width - 1 - x];
  }
  return { ...image, pixels };
}

/** The 47 pieces of one set as the game holds them after loading (index 0 unused). */
export function loadDqkWallSet(blocks: Uint8Array[]): { palette: Array<[number, number, number]>; pieces: Array<GlibImage | null> } {
  if (blocks.length !== 48) throw new Error(`dqk wall set: ${blocks.length} blocks, expected 48`);
  const palette = readGlibPalette(blocks[0]);
  const pieces: Array<GlibImage | null> = [null];
  for (let i = 1; i < blocks.length; i++) {
    const previous = pieces[i - 1];
    pieces.push(MIRRORED.has(i) && blocks[i].length < 16 && previous ? mirrored(previous) : decodeGlibImage(blocks[i]));
  }
  return { palette, pieces };
}

/**
 * One view of one style as colour indices (-1 = nothing), in a box of the
 * view's cell size. `clipped` counts opaque pixels that fell outside it.
 */
export function composeDqkView(
  pieces: Array<GlibImage | null>,
  style: number,
  view: number,
): { width: number; height: number; pixels: Int8Array; clipped: number } {
  const width = DQK_VIEW_COLS[view] * 8;
  const height = DQK_VIEW_ROWS[view] * 8;
  const pixels = new Int8Array(width * height).fill(-1);
  const down = (view + 1) % 10 < 8 ? 8 : 0;
  const { base, piece } = dqkPieceBlocks(style, view);
  let clipped = 0;
  for (const index of base === null ? [piece] : [base, piece]) {
    const image = pieces[index];
    if (!image) continue;
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const v = image.pixels[y * image.width + x];
        if (v < 0) continue;
        const px = x - image.hotX;
        const py = y - image.hotY + down;
        if (px < 0 || py < 0 || px >= width || py >= height) clipped++;
        else pixels[py * width + px] = v;
      }
    }
  }
  return { width, height, pixels, clipped };
}

/** The three wall sets of a level: bytes 2-4 of its GEO record, 0xff = none. */
export function dqkGeoWallsets(record: Uint8Array): WallsetBinding {
  const id = (v: number) => (v === 0xff ? undefined : v);
  return { slot1: id(record[2]), slot2: id(record[3]), slot3: id(record[4]) };
}
