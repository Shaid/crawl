import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CELL_OFFSETS } from '../decode-vmp.ts';
import { SIDES } from '../decode-maze.ts';
import { CELL_LETTERS, readDscTables } from '../dsc-tables.ts';
import { roleSide, rotateOffset, type Facing } from '../view-model.ts';

const EXE = resolve(import.meta.dirname, '../../../data/eotb/dosvga/EOB.EXE');

describe.skipIf(!existsSync(EXE))('view-model turns cells and sides as EOB.EXE does', () => {
  const exe = () => new Uint8Array(readFileSync(EXE));
  const FACINGS: Facing[] = [0, 1, 2, 3];

  it('the 18 block offsets of each facing (DS:199D) are the rotated cell offsets', () => {
    const data = exe();
    // DS:199D is 12 bytes behind the facing-side table readDscTables reads at file offset 0x25471
    const offsets = new Int8Array(data.buffer, 0x2547d, 72);
    for (const facing of FACINGS) {
      CELL_LETTERS.forEach((letter, c) => {
        const [x, y] = letter ? rotateOffset(...CELL_OFFSETS[letter]!, facing) : [0, 0];
        expect(offsets[18 * facing + c]).toBe(32 * y + x);
      });
    }
  });

  it('the sides are the three groups of the side table', () => {
    const { blockMap } = readDscTables(exe());
    for (const facing of FACINGS) {
      expect(['front', 'left', 'right'].map((r, i) => blockMap[4 * i + facing] === SIDES.indexOf(roleSide(r as 'front', facing)))).toEqual([true, true, true]);
    }
  });
});
