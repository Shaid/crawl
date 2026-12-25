/**
 * Abandoned Places 2 (Amiga): the game's character sheet, which covers the 192 x 135 view (`main`
 * 0x279A): a tiled ground, the figure, the eight worn places (0x2036) and the text of 0x2A7E with the
 * game's font, labels from the message table and values from the record with the game's colour rule
 * (0x2C38). Checked pixel for pixel against that routine (`__tests__/screen.test.ts`).
 */
import { drawText, half, INK, paint, type ScreenArt } from './screen.ts';
import { GEAR, GEAR_PLACES } from './items.ts';
import type { Messages } from './messages.ts';

export const SHEET_W = 192, SHEET_H = 135;
const FIGURE: [number, number] = [128, 18], CLOSE: [number, number] = [180, 123];
/** the eight worn places (main 0x1512C, entries 39..46) */
export const WORN: [number, number][] = [[112, 16], [112, 36], [112, 56], [112, 76], [174, 16], [174, 36], [174, 56], [174, 76]];
/** icon of an empty worn place (main 0x23AC) */
const EMPTY_ICON = 0x13;
const ABOVE = 0x17, BELOW = 0x13, NONE = 0x15;
const HUNK = 0x20;

const rd = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const rl = (b: Uint8Array, o: number): number => rd(b, o) * 0x10000 + rd(b, o + 2);

export interface SheetItem {
  /** icon number of the thing worn in a place, or null */
  icon: number | null;
}

/** The name as 0x2D9E writes it: at most eight characters, capitals after a space, stop or dash. */
export function sheetName(record: Uint8Array): string {
  let s = '';
  for (let i = 0; i < 8 && record[2 + i]; i++) s += String.fromCharCode(record[2 + i]!);
  let first = true, out = '';
  for (const c of s) {
    out += first ? c.toUpperCase() : c.toLowerCase();
    first = c === ' ' || c === '.' || c === '-';
  }
  return out.replace(/ +$/, '');
}

/** colours: equal, above the compared value, below it, nothing (the game's own entries at 0x14D56..0x14E1C) */
type Colours = [number, number, number, number];
interface Value { long?: boolean; at: number; against: number; colours: Colours; add?: number }
const constant = (n: number): number => -1 - n;
const PLAIN: Colours = [INK, INK, INK, INK], RATED: Colours = [INK, ABOVE, BELOW, NONE], NEED: Colours = [INK, INK, NONE, NONE];
const TOP: Value[] = [{ at: 0x130, against: 0x280, colours: RATED, add: 1 }, { at: 0x27e, against: constant(4), colours: NEED }, { long: true, at: 0x276, against: 0x276, colours: PLAIN }, { long: true, at: 0x27a, against: 0x27a, colours: PLAIN }];
const POOLS: Value[] = [[0x11e, 0x108], [0x122, 0x10c], [0x124, 0x10e], [0x126, 0x110]].map(([at, against]) => ({ at: at!, against: against!, colours: RATED }));
const MAXIMA: Value[] = [[0x108, 0x282], [0x10c, 0x284], [0x10e, 0x286], [0x110, 0x288]].map(([at, against]) => ({ at: at!, against: against!, colours: RATED }));

function values(record: Uint8Array, list: Value[]): string {
  return list.map((v) => {
    const value = v.long ? rl(record, v.at) : rd(record, v.at);
    const other = v.against < 0 ? -1 - v.against : v.long ? rl(record, v.against) : rd(record, v.against);
    const shown = value + (v.add ?? 0);
    const [equal, above, below, none] = v.colours;
    const colour = shown === 0 ? none : value === other ? equal : value > other ? above : below;
    return `\\c${String.fromCharCode(colour)}${shown}\\l`;
  }).join('');
}

/**
 * What 0x10CE4 and 0x10E88 write before the sheet is shown: the values the maxima are compared with
 * (record words 0x282..0x288), from the level at 0x280.
 */
export function references(main: Uint8Array, record: Uint8Array): void {
  const word = (a: number): number => rd(main, HUNK + a);
  const times = Math.min(rd(record, 0x280) + 1, 20), level = rd(record, 0x280);
  const sum = (at: number): number => Array.from({ length: times }, (_, i) => rd(record, at + 2 * i)).reduce((a, b) => a + b, 0);
  const put = (at: number, v: number): void => { record[at] = (v >> 8) & 0xff; record[at + 1] = v & 0xff; };
  const signed = (v: number): number => (v << 16) >> 16;
  const hp = signed(sum(0x14) + ((level * word(0x118ec + 2 * rd(record, 0x11c))) & 0xffff));
  put(0x282, hp >= 1 ? hp : 1);
  [0x64, 0x8c, 0xb4].forEach((at, k) => {
    let bonus = (level * word(0x11784 + 2 * rd(record, 0x116))) & 0xffff;
    let v = sum(at);
    if (rd(record, 0xde)) v += rd(record, 0xe0) === k ? bonus : (bonus >>= 1);
    put(0x284 + 2 * k, signed(v) >= 0 ? v : 0);
  });
}

export interface SheetState {
  record: Uint8Array;
  /** by worn place, `items.ts` order */
  worn: SheetItem[];
}

/** The 192 x 135 picture that covers the view. `record` should have had `references` run on it. */
export function composeSheet(art: ScreenArt, messages: Messages, main: Uint8Array, s: SheetState): Uint8Array {
  const out = new Uint8Array(SHEET_W * SHEET_H);
  const gui = (n: number, x: number, y: number): void => paint(out, art.sheet[n], x, y, half(art.sheet[n]), SHEET_W);
  const tile = art.sheet[3]!;
  for (let y = 0; y < SHEET_H; y += tile.h) for (let x = 0; x < SHEET_W; x += tile.w) gui(3, x, y);
  gui(5, ...CLOSE);
  gui(4, ...FIGURE);
  for (let i = 0; i < GEAR_PLACES; i++) gui(1, WORN[i]![0] - 1, WORN[i]![1] - 1);
  for (let i = 0; i < GEAR_PLACES; i++) {
    // main 0x2036: record offset, coordinate entry 39..46
    const slot = rd(main, HUNK + 0x2036 + 4 * i + 2) - 39;
    const [x, y] = WORN[slot]!;
    for (let j = 0; j < 16; j++) out.fill(0, (y + j) * SHEET_W + x, (y + j) * SHEET_W + x + 16);
    const gear = Array.from({ length: GEAR_PLACES }, (_, k) => rd(main, HUNK + GEAR + 8 * k + 2)).indexOf(rd(main, HUNK + 0x2036 + 4 * i));
    const icon = s.worn[gear]?.icon ?? EMPTY_ICON + slot;
    paint(out, art.icons[icon], x, y, (v) => (v ? 16 + v : null), SHEET_W);
  }
  const r = s.record, list = messages.list;
  const label = (n: number): string => list[messages.bounds[2]! + n] ?? '';
  const klass = rd(r, 0xde);
  const kind = list[messages.bounds[3]! + (klass & 1)] ?? '';
  const sphere = klass ? list[messages.bounds[4]! + (rd(r, 0xe0) & 3)] ?? '' : '';
  const text = (t: string, x: number, y: number): void => drawText(out, art.font, t, x, y, INK, SHEET_W);
  text(label(0), 2, 2);
  text(':\\l:\\l:\\l:\\l:\\l:\\l:\\n', 50, 2);
  text(`${sheetName(r)}\\l${kind.replace(/\\n.*/, '')}\\l${sphere.replace(/\\n.*/, '')}\\n`, 52, 2);
  text(`\\l\\l\\l${values(r, TOP)}\\n`, 52, 2);
  text(label(3), 2, 85);
  text(':\\l:\\l:\\l:\\n', 50, 85);
  text('/\\l/\\l/\\l/\\n', 78, 85);
  text(`${values(r, POOLS)}\\n`, 52, 85);
  text(`${values(r, MAXIMA)}\\n`, 86, 85);
  return out;
}
