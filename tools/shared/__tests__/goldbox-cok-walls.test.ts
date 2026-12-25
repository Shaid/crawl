import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cokTileSetIds, composeCokWalls, loadCokTileSets } from '../goldbox-cok-walls.ts';
import { decompressDosDaxEntry, readDosDaxDirectory } from '../goldbox-dosdax.ts';

const dir = resolve(import.meta.dirname, '../../../data/ssi/ChampionsOfKrynn/data');

describe('Champions of Krynn walls', () => {
  it('names the tile sets a wall definition loads', () => {
    expect(cokTileSetIds(23, new Uint8Array(780))).toEqual([23]);
    expect(cokTileSetIds(1, new Uint8Array(1560))).toEqual([11, 12]);
    expect(() => cokTileSetIds(1, new Uint8Array(100))).toThrow();
  });

  it('maps symbols to the universal set and the slots', () => {
    const solid = (v: number) => new Uint8Array(256).fill(v);
    const walldef = new Uint8Array(780);
    walldef.set([1, 46], 0); // view 0 of slice 0: two cells
    walldef.set([0, 116], 156); // slice 1: nothing, then another slot
    const walls = composeCokWalls(9, walldef, new Map([[9, [solid(7)]]]), [solid(3)]);
    expect([walls[0].pixels[0], walls[0].pixels[8 * 32], walls[0].foreign]).toEqual([3, 7, 0]);
    expect([walls[10].pixels[0], walls[10].foreign]).toEqual([0, 1]);
  });

  it.skipIf(!existsSync(dir))('composes every wall definition from its own tile sets', () => {
    const palette = Array.from({ length: 16 }, (_, i) => i);
    const universal = loadCokTileSets(readFileSync(resolve(dir, '8X8D1.DAA')), palette).get(203)!;
    let views = 0;
    for (const bank of [1, 2]) {
      const sets = loadCokTileSets(readFileSync(resolve(dir, `8X8D${bank}.DAA`)), palette);
      const file = readFileSync(resolve(dir, `WALLDEF${bank}.DAX`));
      const { dataOffset, entries } = readDosDaxDirectory(file);
      for (const entry of entries) {
        views += composeCokWalls(entry.id, decompressDosDaxEntry(file, dataOffset, entry), sets, universal).length;
      }
    }
    expect([universal.length, views]).toEqual([46, 1150]);
  });
});
