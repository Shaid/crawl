/**
 * The 3D view as the game draws it (game-rules 25.4): the engine runs the view redraw CODE+0x53A0 of the user's executable on the 68000 interpreter
 * (`viewPicture`) and keeps its clip blits (CODE+0x2367C: file, clip, x, y); here they are painted from the user's `.32` pictures, in the game's order, onto a
 * 320 x 200 RGBA buffer. The blitter adds 8 to y (CODE+0x23680), so a clip lands at (x, y + 8) on the screen, inside the view window. Pure: no DOM.
 *
 * Grades: the clip list is the game's own code (interpreter, verified against Unicorn in rules16); the screen position is the routine's arithmetic (code);
 * each clip drawn in its own file's palette with pen 0 transparent is hyp (the game loads one screen palette; `mm-ui-layout-capture`).
 */
import type { Image32File } from '../../mm2/image32';
import { paletteWordsToRGB } from '../../mm2/image32';
import type { ViewBlit } from '../../mm2/remake/engine';
import { blitIndexed } from './painter';
import { VIEW } from './presenter';

/** the view window on the screen (the frame's interior) */
export const VIEW_CLIP = { x0: VIEW.x, y0: VIEW.y, x1: VIEW.x + VIEW.w - 1, y1: VIEW.y + VIEW.h - 1 };

/** paint `blits` (the game's order) from `image(file)`; returns the number drawn (a missing file or clip is skipped) */
export function paintBlits(rgba: Uint8ClampedArray | Uint8Array, blits: readonly ViewBlit[], image: (file: string) => Image32File | null,
  clip = VIEW_CLIP): number {
  let n = 0;
  for (const b of blits) {
    const img = image(b.file), f = img?.frames[b.clip];
    if (!img || !f) continue;
    blitIndexed(rgba, f, paletteWordsToRGB(img.paletteWords), b.x, b.y + 8, clip);
    n++;
  }
  return n;
}
