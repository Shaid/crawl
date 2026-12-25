/** The constants of tools/eotb/dsc-tables.ts are what the user's executables hold; skipped without them. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DSC_BLOCK_MAP, DSC_SHAPE_COORDS, DSC_SHAPE_INDEX, DSC_SHAPE_X, readDscTables } from '../dsc-tables.ts';

describe('dsc tables', () => {
  for (const file of ['data/eotb/amiga/eob2', 'data/eotb/dosvga/EOB.EXE']) {
    it.skipIf(!existsSync(resolve(file)))(`equal the tables in ${file}`, () => {
      const exe = new Uint8Array(readFileSync(resolve(file)));
      const read = readDscTables(exe);
      expect(read.blockMap).toEqual(DSC_BLOCK_MAP);
      expect(read.coords).toEqual(DSC_SHAPE_COORDS);
      expect(read.shapeIndex).toEqual(DSC_SHAPE_INDEX);
      expect(read.shapeX).toEqual(DSC_SHAPE_X);
      // null control: the same read one byte later is something else
      const shifted = new Uint8Array(exe.length);
      shifted.set(exe.subarray(1));
      expect(readDscTables(shifted).coords).not.toEqual(DSC_SHAPE_COORDS);
    });
  }
});
