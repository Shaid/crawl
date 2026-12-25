/**
 * Perihelion (Amiga): portraits, location pictures, overhead tilesets and maps. Every list of
 * files comes from the main program's own tables (runtime addresses, image at $80000) and every
 * geometry from the code that draws it. Spec: docs/perihelion/amiga/data-structure.md
 * "Pictures and overhead maps".
 *
 *   $E098E  Table.Dat record of the location picture, locations 1..6   (loader $E0774)
 *   $E22D0  draws it: 240x130, 5 planes row-interleaved (30 B per plane row)
 *   $CE810  draws a portrait: blit of 750 lines x 14 B = 112x150, 5 planes row-interleaved
 *   $C1CC0  / $CF3AE  portrait record per person / per NPC
 *   $DF41A  overhead tileset record per location (6)                   (loader $DF2AE)
 *   $DF426  overhead map record per area, 18 entries, $F2C1A counts up
 *   $DACE2  draws the overhead view: map byte * $A0 -> 16x16x5 row-interleaved tile;
 *   $DB69E  reads the second 40x40 plane of the map (+$640): non-zero = solid
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { MainProgram, dataDir, decodeInterleaved, tableFileNames } from './exe.ts';

export const LOCATION_PICTURE_TABLE = 0xe098e;
export const TILESET_TABLE = 0xdf41a;
export const AREA_MAP_TABLE = 0xdf426;
export const AREA_COUNT = 18;
export const LOCATION_COUNT = 6;
export const PERSON_PORTRAIT_TABLE = 0xc1cc0;
export const PERSON_PORTRAIT_COUNT = 42;
export const MAP_W = 40;
export const TILE = 16;
export const TILE_BYTES = 160;
/** the portrait files: every Table.Dat record of this length */
export const PORTRAIT_BYTES = 10500;

export interface Bitmap { w: number; h: number; px: Uint8Array }
export interface OverheadMap {
  record: number; file: string;
  /** location 1..6 whose tileset draws it */
  location: number;
  tiles: number[]; solid: number[];
}

export function loadFiles(dir = dataDir()) {
  const names = tableFileNames(new Uint8Array(readFileSync(resolve(dir, 'Table.Dat'))));
  const file = (record: number) => new Uint8Array(readFileSync(resolve(dir, names[record]!)));
  return { names, file };
}

export function locationPictureRecords(p: MainProgram): number[] {
  return Array.from({ length: LOCATION_COUNT }, (_, i) => p.u16(LOCATION_PICTURE_TABLE + 2 * i));
}
export function tilesetRecords(p: MainProgram): number[] {
  return Array.from({ length: LOCATION_COUNT }, (_, i) => p.u16(TILESET_TABLE + 2 * i));
}
export function areaMapRecords(p: MainProgram): number[] {
  return Array.from({ length: AREA_COUNT }, (_, i) => p.u16(AREA_MAP_TABLE + 2 * i));
}

/** records holding a portrait: the files of exactly 10,500 B */
export function portraitRecords(dir = dataDir()): number[] {
  const { names } = loadFiles(dir);
  const out: number[] = [];
  names.forEach((n, i) => {
    const path = resolve(dir, n);
    if (existsSync(path) && statSync(path).size === PORTRAIT_BYTES) out.push(i);
  });
  return out;
}

export const locationPicture = (src: Uint8Array): Bitmap => decodeInterleaved(src, 240);
export const portrait = (src: Uint8Array): Bitmap => decodeInterleaved(src, 112);

export function tileset(src: Uint8Array): Bitmap[] {
  if (src.length % TILE_BYTES) throw new Error(`tileset length ${src.length}`);
  return Array.from({ length: src.length / TILE_BYTES }, (_, i) => decodeInterleaved(src.subarray(i * TILE_BYTES, (i + 1) * TILE_BYTES), TILE));
}

/**
 * The maps with their tileset. The tileset is chosen by location ($DF41A); which location an area
 * belongs to follows from the record order on disk (each tileset is stored just before its maps),
 * which the largest tile index of every map confirms (see the tests).
 */
export function overheadMaps(p: MainProgram, dir = dataDir()): OverheadMap[] {
  const { names, file } = loadFiles(dir);
  const sets = tilesetRecords(p);
  return [...new Set(areaMapRecords(p))].map((record) => {
    let location = 0;
    sets.forEach((r, i) => { if (r < record) location = i + 1; });
    const b = file(record);
    if (b.length !== 2 * MAP_W * MAP_W) throw new Error(`map record ${record}: ${b.length} B`);
    return { record, file: names[record]!, location, tiles: Array.from(b.subarray(0, 1600)), solid: Array.from(b.subarray(1600)) };
  });
}

export function composeMap(m: OverheadMap, tiles: Bitmap[]): Bitmap {
  const w = MAP_W * TILE, px = new Uint8Array(w * w);
  for (let i = 0; i < 1600; i++) {
    const t = tiles[m.tiles[i]!];
    if (!t) throw new Error(`map ${m.record}: tile ${m.tiles[i]} outside the tileset`);
    for (let y = 0; y < TILE; y++) px.set(t.px.subarray(y * TILE, (y + 1) * TILE), (((i / MAP_W) | 0) * TILE + y) * w + (i % MAP_W) * TILE);
  }
  return { w, h: w, px };
}
