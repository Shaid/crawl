/**
 * MM1 on the MM2 engine, phase A1 of the run-time rule (`rt-port-m1m2-art-cache`, docs/remake-runtime-interpreter-inventory.md G4-G6): the other platforms' art
 * (NES, EUR SNES, JP SNES) as extracted files. User decision 2026-12-08: art from other platforms is extracted by offline tooling, never at load or in play.
 *
 * `npm run m1m2:art-extract` (art-extract.ts, tooling: it runs the NES 6502 view routine, the SNES 65816 view routines and the JP picture decoder) writes, for
 * every reviewed art-table row that picks such art, PNGs and `index.json` to the gitignored public/assets/mm1-on-mm2/art/. The play path (view.ts) only reads
 * those files through this module; a pick whose file is absent draws MM1's EGA art, as an unreviewed row does.
 *
 * Index (`ArtIndex`, version `ART_INDEX_VERSION`):
 * - `pictures`: key `nes<id>` / `jp<value>` (the pick word of art.ts `pickWord` for a monster row) -> one PNG.
 * - `views`: key `nes` / `eu<type>` / `jpv<group>` (the area pick word) -> a view set: frames of one size, deduplicated by their pixels (the extractor renders
 *   every square and facing of every screen of the row and keeps one copy per distinct picture), packed `per` to a sheet PNG in `cols` columns;
 *   `screens[s]` = 1024 frame numbers, index `(y * 16 + x) * 4 + facing`, -1 = no picture (a NES view of a screen without a NES area).
 *   `maps[s]` (SNES views only: they draw the built world's walls) = the FNV-1a of that screen's 512 map bytes at extraction; a world whose map differs
 *   (another builder version) does not use the frames.
 * Nothing in this module reads a ROM or imports a console renderer (guard: __tests__/art-assets.test.ts).
 */
import { JP_VIEW } from './art.ts';

export const ART_INDEX_VERSION = 1;
/** where the extractor writes, under public/ (the dev server serves public/ at the root) */
export const ART_ASSET_DIR = 'assets/mm1-on-mm2/art';
/** frames a view sheet holds, and its columns */
export const SHEET_FRAMES = 64, SHEET_COLS = 8;
/** squares x facings of one screen */
export const POSES = 16 * 16 * 4;

export interface ArtViewSet {
  w: number;
  h: number;
  per: number;
  cols: number;
  /** sheet PNG file names, frame `f` in sheet `f / per`, cell `f % per` */
  sheets: string[];
  frames: number;
  screens: Record<string, number[]>;
  maps?: Record<string, string>;
}
export interface ArtIndex {
  version: number;
  pictures: Record<string, string>;
  views: Record<string, ArtViewSet>;
}

/** the pose index of a square and facing */
export const poseIndex = (x: number, y: number, facing: number): number => (((y & 15) * 16 + (x & 15)) * 4) + (facing & 3);
/** where frame `f` sits: sheet number and the cell's top-left pixel */
export function frameCell(v: Pick<ArtViewSet, 'w' | 'h' | 'per' | 'cols'>, f: number): { sheet: number; x: number; y: number } {
  const c = f % v.per;
  return { sheet: Math.floor(f / v.per), x: (c % v.cols) * v.w, y: Math.floor(c / v.cols) * v.h };
}
/** a sheet's size for `n` frames */
export const sheetSize = (v: Pick<ArtViewSet, 'w' | 'h' | 'cols'>, n: number): { w: number; h: number } => ({ w: v.w * Math.min(n, v.cols), h: v.h * Math.ceil(n / v.cols) });

/** FNV-1a (32-bit, hex) of a byte range: the map check of the SNES view sets */
export function fnv(b: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
/** a screen's map slice of the built world (512 bytes a screen) */
export const screenMap = (map: Uint8Array, s: number): Uint8Array => map.subarray(512 * s, 512 * s + 512);

/** the frame of a pose in a view set, or -1 (no frame, or the world's map for the screen is not the one the frames were drawn on) */
export function viewFrame(v: ArtViewSet, s: number, x: number, y: number, facing: number, mapHash?: () => string): number {
  const fr = v.screens[String(s)];
  if (!fr) return -1;
  const f = fr[poseIndex(x, y, facing)] ?? -1;
  if (f < 0) return -1;
  if (v.maps && (!mapHash || v.maps[String(s)] !== mapHash())) return -1;
  return f;
}

/** the index key of a monster pick (`nes<id>` / `jp<value>`) or an area pick (`nes` / `eu<type>` / `jpv<group>`); null for MM2 / EGA picks */
export function pictureKey(src: 'nes' | 'jp', value: number): string { return `${src}${value}`; }
export function viewKey(src: 'nes' | 'snes' | 'jp', value: number): string {
  return src === 'nes' ? 'nes' : src === 'snes' ? `eu${value}` : `jpv${value - JP_VIEW}`;
}

/** a parsed index, or null when it is not one this module reads */
export function parseIndex(j: unknown): ArtIndex | null {
  const o = j as Partial<ArtIndex> | null;
  if (!o || o.version !== ART_INDEX_VERSION || typeof o.pictures !== 'object' || typeof o.views !== 'object') return null;
  return o as ArtIndex;
}
