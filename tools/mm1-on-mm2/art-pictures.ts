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
 * - R6b, NES (from the user's MM1 NES ROM): a monster picture = the NES picture module's record (tools/mm1/nes/pictures.ts, 64 x 64 sprite or a
 *   background map); an area = the game's own first-person view routine run on the 6502 interpreter for the same square and facing
 *   (tools/mm1/nes/firstperson.ts), 256 x 96, NES area = `NES_AREA_TO_DOS` inverted. Colours: the NES spec's master palette table (rom.ts, hyp).
 * - R6c, MM2 JP SNES (from the user's ROM): a monster picture = the game's own picture decoder on the 65816 interpreter (tools/mm2/snes/jppictures.ts) for the
 *   asset index of a jp value (`asset * 16 + palette nibble`), in the palette block 0x10 + nibble; the primary pose (frame 0 of the sheet's 4 square frames) trimmed to its content (hyp),
 *   or the whole sheet for the review sheet.
 */
import { Mm1Mem, image, egaSetup, startUp } from '../mm1/remake/image.ts';
import { rtRun } from '../mm1/remake/runtime.ts';
import { Mm1Video, EGA_RGB } from '../mm1/remake/video.ts';
import { parseAnm, composeAnmFrame, type AnmParsed } from '../mm2/anm.ts';
import { paletteWordsToRGB, type Image32File } from '../mm2/image32.ts';
import type { ViewBlit } from '../mm2/remake/engine.ts';
import { familyFile } from './art.ts';
import type { NesRom } from '../mm1/nes/rom.ts';
import { readPictures, renderPicture, MONSTER_TABLE, MONSTER_FULL_WIDTH_FROM_ID, type Picture, type RgbaImage } from '../mm1/nes/pictures.ts';
import { readAreaRecords, NES_AREA_TO_DOS, type NesAreaRecord } from '../mm1/nes/tables.ts';
import { readAreas, type Area } from '../mm1/nes/view.ts';
import { runView, renderFrame } from '../mm1/nes/firstperson.ts';
import type { EurViewer } from '../mm2/snes/eurview.ts';
import type { JpViewer } from '../mm2/snes/jpview.ts';
import { decodeJpPicture, jpPalette, jpPoseRgba, jpSheetRgba, type JpPicture } from '../mm2/snes/jppictures.ts';

/** where the user's NES ROM sits under data/ (a file name, not game text) */
export const NES_ROM_DIR = 'mm1/nes', NES_ROM_FILE = 'Might & Magic - Secret of the Inner Sanctum (USA).nes';

/** where the user's MM2 JP SNES ROM sits under data/ (a file name, not game text) */
export const JP_ROM_DIR = 'mm2/snes-jp', JP_ROM_FILE = 'Might and Magic - Book II (Japan).sfc';
/** R6d: the user's MM2 EUR SNES ROM */
export const EUR_ROM_DIR = 'mm2/snes', EUR_ROM_FILE = 'Might and Magic II (Europe).sfc';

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
  // `monstpix` takes the picture number in BX (the engine's stub records it there, runtime.ts LEAVES) and sets `pix_` DS:0x90B8 itself
  const r = rtRun(m, 0xdc1c, { keys: [], roster: new Uint8Array(0x900), video, pix: { wallpix, monpix }, regs: { bx: img } });
  if (r.stop !== 'return') throw new Error(`monstpix ${img}: ${r.stop} ${r.why ?? ''}`);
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

// ---- R6b: NES pictures ----------------------------------------------------------------------------------------------------------------------------------------------------
const nesCache = new WeakMap<NesRom, { pics: Picture[]; recs: NesAreaRecord[]; areas: Area[] }>();
function nesData(rom: NesRom) {
  let d = nesCache.get(rom);
  if (!d) { d = { pics: readPictures(rom, MONSTER_TABLE, { fullWidthFromId: MONSTER_FULL_WIDTH_FROM_ID }), recs: readAreaRecords(rom), areas: readAreas(rom) }; nesCache.set(rom, d); }
  return d;
}
function fromNes(img: RgbaImage, bg: readonly [number, number, number]): Rgba {
  const data = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0; i < img.width * img.height; i++) {
    const o = 4 * i, a = img.data[o + 3];
    data[o] = a ? img.data[o] : bg[0]; data[o + 1] = a ? img.data[o + 1] : bg[1]; data[o + 2] = a ? img.data[o + 2] : bg[2]; data[o + 3] = 255;
  }
  return { w: img.width, h: img.height, data };
}
/** NES monster picture `id` (transparent sprite pixels = `bg`), or null for an id outside the module */
export function nesMonsterPicture(rom: NesRom, id: number, bg: readonly [number, number, number] = [0, 0, 0]): Rgba | null {
  const p = nesData(rom).pics[id];
  return p ? fromNes(renderPicture(rom, p), bg) : null;
}
/** the NES area of MM1 screen `s` (NES_AREA_TO_DOS inverted), -1 if none */
export const nesAreaOf = (s: number): number => NES_AREA_TO_DOS.indexOf(s);
/** the NES first-person view of MM1 screen `s` at (x, y) facing `facing` (0 N .. 3 W), as the NES game's view routine draws it; null without an area */
export function nesViewPicture(rom: NesRom, s: number, x: number, y: number, facing: number): Rgba | null {
  const a = nesAreaOf(s);
  if (a < 0) return null;
  const d = nesData(rom);
  return fromNes(renderFrame(rom, d.areas[a], runView(rom, d.recs[a], x & 15, y & 15, facing & 3)), [0, 0, 0]);
}

// ---- R6c: MM2 JP SNES pictures ----------------------------------------------------------------------------------------------------------------------------------------------
const jpCache = new WeakMap<Uint8Array, Map<number, JpPicture | null>>();
function jpSheet(rom: Uint8Array, asset: number): JpPicture | null {
  let m = jpCache.get(rom);
  if (!m) { m = new Map(); jpCache.set(rom, m); }
  if (!m.has(asset)) m.set(asset, decodeJpPicture(rom, asset));
  return m.get(asset)!;
}
/** the picture of a jp value (`asset * 16 + palette nibble`): the primary pose (frame 0; default) or the whole sheet (its 4 frames); null for an unused asset slot */
export function jpMonsterPicture(rom: Uint8Array, value: number, bg: readonly [number, number, number] = [0, 0, 0], whole = false): Rgba | null {
  const p = jpSheet(rom, value >> 4);
  if (!p) return null;
  const pal = jpPalette(rom, 0x10 + (value & 15));
  return whole ? jpSheetRgba(p, pal, bg) : jpPoseRgba(p, pal, bg);
}

/** R6d: the EUR SNES game's own first-person view (area type `type`) of a built-world screen `map` (512 bytes) at (x, y) facing `facing` (0 N .. 3 W); 160 x 120 */
export function eurViewPicture(v: EurViewer, type: number, map: Uint8Array, x: number, y: number, facing: number): Rgba {
  return v.render({ type, map, x, y, facing });
}
/** R6d: the JP SNES game's own view (tile-set group `group` = `JP_VIEW_SCREENS` index, loaded by a screen of the group) of the built-world map; 144 x 142 */
export function jpViewPicture(v: JpViewer, screen: number, map: Uint8Array, x: number, y: number, facing: number): Rgba {
  return v.render({ screen, map, x, y, facing });
}
