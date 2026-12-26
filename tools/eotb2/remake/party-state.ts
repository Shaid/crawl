/**
 * The remake's party and its presses: the program's button records and lists, the handlers of `party.ts`, and the
 * members a new game starts with (the saved party of `EOBDATA0.SAV`, else four stand-ins made by `create.ts`).
 */
import { CH, H } from '../items.ts';
import * as create from '../create.ts';
import { closeBook } from '../spells.ts';
import * as party from '../party.ts';
import { Painter, type DrawCall } from '../party-draw.ts';
import { importParty, parseSave } from '../save.ts';
import { eat } from '../use.ts';
import { B, type Game2 } from './rules.ts';

/** DS:39B8, 0x3C bytes each: the program's button records, rectangle at +0x1E, argument at +0x38 */
export const button = (ds: Uint8Array, i: number) => {
  const at = 0x39b8 + 0x3c * i, v = (o: number) => ds[at + o]! | (ds[at + o + 1]! << 8);
  return { x: v(0x1e), y: v(0x20), w: v(0x22), h: v(0x24), arg: v(0x38) };
};
/** DS:5038: far pointers to records, one list after another; the party panel's and the carried-things page's */
export const LISTS = { main: [0, 38], page: [92, 47], figures: [139, 19] } as const;
export const listed = (ds: Uint8Array, [from, n]: readonly [number, number]) =>
  Array.from({ length: n }, (_, k) => ((ds[0x5038 + 4 * (from + k)]! | (ds[0x5039 + 4 * (from + k)]! << 8)) - 0x39b8) / 0x3c);

/** the palette indices and modes the program sets when it starts (0x6945E and 0x628A) */
export function screenBytes(g: Game2): void {
  for (const [at, v] of [[0xe606, 0xb7], [0xeef0, 0xb5], [0xe5c2, 0xba], [0x6d80, 0xb8], [0x6d81, 0xb7]] as const) g.w8(at, v);
  g.w16(0x628a, 0xffff);
  g.w8(party.P.swap, 0xff);
}

/** four members with plain names, made as creation makes them, for when there is no saved game */
export function standIns(g: Game2, far: (segment: number, offset: number) => number): void {
  [0, 0, 4, 3].forEach((cls, c) => {
    const m = create.member(c);
    g.d.fill(0, m, m + CH.size);
    for (const [k, ch] of [...`Stand-in ${c + 1}`].entries()) g.w8(m + create.C.name + k, ch.charCodeAt(0));
    g.w8(m + create.C.cls, cls);
    g.w8(m + 0x24, c);                                            // the portrait
    create.rollCharacter(g, c);
  });
  create.startingGear(g, far, c => party.recalcArmor(g, c));
  create.firstSpells(g);
  create.settle(g);
}

export function newParty(g: Game2, save: Uint8Array | null, far: (segment: number, offset: number) => number): 'saved' | 'stand-ins' {
  if (save) {
    const s = parseSave(save);
    importParty(g, s);
    g.w8(0xe4c5, s.marks[2]!);                                     // hit points as bars or figures, as saved
    if ([0, 1, 2, 3, 4, 5].some(c => party.present(g, c))) return 'saved';
  }
  standIns(g, far);
  return 'stand-ins';
}

/** the drawing calls of the panel (every member's box) or of the open page */
export function panelCalls(g: Game2): DrawCall[] {
  const p = new Painter(g);
  if (g.u8(party.P.view)) p.member(g.s8(party.P.current));
  else for (let c = 0; c < CH.count; c++) p.member(c);
  return p.out;
}

/** the member and hand whose box is at (x, y) on the party panel, null elsewhere: the right button uses it */
export function handUnder(g: Game2, ds: Uint8Array, x: number, y: number): { c: number; hand: number } | null {
  if (g.u8(party.P.view)) return null;
  for (const i of listed(ds, LISTS.main)) {
    if (!(i >= 14 && i <= 17 || i === 81 || i === 82)) continue;
    const r = button(ds, i);
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return { c: r.arg, hand: party.handAt(g, r.arg, y) };
  }
  return null;
}

/** the button lists while the book is open, for the three views; its buttons come first in each */
const BOOK_LISTS = [[38, 54], [158, 60], [218, 33]] as const;
export type BookButton = { what: 'tab' | 'line'; arg: number } | { what: 'page' | 'close' };
const within = (r: { x: number; y: number; w: number; h: number }, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
/** the open book's button at (x, y), null when the press is not the book's */
export function bookButton(ds: Uint8Array, view: number, x: number, y: number): BookButton | null {
  for (const i of listed(ds, BOOK_LISTS[view] ?? BOOK_LISTS[0])) {
    const r = button(ds, i);
    if (!within(r, x, y)) continue;
    if (i >= 62 && i <= 66 || i === 94) return { what: 'tab', arg: r.arg };
    if (i >= 67 && i <= 72) return { what: 'line', arg: r.arg };
    if (i === 95) return { what: 'page' };
    if (i === 89) return { what: 'close' };
  }
  return null;
}
/** while a spell asks for its member (list 258): the member's box, -1 for the place that calls it off */
export function memberButton(ds: Uint8Array, x: number, y: number): number | null {
  for (const i of listed(ds, [258, 7])) {
    const r = button(ds, i);
    if (within(r, x, y)) return r.arg === 0xffff ? -1 : r.arg;
  }
  return null;
}

/** a left press on the party panel or the page; false when no button of theirs is there */
export function pressParty(g: Game2, ds: Uint8Array, x: number, y: number): boolean {
  const view = g.u8(party.P.view), list = listed(ds, view === 0 ? LISTS.main : view === 1 ? LISTS.page : LISTS.figures);
  for (const i of list) {
    const r = button(ds, i);
    if (x < r.x || x >= r.x + r.w || y < r.y || y >= r.y + r.h) continue;
    if (view === 0) {
      if (i >= 10 && i <= 13 || i === 79 || i === 80) party.openPage(g, r.arg);
      else if (i >= 14 && i <= 17 || i === 81 || i === 82) { if (party.present(g, r.arg)) party.handClick(g, r.arg, party.handAt(g, r.arg, y)); }
      else if (i >= 18 && i <= 21 || i === 83 || i === 84) { if (party.present(g, r.arg)) closeBook(g); party.nameClick(g, r.arg); }
      else continue;
    } else if (i >= 22 && i <= 46 || i === 85 || i === 86) party.slotClick(g, r.arg);
    else if (i === 47) eat(g, g.s8(party.P.current));               // the food on the page: what the pointer holds
    else if (i === 48) party.turnPage(g);
    else if (i === 49) party.closePage(g);
    else if (i === 60) party.stepMember(g, -1);
    else if (i === 61) party.stepMember(g, 1);
    else continue;
    return true;
  }
  return false;
}
export const held = (g: Game2) => (g.u16(H.hand) ? g.u8(B.items + 14 * g.u16(H.hand) + 3) : null);
