/**
 * Zombi (Amiga): the whole of the game's move(dir) routine (hunk 0 + $6254) for a character on
 * foot, as a port checked against it under Unicorn (oracle/move.py, __tests__/move.test.ts).
 *
 * Positions are 1-based, as the game keeps them: floor 1..6, row 1..7, col 1..8.
 * `dir`: 0 right, 1 left, 2 bottom arrow, 3 top arrow. Exit bytes of a location record:
 * 0 row+1, 1 col+1, 2 row-1, 3 col-1, 4 floor-1, 5 floor+1.
 */

/** item numbers (object-slot values) the movement rules look at in the character's hand */
export const PASS_ITEM = 0x29; // left behind to get through an 0xFA exit
export const UNLOCK_ITEM = 0x31; // opens the 0x1E exit of location 59

export interface MoveWorld {
  /** 336 B: 6 floors x 7 rows x 8 columns of location ids */
  plan: Uint8Array;
  /** 90 x 50-B location records */
  records: Uint8Array;
}
export interface Walker { location: number; floor: number; row: number; col: number; held: number }

export type MoveEvent =
  | { type: 'enter'; location: number }
  | { type: 'blocked' }
  /** cause 5: walked out into the horde (0xFE); cause 0: went through 0xFA without the item */
  | { type: 'die'; cause: number }
  | { type: 'board' }
  | { type: 'dropped' }
  /** a byte of a location record changed: `offset` in the game's 65-byte memory record */
  | { type: 'write'; location: number; offset: number; value: number };

export interface MoveResult { floor: number; row: number; col: number; events: MoveEvent[] }

const exitByte = (w: MoveWorld, loc: number, i: number) => w.records[(loc - 1) * 50 + i]!;
const planAt = (w: MoveWorld, floor: number, row: number, col: number) =>
  floor >= 1 && floor <= 6 && row >= 1 && row <= 7 && col >= 1 && col <= 8
    ? w.plan[((floor - 1) * 7 + (row - 1)) * 8 + col - 1]!
    : 0;
/** values the dispatcher at +$6470 knows */
const handled = (v: number) => v === 0x00 || v === 0x14 || v === 0xfa || v === 0xfe;

/** the first free square of a location's 4 x 10 item grid, searched from the last one back */
function lastFreeSlot(w: MoveWorld, loc: number): number | null {
  for (let row = 4; row >= 1; row--) {
    for (let col = 10; col >= 1; col--) {
      if (w.records[(loc - 1) * 50 + 10 + (row - 1) * 10 + col - 1] === 0) return 11 * row + 10 + col;
    }
  }
  return null;
}

export function move(w: MoveWorld, at: Walker, dir: 0 | 1 | 2 | 3): MoveResult {
  let { floor, row, col } = at;
  const loc = at.location;
  const events: MoveEvent[] = [];
  const stay = (): MoveResult => ({ floor: at.floor, row: at.row, col: at.col, events });
  let dFloor = 0, dRow = 0, dCol = 0, value: number;

  // byte 9, the picture override, marks the three vehicle squares of the car park
  const vehicleSquare = w.records[(loc - 1) * 50 + 9] !== 0;
  if (dir === 0) { dCol = 1; value = exitByte(w, loc, 1); }
  else if (dir === 1) { dCol = -1; value = exitByte(w, loc, 3); }
  else if (dir === 2) {
    dRow = 1; value = exitByte(w, loc, 0);
    // one named case: from location 63 on memory floor 5 the test reads location 59's exit
    if (loc === 63 && floor === 5) {
      value = exitByte(w, 59, 2);
      if (value === 0x1e && at.held === UNLOCK_ITEM) {
        events.push({ type: 'write', location: 59, offset: 2, value: 0 });
        value = 0;
      }
    }
    if (value !== 0 && !handled(value)) { dRow = 0; dFloor = -1; value = exitByte(w, loc, 4); }
  } else {
    dRow = -1;
    // the top arrow on the roof helipad (62) and on a vehicle square boards the vehicle there
    if (vehicleSquare || loc === 62) { events.push({ type: 'board' }, { type: 'blocked' }); return stay(); }
    value = exitByte(w, loc, 2);
    if (value !== 0 && !handled(value)) { dRow = 0; dFloor = 1; value = exitByte(w, loc, 5); }
  }

  if (value === 0x00 || value === 0x14) {
    floor += dFloor; row += dRow; col += dCol;
  } else if (value === 0xfe) {
    events.push({ type: 'die', cause: 5 });
    return stay();
  } else if (value === 0xfa) {
    if (at.held !== PASS_ITEM) { events.push({ type: 'die', cause: 0 }); return stay(); }
    const slot = lastFreeSlot(w, loc);
    if (slot === null) { events.push({ type: 'blocked' }); return stay(); }
    events.push({ type: 'dropped' }, { type: 'write', location: loc, offset: slot, value: PASS_ITEM });
    floor = 2; row += dRow; col += dCol;
  } else {
    events.push({ type: 'blocked' });
    return stay();
  }
  events.push({ type: 'enter', location: planAt(w, floor, row, col) });
  return { floor, row, col, events };
}
