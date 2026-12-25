/**
 * The camp's windows as the game draws them (overlay unit 62a9 and the window box 1d1c:0c21): each routine gives the
 * game's own drawing calls in order, checked against the program in `__tests__/camp-draw.test.ts`
 * (`rules_oracle/camp_screen.py`). Menus, windows and colours are read from the user's data segment at run time, the
 * button table (segment 308e) and the messages from the extracted `gfx.json`.
 *
 * The character page's hit points and food bar (root segment 2547) are at the end.
 *
 * Page 0 is the screen; a window is composed on page 2 and copied over. Copy rectangles are in cells of 8 pixels
 * across.
 */
import type { Game } from './rules.ts';
import { cstr, format } from './create-draw.ts';
import { chooseMember } from './camp.ts';

export type CampOp =
  | ['copy', number, number, number, number, number, number, number, number]
  /** page, corners, the colour of the top and right edges, of the left and bottom ones, and of the inside (-1 none) */
  | ['box', number, number, number, number, number, number, number, number]
  | ['fill', number, number, number, number, number, number]
  | ['shape', number, 'mask', number, number, number]
  | ['text', number, string, number, number, number, number]
  | ['plain', number, string, number, number, number, number];

export interface CampColours { face: number; light: number; dark: number; ink: number }
export interface CampCtx { g: Game; buttons: number[][]; message: (id: number) => string; ops: CampOp[]; page: number; colours: CampColours }
/** `colours` are those the program sets at run time (6513:0937); without them they are read from the data segment */
export const campContext = (g: Game, buttons: number[][], message: (id: number) => string, colours?: CampColours): CampCtx =>
  ({ g, buttons, message, ops: [], page: 0, colours: colours ?? { face: g.u8(0xf57e), light: g.u8(0xfb4c), dark: g.u8(0xf53a), ink: g.u16(0x8102) === 0 ? 1 : 15 } });
/** the VGA branch of 6513:0937 (video mode 3 or 4) */
export const VGA_COLOURS: CampColours = { face: 0x84, light: 0x82, dark: 0x87, ink: 15 };

const A = {
  windows: 0x9f, menus: 0x628c, lineFormat: 0x645b, leftFormat: 0x6465,
  clericNames: 0x12e0, mageNames: 0x1278, perSpell: 0xfdea, lists: 0xfdba, used: 0xfde7, maskX: 0x62f2, maskY: 0x62f8,
} as const;
const chr = (ch: number) => 0xf580 + 0xf3 * ch;

export interface Window { x: number; y: number; w: number; h: number }
const windowOf = (g: Game, n: number): Window => ({ x: g.u16(A.windows + 16 * n), y: g.u16(A.windows + 16 * n + 2), w: g.u16(A.windows + 16 * n + 4), h: g.u16(A.windows + 16 * n + 6) });

export interface Button { index: number; text: number; x: number; y: number; w: number; h: number; flags: number }
export function buttonAt(c: CampCtx, index: number): Button {
  const r = c.buttons[index] ?? [0, 0, 0, 0, 0, 0, 0, 0, 0];
  return { index, text: r[0]!, x: r[1]! * 8, y: r[2]!, w: r[3]! * 8, h: r[4]!, flags: r[7]! | (r[8]! << 8) };
}

/** 1d1c:0c21: two frames one inside the other; `pressed` turns the outer one flat, `open` leaves the inside alone */
export function box(c: CampCtx, x: number, y: number, w: number, h: number, pressed: boolean, open: boolean): void {
  const { face, light, dark } = c.colours, x2 = x + w - 1, y2 = y + h - 1;
  c.ops.push(['box', c.page, x, y, x2, y2, pressed ? face : light, pressed ? face : dark, -1]);
  c.ops.push(['box', c.page, x + 1, y + 1, x2 - 1, y2 - 1, light, dark, open ? -1 : face]);
}

/** 62a9:1551: a button with its words; `quiet` leaves the inside as it is (a redraw over itself) */
export function button(c: CampCtx, b: Button, pressed: boolean, marked: boolean, quiet: boolean): void {
  const colour = c.colours.ink;
  if (b.flags & 1) box(c, b.x, b.y, b.w, b.h, pressed, quiet);
  if (!b.text) return;
  const s = c.message(b.text);
  const centred = (b.flags & 4) !== 0;
  const dx = centred ? (((b.w - 8 * s.length) & 0xffff) >>> 1) + 1 : 4, dy = centred ? ((b.h - 7) & 0xffff) >>> 1 : 3;
  c.ops.push([quiet || pressed ? 'plain' : 'text', c.page, s, ((b.x + dx) << 16) >> 16, ((b.y + dy) << 16) >> 16, marked ? 6 : colour, 0]);
}

/** 62a9:1153: a menu's window (record DS:628C + 5n: title, window, first button, how many, title colour) */
export function menu(c: CampCtx, n: number, title?: number): Button[] {
  const g = c.g, r = A.menus + 5 * n, win = g.u8(r + 1);
  c.page = 2;
  if (win) {
    const w = windowOf(g, win);
    c.ops.push(['fill', 2, w.x * 8, w.y, (w.x + w.w) * 8 - 1, w.y + w.h - 1, c.colours.face]);
    box(c, w.x * 8, w.y, w.w * 8, w.h, false, false);
  }
  c.ops.push(['text', 2, c.message(title ?? g.u8(r)), 5, 5, g.u8(r + 4), 0]);
  const buttons = Array.from({ length: g.u8(r + 3) }, (_, i) => buttonAt(c, g.u8(r + 2) + i));
  buttons.forEach(b => button(c, b, false, false, false));
  const w = windowOf(g, win);
  c.ops.push(['copy', w.x, w.y, w.x, w.y, w.w, w.h, 2, 0]);
  c.page = 0;
  return buttons;
}

/** the four lines of the preferences menu (62a9:1acd writes them over its messages 17-20): on is message 21, off 22 */
export function preference(g: Game, id: number, message: (id: number) => string): string {
  const [at, on] = id === 17 ? [0x648d, g.u16(0x80e8) !== 0] : id === 18 ? [0x649c, g.u16(0x80e6) !== 0]
    : id === 19 ? [0x64ac, g.u8(0xf43c) !== 0] : [0x64c0, g.u16(0x814a) === 0];
  return format(cstr(g, at), message(on ? 21 : 22));
}

/** 62a9:13f7: a message in its own small window (window 11) */
export function message(c: CampCtx, id: number): void {
  const g = c.g, w = windowOf(g, 11);
  c.ops.push(['fill', c.page, w.x * 8, w.y, (w.x + w.w) * 8 - 1, w.y + w.h - 1, c.colours.face]);
  c.page = 2;
  box(c, w.x * 8, w.y, w.w * 8, w.h, false, false);
  c.ops.push(['text', 2, c.message(id), w.x * 8 + 5, w.y + 5, 15, 0]);
  c.ops.push(['copy', w.x, w.y, w.x, w.y, w.w, w.h, 2, 0]);
  c.page = 0;
}

/** 62a9:243a up to its first press: the question and the two answers, `answer` the marked one */
export function ask(c: CampCtx, id: number, answer: 0 | 1 = 0): Button[] {
  const g = c.g, buttons = menu(c, 5), w = windowOf(g, g.u8(A.menus + 5 * 5 + 1));
  c.ops.push(['text', 0, c.message(id), (w.x + 1) * 8, w.y + 4, 15, 0]);
  if (buttons[answer]) button(c, buttons[answer]!, false, true, true);
  return buttons;
}

export function spellWords(g: Game, spell: number, cleric: boolean): string {
  return cstr(g, g.u16((cleric ? A.clericNames : A.mageNames) + 4 * spell));
}
/** 62a9:0881: one line of the spell list; an empty one is wiped unless only the mark is being moved */
export function spellLine(c: CampCtx, spell: number, line: number, cleric: boolean, over: boolean, marked: boolean): void {
  const g = c.g, y = line * 9 + 0x32, colour = c.colours.ink;
  if (line < 0) return;
  if (spell) {
    const s = format(cstr(g, A.lineFormat), spellWords(g, spell, cleric), g.s8(A.perSpell + 2 * spell));
    c.ops.push(over ? ['plain', c.page, s, 8, y, marked ? 6 : colour, 0] : ['text', c.page, s, 8, y, marked ? 6 : colour, c.colours.face]);
  } else if (!over) c.ops.push(['fill', c.page, 6, y, 0xa8, y + 8, c.colours.face]);
}

/** 62a9:097a up to its first press: the memorising (or praying) window at one of its five levels */
export function memorise(c: CampCtx, level: number, cleric: boolean, has: number, marked = 0): Button[] {
  const g = c.g, buttons = menu(c, 4);
  // the levels' buttons are numbers 27..31 of the table
  const tab = buttons.find(b => b.index === 26 + level);
  if (tab) button(c, tab, false, true, true);
  c.page = 2;
  for (let i = 1; i < 9; i++) spellLine(c, g.u8(A.lists + 9 * level + i), i - 1, cleric, false, false);
  c.page = 0;
  c.ops.push(['copy', 0, 0x32, 0, 0x32, 0x16, 0x48, 2, 0]);
  c.ops.push(['text', 0, format(cstr(g, A.leftFormat), has - g.s8(A.used + level), has), 8, 0x26, 9, c.colours.face]);
  spellLine(c, g.u8(A.lists + 9 * level + 1 + marked), marked, cleric, true, true);
  return buttons;
}

/** 62a9:0416 up to its first press: who may be chosen for a job (the message's number), the others greyed out */
export function whoStrangers(g: Game, job: number): number[] {
  const wanted = job === 0x1a ? 4 : 2;
  return [0, 1, 2, 3, 4, 5].filter(n => {
    const o = chr(n);
    const able = !!(g.u8(o + 1) & 1) && g.s8(o + 0x1b) > 0 && g.u8(o + 0x23) !== 0 && (g.s8(0x1231 + g.s8(o + 0x20)) & wanted) !== 0;
    return !(able || (job === 0x35 && !!(g.u8(o + 1) & 1)));
  });
}
export function who(c: CampCtx, job: number, exists: (n: number) => boolean): Button[] {
  const g = c.g, out = whoStrangers(g, job);
  // with nobody to choose a message says so; with only one the game takes that member without a window
  if (out.length === 6) { message(c, job === 0x17 ? 0x1c : job === 0x1a ? 0x1b : job === 0x31 ? 0x34 : 0); return []; }
  for (const n of out) if (exists(n)) for (let k = 0; k < 4; k++) c.ops.push(['shape', 0, 'mask', 0, g.u8(A.maskX + n) * 8 + 16 * k, g.u8(A.maskY + n)]);
  if (out.length === 5) {
    const kind = job === 0x17 ? 'memorize' : job === 0x1a ? 'pray' : job === 0x31 ? 'scribe' : null;
    const refusal = kind ? chooseMember(g, kind, null).text : 0;
    if (refusal) message(c, refusal);
    return [];
  }
  return menu(c, 3, job);
}

/** 62a9:1691 up to its first press: the scrolls that may be copied (mage spell numbers), the first one marked */
export function scribe(c: CampCtx, spells: number[], marked = 0): Button[] {
  const g = c.g, buttons = menu(c, 6);
  spells.forEach((s, i) => c.ops.push(['text', 0, spellWords(g, s, false), 8, i * 9 + 0x32, 15, 0]));
  if (spells[marked] !== undefined) c.ops.push(['plain', 0, spellWords(g, spells[marked]!, false), 8, marked * 9 + 0x32, 6, 0]);
  return buttons;
}

/** 2547:028c: a sunken bar; something is shown of any value above 0 */
export function bar(c: CampCtx, x: number, y: number, value: number, max: number, w: number, h: number, colour: number, back: number): void {
  if (max < 1) return;
  const v = Math.max(0, Math.min(value, max));
  let part = Math.trunc((w * v) / max);
  if (part === 0 && v > 0) part = 1;
  c.ops.push(['box', c.page, x - 1, y - 1, x + w + 1, y + h, c.colours.dark, c.colours.light, -1]);
  if (part > 0) c.ops.push(['fill', c.page, x, y, x + part, y + h - 1, colour]);
  if (part < w) c.ops.push(['fill', c.page, x + part, y, x + w, y + h - 1, back]);
}

/**
 * 2547:033f: a member's hit points, as words or (by the game's preference) as a bar. On the character page they stand
 * beside the label of its picture; on the play screen at the member's box, with a label of the game's.
 */
export function hitPoints(c: CampCtx, ch: number, back: number, page: boolean): void {
  const g = c.g, o = chr(ch), bars = !!g.u8(0xf43c);
  let x = 0xfa, y = 0x10, w = 0x33, h = 5;
  if (!page) {
    x = g.u8(0x5d24 + (ch & 1)) + (g.u16(0x8115) === 0 ? 0xb0 : 0);
    y = g.u8(0x5d26 + (ch >> 1));
    w = 0x26; h = 3;
  }
  if (bars) {
    const value = g.s8(o + 0x1b) + 10, max = g.s8(o + 0x1c) + 10;
    const state = value <= 10 ? 2 : Math.trunc(max / 3) > value ? 1 : 0;
    if (!page) c.ops.push(['plain', c.page, cstr(g, 0x5d52), x - 0xd, y - 1, 0xc, c.colours.face]);
    bar(c, x, y, value, max, w, h, g.u8(0x5d1c + state), back);
  } else c.ops.push(['plain', c.page, format(cstr(g, 0x5d55), g.s8(o + 0x1b), g.s8(o + 0x1c)), page ? x : x - 0xd, page ? y : y - 1, 0xc, c.colours.face]);
}

/** 2547:033f and 04a0 on the character page: the hit points and the food bar */
/** the second side of the character page (the stretch at file 189c5 of the page routine): three erased places of the
 * pack's picture, class, alignment, race, the abilities, armour class, and level and experience for each class. The
 * panel's colour is set by the program at start-up (B4 in VGA) */
export function infoPage(c: CampCtx, ch: number, back = c.g.u8(0xfb7b)): void {
  const g = c.g, o = chr(ch);
  for (let i = 0; i < 3; i++) c.ops.push(['fill', c.page, g.u16(0x5d39 + 2 * i), g.u8(0x5d3f + i), g.u16(0x5d42 + 2 * i), g.u8(0x5d48 + i), back]);
  const say = (kind: 'text' | 'plain', s: string, x: number, y: number, ink: number) => c.ops.push([kind, c.page, s, x, y, ink, back]);
  const listed = (table: number, i: number) => cstr(g, g.u16(table + 4 * i)), word = (at: number) => cstr(g, at);
  say('text', word(0x5dbd), 0xb7, 0x2a, 0xf);
  say('plain', listed(0x11dd, g.s8(o + 0x20)), 0xb7, 0x37, 0xc);
  say('plain', listed(0x1240, g.s8(o + 0x21)), 0xb7, 0x3e, 0xc);
  say('plain', listed(0x11ad, g.s8(o + 0x1f)), 0xb7, 0x45, 0xc);
  for (let i = 0; i < 6; i++) say('plain', listed(0x1195, i), 0xb7, 0x52 + 7 * i, 0xc);
  say('plain', word(0x5dcc), 0xb7, 0x7c, 0xc);
  say('plain', word(0x5dd8), 0xef, 0x8a, 0xc);
  say('plain', word(0x5ddc), 0x116, 0x8a, 0xc);
  // 1a72:0468: strength 18 carries its percentage, a full hundred written as 00
  const str = g.s8(o + 0xd), pct = g.s8(o + 0xf);
  say('plain', pct > 0 ? format(word(0x36a4), str, pct === 100 ? 0 : pct) : format(word(0x36ac), str), 0x113, 0x52, 0xf);
  [0x11, 0x13, 0x15, 0x17, 0x19, 0x1d].forEach((at, i) => say('plain', String(g.s8(o + at)), 0x113, 0x59 + 7 * i, 0xf));
  for (let i = 0; i < 3; i++) {
    const cls = g.s8(0x35d4 + 4 * g.s8(o + 0x20) + i);                    // 1a72:0509
    if (cls === -1) continue;
    const y = 0x91 + 7 * i, xp = String(g.u32(o + 0x27 + 4 * i) | 0), level = String(g.s8(o + 0x24 + i));
    say('plain', listed(0x1219, cls), 0xb7, y, 0xc);
    say('plain', xp, 0xf7 - 3 * xp.length, y, 0xf);
    say('plain', level, 0x11e - 3 * level.length, y, 0xf);
  }
}

export function pageBars(c: CampCtx, ch: number, back: number): void {
  const g = c.g;
  hitPoints(c, ch, back, true);
  const food = g.u8(chr(ch) + 0x23);
  bar(c, 0xfa, 0x19, food, 100, 0x33, 5, g.u8(0x5d29 + (food < 0x14 ? 2 : food < 0x21 ? 1 : 0)), back);
}
