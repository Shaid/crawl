/** The `.SHP` shape container (layout: docs/landsoflore/dosvga/data-structure.md), for the export. */
import { decompressLCW } from '../../eotb/lcw.ts';
import type { BlitShape } from '../blit.ts';
import { decodeKyraBitmap } from '../kyra-bitmap.ts';

/** a picture as the program's drawer reads it (`../blit.ts`): its colour table, if it has one, and the pixel stream */
export type Shape = BlitShape;

export function decodeShp(file: Uint8Array): Shape[] {
  // most are packed like a picture (compression 0 or 4 at byte 2); the others are the plain container itself
  const kind = file[2]! | (file[3]! << 8);
  const p = kind === 0 || kind === 4 ? decodeKyraBitmap(file) : file;
  const u16 = (o: number) => p[o]! | (p[o + 1]! << 8);
  return Array.from({ length: u16(0) }, (_, i) => {
    const at = 2 + ((u16(2 + 4 * i) | (u16(4 + 4 * i) << 16)) >>> 0);
    const flags = u16(at), height = p[at + 2]!, width = u16(at + 3), size = u16(at + 6), unpacked = u16(at + 8);
    let pos = at + 10, length = 16;
    if (flags & 4) length = p[pos++]!;
    const table = flags & 1 ? p.subarray(pos, (pos += length)) : null;
    const body = p.subarray(pos, at + size);
    const data = flags & 2 ? body : decompressLCW(body, unpacked);
    return { width, height, table: table && table.slice(), data: data.slice() };
  });
}
