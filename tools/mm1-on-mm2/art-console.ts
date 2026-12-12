/**
 * MM1 on the MM2 engine: the other platforms' pictures (R6b NES, R6c JP SNES, R6d EUR / JP SNES views), rendered from the user's ROMs. **Tooling only**
 * (the review sheet art-review.ts, the extractor art-extract.ts, tests): the NES view runs the game's routine on the 6502 core, the SNES views and the JP
 * picture decoder run on the 65816 core. The play path never imports this module; it reads the extracted files (art-assets.ts; run-time rule phase A1,
 * docs/remake-runtime-interpreter-inventory.md G4-G6, retired 2026-12-13). Guard: __tests__/art-assets.test.ts.
 *
 * - NES (from the user's MM1 NES ROM): a monster picture = the NES picture module's record (tools/mm1/nes/pictures.ts, 64 x 64 sprite or a background map);
 *   an area = the game's own first-person view routine run on the 6502 interpreter for the same square and facing (tools/mm1/nes/firstperson.ts), 256 x 96,
 *   NES area = `NES_AREA_TO_DOS` inverted. Colours: the NES spec's master palette table (rom.ts, hyp).
 * - MM2 JP SNES: a monster picture = the game's own picture decoder on the 65816 interpreter (tools/mm2/snes/jppictures.ts) for the asset index of a jp value
 *   (`asset * 16 + palette nibble`), in the palette block 0x10 + nibble; the primary pose (frame 0 of the sheet's 4 square frames) trimmed to its content
 *   (hyp), or the whole sheet for the review sheet.
 * - EUR / JP SNES views: the games' own view routines on the 65816 harness (tools/mm2/snes/eurview.ts, jpview.ts) with the built world's walls swapped in.
 */
import type { NesRom } from '../mm1/nes/rom.ts';
import { readPictures, renderPicture, MONSTER_TABLE, MONSTER_FULL_WIDTH_FROM_ID, type Picture, type RgbaImage } from '../mm1/nes/pictures.ts';
import { readAreaRecords, NES_AREA_TO_DOS, type NesAreaRecord } from '../mm1/nes/tables.ts';
import { readAreas, type Area } from '../mm1/nes/view.ts';
import { runView, renderFrame } from '../mm1/nes/firstperson.ts';
import type { EurViewer } from '../mm2/snes/eurview.ts';
import type { JpViewer } from '../mm2/snes/jpview.ts';
import { decodeJpPicture, jpPalette, jpPoseRgba, jpSheetRgba, type JpPicture } from '../mm2/snes/jppictures.ts';
import type { Rgba } from './art-pictures.ts';

/** where the user's NES ROM sits under data/ (a file name, not game text) */
export const NES_ROM_DIR = 'mm1/nes', NES_ROM_FILE = 'Might & Magic - Secret of the Inner Sanctum (USA).nes';

/** where the user's MM2 JP SNES ROM sits under data/ (a file name, not game text) */
export const JP_ROM_DIR = 'mm2/snes-jp', JP_ROM_FILE = 'Might and Magic - Book II (Japan).sfc';
/** R6d: the user's MM2 EUR SNES ROM */
export const EUR_ROM_DIR = 'mm2/snes', EUR_ROM_FILE = 'Might and Magic II (Europe).sfc';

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
