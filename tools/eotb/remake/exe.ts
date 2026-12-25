/**
 * Plain data read from the user's DOS `EOB.EXE` (an unpacked Borland MZ file): the data segment with the game's
 * own initialised tables (direction steps, default wall tables, ...). Nothing is decompressed and no code is run.
 */
export function readDataSegment(exe: Uint8Array): Uint8Array {
  const u16 = (o: number) => exe[o]! | (exe[o + 1]! << 8);
  if (u16(0) !== 0x5a4d) throw new Error('EOB.EXE: not an MZ executable');
  const last = u16(2), pages = u16(4), header = u16(8) * 16;
  const end = (pages - 1) * 512 + (last || 512);
  const image = exe.subarray(header, end);
  if (image[0] !== 0xba) throw new Error('EOB.EXE: unknown startup code (expected `mov dx, DGROUP`)');
  const dgroup = (image[1]! | (image[2]! << 8)) * 16;
  const d = new Uint8Array(0x10000);
  d.set(image.subarray(dgroup, dgroup + 0x10000));
  return d;
}

/** block and facing of a new party: the immediate operands of the game's start-up code (segment 1acd:1040) */
export function readStart(exe: Uint8Array): { block: number; dir: number } {
  const u16 = (o: number) => exe[o]! | (exe[o + 1]! << 8);
  // `mov word [party], imm16` immediately followed by `mov word [dir], imm16`
  for (let i = u16(8) * 16; i < exe.length - 12; i++) {
    if (exe[i] === 0xc7 && exe[i + 1] === 0x06 && u16(i + 2) === 0xfbca && exe[i + 6] === 0xc7 && exe[i + 7] === 0x06 && u16(i + 8) === 0xfbcc) {
      return { block: u16(i + 4), dir: u16(i + 10) };
    }
  }
  throw new Error('EOB.EXE: start position not found');
}

/** the creation screens' three tables, which the program keeps outside its data segment (`../create-draw.ts`) */
export function readCreateTables(exe: Uint8Array): { buttons: number[][]; rects: number[][]; hits: number[][] } {
  const u16 = (o: number) => exe[o]! | (exe[o + 1]! << 8);
  const header = u16(8) * 16;
  const rows = (segment: number, count: number, size: number, stride = size) => Array.from({ length: count }, (_, i) => {
    const at = header + (segment - 0x1000) * 16 + stride * i;
    return Array.from(exe.subarray(at, at + size));
  });
  return { buttons: rows(0x3084, 17, 9), rects: rows(0x3080, 16, 4), hits: rows(0x306b, 42, 5, 8) };
}

/** the camp's buttons (segment 308e, nine bytes each: words, x, y, width, height, key, flags; `../camp-draw.ts`) */
export function readCampButtons(exe: Uint8Array): number[][] {
  const header = (exe[8]! | (exe[9]! << 8)) * 16;
  return Array.from({ length: 36 }, (_, i) => Array.from(exe.subarray(header + 0x208e0 + 9 * i, header + 0x208e0 + 9 * i + 9)));
}
