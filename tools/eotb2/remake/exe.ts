/** Plain data read from the user's EOB2 `START.EXE`: its data segment and where a new game starts. No code is run. */
export { readDataSegment } from '../../eotb/remake/exe.ts';
import { B } from './rules.ts';

/** level, sub-level, block and facing of a new game: the immediate operands of the routine at file-image 0x1CBA6 */
export function readStart(exe: Uint8Array): { level: number; sub: number; block: number; dir: number } {
  const u16 = (o: number) => exe[o]! | (exe[o + 1]! << 8);
  const stores = (at: number, address: number) => exe[at] === 0xc7 && exe[at + 1] === 0x06 && u16(at + 2) === address;
  for (let i = u16(8) * 16; i < exe.length - 30; i++) {
    if (!stores(i, B.level) || !stores(i + 6, B.sub)) continue;
    for (let k = i + 12; k < i + 40; k++) {
      if (stores(k, B.party) && stores(k + 6, B.dir)) return { level: u16(i + 4), sub: u16(i + 10), block: u16(k + 4), dir: u16(k + 10) };
    }
  }
  throw new Error('START.EXE: start position not found');
}

/** a byte of the program's image by segment and offset, as its own far pointers name it */
export function farReader(exe: Uint8Array): (segment: number, offset: number) => number {
  const header = (exe[8]! | (exe[9]! << 8)) * 16;
  return (segment, offset) => exe[header + segment * 16 + offset] ?? 0;
}
