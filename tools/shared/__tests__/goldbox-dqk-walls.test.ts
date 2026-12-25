import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { composeDqkView, dqkGeoWallsets, dqkPieceBlocks, loadDqkWallSet, DQK_STYLES } from '../goldbox-dqk-walls.ts';
import { glibLeaves } from '../goldbox-glib-catalog.ts';

const dir = resolve(import.meta.dirname, '../../../data/ssi/DarkQueenOfKrynn/data/Disk2');

describe('Dark Queen wall sets', () => {
  it('selects blocks as the game does', () => {
    expect(dqkPieceBlocks(0, 9)).toEqual({ base: null, piece: 1 });
    expect(dqkPieceBlocks(1, 0)).toEqual({ base: null, piece: 12 });
    expect(dqkPieceBlocks(2, 0)).toEqual({ base: 2, piece: 21 });
    expect(dqkPieceBlocks(4, 8)).toEqual({ base: 10, piece: 47 });
    expect(dqkPieceBlocks(3, 9)).toEqual({ base: null, piece: 1 });
  });

  it('reads the three sets from a GEO record', () => {
    expect(dqkGeoWallsets(Uint8Array.of(16, 16, 3, 0xff, 7))).toEqual({ slot1: 3, slot2: undefined, slot3: 7 });
  });

  it.skipIf(!existsSync(dir))('composes every view of the 17 sets', () => {
    let sets = 0;
    let opaque = 0;
    let clipped = 0;
    for (const file of ['8X8DB.TLB', '8X8DC.TLB']) {
      const blocks = new Map<number, Uint8Array[]>();
      for (const leaf of glibLeaves(readFileSync(resolve(dir, file))).leaves) {
        if (!blocks.has(leaf.path[0])) blocks.set(leaf.path[0], []);
        blocks.get(leaf.path[0])!.push(leaf.data);
      }
      for (const set of blocks.values()) {
        const { pieces } = loadDqkWallSet(set);
        sets++;
        for (let style = 0; style < DQK_STYLES; style++) {
          for (let view = 0; view < 10; view++) {
            const composed = composeDqkView(pieces, style, view);
            clipped += composed.clipped;
            opaque += composed.pixels.filter((p) => p >= 0).length;
          }
        }
      }
    }
    expect([sets, opaque, clipped]).toEqual([17, 516066, 959]);
  });
});
