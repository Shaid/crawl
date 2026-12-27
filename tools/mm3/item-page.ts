/**
 * The item screen's page (`OV7+0x0F1C`, the part that draws): the panel of buttons at the bottom, the list of the pack or
 * shelf over the view, and the two paging arrows (`OV7+0x0788`). Words come from the user's executable; compared with the
 * program on made-up strings and tables (rules_oracle/rules31.py).
 */
import { buttonRects, type Rect } from './frame.ts';
import { mayUse } from './items.ts';
import type { ItemMode } from './items.ts';
import { itemName, type ItemWords } from './item-windows.ts';
import { itemPrice } from './rules4.ts';
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';
import { sprintf, type ServiceWindow } from './service-windows.ts';

/** an entry of a row's draw list, relative to the window */
export interface RowIcon { x: number; y: number; flags: number; frame: number }
export interface ItemPage {
  /** the button panel, then the list */
  windows: [ServiceWindow, ServiceWindow];
  /** the icon of each row that has one, in the order the text names them */
  rows: RowIcon[];
  /** frames of the mode's button sheet, drawn at the two arrow places */
  arrows: [number, number];
}
export interface PageView { page: number; selected: number; category: number }

/** the button panel's draw list and the sheet of the rows' icons (`OV7+0x1BF6`) */
export const BUTTON_LIST = -0x2d84;
export const ARROW_PLACES: ReadonlyArray<readonly [number, number]> = [[0x0f, 0x6d], [0x35, 0x6d]];
/** the handles the row lists stand under in the port's text: one a row */
export const rowList = (n: number) => 0x100 + n;

const PANEL = [0, 0x65, 0x140, 0x2d, 1, 0x96, 1, 1];
const LIST = [0, 0, 0x140, 0x6c, 1, 0x96, 0xffff, 1];
const ROW_BYTES = 100;
/** the colour of the chosen row */
const CHOSEN = 0x1f;

/** `OV7+0x55D4(member, item)`: how the shelf's icon shows an item to this buyer (the code a worn thing of its kind has) */
export function wornCode(m: Mem, c: number, id: number): number {
  if (id > 0x48) return 2;
  if (!mayUse(m, m.r8(c + 0x13), id)) return 0;
  const places = [[0x11, 1], [0x1d, 13], [0x21, 4], [0x29, 3], [0x2a, 2], [0x2d, 5], [0x2e, 6], [0x2f, 8], [0x30, 9], [0x33, 10], [0x34, 12], [0x39, 7], [0x3c, 11]] as const;
  return places.find(p => id <= p[0])?.[1] ?? 2;
}

const ascii = (m: Mem, a: number) => {
  let s = '';
  for (let k = 0; k < 24; k++) { const c = m.r8(a + k); if (!c) break; s += String.fromCharCode(c); }
  return s;
};

export function itemPage(m: Mem, w: ItemWords, mode0: ItemMode, member: number, view: PageView): ItemPage {
  const mode = mode0 === 7 ? 0 : mode0;
  const s = (at: number) => w.string(7, at);
  const c = mode === 1 ? g(-0x2f8) : g(CHAR0) + member * CHAR_SIZE;
  const rows: RowIcon[] = [];
  // the program writes row i at 100 bytes times i: a longer row runs into the next one's place, and is then printed
  // together with it
  const buffer: string[] = [];
  const put = (i: number, text: string) => { for (let k = 0; k <= text.length; k++) buffer[i * ROW_BYTES + k] = text[k] ?? '\0'; };
  const get = (i: number) => {
    let s = '';
    for (let at = i * ROW_BYTES; buffer[at] && buffer[at] !== '\0'; at++) s += buffer[at];
    return s;
  };
  for (let i = view.page; i < 18; i++) {
    const id = m.r8(c + 0xdc + i);
    if (!id) { put(i, i === 0 ? s(0x1c32) : s(0x1c4d)); continue; }
    const code = mode === 1 ? wornCode(m, m.r32(g(0x3270)), id) : m.r8(c + 0x7d + i);
    const list = rowList(rows.length);
    rows.push({ x: 0, y: (i - view.page) * 9 + 10, flags: code === 2 ? 1 : 0, frame: code > 0 && code < 3 ? 1 : code === 13 ? 2 : code });
    const flags = (mode === 1 ? 0 : m.r8(c + 0x2f) === 0 ? 1 : 0) | (mode === 2 ? 0x80 : 0);
    const price = mode === 0 || mode === 8 ? s(0x1c0b) : sprintf(s(0x1c07), [itemPrice(m, c, i, mode, flags) >>> 0]);
    const colour = i === view.selected ? CHOSEN : 0;
    put(i, sprintf(s(0x1c0c), [colour, i - view.page + 1, itemName(m, w, c, i, colour), price, list]));
  }
  const nine = Array.from({ length: 9 }, (_, k) => get(view.page + k));
  const name = ascii(m, c);
  // the venues' pages show the party's gold
  const gold = () => m.r32(g(-0x1308)) >>> 0;
  let text: string;
  if (mode === 0 || mode === 8) text = sprintf(s(0x1c4e), [name, w.name(-0x483e + 4 * m.r8(c + 0x13)), ...nine]);
  else if (mode === 1) text = sprintf(s(0x1c88), [w.name(-0x455e + 0x24 * view.category + 4), s(view.category ? 0x1cd9 : 0x1cd7), gold(), ...nine]);
  else text = sprintf(s(mode === 2 ? 0x1cda : 0x1d27), [name, gold(), ...nine]);
  // the four commands' words, one list a column of the data segment's table
  const command = [0, 1, 2, 3].map(n => w.name(-0x455e + 0x24 * n + 4 * mode));
  const panel = sprintf(s(0x1d77), [w.list(BUTTON_LIST), ...command]);
  return {
    windows: [{ open: PANEL, texts: [panel] }, { open: LIST, texts: [text, s(0x1db1)] }],
    rows,
    arrows: [view.page ? 10 : 11, m.r8(c + 0xe5) && !view.page ? 12 : 13],
  };
}

/**
 * The screen's click places (`R+0x7712`): the five buttons of one list, then the two arrows and the nine rows of a second,
 * with the code the item screen reads for each (0..4, then 5..15).
 */
export function itemAreaRects(m: Mem): { rect: Rect; code: number }[] {
  const buttons = buttonRects(m, g(-0x2fe4), g(-0x2fd8), g(-0x2fd3), g(-0x2fce)).map((rect, code) => ({ rect, code }));
  const rows = buttonRects(m, g(-0x2fc8), g(-0x2fb0), g(-0x2fa5), g(-0x2f9a)).map((rect, n) => ({ rect, code: 5 + n }));
  return [...buttons, ...rows];
}
