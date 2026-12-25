/**
 * What the engine needs beyond the rules: the party and items at the start, the shape numbers the drawing tables hold,
 * and the game's button rectangles (records of 0x3c bytes at DS:3A62; rectangle at +0x1e, argument at +0x38), so that
 * a press on the 320 x 200 screen is resolved against the user's own executable. No rule is decided here.
 */
import { A, decorationHit, type Game } from '../rules.ts';
import { I } from '../items.ts';
import { S } from '../scene.ts';
import { loadDecorations } from '../level.ts';
import type { Gfx } from './levels.ts';

export const CHARS = { size: 0xf3, count: 6, flags: 1, name: 2, hp: 0x1b, max: 0x1c, class: 0x20, portrait: 0x22, inventory: 0x77 } as const;
const SAVE = { size: 33101, chars: 6 * 0xf3, party: 0x40, items: 500 * 14, levels: 12 * 2040, tail: 3 } as const;

/** the item records and names of `ITEM.DAT`, and the item types of `ITEMTYPE.DAT` */
export function loadItems(g: Game, gfx: Gfx): string[] {
  const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
  for (let i = 0; i < I.count; i++) g.w16(I.records + 14 * i + 6, 0xffff);
  const n = Math.min(u16(gfx.items, 0), I.count);
  g.d.set(gfx.items.subarray(2, 2 + 14 * n), I.records);
  let p = 2 + 14 * n;
  const names = u16(gfx.items, p);
  p += 2;
  g.d.set(gfx.itemTypes.subarray(2, 2 + 16 * u16(gfx.itemTypes, 0)), I.types);
  return Array.from({ length: names }, (_, k) => {
    let s = '';
    for (let i = p + 35 * k; i < p + 35 * (k + 1) && gfx.items[i]; i++) s += String.fromCharCode(gfx.items[i]!);
    return s;
  });
}

/**
 * The characters and items of the saved game the data directory holds (`EOBDATA.SAV`, layout of 65e5:15b9). Only the
 * party and the items are taken: the party starts at the game's start square on a fresh level 1.
 */
export function partyFromSave(g: Game, save: Uint8Array): boolean {
  if (save.length !== SAVE.size) return false;
  g.d.set(save.subarray(0, SAVE.chars), A.chars);
  const items = SAVE.chars + SAVE.party;
  g.d.set(save.subarray(items, items + SAVE.items), I.records);
  const types = items + SAVE.items + SAVE.levels + SAVE.tail;
  g.d.set(save.subarray(types, types + 0x60), 0xad20);
  return true;
}

/** four made-up members with nothing in their hands, for data without a saved game */
export function standInParty(g: Game): void {
  for (let c = 0; c < 4; c++) {
    const o = A.chars + CHARS.size * c;
    g.d.fill(0, o, o + CHARS.size);
    g.w8(o + CHARS.flags, 1);
    const name = `STAND-IN ${c + 1}`;
    for (let i = 0; i < name.length; i++) g.w8(o + CHARS.name + i, name.charCodeAt(i));
    g.w8(o + CHARS.hp, 10);
    g.w8(o + CHARS.max, 10);
    g.w8(o + CHARS.portrait, c);
    // a plain first-level fighter: attributes 10, armour class 10, well fed
    for (const k of [0xd, 0x15, 0x17]) g.w8(o + k, 10);
    g.w8(o + 0x1d, 10);
    g.w8(o + 0x23, 100);
    g.w8(o + 0x24, 1);
  }
}

// ------------------------------------------------------------------ shapes
/** a rectangle of a 320 x 200 page; x and w in 8-pixel columns */
export interface Shape { page: string; x: number; y: number; w: number; h: number }
/** the game keeps far pointers to its shapes in the data segment; here they are these numbers */
const KIND = { decor: 1, door: 2, button: 3, item: 4, monster: 5, flying: 6 } as const;

/** the two monster picture pages a level's `.INF` names at +47 and +60: {loader number, page name} */
export function monsterPages(inf: Uint8Array): { kind: number; page: string; base: number }[] {
  return [0, 1].flatMap(i => {
    const o = 47 + 13 * i, kind = inf[o]!;
    let page = '';
    for (let k = o + 1; k < o + 13 && inf[k]; k++) page += String.fromCharCode(inf[k]!);
    return kind < 3 && page ? [{ kind, page: page.toUpperCase() + (kind === 2 ? '1' : ''), base: i ? 18 : 0 }] : [];
  });
}
/** the six rectangles of the three monster loaders (65e5:0624, 069e, 0718): words x, y, w, h */
const MONSTER_RECTS = [0x6930, 0x69c0, 0x6a50] as const;
const num = (kind: number, i: number) => kind * 0x10000 + i;

/** fill the shape tables of the current level; returns number -> where the picture is (65e5:004f, 65e5:03a2, 6513:0171) */
export function installShapes(g: Game, inf: Uint8Array, gfx: Gfx): Map<number, Shape> {
  const shapes = new Map<number, Shape>();
  const put = (table: number, id: number, shape: Shape) => { shapes.set(id, shape); g.w32(table, id); };
  for (const [n, d] of loadDecorations(g, inf, name => gfx.dats[name] ?? new Uint8Array(4))) {
    put(S.decorShapes + 4 * n, num(KIND.decor, n), { page: d.cps.replace(/\..*$/, ''), x: d.x, y: d.y, w: d.w, h: d.h });
  }
  const rect = (o: number, page: string): Shape => ({ page, x: g.u8(o), y: g.u8(o + 1), w: g.u8(o + 2), h: g.u8(o + 3) });
  const s8 = (o: number) => (inf[o]! << 24) >> 24;
  const door = s8(38);
  for (const [type, slot] of [[door, s8(39)], [s8(40), s8(41)]] as const) {
    if (type === -1) continue;
    for (let v = 0; v < 3; v++) {
      const k = slot + v;
      put(S.doorShapes + 4 * k, num(KIND.door, k), rect(0x6840 + 12 * type + 4 * v, 'DOOR'));
      put(S.buttons + 6 * k, num(KIND.button, k), rect(0x68a0 + 12 * type + 4 * v, 'DOOR'));
      g.w8(S.buttons + 6 * k + 4, g.u8(0x6900 + 6 * door + 2 * v));     // both doors use the first door's button places
      g.w8(S.buttons + 6 * k + 5, g.u8(0x6901 + 6 * door + 2 * v));
    }
  }
  // floor pictures of the items: two pages, four view depths each
  for (const [page, first, count, table, sizes] of [['ITEML1', 0, 14, 0x64f8, 0x65b0], ['ITEMS1', 15, 23, 0x6534, 0x65b8]] as const) {
    for (let s = 0; s < count; s++) {
      for (let v = 0; v < 4; v++) {
        put(S.itemShapes + 16 * (first + s) + 4 * v, num(KIND.item, (first + s) * 4 + v),
          { page, x: g.u16(table + 4 * s), y: g.u16(table + 4 * s + 2) + g.u8(0x65ac + v), w: g.u8(sizes + 2 * v), h: g.u8(sizes + 2 * v + 1) });
      }
    }
  }
  // things in flight (6513:0270): twelve kinds cut from THROWN by the small items' rectangles
  for (let s = 0; s < 12; s++) {
    for (let v = 0; v < 4; v++) {
      put(S.flyShapes + 16 * s + 4 * v, num(KIND.flying, s * 4 + v),
        { page: 'THROWN', x: g.u16(0x6534 + 4 * s), y: g.u16(0x6536 + 4 * s) + g.u8(0x65ac + v), w: g.u8(0x65b8 + 2 * v), h: g.u8(0x65b9 + 2 * v) });
    }
  }
  for (const m of monsterPages(inf)) {
    for (let k = 0; k < 6; k++) {
      const o = MONSTER_RECTS[m.kind]! + 8 * k;
      put(S.monsterShapes + 4 * (k + 1 + m.base), num(KIND.monster, m.base + k), { page: m.page, x: g.u16(o), y: g.u16(o + 2), w: g.u16(o + 4), h: g.u16(o + 6) });
    }
  }
  return shapes;
}

/** 27a6:0ffa: the header of a picture shrunk `times` times to two thirds */
export function shrunk(s: { w: number; h: number }, times: number): { w: number; h: number } {
  let { w, h } = s;
  for (let i = 0; i < times; i++) { w = Math.ceil((2 * w) / 3); h = Math.floor((2 * (h + 1)) / 3); }
  return { w, h };
}

// ------------------------------------------------------------------ buttons
export type Press =
  | { kind: 'floor'; sub: number }
  | { kind: 'throw'; side: number }
  | { kind: 'click' }
  | { kind: 'hand'; char: number; slot: number }
  | { kind: 'use'; char: number; hand: number }
  | { kind: 'open'; char: number }
  | { kind: 'slot'; slot: number }
  | { kind: 'close' }
  | { kind: 'eat' }
  | { kind: 'camp' }
  /** a member's name box (two presses swap places) and the inventory page's other side */
  | { kind: 'name'; char: number }
  | { kind: 'info' }
  | { kind: 'other-char'; delta: -1 | 1 }
  | { kind: 'move'; dir: 'forward' | 'back' | 'left' | 'right' }
  | { kind: 'turn'; dir: 'left' | 'right' };

/** the spell book's records: five level tabs (1ef3:25bd), six lines of one level (1ef3:2929) and its closing (1ef3:2541) */
export const BOOK = { tabs: [62, 63, 64, 65, 66], lines: [67, 68, 69, 70, 71, 72], close: 89 } as const;
/** the four places a spell's target is named on (1ef3:08cf) */
const TARGETS = [73, 74, 75, 76] as const;
export function targetAt(g: Game, x: number, y: number): number | null {
  for (const i of TARGETS) { const r = inside(g, i, x, y); if (r) return r.arg; }
  return null;
}
export function bookAt(g: Game, x: number, y: number): { level: number } | { line: number } | 'close' | null {
  for (const i of BOOK.tabs) { const r = inside(g, i, x, y); if (r) return { level: r.arg }; }
  for (const i of BOOK.lines) { const r = inside(g, i, x, y); if (r) return { line: r.arg }; }
  return inside(g, BOOK.close, x, y) ? 'close' : null;
}
const BUTTONS = 0x3a62, BUTTON = 0x3c;
export function buttonRect(g: Game, i: number) {
  const r = BUTTONS + BUTTON * i;
  return { x: g.s16(r + 0x1e), y: g.s16(r + 0x20), w: g.s16(r + 0x22), h: g.s16(r + 0x24), arg: g.s16(r + 0x38) };
}
const inside = (g: Game, i: number, x: number, y: number) => { const r = buttonRect(g, i); return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h ? r : null; };
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

const MOVES: [number, Press][] = [
  [50, { kind: 'move', dir: 'forward' }], [51, { kind: 'move', dir: 'back' }], [52, { kind: 'move', dir: 'left' }],
  [53, { kind: 'move', dir: 'right' }], [54, { kind: 'turn', dir: 'left' }], [55, { kind: 'turn', dir: 'right' }],
];

/** would the wall ahead take a press here? (222e:0933: a special face, live, and the pointer on what it needs) */
export function wallTakes(g: Game, x: number, y: number, size: (shape: number) => { w: number; h: number } | undefined): boolean {
  const dir = g.u16(A.dir), block = g.step(g.u16(A.party), dir);
  const wall = g.s8(g.block(block) + ((dir ^ 2) & 3)), type = g.s8(A.wallSpecial + wall);
  if (type <= 0 || !(0x40 & (((g.blockFlags(block) & 0xf8) >> 3) | 0xe0))) return false;
  // a door answers anywhere in the view's rectangle; the others want their picture
  return type === 1 || type === 6 || decorationHit(g, g.s8(A.wallShape + wall), x, y, size);
}

/**
 * The button under a point of the screen. `page` is true with the inventory page open, `info` with the member's
 * numbers on it. The lists of live buttons and their order are the original's (DS:506A and DS:51D2 / 53C6, linked by
 * 1cf7:0028..; the dispatcher 26a5:00bd goes down the list until a routine takes the press): the wall ahead stands
 * first, so it wins over the floor and the throw where it takes the press at all (`wall`).
 */
export function pressAt(g: Game, x: number, y: number, page: boolean, right = false, wall = false, info = false): Press | null {
  if (wall && inside(g, 59, x, y)) return { kind: 'click' };
  for (const [i, p] of MOVES) if (inside(g, i, x, y)) return p;
  if (inside(g, 5, x, y)) return { kind: 'camp' };
  for (const i of range(6, 9)) {
    const r = inside(g, i, x, y);
    // 1acd:0644: the two places ahead exist where the face of the square ahead has flag 1, 2 or 8; otherwise the press is for the wall
    if (r && (r.arg < 2 || g.flagsOf(g.wall(g.step(g.u16(A.party), g.u16(A.dir)), g.s8(A.dirSide + g.u16(A.dir)))) & 0xb)) return { kind: 'floor', sub: r.arg };
  }
  // 1acd:0494: the upper half of the view throws what the pointer holds, to that side
  if (g.u16(I.hand)) for (const i of [57, 58]) { const r = inside(g, i, x, y); if (r) return { kind: 'throw', side: r.arg }; }
  if (inside(g, 59, x, y)) return { kind: 'click' };
  if (page) {
    if (!info) for (const i of [...range(22, 46), 85, 86]) { const r = inside(g, i, x, y); if (r) return { kind: 'slot', slot: r.arg }; }
    if (inside(g, 49, x, y)) return { kind: 'close' };
    if (inside(g, 48, x, y)) return { kind: 'info' };           // the page's corner button
    if (inside(g, 47, x, y)) return { kind: 'eat' };            // the plate (1acd:08d1)
    if (inside(g, 60, x, y)) return { kind: 'other-char', delta: -1 };
    if (inside(g, 61, x, y)) return { kind: 'other-char', delta: 1 };
    return null;
  }
  for (const i of [...range(18, 21), 83, 84]) { const r = inside(g, i, x, y); if (r) return { kind: 'name', char: r.arg }; }
  for (const i of [...range(10, 13), 79, 80]) { const r = inside(g, i, x, y); if (r) return { kind: 'open', char: r.arg }; }
  for (const i of [...range(14, 17), 81, 82]) {
    const r = inside(g, i, x, y);
    if (!r) continue;
    const slot = y >= g.u16(0x36b0 + 2 * r.arg) ? 1 : 0;
    return right ? { kind: 'use', char: r.arg, hand: slot } : { kind: 'hand', char: r.arg, slot };
  }
  return null;
}
