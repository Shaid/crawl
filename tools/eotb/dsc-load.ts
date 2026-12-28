/** The decoration layout tables from the user's copy of Eye of the Beholder; for offline tools and tests only. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readDscTables, type DscTables } from './dsc-tables.ts';

export const DSC_EXECUTABLES = ['data/eotb/dosvga/EOB.EXE', 'data/eotb/amiga/eob2'];

export function loadDscTables(): DscTables {
  const file = DSC_EXECUTABLES.map(f => resolve(import.meta.dirname, '../..', f)).find(existsSync);
  if (!file) throw new Error(`wall decorations need one of: ${DSC_EXECUTABLES.join(', ')}`);
  return readDscTables(new Uint8Array(readFileSync(file)));
}
