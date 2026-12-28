/**
 * Gold Box level scripts. Made-up scripts always; the user's own files when
 * they are there (counts and shapes only, no game data in here).
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeDaxFile } from '../../poolofradiance/amiga/dax-archive';
import { glibById } from '../../gatewaytothesavagefrontier/amiga/export-view';
import { decodeDosDaxFile } from '../goldbox-dosdax';
import * as S from '../goldbox-script';

const at = (pos: number, base = S.ECL_BASE) => [1, (base + pos) & 0xff, (base + pos) >> 8];

/** header with all five addresses on `start`, then `body` at 20 */
function block(body: number[], start = 20, base = S.ECL_BASE): Uint8Array {
  const head = Array.from({ length: 5 }, () => [0, ...at(start, base)]).flat();
  return Uint8Array.from([...head, ...body]);
}

describe('operands', () => {
  it('reads every kind', () => {
    const buf = Uint8Array.from([9, 0, 7, 1, 2, 3, 2, 4, 5, 0x80, 2, 99, 98, 0x81, 6, 7, 55]);
    const { ops, nextPos } = S.readCmdSet(buf, 0, 5);
    expect(nextPos).toBe(16);
    expect(ops.map((o) => [o.code, o.low, o.word])).toEqual([
      [0, 7, undefined], [1, 2, 0x302], [2, 4, 0x504], [0x80, 2, undefined], [0x81, 6, 0x706],
    ]);
    expect(ops.map((o) => S.staticCmdValue(o))).toEqual([
      { known: true, value: 7 }, { known: false }, { known: true, value: 0x504 }, { known: false }, { known: false },
    ]);
  });

  it('reads the header', () => {
    expect(S.readEclHeader(block([], 0x123, S.ECL_BASE_POR))).toEqual({
      vmRunAddr1: 0x9a23, searchLocationAddr: 0x9a23, preCampCheckAddr: 0x9a23, campInterruptedAddr: 0x9a23,
      eclInitialEntryPoint: 0x9a23, headerEndPos: 20,
    });
    expect(S.eclAddrToPos(0x9a23, S.ECL_BASE_POR)).toBe(0x123);
  });
});

describe('the walk', () => {
  const walk = (body: number[], options: S.EclDecodeOptions = {}) => {
    const seen: number[] = [];
    const result = S.reachabilityScanWallsets(block(body), 20, { ...options, onInstr: (pos) => seen.push(pos) });
    return { result, seen: seen.sort((a, b) => a - b) };
  };

  it('takes both ways of an IF', () => {
    // 20 if equal; 21 goto 26; 25 stop; 26 return
    const { result, seen } = walk([0x16, 1, ...at(26), 0, 0x13]);
    expect(seen).toEqual([20, 21, 25, 26]);
    expect(result).toMatchObject({ visitedCount: 4, unknownOpcodes: [], desyncs: 0 });
  });

  it('jumps over a menu as each program does', () => {
    // 20 if; 21 menu across, two lines; 31 stop. The earlier programs jump over the command byte only.
    const body = [0x16, 0x2b, ...at(0x900), 0, 2, 0, 5, 0, 5, 0];
    expect(walk(body, { opcodeTable: S.OPCODE_TABLE_POOLS }).seen).toEqual([20, 21, 31]);
    expect(walk(body, { opcodeTable: S.OPCODE_TABLE_CURSE }).seen).toContain(22);
  });

  it('takes every branch of a table, and calls and what follows them', () => {
    // 20 goto by index, branches to 33 and 34; 32 stop (index too large); 33 stop; 34 gosub 39; 38 stop; 39 return
    const body = [0x25, ...at(0x900), 0, 2, ...at(33), ...at(34), 0, 0, 2, ...at(39), 0, 0x13];
    expect(walk(body).seen).toEqual([20, 32, 33, 34, 38, 39]);
    const call = [2, ...at(25), 0, 0x13];
    expect(walk(call).seen).toEqual([20, 24, 25]);
  });

  it('drops data behind a jump table', () => {
    const { result, seen } = walk([0x25, ...at(0x900), 0, 1, ...at(30), 0xee, 0]);
    expect(seen).toEqual([20, 30]);
    expect(result).toMatchObject({ unknownOpcodes: [], desyncs: 0, dataBehindTables: 1 });
  });

  it('reports what it cannot read', () => {
    expect(walk([0xee]).result.unknownOpcodes).toEqual([0xee]);
    expect(walk([1, ...at(0x4000)]).result.desyncs).toBe(1);
    expect(walk([9, 0]).result.desyncs).toBe(1);
    expect(walk([9, 0x55, 0, 0, 1]).result.desyncs).toBe(1);
  });

  it('stops at maxVisited', () => {
    expect(walk([0x33, 0x33, 0x33, 0], { maxVisited: 2 }).result.visitedCount).toBe(2);
  });
});

describe('wall sets', () => {
  const bind = (body: number[], options: S.EclDecodeOptions) => S.findWallsetBindings(block(body), options).binding;

  it('reads the three kinds of load command', () => {
    expect(bind([0x37, 0, 3, 1, 9, 0x90, 2, 5, 0, 0], { opcodeTable: S.OPCODE_TABLE_CURSE, wallsetLoad: S.WALLSET_LOAD_CURSE }))
      .toEqual({ slot1: 3, slot3: 5 });
    expect(bind([0x21, 0, 3, 0, 4, 0], { opcodeTable: S.OPCODE_TABLE_DQK, wallsetLoad: S.WALLSET_LOAD_DQK }))
      .toEqual({ slot1: 4, slot2: 4, slot3: 4 });
    expect(bind([0x42, 0, 3, 0, 4, 0, 5, 0, 6, 0], { opcodeTable: S.OPCODE_TABLE_TSF, wallsetLoad: S.WALLSET_LOAD_TSF }))
      .toEqual({ slot1: 4, slot2: 5, slot3: 6 });
  });

  it('follows a switch to another block, and no circle', () => {
    const blocks: Record<number, Uint8Array> = { 1: block([0x20, 0, 2]), 2: block([0x20, 0, 1]), 3: block([0x37, 0, 7, 0, 8, 0, 9, 0]) };
    const resolveBlock = (id: number) => blocks[id];
    expect(S.findWallsetBindings(blocks[1], { resolveBlock }).binding).toEqual({});
    blocks[2] = block([0x16, 0x20, 0, 1, 0x20, 0, 3]);
    expect(S.findWallsetBindings(blocks[1], { resolveBlock }).binding).toEqual({ slot1: 7, slot2: 8, slot3: 9 });
  });

  it('finds the switch in a made-up Treasures program', () => {
    const word = (n: number) => [(n >> 8) & 0xff, n & 0xff];
    const body = (a: number, b: number, c: number) => [0x14, 0xbc, 0, a, 0x15, 0x7c, 0, b, 0, 1, 0x15, 0x7c, 0, c, 0, 2];
    // two cases at 4 and 20, table at 36, switch at 40
    const jumpFrom = 58;
    const exe = Uint8Array.from([
      1, 2, 3, 4, ...body(11, 12, 13), ...body(21, 22, 23), ...word(4 - jumpFrom), ...word(20 - jumpFrom),
      4, 0x40, 0, 5, 0x0c, 0x40, 0, 2, 0x64, 0, 0xd0, 0x40, 0x30, 0x3b, 0, 36 - 54, 0x4e, 0xfb, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(S.readTreasureWallsets(exe)).toEqual({ 5: [11, 12, 13], 6: [21, 22, 23] });
    expect(() => S.readTreasureWallsets(new Uint8Array(64))).toThrow();
    expect([S.remapTreasureWallId(0x0f), S.remapTreasureWallId(0x0e)]).toEqual([0x20, 0x0e]);
  });
});

// ---- the user's files ----------------------------------------------------------

const read = (path: string) => new Uint8Array(readFileSync(path));
const dax = (path: string) => new Map(decodeDaxFile(read(path)).map((e) => [e.entry.indexID, e.data.subarray(2)]));
const dosDax = (path: string) => new Map(decodeDosDaxFile(read(path)).map((e) => [e.entry.id, e.data.subarray(2)]));
const treasures = (path: string) =>
  new Map([...glibById(path)].map(([id, b]) => [id, b[0] === 0x88 && b[1] === 0x13 ? b.subarray(2) : b]));

const SSI = 'data/ssi';
const GAMES: [string, string[], (path: string) => Map<number, Uint8Array>, S.EclDecodeOptions][] = [
  ['Pool of Radiance', ['data/poolofradiance/amiga/ecl.dax'], dax,
    { base: S.ECL_BASE_POR, opcodeTable: S.OPCODE_TABLE_POR, wallsetLoad: S.WALLSET_LOAD_POR }],
  ['Curse', ['data/curseoftheazurebonds/amiga/DISKB/ECL.GLB'], glibById,
    { opcodeTable: S.OPCODE_TABLE_CURSE, wallsetLoad: S.WALLSET_LOAD_CURSE }],
  ['Secret', ['data/secretofthesilverblades/amiga/DISK2/ECL.GLB'], glibById,
    { opcodeTable: S.OPCODE_TABLE_SECRET, wallsetLoad: S.WALLSET_LOAD_SECRET }],
  ['Pools of Darkness', ['data/poolsofdarkness/amiga/Disk3/ECL.GLB'], glibById,
    { opcodeTable: S.OPCODE_TABLE_POOLS, wallsetLoad: S.WALLSET_LOAD_POOLS }],
  ['Champions', [1, 2].map((n) => `${SSI}/ChampionsOfKrynn/data/ECL${n}.DAX`), dosDax,
    { opcodeTable: S.OPCODE_TABLE_COK, wallsetLoad: S.WALLSET_LOAD_COK }],
  ['Death Knights', [1, 2, 3].map((n) => `${SSI}/DeathKnightsOfKrynn/data/ECL${n}.DAX`), dosDax,
    { opcodeTable: S.OPCODE_TABLE_DKK, wallsetLoad: S.WALLSET_LOAD_DKK }],
  ['Dark Queen', [`${SSI}/DarkQueenOfKrynn/data/Disk3/ECL.GLB`], glibById,
    { opcodeTable: S.OPCODE_TABLE_DQK, wallsetLoad: S.WALLSET_LOAD_DQK }],
  ['Gateway', [`${SSI}/GatewayToSavageFrontier/data/DiskC/ECL.glb`], glibById,
    { opcodeTable: S.OPCODE_TABLE_GSF, wallsetLoad: S.WALLSET_LOAD_GSF }],
  ['Treasures', [`${SSI}/TreasureSavageFrontNTSC/data/diskb/ecl.glb`], treasures,
    { opcodeTable: S.OPCODE_TABLE_TSF, wallsetLoad: S.WALLSET_LOAD_TSF }],
];

function trouble(files: string[], open: (path: string) => Map<number, Uint8Array>, options: S.EclDecodeOptions) {
  let commands = 0;
  let bad = 0;
  for (const file of files) {
    for (const buf of open(file).values()) {
      for (const r of S.findWallsetBindings(buf, options).diagnostics) {
        commands += r.visitedCount;
        bad += r.unknownOpcodes.length + r.desyncs;
      }
    }
  }
  return { commands, bad };
}

describe("the user's scripts", () => {
  for (const [name, files, open, options] of GAMES) {
    it.skipIf(!files.every(existsSync))(`${name}: no unknown command, no lost place`, () => {
      const right = trouble(files, open, options);
      expect(right.commands).toBeGreaterThan(5000);
      expect(right.bad).toBe(0);
      // control: one operand too many for "compare" must show
      const table = { ...options.opcodeTable, 3: { n: 3, name: 'wrong' } };
      expect(trouble(files, open, { ...options, opcodeTable: table }).bad).toBeGreaterThan(100);
    });
  }
});

const PROGRAMS: [string, string, S.OpcodeTable, number[]][] = [
  ['Curse', 'data/curseoftheazurebonds/amiga/Curse', S.OPCODE_TABLE_CURSE, []],
  // 0x3C: an empty handler, left out of the table
  ['Secret', 'data/secretofthesilverblades/amiga/Secret', S.OPCODE_TABLE_SECRET, [0x3c]],
  ['Pools of Darkness', 'data/poolsofdarkness/amiga/Pools of Darkness', S.OPCODE_TABLE_POOLS, []],
  ['Dark Queen', `${SSI}/DarkQueenOfKrynn/data/The Dark Queen of Krynn`, S.OPCODE_TABLE_DQK, []],
  ['Gateway', `${SSI}/GatewayToSavageFrontier/data/GateWay`, S.OPCODE_TABLE_GSF, []],
];

describe("the tables against the user's programs", () => {
  for (const [name, file, table, empty] of PROGRAMS) {
    it.skipIf(!existsSync(file))(name, () => {
      const { handler, skip } = S.readOperandCounts(read(file));
      empty.forEach((code) => delete handler[code]);
      const codes = Object.keys(table).map(Number);
      expect(handler).toEqual(Object.fromEntries(codes.map((c) => [c, table[c].n])));
      expect(codes.map((c) => [c, skip[c]])).toEqual(codes.map((c) => [c, table[c].skip ?? table[c].n]));
    });
  }

  const treasure = `${SSI}/TreasureSavageFrontNTSC/data/Treasure`;
  it.skipIf(!existsSync(treasure))('Treasures: wall sets of its levels', () => {
    const sets = Object.values(S.readTreasureWallsets(read(treasure)));
    expect(sets).toHaveLength(29);
    expect(sets.flat().every((n) => n > 0 && n < 0x80)).toBe(true);
  });
});
