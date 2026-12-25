/**
 * Gateway to the Savage Frontier (Amiga): the outdoor map (data-structure 22).
 *
 * An outdoor level uses the same 1024-byte block as a dungeon: the first plane
 * is a 16x16 grid of tile numbers, the fourth says by which of its four sides a
 * square may be left. Ports of the map drawer (0x43AA6) and of what a redraw
 * leaves for the script (0x44E10), checked in oracle/overland.py.
 */
import { doorAt, squareAt, wallAt, type Facing, type ViewMap } from './view.ts';

/** one 8x8 cell: screen column and row, tile number, whether its mask is used */
export type Cell = [col: number, row: number, tile: number, masked: number];

/** tile numbers from 46 are the outdoor picture set loaded into the first bank; 256 on is the common bank */
const FIRST = 46, MARKER = 0x100;

const scroll = (at: number) => Math.min(5, Math.max(0, at - 5));

/** 0x43AA6: eleven by eleven squares around the party, which is drawn last */
export function outdoorCells(planes: Uint8Array, x: number, y: number, facing: number): Cell[] {
  const left = scroll(x), top = scroll(y);
  const out: Cell[] = [];
  for (let row = 0; row <= 10; row++) {
    for (let col = 0; col <= 10; col++) out.push([col + 2, row + 2, planes[(row + top) * 16 + col + left] + FIRST, 0]);
  }
  out.push([x - left + 2, y - top + 2, MARKER + (facing >> 1), 1]);
  return out;
}

/** 0x44E10: the words 0xC04E (wall ahead), 0x4CF6 (the side ahead) and 0xC04F (the square) */
export function lookAhead(map: ViewMap, x: number, y: number, facing: Facing, dungeon: boolean): { wall: number; side: number; square: number } {
  return { wall: wallAt(map, x, y, facing), side: doorAt(map, x, y, facing, dungeon), square: squareAt(map, x, y) };
}
