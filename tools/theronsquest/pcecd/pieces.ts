/**
 * The dungeon view's graphics pieces: a piece is a box in the 224 x 136 window
 * plus a grid of 8 x 8 cells, `width` cells a row. A cell is up to five one-bit
 * planes (a keep-the-background mask and four colour planes), stored in the
 * piece itself or as references to shared chunks. Browser-safe.
 */

const BANK = 0x2000;
const BANK_1 = 0x2000;
/** Graphics banks: the shared cell dictionary and the first of four chunk banks. */
const DICTIONARY_BANK = 0x0c;
const CHUNK_BANK = 0x0a;
/**
 * Where the piece drawer (bank 1, at $C000) holds the dictionary's address: the
 * two operands of its additions. It differs from dungeon to dungeon.
 */
const DICTIONARY_LOW = BANK_1 + 0x638;
const DICTIONARY_HIGH = BANK_1 + 0x63d;

export interface Cell {
  /** 64 colour numbers, row by row. */
  color: Uint8Array;
  /** One byte a row; a set bit keeps the background. Null: the cell is opaque. */
  mask: Uint8Array | null;
}

export interface Piece {
  /** Cells in one row. */
  width: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Cell `n` (row by row), or null for an empty cell. */
  cell(n: number): Cell | null;
}

/**
 * Read the piece at `address` (as the program maps it, $6000 up) of `bank`
 * from one dungeon's program block.
 */
export function readPiece(block: Uint8Array, bank: number, address: number): Piece {
  const start = bank * BANK + address - 0x6000;
  const byte = (at: number): number => {
    // Past the program's block the machine holds other memory; read as zero.
    return block[at] ?? 0;
  };
  const planes = byte(start + 5);
  const dictionary = DICTIONARY_BANK * BANK + byte(DICTIONARY_LOW) + (byte(DICTIONARY_HIGH) << 8) - 0x6000;
  const offsets: number[] = [];
  const cells = new Map<number, Cell | null>();
  let next = start + 6;

  /** Skip or decode one cell at `at`; returns the bytes it takes. */
  const read = (at: number, decode: boolean): { length: number; cell: Cell | null } => {
    let code = byte(at);
    if (code === 0) return { length: 1, cell: null };
    let from = at + 1;
    let shared = false;
    if (code & 0x20) {
      shared = true;
      const entry = dictionary + ((code & 0x1f) << 8) + byte(from);
      code = byte(entry);
      from = entry + 1;
    }
    let flags = code;
    const chunk = (): Uint8Array => {
      const inline = flags & 1;
      flags >>= 1;
      if (inline) {
        const out = block.subarray(from, from + 8);
        from += 8;
        return out;
      }
      const lo = byte(from);
      const hi = byte(from + 1);
      from += 2;
      const off = (CHUNK_BANK + (hi & 3)) * BANK + (lo << 8) + (hi & 0xfc);
      return block.subarray(off, off + 8);
    };
    const maskPlane = planes & 0x10 && !(code & 0x40) ? chunk() : null;
    const data: (Uint8Array | null)[] = [0, 1, 2, 3].map((p) => (planes & (1 << p) ? chunk() : null));
    const length = shared ? 2 : from - at;
    if (!decode) return { length, cell: null };
    const color = new Uint8Array(64);
    data.forEach((d, p) => {
      if (!d) return;
      for (let i = 0; i < 64; i++) color[i] = color[i]! | (((d[i >> 3]! >> (7 - (i & 7))) & 1) << p);
    });
    return { length, cell: { color, mask: maskPlane ? maskPlane.slice() : null } };
  };

  return {
    width: byte(start),
    x0: byte(start + 1),
    x1: byte(start + 2),
    y0: byte(start + 3),
    y1: byte(start + 4),
    cell(n: number): Cell | null {
      // A piece with no planes is only a box (the field drawer uses one).
      if (planes === 0) return { color: new Uint8Array(64), mask: null };
      const known = cells.get(n);
      if (known !== undefined) return known;
      while (offsets.length < n) {
        offsets.push(next);
        next += read(next, false).length;
      }
      const at = n < offsets.length ? offsets[n]! : next;
      const cell = read(at, true).cell;
      cells.set(n, cell);
      return cell;
    },
  };
}

/** A piece of the scaled drawer at the same kind of address. */
export function readSprite(block: Uint8Array, bank: number, address: number) {
  const start = bank * BANK + address - 0x6000;
  const width = block[start]!;
  return {
    width,
    x0: block[start + 1]!,
    x1: block[start + 2]!,
    y0: block[start + 3]!,
    y1: block[start + 4]!,
    pixel(x: number, y: number): number {
      const v = block[start + 5 + y * width + (x >> 1)] ?? 0;
      return x & 1 ? v & 15 : v >> 4;
    },
  };
}
