/**
 * The original-mode frame without a DOM (320 x 200 RGBA): the game's own 3D view (CODE+0x53A0's clips, `view3d.ts`), an encounter's or battle's `.anm` box, the
 * text screen and a command routine's blits, composed in the order `view.ts` draws them. The remaster's Node screenshots and tests use it; in the browser the
 * remaster draws the original surface's own canvas instead. Not drawn here: the front end, the control room and the walker fallback (no 3D view state).
 */
import type { Mm2State } from '../../mm2/remake/engine';
import { Mm2Engine, viewPicture, viewPictureLit } from '../../mm2/remake/engine';
import { composeAnmFrame } from '../../mm2/anm';
import { paletteWordsToRGB } from '../../mm2/image32';
import { paintBlits, paintView3d } from './view3d';
import { blitIndexed, W, H } from './painter';
import { animFrame, monsterBox, MONSTER_BOX, type Mm2Presenter } from './presenter';

/** `dimDark`: the remaster's non-canonical dim darkness (view only; view.ts `Mm2SurfaceOptions`) */
export function originalFrame(pres: Mm2Presenter, st: Mm2State, tMs = 0, dimDark = false): Uint8ClampedArray {
  pres.update(st);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const spal = pres.screenPalette(st);
  const pic = pres.picture(st);
  const view = () => { const v3 = viewPicture(st); if (v3) paintView3d(out, v3, n => pres.image(n), pres.assets.font, spal, pres.assets.pal, v3.dark && dimDark ? viewPictureLit(st) : null); };
  if (pic === 'view') view();
  else if (typeof pic === 'object') {
    view();
    const a = pres.anm(pic.picture);
    if (a) {
      const S = MONSTER_BOX.size, src = MONSTER_BOX.src, box = monsterBox(st.mode === 'battle');
      const layer = new Uint8ClampedArray(out);
      const img = composeAnmFrame(a, animFrame(a, tMs), a.image.frames[0].width, a.image.frames[0].height);
      blitIndexed(layer, img, spal ?? paletteWordsToRGB(a.image.paletteWords), src.x + MONSTER_BOX.inset.x, src.y + MONSTER_BOX.inset.y, { x0: src.x, y0: src.y, x1: src.x + S - 1, y1: src.y + S - 1 });
      // the box (with the view behind it) goes to the mode's place
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const s = ((src.y + j) * W + src.x + i) * 4, d = ((box.y + j) * W + box.x + i) * 4;
        out[d] = layer[s]; out[d + 1] = layer[s + 1]; out[d + 2] = layer[s + 2]; out[d + 3] = 255;
      }
    }
  }
  // the text layer over the picture
  for (let i = 0; i < out.length; i += 4) if (pres.text[i + 3]) { out[i] = pres.text[i]; out[i + 1] = pres.text[i + 1]; out[i + 2] = pres.text[i + 2]; }
  const cb = st.mode === 'command' ? Mm2Engine.view(st).command?.blits : undefined;
  if (cb?.length) paintBlits(out, cb, n => pres.image(n), { x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  return out;
}
