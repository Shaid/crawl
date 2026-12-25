import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { MainProgram, dataDir } from '../amiga/exe.ts';
import {
  loadFiles, locationPictureRecords, overheadMaps, portraitRecords, tileset, tilesetRecords, composeMap,
} from '../amiga/pictures.ts';

const HAVE_DATA = existsSync(resolve(dataDir(), '000316B00105D570'));

describe.skipIf(!HAVE_DATA)('Perihelion pictures and overhead maps (tables of the main program)', () => {
  it('6 location pictures of 19,500 B, 32 portraits, 6 tilesets, 16 maps', () => {
    const p = MainProgram.load();
    const { file } = loadFiles();
    for (const r of locationPictureRecords(p)) expect(file(r).length).toBe(240 / 8 * 5 * 130);
    expect(portraitRecords().length).toBe(32);
    expect(overheadMaps(p).map((m) => m.location)).toEqual([1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6]);
  });
  it('every map fits its tileset and the last map of a location uses the whole of it; a shifted pairing does not', () => {
    const p = MainProgram.load();
    const { file } = loadFiles();
    const sizes = tilesetRecords(p).map((r) => tileset(file(r)).length);
    const maps = overheadMaps(p);
    for (let loc = 1; loc <= 6; loc++) {
      const tops = maps.filter((m) => m.location === loc).map((m) => Math.max(...m.tiles));
      expect(Math.max(...tops)).toBe(sizes[loc - 1]! - 1);
    }
    const shifted = maps.filter((m) => Math.max(...m.tiles) >= sizes[m.location % 6]!);
    expect(shifted.length).toBeGreaterThan(0);
    for (const m of maps) expect(m.solid.every((v) => v <= 2)).toBe(true);
    const sets = tilesetRecords(p).map((r) => tileset(file(r)));
    for (const m of maps) expect(composeMap(m, sets[m.location - 1]!).px.length).toBe(640 * 640);
  });
});
