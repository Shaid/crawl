/**
 * The 3D view as the game draws it (game-rules 25.4): the engine runs the view redraw CODE+0x53A0 as the port `tools/mm2/viewdraw.ts`
 * (`viewPicture`) and keeps its clip blits (CODE+0x2367C: file, clip, x, y); here they are painted from the user's `.32` pictures, in the game's order, onto a
 * 320 x 200 RGBA buffer. The blitter adds 8 to y (CODE+0x23680), so a clip lands at (x, y + 8) on the screen, inside the view window. Pure: no DOM.
 *
 * Grades: the clip list is the game's own code (the port, equal to the routine on every square of the user's maps, rules23); the screen position is the routine's arithmetic (code);
 * the palette is the screen's (`pal`: the presenter's `screenPalette`, game-rules 26.4, code); without it each clip in its own file's palette (the old hyp).
 * Pen 0 transparent is hyp.
 */
import type { Image32File } from '../../mm2/image32';
import { paletteWordsToRGB } from '../../mm2/image32';
import type { ViewBlit } from '../../mm2/remake/engine';
import { blitIndexed, type Rgb } from './painter';
import { VIEW } from './presenter';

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
