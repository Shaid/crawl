import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OPCODE_TABLE, readEclHeader, reachabilityScanWallsets, type OpcodeInfo } from '../goldbox-ecl.ts';
import { OPCODE_TABLE_COK, OPCODE_TABLE_DKK, OPCODE_TABLE_GSF } from '../goldbox-ecl-exe.ts';
import { decompressDosDaxEntry, readDosDaxDirectory } from '../goldbox-dosdax.ts';
import { glibLeaves } from '../goldbox-glib-catalog.ts';

const data = resolve(import.meta.dirname, '../../../data/ssi');

/** ECL blocks of the two-byte-tagged DAX files. */
function daxBlocks(game: string, files: string[]): Uint8Array[] {
  return files.flatMap((name) => {
    const file = readFileSync(resolve(data, game, 'data', name));
    const { dataOffset, entries } = readDosDaxDirectory(file);
    return entries.map((e) => decompressDosDaxEntry(file, dataOffset, e).subarray(2));
  });
}

function scan(blocks: Uint8Array[], opcodeTable: Record<number, OpcodeInfo>): { unknown: number; desync: number } {
  let unknown = 0;
  let desync = 0;
  for (const block of blocks) {
    const header = readEclHeader(block);
    const starts = [header.vmRunAddr1, header.searchLocationAddr, header.preCampCheckAddr, header.campInterruptedAddr, header.eclInitialEntryPoint];
    for (const word of starts) {
      const pos = word - 0x8000;
      if (pos < 0 || pos >= block.length) continue;
      const result = reachabilityScanWallsets(block, pos, { opcodeTable });
      unknown += result.unknownOpcodes;
      desync += result.desyncs;
    }
  }
  return { unknown, desync };
}

const cases: Array<[string, () => Uint8Array[], Record<number, OpcodeInfo>]> = [
  ['ChampionsOfKrynn', () => daxBlocks('ChampionsOfKrynn', ['ECL1.DAX', 'ECL2.DAX']), OPCODE_TABLE_COK],
  ['DeathKnightsOfKrynn', () => daxBlocks('DeathKnightsOfKrynn', ['ECL1.DAX', 'ECL2.DAX', 'ECL3.DAX']), OPCODE_TABLE_DKK],
  [
    'GatewayToSavageFrontier',
    () => glibLeaves(readFileSync(resolve(data, 'GatewayToSavageFrontier/data/DiskC/ECL.glb'))).leaves.map((l) => l.data),
    OPCODE_TABLE_GSF,
  ],
];

describe('ECL operand counts from the executables', () => {
  for (const [game, load, table] of cases) {
    it.skipIf(!existsSync(resolve(data, game)))(`${game}: every script walks cleanly, and not with the v1.1 table`, () => {
      const blocks = load();
      expect(scan(blocks, table)).toEqual({ unknown: 0, desync: 0 });
      const before = scan(blocks, OPCODE_TABLE);
      expect(before.unknown + before.desync).toBeGreaterThan(0);
    });
  }
});
