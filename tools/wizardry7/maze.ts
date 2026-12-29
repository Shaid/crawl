/**
 * Wizardry 7 Gold level maps: section 2 of SCENARIO.GLD (32 records of 2,768 bytes),
 * layout from WIZARD.EXE (docs/wizardry7/pc/data-structure.md "Maze").
 *
 * A level is 16 blocks of 8x8 squares, each block placed on a common grid by an origin.
 * Square index = block * 64 + row * 8 + column. +y is north.
 */

export const BLOCKS = 16;
export const CELLS = BLOCKS * 64;

export interface Level {
  originX: Uint8Array;
  originY: Uint8Array;
  /** 3-bit value on the north edge of each square (stored 4 bits wide). */
  wallNorth: Uint8Array;
  /** the same for the east edge */
  wallEast: Uint8Array;
  /** 6-bit field at +0x4B0 (meaning only partly known) */
  feature: Uint8Array;
  /** 2-bit field at +0x7B0 (a direction, used with `feature`) */
  featureDir: Uint8Array;
}

export type Dir = 0 | 1 | 2 | 3;
export const DELTA: ReadonlyArray<readonly [number, number]> = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/** Sizes and counts of the SCENARIO.GLD sections, from MASTER.HDR. */
export function sectionTable(master: Uint8Array): Array<{ offset: number; size: number; count: number }> {
  const d = new DataView(master.buffer, master.byteOffset, master.byteLength);
  let offset = 0;
  return Array.from({ length: 10 }, (_, i) => {
    const s = { offset, size: d.getUint16(i * 2, true), count: d.getUint16(20 + i * 2, true) };
    offset += s.size * s.count;
    return s;
  });
}

/** LSB-first packed field `index` of `width` bits starting at `base`. */
export function packed(bytes: Uint8Array, base: number, index: number, width: number): number {
  const bit = index * width;
  const at = base + (bit >> 3);
  const word = bytes[at]! | ((bytes[at + 1] ?? 0) << 8);
  return (word >> (bit & 7)) & ((1 << width) - 1);
}

export function parseLevel(record: Uint8Array): Level {
  const field = (base: number, width: number): Uint8Array =>
    Uint8Array.from({ length: CELLS }, (_, i) => packed(record, base, i, width));
  return {
    originX: record.slice(0x490, 0x4a0),
    originY: record.slice(0x4a0, 0x4b0),
    wallNorth: field(0x90, 4),
    wallEast: field(0x290, 4),
    feature: field(0x4b0, 6),
    featureDir: field(0x7b0, 2),
  };
}

/**
 * Blocks that hold squares. Unused blocks are left at origin (0,0) with nothing in
 * them (hypothesis: the game has no "used" flag that we found).
 */
export function usedBlocks(level: Level): number[] {
  const atZero = (b: number): boolean => level.originX[b] === 0 && level.originY[b] === 0;
  const empty = (b: number): boolean => {
    for (let c = b * 64; c < b * 64 + 64; c++) if (level.wallNorth[c] || level.wallEast[c]) return false;
    return true;
  };
  const all = Array.from({ length: BLOCKS }, (_, b) => b);
  const zeros = all.filter(atZero);
  return all.filter((b) => !(atZero(b) && empty(b) && zeros.length > 1));
}

/** Square index at global (x,y), or -1. The first block that holds it wins, as in the game. */
export function cellAt(level: Level, x: number, y: number, preferred = -1): number {
  const inside = (b: number): boolean => {
    const dx = x - level.originX[b]!;
    const dy = y - level.originY[b]!;
    return dx >= 0 && dx < 8 && dy >= 0 && dy < 8;
  };
  const found = preferred >= 0 && inside(preferred)
    ? preferred
    : Array.from({ length: BLOCKS }, (_, b) => b).find(inside);
  if (found === undefined) return -1;
  return found * 64 + (y - level.originY[found]!) * 8 + (x - level.originX[found]!);
}

/** Value the game assumes past the edge of the blocks, by environment type 1..6. */
export function outsideValue(type: number): number {
  return type & 1 ? 2 : type === 6 ? 0 : 4;
}

/** The value on the edge of square `cell` in direction `dir` (CODE 0x416137). */
export function edge(level: Level, cell: number, dir: Dir, type: number): number {
  if (dir === 0) return level.wallNorth[cell]!;
  if (dir === 1) return level.wallEast[cell]!;
  const block = cell >> 6;
  const x = level.originX[block]! + (cell & 7) + DELTA[dir]![0];
  const y = level.originY[block]! + ((cell >> 3) & 7) + DELTA[dir]![1];
  const n = cellAt(level, x, y, block);
  if (n < 0) return outsideValue(type);
  return dir === 2 ? level.wallNorth[n]! : level.wallEast[n]!;
}

/**
 * Whether a forward step goes through (CODE 0x415ECA, static part only): values 0, 1
 * and 5 pass; 3 is opened by the step itself. Square hazards and events are not modelled.
 */
export function canStepForward(level: Level, cell: number, facing: Dir, type: number): boolean {
  const v = edge(level, cell, facing, type);
  return v < 2 || v === 5 || v === 3;
}
