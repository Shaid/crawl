/**
 * What kind of object a thing is, as the program tells it: the number that
 * alcove, keyhole, storage and floor sensors compare with. The tables are read
 * from the user's program block, at the addresses its code names. Browser safe.
 */
import type { Thing } from './dungeon.ts';

const BANK = 0x2000;

/** The picture and table number of a thing that can be carried, or null. */
export function graphicOf(t: Thing): number | null {
  const byte = (n: number): number => (t.words[(n - 2) >> 1]! >> (8 * (n & 1))) & 0xff;
  switch (t.type) {
    case 5:
      return (byte(2) & 0x7f) + 0x17;
    case 6:
      return (byte(2) & 0x7f) + 0x45;
    case 7:
      return 0;
    case 8:
      return (byte(3) & 0x7f) + 2;
    case 9:
      return ((byte(4) >> 1) & 3) + 1;
    case 10:
      return (byte(2) & 0x7f) + 0x7f;
    default:
      return null;
  }
}

/** The object type of a thing in one dungeon (its program block), or -1. */
export function objectTypes(block: Uint8Array): (t: Thing) => number {
  // The fixed bank is at $4000; the table's address and banks are its operands.
  const fixed = (address: number): number => block[address - 0x4000]!;
  const data = (bank: number, address: number): number => block[bank * BANK - 0x6000 + address]!;
  return (t) => {
    const graphic = graphicOf(t);
    if (graphic === null) return -1;
    const index = data(fixed(0x5438), (fixed(0x543d) | (fixed(0x543e) << 8)) + graphic);
    return data(fixed(0x550e), (fixed(0x5454) | (fixed(0x545b) << 8)) + index * 5);
  };
}
