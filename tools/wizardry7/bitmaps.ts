/**
 * The Windows program's own wall pieces: CODE 0x427764 draws a piece from
 * `res/bits/<SET>/<n>.BMP` instead of the .VGA pixels, and says when it will not (the
 * .VGA drawer then does it). The .VGA piece record still places the picture. Which sets
 * and pieces are special is read from the user's program (`program.ts` `bitmaps`).
 */
import type { MazeSet } from './pictures.ts';
import type { BitmapRules } from './program.ts';

export interface Bitmap {
  width: number;
  height: number;
  /** rows bottom-up, as the file has them */
  pixels: Uint8Array;
}

/** An 8-bit uncompressed BMP, the way the program's loader (CODE 0x46BF6D) keeps it. */
export function parseBitmap(file: Uint8Array): Bitmap {
  const d = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const header = d.getUint32(14, true);
  const bits = d.getUint16(28, true);
  if (file[0] !== 0x42 || file[1] !== 0x4d || bits !== 8 || d.getUint32(30, true) !== 0) {
    throw new Error('not an 8-bit uncompressed BMP');
  }
  const colours = d.getUint32(46, true) || 1 << bits;
  return {
    width: d.getInt32(18, true),
    height: d.getInt32(22, true),
    pixels: file.subarray(14 + header + colours * 4),
  };
}

export interface BitmapSet {
  /** by image number; a hole where the installation has no file */
  images: Array<Bitmap | undefined>;
  /** what CODE 0x4271BB takes the set to be, or undefined for one it never draws this way */
  kind: number | undefined;
}

/** The program knows a set by its image count and, for some, the slot it sits in. */
export function bitmapKind(rules: BitmapRules, imageCount: number, slot: number): number | undefined {
  let kind: number | undefined;
  for (const r of rules.kinds) {
    if (r.count !== imageCount) continue;
    if (r.slot !== null && (r.slot === slot) === r.slotExcluded) continue;
    kind = r.kind;
  }
  return kind;
}

const WIDTH = 640;
const HEIGHT = 400;

/**
 * Draw piece `src` (placed by `placement` when that is not -1) from the set's bitmap.
 * False if the program would fall back to the .VGA pixels.
 */
export function bitmapPiece(
  screen: Uint8Array, rules: BitmapRules, set: MazeSet, art: BitmapSet,
  src: number, mode: number, placement: number,
): boolean {
  const mirrored = placement !== -1;
  const at = set.pieces[mirrored ? placement : src]!;
  if (!at.width) return true;
  const kind = art.kind;
  if (kind === undefined) return false;
  const image = at.image;
  const behaviour = rules.behaviour[kind];
  if (behaviour === undefined) return false;
  if (behaviour === 'base' && placement === rules.baseException.placement && image === rules.baseException.image) return false;
  if (behaviour === 'byImage' && mirrored && rules.neverMirrored.includes(image)) return false;
  const flip = (behaviour === 'base' || behaviour === 'flip') &&
    rules.flips.some((f) => f.image === image && f.placement === placement);
  const bmp = art.images[image];
  if (!bmp) return false;

  const x = (at.clip + at.destX) * 8 * 2;
  const y = at.destY * 2;
  const width = at.width * 8 * 2;
  const { pixels, width: bw, height: bh } = bmp;
  const keyed = mode === 2 || mode === 3;

  const put = (dx: number, row: number, colour: number): void => {
    const i = (y + bh - 1 - row) * WIDTH + dx;
    if (i < 0 || i >= WIDTH * HEIGHT) return;
    screen[i] = mode === 0 || mode === 2 ? colour : mode === 3 ? 0 : screen[i]! | colour;
  };

  if (!mirrored) {
    // the row's offset is kept in 16 bits
    const left = x <= rules.leftEdge && bw > width;
    for (let row = 0; row < bh; row++) {
      const base = (bw * row) & 0xffff;
      for (let n = 0, col = left ? bw - width - 1 : 0; col < bw; col++, n++) {
        if (!left && x + n > rules.rightEdge) break;
        const c = pixels[base + col];
        if (c === undefined || c === 255) continue;
        const i = (y + bh - 1 - row) * WIDTH + x + n;
        if (i >= 0 && i < WIDTH * HEIGHT) screen[i] = c;
      }
    }
    return true;
  }

  if (x + width - 1 > rules.rightEdge) {
    // cut at the window's right edge
    const last = width - (x + width - rules.rightEdge);
    for (let row = 0; row < bh; row++) {
      const base = (bw * row) & 0xffff;
      for (let n = 0, col = last; col >= 0; col--, n++) {
        const c = pixels[base + (flip ? n : col)];
        if (c === undefined || (c === 255 && keyed)) continue;
        put(x + col, row, c);
      }
    }
    return true;
  }

  for (let row = 0; row < bh; row++) {
    for (let n = 0, col = width - 1; col >= 0; col--, n++) {
      const c = pixels[bw * row + (flip ? n : bw - 1 - n)];
      if (c === undefined || c === 255) continue;
      put(x + col, row, c);
    }
  }
  return true;
}
