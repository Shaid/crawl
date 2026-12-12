/**
 * MM1 on the MM2 engine, round R6: the pictures the art gate chooses between, rendered from the user's files at run time (browser view and the review sheet).
 * Nothing here is stored: pixels exist only in memory, in the shell's canvas or in the gitignored build/ review sheet.
 *
 * - MM1 monster picture: the game's own `monstpix` CODE+0xDC1C run from the user's MM.EXE on the MM1 interpreter with video (`readpix_` = the engine's file
 *   layer over MONPIX.DTA, `uncomp` and `to_ega_s` from the image; MM1 data-structure "Monster picture"), cropped from the screen where the routine puts it.
 * - MM2 monster picture: `NN.anm` stored frame 0 (anm.ts) in its own colours 0-17 (the encounter load's colours, game-rules 26.4), pen 0 transparent.
 * - MM1 area: the MM1 engine's arrival on a screen (`newGame({ screen })`: the game's `draw` with video), the view window.
 * - MM2 area: the MM2 engine's view redraw CODE+0x53A0 on the built world (`viewPicture`), its clip blits painted from the user's `.32` files with an indoor
 *   family substituted (art.ts `familyFile`).
 * The NES, JP SNES and EUR SNES pictures (R6b-R6d) are rendered by the tooling module art-console.ts (offline only: the review sheet, the extractor
 * `npm run m1m2:art-extract`, tests); the play path reads their extracted files (art-assets.ts, phase A1 of the run-time rule, 2026-12-13).
 */
import { Mm1Mem, image, egaSetup, startUp } from '../mm1/remake/image.ts';
import { Scr } from '../mm1/screen.ts';
import { Mm1Video, EGA_RGB } from '../mm1/remake/video.ts';
import { parseAnm, composeAnmFrame, type AnmParsed } from '../mm2/anm.ts';
import { paletteWordsToRGB, type Image32File } from '../mm2/image32.ts';
import type { ViewBlit } from '../mm2/remake/engine.ts';
import { familyFile } from './art.ts';

export interface Rgba { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> }

/** where `monstpix` puts the 104 x 96 picture on the EGA screen (measured: the region two runs over different screen fills agree on; art.test.ts) */
export const EGA_MONSTER_BOX = { x: 64, y: 16, w: 104, h: 96 } as const;
/** MM1's view window on the EGA screen (the region `draw` repaints; art.test.ts) */
export const EGA_VIEW_BOX = { x: 0, y: 0, w: 240, h: 128 } as const;
/** MM2's view window on the screen (presenter `VIEW`; the blitter adds 8 to y), for the crop of a painted view */
export const MM2_VIEW_BOX = { x: 8, y: 16, w: 208, h: 120 } as const;

function crop(idx: Uint8Array, box: { x: number; y: number; w: number; h: number }): Rgba {
  const data = new Uint8ClampedArray(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const c = EGA_RGB[idx[(box.y + y) * 320 + box.x + x] & 15], o = 4 * (y * box.w + x);
    data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
  }
  return { w: box.w, h: box.h, data };
}

/** a memory image ready to run picture routines (start-up and EGA configuration from the image), cached per executable */
const bases = new WeakMap<Uint8Array, Mm1Mem>();
function base(exe: Uint8Array): Mm1Mem {
  let m = bases.get(exe);
  if (!m) { m = Mm1Mem.fromImage(image(exe)); egaSetup(m); startUp(m); bases.set(exe, m); }
  return m;
}
/** the screen after `monstpix` drew MM1 picture `img` (indices, 320 x 200); `fill` = optional plane fill before the run (the measurement test) */
export function egaMonsterScreen(exe: Uint8Array, monpix: Uint8Array, wallpix: Uint8Array, img: number, fill?: (v: Mm1Video) => void): Uint8Array {
  const m = base(exe).clone();
  const video = new Mm1Video();
  fill?.(video);
  // `monstpix` 0xDC1C (picture number in BX) as the port (tools/mm1/screen.ts, `rt-port-mm1-ega-draw`: equal to the routine at every call of the recorded runs)
  new Scr({ m, seg: video.seg, out: video.out, pix: { wallpix, monpix } }).monstpix(img);
  return video.indices();
}
/** MM1's EGA picture `img` as the game draws it */
export function egaMonsterPicture(exe: Uint8Array, monpix: Uint8Array, wallpix: Uint8Array, img: number): Rgba {
  return crop(egaMonsterScreen(exe, monpix, wallpix, img), EGA_MONSTER_BOX);
}
/** an MM1 screen's indices (320 x 200) as an RGBA crop of the view window */
export const egaViewPicture = (indices: Uint8Array): Rgba => crop(indices, EGA_VIEW_BOX);

/** MM2 picture: the `.anm`'s frame `k` (default 0) composed, in its own colours; pen 0 = `bg` */
export function anmPicture(a: AnmParsed, k = 0, bg: [number, number, number] = [0, 0, 0]): Rgba {
  const f0 = a.image.frames[0], img = composeAnmFrame(a, k, f0.width, f0.height), pal = paletteWordsToRGB(a.image.paletteWords);
  const data = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0; i < img.indices.length; i++) {
    const v = img.indices[i], c = v ? pal[v] : { r: bg[0], g: bg[1], b: bg[2] };
    data[4 * i] = c?.r ?? 0; data[4 * i + 1] = c?.g ?? 0; data[4 * i + 2] = c?.b ?? 0; data[4 * i + 3] = 255;
  }
  return { w: img.width, h: img.height, data };
}
/** the first frame of an `.anm` that draws anything (some pictures start empty: their animation brings the monster in), for still previews */
export function firstShownFrame(a: AnmParsed): number {
  const f0 = a.image.frames[0];
  for (let k = 0; k < a.image.frames.length; k++) if (composeAnmFrame(a, k, f0.width, f0.height).indices.some(v => v !== 0)) return k;
  return 0;
}
export const anmFromBytes = (b: Uint8Array): AnmParsed => parseAnm(b);

/** the MM2 view's clip blits painted with indoor family `family` substituted (0 / overland = as the world loads them), cropped to the view window */
export function mm2ViewPicture(blits: readonly ViewBlit[], family: number, imageOf: (file: string) => Image32File | null,
  paint: (rgba: Uint8ClampedArray, blits: readonly ViewBlit[], image: (file: string) => Image32File | null) => void): Rgba {
  const full = new Uint8ClampedArray(320 * 200 * 4);
  for (let i = 3; i < full.length; i += 4) full[i] = 255;
  paint(full, blits, f => imageOf(familyFile(f, family)));
  const b = MM2_VIEW_BOX, data = new Uint8ClampedArray(b.w * b.h * 4);
  for (let y = 0; y < b.h; y++) data.set(full.subarray(4 * ((b.y + y) * 320 + b.x), 4 * ((b.y + y) * 320 + b.x + b.w)), 4 * y * b.w);
  return { w: b.w, h: b.h, data };
}
