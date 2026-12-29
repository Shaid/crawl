/**
 * Painter for a first-person view. walk.ts makes the list of draw operations for a pose;
 * this file ports the three routines that put them on the 640x400 screen: the fill, the
 * wall piece (CODE 0x4271BB, .VGA path; `bitmaps.ts` has
 * the bitmap path) and the scaled picture (CODE 0x42853A). Checked
 * against those routines by `verify.ts`.
 *
 * All coordinates in the draw list are 320x200 ones; the routines double them. Wall
 * pieces are low-resolution art drawn as 2x2 blocks, `MON` pictures are stored at the
 * screen's own resolution.
 */
import type { Image, MazeSet } from './pictures.ts';
import type { BitmapRules, ProgramData } from './program.ts';
import { bitmapPiece, type BitmapSet } from './bitmaps.ts';

export const SCREEN_W = 640;
export const SCREEN_H = 400;
/** The first-person window on the 640x400 screen, from the walk's own coordinates. */
export function viewWindow(program: ProgramData): { x: number; y: number; w: number; h: number } {
  const K = (va: number): number => program.k[va]!;
  const [x0, x1, y0, y1] = [K(0x4824cb), K(0x4824c6), K(0x4824c4), K(0x4824bf)];
  return { x: x0 * 2, y: y0 * 2, w: (x1 + 1 - x0) * 2, h: (y1 - y0) * 2 };
}

/** Where the two picture routines cut, read from their code. */
export interface ViewLimits {
  /** last low-resolution column of an unmirrored wall piece (CODE 0x4274EA) */
  wallRight: number;
  /** a picture's bottom row that is moved (CODE 0x428578), and where to (CODE 0x428583) */
  bottom: number;
  bottomAs: number;
}

export function viewLimits(program: ProgramData): ViewLimits {
  return { wallRight: program.k[0x4274ea]!, bottom: program.k[0x428578]!, bottomAs: program.k[0x428583]! };
}

export type DrawOp =
  /** [0, x0, y0, x1, y1, colour] - columns x0..x1-1, rows y0..y1 */
  | [0, number, number, number, number, number]
  /** [1, slot, piece, mode, placementPiece or -1] */
  | [1, number, number, number, number]
  /** [2, picture, x, y, x0, x1, y0, y1, mirror, scale, ...frames] */
  | [2, number, number, number, number, number, number, number, number, number, ...number[]];

export interface ViewAssets {
  /** environment sets by slot number */
  sets: Array<MazeSet | undefined>;
  /** MON pictures by number */
  pics: Array<Image[] | undefined>;
  /** 256-byte table at 0x49FC30: highest index each colour may be shaded up to */
  shadeLimit: Uint8Array;
  limits: ViewLimits;
  /** the Windows program's bitmaps by slot; without them the .VGA art is drawn */
  bitmaps?: { rules: BitmapRules; sets: Array<BitmapSet | undefined> };
}

function put(screen: Uint8Array, x: number, y: number, colour: number): void {
  if (x >= 0 && x < SCREEN_W && y >= 0 && y < SCREEN_H) screen[y * SCREEN_W + x] = colour;
}

function piece(screen: Uint8Array, set: MazeSet, src: number, mode: number, placement: number, right: number): void {
  const mirrored = placement !== -1;
  const from = set.pieces[src]!;
  const at = mirrored ? set.pieces[placement]! : from;
  if (!at.width) return;
  const img = set.images[from.image]!;
  const x = (at.clip + at.destX) * 8;
  const keyed = mode === 2 || mode === 3;
  let width = at.width * 8;
  if (!mirrored && x + width > right) width -= x + width - right;
  const clip = at.clip * 8;
  for (let row = 0; row < img.height; row++) {
    for (let col = 0; col < width; col++) {
      const s = mirrored
        ? row * img.width + img.width - 1 - col - clip
        : row * img.width + clip + col;
      const colour = img.pixels[s];
      if (colour === undefined || (keyed && colour === 255)) continue;
      const px = (x + col) * 2;
      const py = (at.destY + row) * 2;
      put(screen, px, py, colour);
      put(screen, px + 1, py, colour);
      put(screen, px, py + 1, colour);
      put(screen, px + 1, py + 1, colour);
    }
  }
}

type PicOp = Extract<DrawOp, [2, ...number[]]>;

function picture(screen: Uint8Array, op: PicOp, frames: Image[], { shadeLimit, limits }: ViewAssets): void {
  const [, , ix, iy, ix0, ix1, iy0, iy1, mirror, scale, ...list] = op;
  const x = ix * 2;
  const y = iy * 2;
  const x0 = ix0 * 2;
  const x1 = ix1 * 2;
  const y0 = iy0 * 2;
  const y1 = iy1 * 2 === limits.bottom ? limits.bottomAs : iy1 * 2;
  if (x1 < x0 || y1 < y0) return;
  const step = Math.trunc((100 - scale) * 2.56);
  const shade = Math.trunc((scale & 0xff) / 12);
  for (const n of list) {
    const img = frames[n - 1];
    if (!img || !img.width) return;
    let row = y < y0 ? y0 - y : 0;
    for (let yacc = row << 8; row < img.height; row++, yacc += step) {
      const dy = y + (yacc >> 8);
      if (dy > y1) break;
      const paint = (s: number, xacc: number): void => {
        let colour = img.pixels[row * img.width + s]!;
        colour = shadeLimit[colour]! < shade + colour ? shadeLimit[colour]! : (colour + shade) & 0xff;
        if (colour !== 255) put(screen, x + (xacc >> 8), dy, colour);
      };
      if (!mirror) {
        let s = x < x0 ? x0 - x : 0;
        for (let xacc = s << 8; s < img.width; s++, xacc += step) {
          if (x + (xacc >> 8) > x1) break;
          paint(s, xacc);
        }
      } else {
        // drawn from the right: skip what would fall past x1
        const over = Math.max(0, img.width - 1 + x - x1);
        if (over > img.width - 1) return;
        let s = over;
        let col = img.width - 1 - over;
        for (let xacc = col << 8; col > 0; col--, s++, xacc -= step) {
          if (x + (xacc >> 8) < x0) break;
          paint(s, xacc);
        }
      }
    }
  }
}

/** Paint `ops` into a 640x400 screen of palette indices. */
export function drawView(ops: DrawOp[], assets: ViewAssets, screen = new Uint8Array(SCREEN_W * SCREEN_H)): Uint8Array {
  for (const op of ops) {
    if (op[0] === 0) {
      const [, x0, y0, x1, y1, colour] = op;
      // doubled: columns 2*x0 up to but not including 2*x1, rows 2*y0 to 2*y1
      for (let y = y0 * 2; y <= y1 * 2; y++) for (let x = x0 * 2; x < x1 * 2; x++) put(screen, x, y, colour);
    } else if (op[0] === 1) {
      const set = assets.sets[op[1]];
      const own = assets.bitmaps?.sets[op[1]];
      if (set && !(own && bitmapPiece(screen, assets.bitmaps!.rules, set, own, op[2], op[3], op[4]))) {
        piece(screen, set, op[2], op[3], op[4], assets.limits.wallRight);
      }
    } else {
      const frames = assets.pics[op[1]];
      if (frames) picture(screen, op as PicOp, frames, assets);
    }
  }
  return screen;
}
