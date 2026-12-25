/**
 * The layout tables the Eye of the Beholder view uses to place wall decorations.
 *
 * Our own transcription of integers in the game's executables (the Amiga and the DOS builds of Eye of the Beholder
 * hold the same values). `readDscTables` reads them from a user's file and `__tests__/dsc-tables.test.ts` compares
 * the constants below with both. In the DOS build, `EOB.EXE`, they are data segment 0x312e offsets 0x1991 (block map),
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

export function readDscTables(exe: Uint8Array): {
  blockMap: number[];
  coords: number[];
  shapeIndex: number[];
  shapeX: number[];
} {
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

/** Three groups of four, one entry per facing. */
export const DSC_BLOCK_MAP: readonly number[] = [
  2, 3, 0, 1,
  1, 2, 3, 0,
  3, 0, 1, 2,
];

/** Two per cell (front, side): a signed, 1-based depth slot of a decoration's shape list; negative draws it mirrored. */
export const DSC_SHAPE_INDEX: readonly number[] = [
  1, 1, 4, 10, 4, 8,
  4, 1, 4, -8, 4, -10,
  0, 0, 3, 9, 3, 7,
  3, 1, 3, -7, 3, -9,
  2, 6, 2, 1, 2, -6,
  1, 5, 1, 1, 1, -5,
];

/** One per cell: the screen x added to a front decoration. */
export const DSC_SHAPE_X: readonly number[] = [
  -144, -96, -48, 0, 48, 96, 144, -160, -80,
  0, 80, 160, -128, 0, 128, 0, 0, 0,
];

/** Ten per cell, pairs of signed words; word 8 is the x added instead of `DSC_SHAPE_X` when a decoration has flag 4. */
export const DSC_SHAPE_COORDS: readonly number[] = [
  -111, -63, -95, -63, -139, -59, -117, -59, -120, -61,
  -76, -63, -60, -63, -95, -59, -74, -59, -80, -61,
  -43, -63, -27, -63, -53, -59, -31, -59, -40, -61,
  -8, -63, 8, -63, -10, -59, 10, -59, 0, -61,
  27, -63, 43, -63, 31, -59, 53, -59, 40, -61,
  60, -63, 76, -63, 74, -59, 95, -59, 80, -61,
  95, -63, 111, -63, 117, -59, 139, -59, 120, -61,
  -118, -53, -92, -53, -152, -45, -120, -45, -118, -50,
  -66, -53, -40, -53, -84, -45, -51, -45, -59, -50,
  -13, -53, 13, -53, -16, -45, 16, -45, 0, -50,
  40, -53, 66, -53, 51, -45, 84, -45, 59, -50,
  92, -53, 118, -53, 120, -45, 152, -45, 118, -50,
  -110, -35, -67, -35, -140, -22, -83, -22, -98, -30,
  -22, -35, 22, -35, -27, -22, 27, -22, 0, -30,
  67, -35, 110, -35, 83, -22, 140, -22, 98, -30,
  -128, -4, 128, -4, -128, -66, 128, -66, 128, 0,
  -38, -4, 38, -4, -38, -66, 38, -66, 0, 0,
  -128, -4, 128, -4, -128, -66, 128, -66, 128, 0,
];

/** Our cell letters (view-model.ts) in the game's cell order; position 16 is none of our cells. */
export const CELL_LETTERS: readonly (string | null)[] = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', null, 'Q',
];
