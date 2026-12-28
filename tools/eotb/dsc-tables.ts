/**
 * The layout tables the Eye of the Beholder view uses to place wall decorations.
 *
 * They are data of the game, so none of their numbers are kept here: `readDscTables` reads them from the user's
 * executable. The Amiga and the DOS builds of Eye of the Beholder hold the same values. In the DOS build, `EOB.EXE`, they are data segment 0x312e offsets 0x1991 (block map),
 * 0x1d61 (coords), 0x70a8 (shape index) and 0x70cc (shape x); overlay code in unit segment 0x679a indexes the block
 * map at +0x45a and the last three between +0x10f0 and +0x1370.
 *
 * A view has 18 cell positions. Entries are in the game's order of those positions.
 */

/** File offsets of the four tables, by the length of the executable they are known in. */
const EXECUTABLES: Record<number, { le: boolean; blockMap: number; coords: number; shapeIndex: number; shapeX: number }> = {
  // Amiga `eob2` (the main program of Eye of the Beholder)
  190400: { le: false, blockMap: 0x26a41, coords: 0x26b7c, shapeIndex: 0x2ce72, shapeX: 0x2ce96 },
  // DOS `EOB.EXE`
  264480: { le: true, blockMap: 0x25471, coords: 0x25841, shapeIndex: 0x2ab88, shapeX: 0x2abac },
};

export interface DscTables {
  /** three groups of four, one entry per facing: the wall side seen ahead, to the left and to the right */
  blockMap: number[];
  /** ten per cell; word 8 is the x added instead of `shapeX` when a decoration has flag 4 */
  coords: number[];
  /** two per cell (front, side): a signed, 1-based depth slot of a decoration's shape list; negative draws it mirrored */
  shapeIndex: number[];
  /** one per cell: the screen x added to a front decoration */
  shapeX: number[];
}

export function readDscTables(exe: Uint8Array): DscTables {
  const at = EXECUTABLES[exe.length];
  if (!at) throw new Error(`readDscTables: unknown executable (${exe.length} bytes)`);
  const view = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const bytes = (offset: number, count: number) => Array.from({ length: count }, (_, i) => view.getInt8(offset + i));
  const words = (offset: number, count: number) =>
    Array.from({ length: count }, (_, i) => view.getInt16(offset + 2 * i, at.le));
  return {
    blockMap: bytes(at.blockMap, 12),
    coords: words(at.coords, 180),
    shapeIndex: bytes(at.shapeIndex, 36),
    shapeX: words(at.shapeX, 18),
  };
}

/** Our cell letters (view-model.ts) in the game's cell order; position 16 is none of our cells. */
export const CELL_LETTERS: readonly (string | null)[] = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', null, 'Q',
];
