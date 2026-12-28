/**
 * SSI's Gold Box games on the Amiga: the level scripts ("ECL"): operands,
 * commands per game, and a walk over every command a script can reach.
 *
 * Written from the nine games' own programs: the operand loader, the command
 * switch, the command handlers and the routine an IF uses to jump over the next
 * command. Addresses, evidence and what is still open:
 * docs/goldbox-scripts-and-dax.md.
 */

// ---- operands ----------------------------------------------------------------

export interface EclOperand {
  /** 0 a byte; 1, 3 the value at an address; 2 a word; 0x80 packed text; 0x81 text at an address */
  code: number;
  /** the byte itself, an address' low byte, or the length of packed text */
  low: number;
  high?: number;
  word?: number;
}

export interface StaticValue {
  known: boolean;
  value?: number;
}

/** the kinds the games' scripts use; the loaders read any other as two bytes */
const OPERAND_KINDS = new Set([0, 1, 2, 3, 0x80, 0x81]);

/** Read `n` operands behind the command byte at `startPos`. A read past the end shows as `nextPos` beyond the buffer. */
export function readCmdSet(buf: Uint8Array, startPos: number, n: number): { ops: EclOperand[]; nextPos: number } {
  const ops: EclOperand[] = [];
  let at = startPos + 1;
  for (let i = 0; i < n; i++) {
    const code = buf[at] ?? 0;
    const low = buf[at + 1] ?? 0;
    at += 2;
    if ((code >= 1 && code <= 3) || code === 0x81) {
      const high = buf[at++] ?? 0;
      ops.push({ code, low, high, word: (high << 8) | low });
    } else {
      if (code === 0x80) at += low;
      ops.push({ code, low });
    }
  }
  return { ops, nextPos: at };
}

/** An operand's value where the script itself gives it. */
export function staticCmdValue(op: EclOperand): StaticValue {
  if (op.code === 0) return { known: true, value: op.low };
  if (op.code === 2) return { known: true, value: op.word };
  return { known: false };
}

// ---- header ------------------------------------------------------------------

/** the script addresses a block opens with, in the order the programs read them */
export interface EclHeader {
  vmRunAddr1: number;
  searchLocationAddr: number;
  preCampCheckAddr: number;
  campInterruptedAddr: number;
  eclInitialEntryPoint: number;
  headerEndPos: number;
}

/** The programs read the header as five commands of one operand each. */
export function readEclHeader(buf: Uint8Array): EclHeader {
  let at = 0;
  const next = () => {
    const { ops, nextPos } = readCmdSet(buf, at, 1);
    at = nextPos;
    return ops[0].word ?? ops[0].low;
  };
  return {
    vmRunAddr1: next(),
    searchLocationAddr: next(),
    preCampCheckAddr: next(),
    campInterruptedAddr: next(),
    eclInitialEntryPoint: next(),
    headerEndPos: at,
  };
}

/** script address of a block's first byte */
export const ECL_BASE = 0x8000;
export const ECL_BASE_POR = 0x9900;
/** bytes in front of every block in Pool of Radiance, Champions, Death Knights and Treasures */
export const SCRIPT_PREFIX = 2;

export function eclAddrToPos(word: number, base = ECL_BASE): number {
  return word - base;
}

// ---- commands ----------------------------------------------------------------

export type EclFlow = 'stop' | 'goto' | 'gosub' | 'return' | 'if' | 'table' | 'callTable' | 'switchBlock';

export interface OpcodeInfo {
  /** number of operands */
  n: number;
  name: string;
  /** k fixed operands, the last of which counts the operands that follow */
  dynamicTailHeadCount?: number;
  /** what the command does to the course of the script; absent: it goes on */
  flow?: EclFlow;
  /**
   * operands an IF jumps over when this command is not to run, where the
   * program's own list for that differs from the command's real length
   */
  skip?: number;
}

export type OpcodeTable = Record<number, OpcodeInfo>;

const cmd = (n: number, name: string, more: Partial<OpcodeInfo> = {}): OpcodeInfo => ({ n, name, ...more });
const counted = (k: number, name: string, more: Partial<OpcodeInfo> = {}) => cmd(k, name, { dynamicTailHeadCount: k, ...more });
const unread = (code: number, n: number) => cmd(n, `command 0x${code.toString(16).toUpperCase().padStart(2, '0')}`);
const IF = { flow: 'if' } as const;

/** the same in all nine programs */
const COMMON: OpcodeTable = {
  0x00: cmd(0, 'stop', { flow: 'stop' }),
  0x01: cmd(1, 'goto', { flow: 'goto' }),
  0x02: cmd(1, 'gosub', { flow: 'gosub' }),
  0x03: cmd(2, 'compare'),
  0x04: cmd(3, 'add'),
  0x05: cmd(3, 'subtract'),
  0x06: cmd(3, 'divide'),
  0x07: cmd(3, 'multiply'),
  0x08: cmd(2, 'random'),
  0x09: cmd(2, 'store'),
  0x0a: cmd(1, 'pick member'),
  0x0b: cmd(3, 'add monsters'),
  0x0e: cmd(1, 'picture'),
  0x0f: cmd(2, 'input number'),
  0x10: cmd(2, 'input text'),
  0x11: cmd(1, 'print'),
  0x12: cmd(1, 'print on a new page'),
  0x13: cmd(0, 'return', { flow: 'return' }),
  0x14: cmd(4, 'compare two pairs'),
  0x16: cmd(0, 'if equal', IF),
  0x17: cmd(0, 'if not equal', IF),
  0x18: cmd(0, 'if less', IF),
  0x19: cmd(0, 'if greater', IF),
  0x1a: cmd(0, 'if at most', IF),
  0x1b: cmd(0, 'if at least', IF),
  0x1c: cmd(0, 'clear monsters'),
  0x20: cmd(1, 'load script', { flow: 'switchBlock' }),
  0x24: cmd(0, 'encounter'),
  0x2a: cmd(3, 'read indexed'),
  0x2d: cmd(1, 'engine routine'),
  0x2e: cmd(5, 'damage'),
  0x2f: cmd(3, 'and'),
  0x30: cmd(3, 'or'),
  0x33: cmd(0, 'new line'),
  0x35: cmd(3, 'write indexed'),
  0x38: cmd(1, 'program'),
  0x39: cmd(1, 'ask for a member'),
  0x3a: cmd(0, 'pause'),
  0x3b: cmd(3, 'find spell'),
  0x3d: cmd(0, 'repaint'),
};

/** the counted commands as the earlier programs skip them: not at all */
const COUNTED_SKIP_0: OpcodeTable = {
  0x15: counted(3, 'menu down', { skip: 0 }),
  0x25: counted(2, 'goto by index', { flow: 'table', skip: 0 }),
  0x26: counted(2, 'gosub by index', { flow: 'callTable', skip: 0 }),
  0x2b: counted(2, 'menu across', { skip: 0 }),
};

/** all but Pool of Radiance */
const LATER: OpcodeTable = {
  0x34: cmd(2, 'pass time', { skip: 1 }),
  0x36: cmd(2, 'companion joins', { skip: 1 }),
  0x3e: cmd(0, 'drop member'),
  0x3f: cmd(1, 'find effect'),
};

/** Pool of Radiance, Curse, Secret, Champions */
const EARLY: OpcodeTable = {
  ...COMMON,
  ...COUNTED_SKIP_0,
  0x0c: cmd(3, 'show encounter'),
  0x0d: cmd(0, 'approach'),
  0x1d: unread(0x1d, 1),
  0x1e: unread(0x1e, 6),
  0x21: cmd(3, 'load map'),
  0x22: unread(0x22, 2),
  0x23: unread(0x23, 4),
  0x27: cmd(8, 'treasure'),
  0x28: cmd(3, 'rob'),
  0x29: unread(0x29, 14),
  0x2c: unread(0x2c, 6),
  0x31: unread(0x31, 0),
  0x32: cmd(1, 'find item'),
  0x37: cmd(3, 'load wall sets'),
};

export const OPCODE_TABLE_POR: OpcodeTable = {
  ...EARLY,
  0x0c: cmd(3, 'show encounter', { skip: 2 }),
  0x34: cmd(1, 'pass time'),
  0x36: cmd(2, 'companion joins', { skip: 1 }),
  0x3c: unread(0x3c, 1),
};

export const OPCODE_TABLE_CURSE: OpcodeTable = {
  ...EARLY,
  ...LATER,
  0x3c: unread(0x3c, 1),
  0x40: cmd(1, 'destroy items'),
};

/** command 0x3C has an empty handler here: it would hold the script for ever */
export const OPCODE_TABLE_SECRET: OpcodeTable = {
  ...EARLY,
  ...LATER,
  0x40: cmd(1, 'destroy items'),
  0x41: unread(0x41, 2),
};

/** as Secret, the empty 0x3C included */
export const OPCODE_TABLE_COK: OpcodeTable = { ...OPCODE_TABLE_SECRET };

/** Gateway has no handlers for 0x0D, 0x1D..0x1F, 0x22, 0x23, 0x28, 0x29, 0x2C and 0x31 */
export const OPCODE_TABLE_GSF: OpcodeTable = {
  ...COMMON,
  ...COUNTED_SKIP_0,
  ...LATER,
  0x0c: cmd(3, 'show encounter'),
  0x21: cmd(3, 'load map'),
  0x27: cmd(8, 'treasure'),
  0x32: cmd(4, 'find item', { skip: 1 }),
  0x37: cmd(3, 'load wall sets'),
  0x3c: cmd(1, 'redraw scene'),
  0x40: cmd(4, 'destroy items', { skip: 1 }),
};

/** the later command set: Pools of Darkness, Dark Queen, and mostly Death Knights and Treasures */
const LATE: OpcodeTable = {
  ...COMMON,
  0x0c: cmd(4, 'show encounter'),
  0x0d: cmd(0, 'approach'),
  0x15: counted(3, 'menu down'),
  0x1d: unread(0x1d, 0),
  0x1e: unread(0x1e, 6),
  0x1f: unread(0x1f, 1),
  0x21: cmd(2, 'load map'),
  0x22: unread(0x22, 0),
  0x23: cmd(0, 'clear and stop', { flow: 'stop' }),
  0x25: counted(2, 'goto by index', { flow: 'table' }),
  0x26: counted(2, 'gosub by index', { flow: 'callTable' }),
  0x27: counted(4, 'treasure'),
  0x28: cmd(3, 'rob'),
  0x29: cmd(0, 'nothing'),
  0x2b: counted(2, 'menu across'),
  0x2c: unread(0x2c, 1),
  0x31: counted(2, 'menu across'),
  0x32: cmd(1, 'find item'),
  0x34: cmd(2, 'pass time'),
  0x36: cmd(2, 'companion joins'),
  0x37: cmd(2, 'find companion'),
  0x3c: unread(0x3c, 1),
  0x3e: cmd(0, 'drop member'),
  0x3f: cmd(1, 'find effect'),
  0x40: cmd(1, 'destroy items'),
  0x41: cmd(2, 'award experience'),
};

export const OPCODE_TABLE_POOLS: OpcodeTable = { ...LATE };

export const OPCODE_TABLE_DQK: OpcodeTable = { ...LATE };

export const OPCODE_TABLE_DKK: OpcodeTable = {
  ...LATE,
  ...COUNTED_SKIP_0,
  ...LATER,
  0x0c: cmd(4, 'show encounter', { skip: 3 }),
  0x21: cmd(3, 'load map'),
  0x27: counted(4, 'treasure', { skip: 0 }),
  0x31: counted(2, 'menu across', { skip: 0 }),
  0x37: cmd(3, 'load wall sets'),
};

const { 0x1e: _1e, 0x1f: _1f, 0x29: _29, ...LATE_TSF } = LATE;

export const OPCODE_TABLE_TSF: OpcodeTable = {
  ...LATE_TSF,
  ...COUNTED_SKIP_0,
  ...LATER,
  0x1d: cmd(0, 'wait for Return'),
  0x22: cmd(0, 'ask yes or no'),
  0x27: counted(4, 'treasure', { skip: 0 }),
  0x2c: cmd(1, 'delay'),
  0x31: counted(2, 'menu across', { skip: 0 }),
  0x32: cmd(4, 'find item', { skip: 1 }),
  0x3c: cmd(1, 'shop'),
  0x40: cmd(4, 'destroy items', { skip: 1 }),
  0x42: cmd(4, 'load map and wall sets'),
  0x43: cmd(4, 'find item'),
  0x44: cmd(4, 'destroy items'),
};

// ---- wall sets ---------------------------------------------------------------

export interface WallsetLoadConfig {
  opcode: number;
  /** wall-set numbers in operands 0-2; operand 1 for all three slots; operands 1-3 */
  mode: 'load-pieces' | 'fill-all-from-second-operand' | 'load-pieces-skip-first';
}

const LOAD_WALLS: WallsetLoadConfig = { opcode: 0x37, mode: 'load-pieces' };
const LOAD_MAP: WallsetLoadConfig = { opcode: 0x21, mode: 'fill-all-from-second-operand' };

export const WALLSET_LOAD_POR = LOAD_WALLS;
export const WALLSET_LOAD_CURSE = LOAD_WALLS;
export const WALLSET_LOAD_SECRET = LOAD_WALLS;
export const WALLSET_LOAD_COK = LOAD_WALLS;
export const WALLSET_LOAD_DKK = LOAD_WALLS;
export const WALLSET_LOAD_GSF = LOAD_WALLS;
export const WALLSET_LOAD_POOLS = LOAD_MAP;
export const WALLSET_LOAD_DQK = LOAD_MAP;
export const WALLSET_LOAD_TSF: WallsetLoadConfig = { opcode: 0x42, mode: 'load-pieces-skip-first' };

export interface EclDecodeOptions {
  /** called once for every command reached */
  onInstr?(pos: number, cmd: number): void;
  /** script address of the buffer's first byte */
  base?: number;
  opcodeTable?: OpcodeTable;
  wallsetLoad?: WallsetLoadConfig;
  /** give up after this many commands */
  maxVisited?: number;
  /** another script block of the game, as `buf` is given */
  resolveBlock?: (id: number) => Uint8Array | undefined;
}

export interface WallsetHit {
  atPos: number;
  /** name of the command */
  via: string;
  slot1?: StaticValue;
  slot2?: StaticValue;
  slot3?: StaticValue;
}

export interface ReachabilityResult {
  /** in the order the walk meets them */
  hits: WallsetHit[];
  visitedCount: number;
  /** command bytes without a handler, one entry per place */
  unknownOpcodes: number[];
  /** places where the walk left the block or met something that cannot be a command's operands */
  desyncs: number;
  /** operands of the commands that switch to another block */
  newEclTargets: StaticValue[];
  /** jump tables with no script behind them */
  dataBehindTables: number;
}

// ---- the walk ----------------------------------------------------------------

/** A command with all its operands; undefined where only the running script knows how many follow. */
function readWholeCommand(
  buf: Uint8Array, pos: number, info: OpcodeInfo,
): { ops: EclOperand[]; tail: EclOperand[]; nextPos: number } | undefined {
  const { ops, nextPos } = readCmdSet(buf, pos, info.n);
  if (!info.dynamicTailHeadCount) return { ops, tail: [], nextPos };
  const count = staticCmdValue(ops[info.dynamicTailHeadCount - 1]);
  if (!count.known) return undefined;
  // the program steps back one byte and calls its operand loader again
  const more = readCmdSet(buf, nextPos - 1, count.value! & 0xff);
  return { ops, tail: more.ops, nextPos: more.nextPos };
}

/**
 * Walk every command reachable from `startPos`: both ways of an IF, every branch
 * of a jump table, calls and what follows them.
 *
 * In the programs a goto by index beyond its table goes on behind the table.
 * Pool of Radiance has data there in a few places, with an index that never
 * leaves the table. So that way is tried last and by itself, and dropped when it
 * runs into something that is no script.
 */
export function reachabilityScanWallsets(buf: Uint8Array, startPos: number, options: EclDecodeOptions = {}): ReachabilityResult {
  const seen = new Set<number>();
  const total = emptyResult();
  let behind: number[] = [];
  const run = (start: number, trial: boolean) => {
    const part = walk(buf, start, seen, options, total.visitedCount);
    if (trial && (part.result.unknownOpcodes.length || part.result.desyncs)) {
      part.visited.forEach((pos) => seen.delete(pos));
      total.dataBehindTables++;
      return;
    }
    part.visited.forEach((pos) => options.onInstr?.(pos, buf[pos]));
    behind.push(...part.behindTables);
    total.hits.push(...part.result.hits);
    total.visitedCount += part.result.visitedCount;
    total.unknownOpcodes.push(...part.result.unknownOpcodes);
    total.desyncs += part.result.desyncs;
    total.newEclTargets.push(...part.result.newEclTargets);
  };
  run(startPos, false);
  while (behind.length) {
    const now = behind;
    behind = [];
    for (const pos of now) if (!seen.has(pos)) run(pos, true);
  }
  return total;
}

const emptyResult = (): ReachabilityResult => ({
  hits: [], visitedCount: 0, unknownOpcodes: [], desyncs: 0, newEclTargets: [], dataBehindTables: 0,
});

function walk(
  buf: Uint8Array, startPos: number, seen: Set<number>, options: EclDecodeOptions, visitedBefore: number,
): { result: ReachabilityResult; visited: number[]; behindTables: number[] } {
  const base = options.base ?? ECL_BASE;
  const table = options.opcodeTable ?? OPCODE_TABLE_GSF;
  const load = options.wallsetLoad ?? LOAD_WALLS;
  const limit = (options.maxVisited ?? Infinity) - visitedBefore;
  const result = emptyResult();
  const visited: number[] = [];
  const behindTables: number[] = [];
  const open: number[] = [];

  const go = (pos: number) => {
    if (pos < 0 || pos >= buf.length) result.desyncs++;
    else if (!seen.has(pos)) {
      seen.add(pos);
      open.push(pos);
    }
  };
  // the jumps take an operand's two address bytes
  const jump = (op: EclOperand) => {
    if (op.word === undefined) result.desyncs++;
    else go(eclAddrToPos(op.word, base));
  };

  go(startPos);
  while (open.length && result.visitedCount < limit) {
    const pos = open.pop()!;
    const code = buf[pos];
    const info = table[code];
    result.visitedCount++;
    visited.push(pos);
    if (!info) {
      result.unknownOpcodes.push(code);
      continue;
    }
    const whole = readWholeCommand(buf, pos, info);
    if (!whole || whole.nextPos > buf.length || [...whole.ops, ...whole.tail].some((op) => !OPERAND_KINDS.has(op.code))) {
      result.desyncs++;
      continue;
    }
    const { ops, tail, nextPos } = whole;

    if (code === load.opcode) result.hits.push(wallsetHit(pos, info.name, load, ops));

    switch (info.flow) {
      case 'stop':
      case 'return':
        break;
      case 'switchBlock':
        result.newEclTargets.push(staticCmdValue(ops[0]));
        break;
      case 'goto':
        jump(ops[0]);
        break;
      case 'gosub':
        go(nextPos);
        jump(ops[0]);
        break;
      case 'table':
        behindTables.push(nextPos);
        tail.forEach(jump);
        break;
      case 'callTable':
        go(nextPos);
        tail.forEach(jump);
        break;
      case 'if': {
        go(nextPos);
        const next = table[buf[nextPos]];
        if (!next) break;
        const over = next.skip === undefined ? readWholeCommand(buf, nextPos, next) : readCmdSet(buf, nextPos, next.skip);
        if (over) go(over.nextPos);
        else result.desyncs++;
        break;
      }
      default:
        go(nextPos);
    }
  }
  return { result, visited, behindTables };
}

function wallsetHit(atPos: number, via: string, load: WallsetLoadConfig, ops: EclOperand[]): WallsetHit {
  // the handlers keep the low byte
  const slot = (i: number): StaticValue => {
    const v = ops[i] ? staticCmdValue(ops[i]) : { known: false };
    return v.known ? { known: true, value: v.value! & 0xff } : v;
  };
  if (load.mode === 'fill-all-from-second-operand') return { atPos, via, slot1: slot(1), slot2: slot(1), slot3: slot(1) };
  const first = load.mode === 'load-pieces' ? 0 : 1;
  return { atPos, via, slot1: slot(first), slot2: slot(first + 1), slot3: slot(first + 2) };
}

export interface WallsetBinding {
  slot1?: number;
  slot2?: number;
  slot3?: number;
}

/**
 * The wall sets a block loads: for each slot the first constant found, from the
 * header's five addresses in their order. A block that loads none is followed
 * into the blocks it switches to. This is a guess at the level's walls, not
 * what one run of the game would load.
 */
export function findWallsetBindings(
  buf: Uint8Array, options: EclDecodeOptions = {},
): { binding: WallsetBinding; diagnostics: ReachabilityResult[] } {
  const diagnostics: ReachabilityResult[] = [];
  const done = new Set<number>();
  const search = (block: Uint8Array): WallsetBinding => {
    const h = readEclHeader(block);
    const binding: WallsetBinding = {};
    const targets: number[] = [];
    for (const addr of [h.vmRunAddr1, h.searchLocationAddr, h.preCampCheckAddr, h.campInterruptedAddr, h.eclInitialEntryPoint]) {
      const r = reachabilityScanWallsets(block, eclAddrToPos(addr, options.base), options);
      diagnostics.push(r);
      for (const hit of r.hits) {
        for (const slot of ['slot1', 'slot2', 'slot3'] as const) {
          if (binding[slot] === undefined && hit[slot]?.known) binding[slot] = hit[slot]!.value;
        }
      }
      for (const t of r.newEclTargets) if (t.known) targets.push(t.value! & 0xff);
    }
    if (Object.keys(binding).length) return binding;
    for (const id of targets) {
      if (done.has(id)) continue;
      done.add(id);
      const other = options.resolveBlock?.(id);
      if (!other) continue;
      const found = search(other);
      if (Object.keys(found).length) return found;
    }
    return binding;
  };
  return { binding: search(buf), diagnostics };
}

// ---- Treasures of the Savage Frontier: wall sets out of the program ------------

/**
 * The wall sets the `Treasure` program puts in place of a script's, by map
 * number. The routine is a switch whose cases each store three constants; it is
 * found by its shape, so no address or value is kept here.
 */
export function readTreasureWallsets(exe: Uint8Array): Record<number, [number, number, number]> {
  const word = (at: number) => (exe[at] << 8) | exe[at + 1];
  const signed = (at: number) => (word(at) << 16) >> 16;
  for (let at = 0; at + 24 <= exe.length; at += 2) {
    // subi.w #first,d0; cmpi.w #count,d0; bcc.b; add.w d0,d0; move.w table(pc,d0.w),d0; jmp (pc,d0.w)
    if (word(at) !== 0x0440 || word(at + 4) !== 0x0c40 || exe[at + 8] !== 0x64 || word(at + 10) !== 0xd040) continue;
    if (word(at + 12) !== 0x303b || word(at + 16) !== 0x4efb) continue;
    const first = word(at + 2);
    const count = word(at + 6);
    const table = at + 14 + ((exe[at + 15] << 24) >> 24);
    const origin = at + 18 + ((exe[at + 19] << 24) >> 24);
    const sets: Record<number, [number, number, number]> = {};
    for (let i = 0; i < count; i++) {
      const body = origin + signed(table + 2 * i);
      // move.b #a,(a2); move.b #b,1(a2); move.b #c,2(a2)
      if (word(body) !== 0x14bc || word(body + 4) !== 0x157c || word(body + 8) !== 1) continue;
      if (word(body + 10) !== 0x157c || word(body + 14) !== 2) continue;
      sets[first + i] = [exe[body + 3], exe[body + 7], exe[body + 13]];
    }
    if (Object.keys(sets).length) return sets;
  }
  throw new Error('no wall-set switch in this program');
}

/** The number Treasures' wall loader really loads. */
export function remapTreasureWallId(id: number): number {
  return id === 0x0f ? 0x20 : id;
}

// ---- checking a table against a program ----------------------------------------

/**
 * Operand counts read out of a program: `handler` = the constant a command's
 * handler gives the operand loader first, `skip` = the same in the routine an IF
 * jumps over a command with. Works by the shape of the two switches, for Curse,
 * Secret, Pools of Darkness, Dark Queen and Gateway; the other four programs are
 * built differently. A command without a handler is left out.
 */
export function readOperandCounts(exe: Uint8Array): { handler: Record<number, number>; skip: Record<number, number> } {
  const { image, a4 } = loadHunks(exe);
  const word = (at: number) => (image[at] << 8) | image[at + 1];
  const signed = (at: number) => (word(at) << 16) >> 16;
  const long = (at: number) => ((word(at) << 16) | word(at + 2)) >>> 0;
  /** the routine called at `at` */
  const called = (at: number): number | undefined => {
    let to: number;
    if (word(at) === 0x4eb9) to = long(at + 2);
    else if (word(at) === 0x4eba || word(at) === 0x6100) to = at + 2 + signed(at + 2);
    else if (word(at) === 0x4eac) to = a4 + signed(at + 2);
    else return undefined;
    while (word(to) === 0x4ef9) to = long(to + 2);
    return to;
  };
  /** the constant pushed just before `at` */
  const pushed = (at: number) => (word(at - 4) === 0x3f3c ? word(at - 2) : word(at - 4) === 0x1f3c ? image[at - 1] || image[at - 2] : undefined);

  const switches: number[][] = [];
  for (let at = 0; at + 20 <= image.length; at += 2) {
    // cmpi.w #count,d0; bcc.b; add.w d0,d0; move.w table(pc,d0.w),d0; jmp (pc,d0.w)
    if (word(at) !== 0x0c40 || word(at + 2) < 0x40 || word(at + 2) > 0x50) continue;
    let p = at + 4;
    if (image[p] === 0x64) p += image[p + 1] === 0 ? 4 : 2;
    if (word(p) !== 0xd040) continue;
    let table: number;
    if (word(p + 2) === 0x303b) table = p + 4 + ((image[p + 5] << 24) >> 24);
    else if (word(p + 2) === 0x41fa) table = p + 4 + signed(p + 4);
    else continue;
    const jump = [p + 6, p + 8, p + 10].find((q) => word(q) === 0x4efb);
    if (jump === undefined) continue;
    const origin = jump + 2 + ((image[jump + 3] << 24) >> 24);
    switches.push(Array.from({ length: word(at + 2) }, (_, i) => origin + signed(table + 2 * i)));
  }
  // in the skip routine the case of command 1 pushes 1 and calls the loader
  const skipCases = switches.find((s) => pushed(s[1] + 4) === 1 && called(s[1] + 4) !== undefined);
  const commandCases = switches.find((s) => s !== skipCases && called(s[1]) !== undefined);
  if (!skipCases || !commandCases) throw new Error('no script command switch in this program');
  const loader = called(skipCases[1] + 4)!;

  const firstLoad = (from: number, end: (w: number) => boolean): number => {
    for (let at = from; at < from + 0x1000; at += 2) {
      if (called(at) === loader) {
        const n = pushed(at);
        if (n !== undefined) return n;
      }
      if (end(word(at))) return 0;
    }
    return 0;
  };
  const handler: Record<number, number> = {};
  commandCases.forEach((body, code) => {
    // the last call before the case leaves the switch; no call = no handler
    for (let at = body; at < body + 24 && word(at) >> 8 !== 0x60 && word(at) !== 0x4e75; at += 2) {
      const to = called(at);
      if (to !== undefined) handler[code] = firstLoad(to, (w) => w === 0x4e75);
    }
  });
  const skip: Record<number, number> = {};
  skipCases.forEach((body, code) => {
    skip[code] = firstLoad(body, (w) => w >> 8 === 0x60);
  });
  return { handler, skip };
}

/** An AmigaDOS program's hunks, relocated, one behind the other. A4 = data hunk + 0x7FFE. */
function loadHunks(exe: Uint8Array): { image: Uint8Array; a4: number } {
  const file = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const long = (at: number) => file.getUint32(at);
  if (long(0) !== 0x3f3) throw new Error('not an AmigaDOS program');
  const count = long(8);
  let at = 20;
  const starts: number[] = [];
  let size = 0;
  for (let i = 0; i < count; i++, at += 4) {
    starts.push(size);
    size += (long(at) & 0x3fffffff) * 4;
  }
  const image = new Uint8Array(size);
  const view = new DataView(image.buffer);
  for (let i = 0; i < count; ) {
    const type = long(at) & 0x3fffffff;
    at += 4;
    if (type === 0x3e9 || type === 0x3ea) {
      const bytes = long(at) * 4;
      image.set(exe.subarray(at + 4, at + 4 + bytes), starts[i]);
      at += 4 + bytes;
    } else if (type === 0x3eb) at += 4;
    else if (type === 0x3ec) {
      while (long(at)) {
        const n = long(at);
        const target = starts[long(at + 4)];
        at += 8;
        for (let j = 0; j < n; j++, at += 4) {
          const where = starts[i] + long(at);
          view.setUint32(where, view.getUint32(where) + target);
        }
      }
      at += 4;
    } else if (type === 0x3f2) i++;
    else throw new Error(`hunk type 0x${type.toString(16)}`);
  }
  return { image, a4: starts[1] + 0x7ffe };
}
