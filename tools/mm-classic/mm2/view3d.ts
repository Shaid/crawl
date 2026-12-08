/**
 * The 3D view as the game draws it (game-rules 25.4): the engine runs the view redraw CODE+0x53A0 as the port `tools/mm2/viewdraw.ts`
 * (`viewPicture`) and keeps its clip blits (CODE+0x2367C: file, clip, x, y); here they are painted from the user's `.32` pictures, in the game's order, onto a
 * 320 x 200 RGBA buffer. The blitter adds 8 to y (CODE+0x23680), so a clip lands at (x, y + 8) on the screen, inside the view window. Pure: no DOM.
 *
 * Grades: the clip list is the game's own code (the port, equal to the routine on every square of the user's maps, rules23); the screen position is the routine's arithmetic (code);
 * the palette is the screen's (`pal`: the presenter's `screenPalette`, game-rules 26.4, code); without it each clip in its own file's palette (the old hyp).
 * Pen 0 transparent is hyp. The dark view (CODE+0x53A0's dark branch: rectangle 8 cleared in pen 0, the word at (10, 8)) is drawn by the routine itself into page 1's
 * cells (`View3d.ops`); `paintView3d` paints those cells of the view window with the game's font (code: the cells are the routine's, the font and palette the screen's).
 */
import type { Image32File } from '../../mm2/image32';
import { paletteWordsToRGB } from '../../mm2/image32';
import type { ViewBlit, View3d } from '../../mm2/remake/engine';
import { blitIndexed, paintCells, type Rgb } from './painter';
import { VIEW } from './presenter';
import type { AmigaFont } from './font';
import { GfxPages } from '../../mm2/gfx-pages';

/** the view window on the screen (the frame's interior) */
export const VIEW_CLIP = { x0: VIEW.x, y0: VIEW.y, x1: VIEW.x + VIEW.w - 1, y1: VIEW.y + VIEW.h - 1 };

/** paint `blits` (the game's order) from `image(file)`; returns the number drawn (a missing file or clip is skipped) */
export function paintBlits(rgba: Uint8ClampedArray | Uint8Array, blits: readonly ViewBlit[], image: (file: string) => Image32File | null,
  clip = VIEW_CLIP, pal?: readonly Rgb[] | null): number {
  let n = 0;
  for (const b of blits) {
    const img = image(b.file), f = img?.frames[b.clip];
    if (!img || !f) continue;
    blitIndexed(rgba, f, pal ?? paletteWordsToRGB(img.paletteWords), b.x, b.y + 8, clip);
    n++;
  }
  return n;
}

/** the night sky CODE+0x687C (game-rules 25.4): the sky rectangle (8, 8)-(215, 67) of the pixel window (screen y + 8) filled in pen 0, then the stars (screen
 * coordinates, each in its pen) from `View3d.stars`, in the screen palette; drawn before the clips that follow it in the routine (the bands, the terrain) */
export function paintStars(rgba: Uint8ClampedArray | Uint8Array, stars: readonly { x: number; y: number; pen: number }[], pal: readonly Rgb[], w = 320) {
  const put = (x: number, y: number, c: Rgb) => { const o = (y * w + x) * 4; rgba[o] = c.r; rgba[o + 1] = c.g; rgba[o + 2] = c.b; rgba[o + 3] = 255; };
  for (let y = 16; y <= 75; y++) for (let x = 8; x <= 215; x++) put(x, y, pal[0]);
  for (const s of stars) if (s.x >= 0 && s.y >= 0 && s.x < w && s.y < 200 && pal[s.pen & 31]) put(s.x, s.y, pal[s.pen & 31]);
}

/** the view window in cells (columns 1-26, rows 1-15: pixels 8..215 x 16..135) */
export const VIEW_CELLS = { r0: 1, r1: 15, c0: 1, c1: 26 };

/** page 1 of the redraw's own drawing (`View3d.ops`, the dark view) */
export function viewPage(ops: View3d['ops']) { const p = new GfxPages(); p.replay(ops); return p.pages[1]; }

/** brightness of the remaster's dim darkness (view only, non-canonical): the lit view at about 5% */
export const DIM_DARK = 0.05;

/**
 * The whole 3D view as the game draws it: the night sky's stars, the clips, and on a dark square the routine's own page-1 cells of the view window (pen 0 and the
 * word) in the game's font. `lit` (the remaster's non-canonical 'dim darkness', view only; `viewPictureLit`) replaces the black window by the lit view darkened to
 * DIM_DARK with only the word's glyphs over it. `pal` = the screen palette (null: each clip in its file's palette, the cells in `cellPal`)
 */
export function paintView3d(rgba: Uint8ClampedArray | Uint8Array, v3: View3d, image: (file: string) => Image32File | null, font: AmigaFont,
  pal: readonly Rgb[] | null, cellPal: readonly Rgb[], lit?: View3d | null, w = 320) {
  const pic = lit && v3.dark ? lit : v3;
  if (pic.stars && pal) paintStars(rgba, pic.stars, pal, w);
  paintBlits(rgba, pic.blits, image, undefined, pal);
  if (!v3.dark) return;
  if (pic === lit) {
    for (let y = VIEW.y; y < VIEW.y + VIEW.h; y++) for (let x = VIEW.x; x < VIEW.x + VIEW.w; x++) {
      const o = (y * w + x) * 4;
      rgba[o] = Math.round(rgba[o] * DIM_DARK); rgba[o + 1] = Math.round(rgba[o + 1] * DIM_DARK); rgba[o + 2] = Math.round(rgba[o + 2] * DIM_DARK); rgba[o + 3] = 255;
    }
  }
  paintCells(rgba, viewPage(v3.ops), font, pal ?? cellPal, VIEW_CELLS, pic === lit);
}
