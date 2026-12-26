/**
 * A static walk of every script block from its five entry points: how often each
 * command is reached, and which of them the ported machine covers. Counts and
 * command numbers only, no script text.
 *
 * Usage: npx tsx tools/treasureofthesavagefrontier/census.ts [dataDir]
 */
import { resolve } from 'node:path';
import { OPCODE_TABLE_TSF } from '../shared/goldbox-ecl-exe.ts';
import { TREASURE_WALLSET_LOAD, eclAddrToPos, reachabilityScanWallsets, readEclHeader } from '../shared/goldbox-ecl.ts';
import { glibById } from '../gatewaytothesavagefrontier/amiga/export-view.ts';
import { COMMANDS } from '../gatewaytothesavagefrontier/vm.ts';

/** the commands run on this game's handlers (oracle/vm.py) and equal in the port */
export const CHECKED = new Set([
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x13, 0x14, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b,
  0x25, 0x26, 0x2a, 0x2f, 0x30, 0x32, 0x35, 0x3b, 0x3f, 0x40,
]);

export function census(dataDir: string) {
  const counts = new Map<number, number>();
  let blocks = 0;
  let unknown = 0;
  for (const [, block] of glibById(resolve(dataDir, 'diskb/ecl.glb'))) {
    const script = block.subarray(2);
    const header = readEclHeader(script);
    const seen = new Map<number, number>();
    for (const entry of [header.vmRunAddr1, header.searchLocationAddr, header.preCampCheckAddr, header.campInterruptedAddr, header.eclInitialEntryPoint]) {
      const r = reachabilityScanWallsets(script, eclAddrToPos(entry), { opcodeTable: OPCODE_TABLE_TSF, wallsetLoad: TREASURE_WALLSET_LOAD, onInstr: (pos, cmd) => seen.set(pos, cmd) });
      unknown += r.unknownOpcodes + r.desyncs;
    }
    for (const cmd of seen.values()) counts.set(cmd, (counts.get(cmd) ?? 0) + 1);
    blocks++;
  }
  return { blocks, unknown, counts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { blocks, unknown, counts } = census(process.argv[2] ?? 'data/ssi/TreasureSavageFrontNTSC/data');
  const rows = [...counts].sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((n, r) => n + r[1], 0);
  const covered = rows.filter(([c]) => CHECKED.has(c)).reduce((n, r) => n + r[1], 0);
  console.log(`${blocks} blocks, ${total} commands reached, ${unknown} unknown or desynchronised; ${covered} by checked commands, ${total - covered} stand-ins`);
  for (const [cmd, n] of rows.filter(([c]) => !CHECKED.has(c))) {
    console.log(`  0x${cmd.toString(16).padStart(2, '0')} ${(COMMANDS[cmd] ?? OPCODE_TABLE_TSF[cmd]?.name ?? '?').padEnd(16)} ${n}`);
  }
}
