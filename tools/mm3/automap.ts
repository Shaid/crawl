/**
 * The map of the panel's Map button (`R+0x10158`), the mark a square gets when the party stands on it and the little map
 * of the Wizard Eye spell (both `R+0xC934`), as the program's draw lists. Marks lie in the maze records (32 bytes at
 * `+0x320`) and go with them when a map is kept. Compared with the program on made-up maps and tables
 * (rules_oracle/rules42.py, __tests__/panel-buttons.test.ts).
 *
 * Not ported: past 1,999 words of list the program puts up a message of its makers' and then writes on beyond the
 * list's 4,000 bytes, into whatever lies there. Here the list simply grows; `mapWords` tells how long it is.
 */
import { cformat } from './cformat.ts';
import type { ItemWords } from './item-windows.ts';
import { g, type Mem } from './rules-mem.ts';
import type { ServiceWindow } from './service-windows.ts';
import { BLOCK, locate, MAZE, W } from './walk.ts';

/** one picture of the list: place and frame of the map's tile sheet */
export interface Tile { x: number; y: number; frame: number }
/** the list's place in memory; our handle for it too */
export const MAP_LIST = 0x21fe;
/** the skills that mark squares and that name a direction */
export const CARTOGRAPHER = 4, DIRECTION_SENSE = 6;

const s8 = (v: number) => (v << 24) >> 24;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const outdoors = (m: Mem) => u8(m, W.outdoors) !== 0;

/** `OV4+0x2CA`: the wall word of a square, without the outdoor maps' exceptions of `wallAt` */
function square(m: Mem, x: number, y: number): number {
  const c = locate(m, x, y);
  return c ? m.r16(g(MAZE + c.b * BLOCK + ((c.y & 15) << 5) + ((c.x & 15) << 1))) : outdoors(m) ? 0 : 0x1111;
}
const SOLID = 0x1111;
const nothing = (w: number) => (w & 0x7777) === SOLID;

function markOf(m: Mem, x: number, y: number): { at: number; bit: number } | null {
  const c = locate(m, x, y);
  if (!c) return null;
  const n = ((c.y & 15) << 4) + (c.x & 15);
  return { at: g(MAZE + c.b * BLOCK + 0x320 + (n >> 3)), bit: 0x80 >> (n & 7) };
}
/** `OV4+0x1F0` */
export function seen(m: Mem, x: number, y: number): boolean {
  const k = markOf(m, x, y);
  return k !== null && (m.r8(k.at) & k.bit) !== 0;
}
/** `OV4+0x110`, which `R+0xC934` calls for the party's own square when somebody can draw maps */
export function markSquare(m: Mem): void {
  const k = markOf(m, u8(m, W.x), u8(m, W.y));
  if (k) m.w8(k.at, m.r8(k.at) | k.bit);
}

/** which loaded block a square beside the party's lies in, as the map reckons it */
function blockOf(m: Mem, x: number, y: number): number {
  let b = s8(u8(m, W.block));
  if (x > 15) b += 1; else if (x < 0) b -= 1;
  if (y > 15) b += 2; else if (y < 0) b -= 2;
  return b;
}
/** a terrain's tile: the map's own table, 1-based */
const terrain = (m: Mem, b: number, n: number) => (n ? m.r8(g(MAZE + 0x2ff + b * BLOCK + n)) : 0);

/** the frame of a side by its kind (`R+0x1086C`): the upper edge of a square; the left edge is one more */
const SIDE = [-1, 2, 6, 2, 12, 10, 8, 4] as const;

/** `OV4+0x9524`: how far the map is moved so that it stays with the party at an edge without a neighbour */
function shift(m: Mem): { x: number; y: number } {
  const base = MAZE + s8(u8(m, W.block)) * BLOCK, x = u8(m, W.x), y = u8(m, W.y);
  const edge = (n: number) => s8(m.r8(g(-0x3a6a) + n) - 16);
  return {
    x: !u8(m, base + 0x30b) && x < 8 ? edge(x) : !u8(m, base + 0x309) && x > 7 ? edge(x & 15) : -8,
    y: !u8(m, base + 0x30a) && y < 8 ? s8(16 - y) : !u8(m, base + 0x308) && y > 7 ? (16 - y) & 15 : 8,
  };
}

/** the sides of a square: the upper edge from the top nibble, the left edge from the lowest */
function sides(out: Tile[], x: number, y: number, word: number, lastColumn: boolean, lastRow: boolean) {
  const top = SIDE[(word >> 12) & 7]!, left = SIDE[word & 7]!;
  return {
    top: () => { if (top >= 0) out.push({ x, y, frame: lastColumn ? (top >> 1) + 0x11 : top }); },
    left: () => { if (left >= 0) out.push({ x, y, frame: lastRow ? ((left + 1) >> 1) + 0x17 : left + 1 }); },
  };
}

/** the big map: 16 by 16 squares, those the party has stood on */
export function mapTiles(m: Mem, skill: (k: number) => boolean): Tile[] {
  const out: Tile[] = [], from = shift(m), px = u8(m, W.x), py = u8(m, W.y), facing = u8(m, W.facing);
  const each = (fn: (col: number, row: number, x: number, y: number) => void) => {
    for (let row = 0; row < 16; row++) for (let col = 0; col < 16; col++) fn(col, row, px + from.x + 1 + col, py + from.y - 1 - row);
  };
  const place = (col: number, row: number) => ({ x: col * 10, y: row * 8 + 10 });
  const known = new Set<number>();
  // a square's place on the picture for the party's arrow
  const arrow = (dx: number, dy: number, first: number) => out.push({
    x: from.x !== -8 ? px * 10 + dx : 0x46, y: from.y !== 8 ? u8(m, -0x3a6a + py) * 8 + 10 + dy : 0x42,
    frame: skill(DIRECTION_SENSE) ? facing + first : 0x1e,
  });
  if (outdoors(m)) {
    each((col, row, x, y) => {
      if (!seen(m, x, y)) return;
      known.add(row * 16 + col);
      out.push({ ...place(col, row), frame: terrain(m, blockOf(m, x, y), (square(m, x, y) >> 4) & 7) });
    });
    const over = (frame: (x: number, y: number) => number | null) => each((col, row, x, y) => {
      const f = known.has(row * 16 + col) ? frame(x, y) : null;
      if (f !== null) out.push({ ...place(col, row), frame: f });
    });
    over((x, y) => { const n = square(m, x, y) & 7; return n ? terrain(m, blockOf(m, x, y), n) : null; });
    over((x, y) => { const n = (square(m, x, y) >> 8) & 7; return n ? n + 0x16 : null; });
    arrow(0, 0, 0x13);
    return out;
  }
  each((col, row, x, y) => {
    if (!seen(m, x, y)) return;
    known.add(row * 16 + col);
    if (!nothing(square(m, x, y))) out.push({ ...place(col, row), frame: 0 });
  });
  each((col, row, x, y) => {
    const word = square(m, x, y);
    if (!known.has(row * 16 + col) || nothing(word)) return;
    const at = place(col, row), edge = sides(out, at.x, at.y, word, col === 15, row === 15);
    edge.top(); edge.left();
  });
  each((col, row, x, y) => { if (!known.has(row * 16 + col) || nothing(square(m, x, y))) out.push({ ...place(col, row), frame: 1 }); });
  arrow(2, 2, 0x0e);
  return out;
}
/** the list's length in the program's words, its end mark left out */
export const mapWords = (tiles: readonly Tile[]) => 3 + 4 * tiles.length;

/** the little map of the Wizard Eye: seven by seven squares around the party, seen or not */
export function eyeTiles(m: Mem): Tile[] {
  const out: Tile[] = [], px = u8(m, W.x), py = u8(m, W.y), facing = u8(m, W.facing);
  const column = (i: number) => m.r16(g(-0x3a86) + 2 * i), line = (i: number) => m.r16(g(-0x3a78) + 2 * i);
  const each = (fn: (x: number, y: number, at: { x: number; y: number }, col: number, row: number) => void) => {
    for (let row = 0; row < 7; row++) for (let col = 0; col < 7; col++) fn(px + col - 3, py + 3 - row, { x: column(col), y: line(row) }, col, row);
  };
  if (outdoors(m)) {
    each((x, y, at) => {
      const word = square(m, x, y), b = blockOf(m, x, y);
      out.push({ ...at, frame: terrain(m, b, (word >> 4) & 7) });
      if (word & 7) out.push({ ...at, frame: terrain(m, b, word & 7) });
      if ((word >> 8) & 7) out.push({ ...at, frame: ((word >> 8) & 7) + 0x16 });
    });
    out.push({ x: 0x1e, y: 0x18, frame: facing + 0x13 });
    return out;
  }
  each((x, y, at) => { if (!nothing(square(m, x, y))) out.push({ ...at, frame: 0 }); });
  each((x, y, at, col, row) => {
    const word = square(m, x, y);
    if (nothing(word)) return;
    const edge = sides(out, at.x, at.y, word, col === 6, row === 6);
    edge.top(); edge.left();
  });
  each((x, y, at) => { if (nothing(square(m, x, y))) out.push({ ...at, frame: 1 }); });
  out.push({ x: 0x20, y: 0x1a, frame: facing + 0x0e });
  return out;
}
/** whether the spell is in force */
export const eyeOpen = (m: Mem) => u8(m, -0x165e) !== 0;

/** the little map's window, in the place of the fight's panel */
export function eyeWindow(m: Mem, w: ItemWords): ServiceWindow {
  const out = outdoors(m);
  return { open: [0xe7, 1, 0x56, 0x48, 1, 0x96, ...(out ? [4, 0x18] : [0xfffe, 1])], texts: [cformat(out ? w.string(4, 0x102b0) : w.string(0, 0xce56), [w.list(MAP_LIST)])] };
}

/** the big map's window: the map's name, the picture, where the party stands and which way it looks */
export function mapWindow(m: Mem, w: ItemWords, skill: (k: number) => boolean): ServiceWindow {
  const map = u8(m, W.map);
  return {
    open: [0x48, 0x14, 0xb0, 0xa3, 1, 0x96, 0xffff, 1],
    texts: [cformat(w.string(0, 0x10c54), [
      w.name(-0x4946 + 4 * (map > 0x68 ? map - 0x29 : map - 1)), w.list(MAP_LIST), u8(m, W.x), u8(m, W.y),
      skill(DIRECTION_SENSE) ? w.name(-0x47e2 + 4 * u8(m, W.facing)) : w.string(0, 0x10c81),
    ])],
  };
}
