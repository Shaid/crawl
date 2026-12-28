/** The layout tables read from the user's executables; the retail checks are skipped without them. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CELL_LETTERS, readDscTables } from '../dsc-tables.ts';
import { DSC_EXECUTABLES } from '../dsc-load.ts';
import { CELL_OFFSETS } from '../decode-vmp.ts';

const read = (file: string) => new Uint8Array(readFileSync(resolve(file)));

describe('dsc tables', () => {
  it('refuses a file it does not know', () => {
    expect(() => readDscTables(new Uint8Array(100))).toThrow(/unknown executable/);
  });

  it('17 of the 18 positions are cells of ours', () => {
    expect(CELL_LETTERS.filter(c => c !== null).sort()).toEqual(Object.keys(CELL_OFFSETS).sort());
  });

  it.skipIf(!DSC_EXECUTABLES.every(f => existsSync(resolve(f))))('are the same in the DOS and the Amiga program', () => {
    const [dos, amiga] = DSC_EXECUTABLES.map(read) as [Uint8Array, Uint8Array];
    const tables = readDscTables(dos);
    expect(readDscTables(amiga)).toEqual(tables);
    expect([tables.blockMap.length, tables.coords.length, tables.shapeIndex.length, tables.shapeX.length]).toEqual([12, 180, 36, 18]);
    expect(Math.max(...tables.shapeIndex.map(Math.abs))).toBeLessThanOrEqual(10);
    // null control: the same read one byte later is something else
    const shifted = new Uint8Array(dos.length);
    shifted.set(dos.subarray(1));
    expect(readDscTables(shifted)).not.toEqual(tables);
  });
});
