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
import { CHECKED } from './vm.ts';

/** what this game's handlers do where the other titles' tables have another name */
const NAMES: Record<number, string> = { 0x1d: 'waitReturn', 0x22: 'askYesNo', 0x23: 'clearAndStop', 0x2c: 'delay' };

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
    console.log(`  0x${cmd.toString(16).padStart(2, '0')} ${(NAMES[cmd] ?? COMMANDS[cmd] ?? OPCODE_TABLE_TSF[cmd]?.name ?? '?').padEnd(16)} ${n}`);
  }
}
