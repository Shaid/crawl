/**
 * Zombi (Amiga): the objects lying in a location and where they are drawn over its picture.
 * Ports of the room redraw (hunk 0 + $36F4) and the value -> frame map ($2918), checked against
 * them under Unicorn (oracle/items.py, __tests__/items.test.ts). `i-objets` closes against the
 * sprite sizes. Spec: docs/zombi/amiga/data-structure.md "Objects".
 */

export const SLOT_ROWS = 4;
export const SLOT_COLS = 10;
/** the value that is drawn once per square it fills (every other value once per location) */
export const PER_SQUARE_VALUE = 0x30;

/** $2918: slot value -> frame number, 1-based (objet.seq frame = result - 1) */
export function objectFrame(value: number): number {
  let n = value & 0xff;
  if (n >= 100) n -= 100;
  if (n >= 1 && n <= 3) return 1;
  if (n >= 4 && n <= 13) return n - 2;
  if (n >= 14 && n <= 16) return 12;
  if (n >= 17 && n <= 28) return n - 4;
  if (n >= 29 && n <= 32) return 25;
  if (n >= 33 && n <= 57) return n - 7;
  return (n - 9) & 0xff;
}

/** one blit of the redraw: the slot value and the point in the game's 176x80 view buffer */
export type ItemDraw = [value: number, x: number, y: number];

/** `slots` = the 40 bytes (10..49) of an i-lieux record */
export function roomDraws(slots: ArrayLike<number>): ItemDraw[] {
  const out: ItemDraw[] = [];
  const seen = new Set<number>();
  for (let row = 0; row < SLOT_ROWS; row++) {
    for (let col = 0; col < SLOT_COLS; col++) {
      let v = slots[row * SLOT_COLS + col]!;
      if (v >= 0x7a && v < 0x7f) v -= 100;
      if (v === 0 || v === 0xff) continue;
      if (v !== PER_SQUARE_VALUE) {
        if (seen.has(v)) continue;
        seen.add(v);
      }
      out.push([v, 8 + col * 16, 16 + row * 16]);
    }
  }
  return out;
}

/** The location picture sits at this point of the view buffer (and of the screen: (8, 48)). */
export const VIEW_PICTURE_X = 8;

/** the x / y / width / height of a .SEQ frame header */
export interface FrameBox { x: number; y: number; width: number; height: number }

/** $2AD6: the blits of the redraw, [objet.seq frame, x, y, width, height] in view-buffer pixels */
export function roomBlits(slots: ArrayLike<number>, frames: ArrayLike<FrameBox>): Array<[number, number, number, number, number]> {
  return roomDraws(slots).map(([value, x, y]) => {
    const n = objectFrame(value) - 1;
    const f = frames[n]!;
    return [n, x + f.x, y + f.y, f.width, f.height];
  });
}

export interface ObjectSize { cols: number; rows: number; /** words into the packed bitmap buffer */ offset: number }

/** `i-objets`: 66 x { cells wide, cells high, u16 LE offset }, record i = objet.seq frame i */
export function parseObjects(b: Uint8Array): ObjectSize[] {
  if (b.length !== 66 * 4) throw new Error(`i-objets: ${b.length} B`);
  return Array.from({ length: 66 }, (_, i) => ({ cols: b[4 * i]!, rows: b[4 * i + 1]!, offset: b[4 * i + 2]! | (b[4 * i + 3]! << 8) }));
}
