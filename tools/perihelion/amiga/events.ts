/**
 * Perihelion (Amiga): record shapes of the per-dungeon event lists (the dungeon table $C4B8C copied
 * to the live struct at $C4C86) and of the fixed-fight list $F4112. Only positions, ranges, ids and
 * handler / message ADDRESSES are read; no message text. Field meanings are read off the routine
 * named for each list; the record sizes close every list exactly (see the tests).
 * Spec: docs/perihelion/amiga/data-structure.md "Event lists".
 *
 * Every list ends at a negative word, except list 10, which ends at a zero word. List numbers are the columns of $C4B8C.
 */
import { MainProgram, DUNGEON_TABLE } from './exe.ts';

export interface ListShape {
  list: number;
  /** address of the live pointer in the struct */
  live: number;
  /** routine that reads it */
  reader: number;
  size: number;
  name: string;
  /** 'name:w' = word field, 'name:l' = long (an address) */
  fields: string[];
}

export const LIST_SHAPES: ListShape[] = [
  { list: 1, live: 0xc4c8c, reader: 0xbe7cc, size: 14, name: 'people',
    fields: ['x:w', 'y:w', 'person:w', 'from:w', 'to:w', 'raise:w', 'extra:w'] },
  { list: 2, live: 0xc4c90, reader: 0xc1654, size: 12, name: 'movingPeople',
    fields: ['progress:w', 'count:w', 'place1:l', 'place2:l'] },
  { list: 3, live: 0xc4c94, reader: 0xc2904, size: 10, name: 'music',
    fields: ['from:w', 'to:w', 'x:w', 'y:w', 'track:w'] },
  { list: 4, live: 0xc4c98, reader: 0xbd374, size: 12, name: 'locks',
    fields: ['x:w', 'y:w', 'type:w', 'from:w', 'to:w', 'raise:w'] },
  { list: 5, live: 0xc4c9c, reader: 0xbeaf4, size: 6, name: 'wordSpots', fields: ['x:w', 'y:w', 'mask:w'] },
  { list: 6, live: 0xc4ca0, reader: 0xbdd0e, size: 22, name: 'teleports',
    fields: ['x:w', 'y:w', 'toX:w', 'toY:w', 'facing:w', 'kind:w', 'from:w', 'to:w', 'raise:w', 'message:l'] },
  { list: 7, live: 0xc4ca4, reader: 0xc0ac6, size: 14, name: 'stepTriggers',
    fields: ['x:w', 'y:w', 'from:w', 'to:w', 'raise:w', 'handler:l'] },
  { list: 8, live: 0xc4ca8, reader: 0xbee8c, size: 12, name: 'useAtSquare',
    fields: ['x:w', 'y:w', 'facings:w', 'item:w', 'handler:l'] },
  { list: 9, live: 0xc4cac, reader: 0xbeee6, size: 8, name: 'useOnPerson', fields: ['item:w', 'person:w', 'handler:l'] },
  { list: 10, live: 0xc4cb0, reader: 0xbccea, size: 16, name: 'looks',
    fields: ['x:w', 'y:w', 'facings:w', 'kind:w', 'from:w', 'to:w', 'message:l'] },
];

/** fixed fights, $C25F4: x, y, dungeon, from, to */
export const FIGHT_LIST = 0xf4112;
export const FIGHT_SIZE = 10;

export const listPointer = (p: MainProgram, list: number, dungeon: number) =>
  p.u32(DUNGEON_TABLE + 10 + 20 * list + 4 * (dungeon - 1));

/** list 10's reader ($BCD76) stops at a zero word; all the others at a negative one */
export const endsAt = (list: number) => (w: number) => (list === 10 ? w === 0 : w >= 0x8000);

export function walkList(
  p: MainProgram, addr: number, size: number, isEnd: (w: number) => boolean = (w) => w >= 0x8000, limit = 400,
): { records: number[]; end: number } {
  const records: number[] = [];
  let a = addr;
  while (!isEnd(p.u16(a))) {
    records.push(a);
    a += size;
    if (records.length > limit) throw new Error(`list at $${addr.toString(16)}: no terminator`);
  }
  return { records, end: a };
}

export function readRecord(p: MainProgram, shape: ListShape, a: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of shape.fields) {
    const [name, t] = f.split(':') as [string, string];
    out[name] = t === 'l' ? p.u32(a) : p.u16(a);
    a += t === 'l' ? 4 : 2;
  }
  return out;
}
