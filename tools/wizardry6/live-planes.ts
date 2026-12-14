/**
 * The 3D view's cell planes from a level's maze block as it is in memory (scenario section 2, 1346 bytes; the game's `-18462(A4)` buffer).
 *
 * The view renderer `LAB_0554` (`CODE+0xa810`) reads the maze block through that pointer at every redraw; it never reads the level files. A census of
 * every byte it reads before writing (game-rules 21.1, harness) found these inputs only: the party pose words, the level `-18340`, the block's wall
 * planes A / B (+96 / +288), region origins (+480 / +492), feature (+504), orientation (+888), flagP (+1082) and flagQ (+1178), the torch frame
 * `-11736` and the door-opening frame `-11728`, plus resident tables filled at start-up. Entity kinds 10, 21 and 23 edit the block at run time; the
 * planes below follow those edits.
 *
 * The densified grid (`export-dungeon-levels.ts`) keeps its region plane and off-map fill; every in-region cell takes its fields from the block at
 * the region's origin. Bit fields are LSB-first, as the game's `GetBitField` (A4 jump table entry 48, `CODE+0x29d6`).
 */
import type { CellPlanes } from './evaluate-cell';

/** offsets of the per-cell fields in a section-2 maze block (data-structure.md 4.7.3) and their widths */
export const BLOCK_FIELDS = {
  wallA: { off: 0x060, bits: 2 },
  wallB: { off: 0x120, bits: 2 },
  feature: { off: 0x1f8, bits: 4 },
  orient: { off: 0x378, bits: 2 },
  flagP: { off: 0x43a, bits: 1 },
  flagQ: { off: 0x49a, bits: 1 },
} as const;
export type BlockField = keyof typeof BLOCK_FIELDS;
export const BLOCK_SIZE = 1346;
export const ORIGIN_X = 0x1e0, ORIGIN_Y = 0x1ec;

/** `GetBitField(base, i, n)`: two bytes little-endian at bit `i * n` */
export function blockField(read: (off: number) => number, field: BlockField, cell: number): number {
  const { off, bits } = BLOCK_FIELDS[field], pos = cell * bits, a = off + (pos >> 3);
  return (((read(a + 1) << 8) | read(a)) >> (pos & 7)) & ((1 << bits) - 1);
}

/** `SetBitField`: write `value` into the field of `cell` (used by tests and the view oracle's synthetic edits) */
export function setBlockField(block: Uint8Array, field: BlockField, cell: number, value: number): void {
  const { off, bits } = BLOCK_FIELDS[field], pos = cell * bits, a = off + (pos >> 3), sh = pos & 7, mask = ((1 << bits) - 1) << sh;
  const w = (block[a]! | (block[a + 1]! << 8)) & ~mask | ((value << sh) & mask);
  block[a] = w & 0xff;
  if (sh + bits > 8) block[a + 1] = (w >> 8) & 0xff;
}

/** the static level planes the grid is built on: region plane and off-map fill */
export interface PlaneBase {
  width: number; height: number; level: number;
  region: readonly number[];
  wallA: readonly number[]; wallB: readonly number[];
  feature?: readonly number[]; orient?: readonly number[]; flagP?: readonly number[]; flagQ?: readonly number[];
}

/** the cell index (region * 64 + local y * 8 + local x) a dense cell reads in the block, or -1 off the map */
export function blockCellOf(base: PlaneBase, origin: { x: number; y: number }, read: (off: number) => number, x: number, y: number): number {
  const r = base.region[y * base.width + x] ?? -1;
  if (r < 0) return -1;
  const lx = origin.x + x - read(ORIGIN_X + r), ly = origin.y + y - read(ORIGIN_Y + r);
  if (lx < 0 || lx > 7 || ly < 0 || ly > 7) return -1;
  return r * 64 + ly * 8 + lx;
}

/** every plane the view and the movement read, rebuilt from the block (`read(off)` = byte `off` of the block) */
export function livePlanes(base: PlaneBase, origin: { x: number; y: number }, read: (off: number) => number): CellPlanes {
  const n = base.width * base.height, zero = (): number[] => new Array<number>(n).fill(0);
  const out: CellPlanes = {
    width: base.width, height: base.height, level: base.level, region: base.region as number[],
    wallA: base.wallA.slice(), wallB: base.wallB.slice(),
    feature: base.feature ? base.feature.slice() : zero(), orient: base.orient ? base.orient.slice() : zero(),
    flagP: base.flagP ? base.flagP.slice() : zero(), flagQ: base.flagQ ? base.flagQ.slice() : zero(),
  };
  const planes = out as unknown as Record<BlockField, number[]>;
  for (let y = 0; y < base.height; y++) for (let x = 0; x < base.width; x++) {
    const cell = blockCellOf(base, origin, read, x, y);
    if (cell < 0) continue;
    const i = y * base.width + x;
    for (const f of Object.keys(BLOCK_FIELDS) as BlockField[]) planes[f][i] = blockField(read, f, cell);
  }
  return out;
}
