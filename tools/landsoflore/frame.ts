/**
 * The play screen around the view: the buttons of the movement pad from the program's own records (`2568:0000`,
 * 22 bytes each) and the screen's button list (`25eb:0000`, ended by -1), and the compass needle's table
 * (`24dc:0104`). All read from the user's `MAIN.EXE`. The picture itself is `PLAYFLD.CPS`; the dial and needle are
 * shapes of `GAMESHP.SHP`.
 */
export type PadMove = 'forward' | 'back' | 'left' | 'right' | 'turnLeft' | 'turnRight';
export interface PadButton { id: number; x: number; y: number; w: number; h: number; move: PadMove }

/** the pad's callbacks, unit `09aa` */
const MOVES: Record<number, PadMove> = { 0x197: 'forward', 0x1e4: 'back', 0x219: 'left', 0x26a: 'right', 0x2bb: 'turnLeft', 0x33f: 'turnRight' };
const HEADER = 0x3800, LOAD = 0x1000;

export function padButtons(exe: Uint8Array): PadButton[] {
  const u16 = (seg: number, ofs: number) => { const at = HEADER + seg * 16 + ofs; return exe[at]! | (exe[at + 1]! << 8); };
  const out: PadButton[] = [];
  for (let n = 0; n < 200; n++) {
    const id = u16(0x25eb, 2 * n);
    if (id === 0xffff) return out;
    const r = (w: number) => u16(0x2568, id * 22 + 2 * w);
    // words: flags, two keys, callback offset and segment, x, y, width, height, ...
    const move = MOVES[r(3)];
    // the callback's segment is relocated by the loader; in the file it is relative to the load module
    if ((r(4) === 0x09aa || r(4) === 0x09aa + LOAD) && move) out.push({ id, x: r(5), y: r(6), w: r(7), h: r(8), move });
  }
  throw new Error('padButtons: the button list does not end');
}

/** the camp's button: the record whose callback is the camp (`2d7a:0020`) */
export function campButton(exe: Uint8Array): { x: number; y: number; w: number; h: number } {
  const u16 = (seg: number, ofs: number) => { const at = HEADER + seg * 16 + ofs; return exe[at]! | (exe[at + 1]! << 8); };
  for (let n = 0; n < 200; n++) {
    const id = u16(0x25eb, 2 * n);
    if (id === 0xffff) break;
    const r = (w: number) => u16(0x2568, id * 22 + 2 * w);
    if (r(3) === 0x20 && (r(4) === 0x2d7a || r(4) === 0x2d7a + LOAD)) return { x: r(5), y: r(6), w: r(7), h: r(8) };
  }
  throw new Error('campButton: the button list has none');
}

/** the inventory row's areas: records 50..58 its nine places, 60 and 61 the arrows (code) */
export interface RowButton { x: number; y: number; w: number; h: number; place: number | null; step: number }

export function rowButtons(exe: Uint8Array): RowButton[] {
  const record = (id: number, i: number) => {
    const at = HEADER + 0x2568 * 16 + 22 * id + 2 * i;
    return exe[at]! | (exe[at + 1]! << 8);
  };
  return [50, 51, 52, 53, 54, 55, 56, 57, 58, 60, 61].map(id => ({
    x: record(id, 5), y: record(id, 6), w: record(id, 7), h: record(id, 8),
    place: id < 60 ? id - 50 : null, step: id === 60 ? -1 : id === 61 ? 1 : 0,
  }));
}
/** the view's own areas (records 45..49, from the view's left edge): four quarters to put a thing down, the whole of
 *  it to take one up (code) */
export function floorButtons(exe: Uint8Array): { quarters: PadArea[]; view: PadArea } {
  const area = (id: number): PadArea => {
    const u = (i: number) => { const at = HEADER + 0x2568 * 16 + 22 * id + 2 * i; return exe[at]! | (exe[at + 1]! << 8); };
    return { x: 112 + u(5), y: u(6), w: u(7), h: u(8) };
  };
  return { quarters: [45, 46, 47, 48].map(area), view: area(49) };
}
/** records 86 and 87, the upper view: the thing in hand is thrown (`0ca0:01cf`); their places are on the screen as they stand */
export function throwAreas(exe: Uint8Array): PadArea[] {
  return [86, 87].map(id => {
    const u = (i: number) => { const at = HEADER + 0x2568 * 16 + 22 * id + 2 * i; return exe[at]! | (exe[at + 1]! << 8); };
    return { x: u(5), y: u(6), w: u(7), h: u(8) };
  });
}
export interface PadArea { x: number; y: number; w: number; h: number }
export const inArea = (b: PadArea, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

export const rowAt = (row: RowButton[], x: number, y: number) => row.find(b => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);

export const padAt = (pad: PadButton[], x: number, y: number) => pad.find(b => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);

export function needleTable(exe: Uint8Array): (i: number) => { shape: number; dx: number; dy: number; flags: number } {
  const u16 = (ofs: number) => { const at = HEADER + 0x24dc * 16 + ofs; return exe[at]! | (exe[at + 1]! << 8); };
  return i => ({ shape: u16(0x104 + 8 * i), dx: u16(0x106 + 8 * i), dy: u16(0x108 + 8 * i), flags: u16(0x10a + 8 * i) });
}
