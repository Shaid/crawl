/**
 * The hand and the inventory row of Lands of Lore: ports of `0845:0acf` (what the hand holds), `0c59` +0x15f (a click
 * on a place of the row), +0xef (its arrows), +0x377 (its drawing) and script functions 12, 15, 73 and 18, compared
 * with the program in `rules_oracle/items.py`.
 *
 * In the default data segment: the hand at 8048, the row's 48 places at 7fe6, the place shown first at 8046.
 */
import { ITEM, ITEMS, makeItem, type ItemKind, type PartyMemory } from './party.ts';

export const HAND = 0x8048, ROW = 0x7fe6, SCROLL = 0x8046, ROW_PLACES = 48;
const SHOWN = 9, ROW_X = [106, 127, 148, 169, 190, 211, 232, 253, 274];

export interface HandMemory extends PartyMemory { u16(a: number): number; w16(a: number, v: number): void }
export interface HandHost {
  kind(n: number): ItemKind | undefined;
  /** `07bc:047f`: a kind's own script (not ported) */
  itemScript(member: number, item: number): void;
  /** the line naming what was taken up */
  taken(name: number): void;
}

const itemWord = (g: HandMemory, i: number, at: number) => g.fs[ITEMS + i * ITEM + at]! | (g.fs[ITEMS + i * ITEM + at + 1]! << 8);
const kindWord = (k: ItemKind | undefined, at: number) => (k?.[at] ?? 0) | ((k?.[at + 1] ?? 0) << 8);
export const kindOf = (g: HandMemory, i: number) => itemWord(g, i, 0x0c);

/** `07bc:044c`: the record cleared and marked free */
export function deleteItem(g: HandMemory, i: number): void {
  g.fs.fill(0, ITEMS + i * ITEM, ITEMS + (i + 1) * ITEM);
  g.fs[ITEMS + i * ITEM + 0x0f] = 0x80;
}

/** `0845:0c08`: the picture number of an item in `ITEMICN.SHP` (0: none) */
export function itemIcon(g: HandMemory, i: number, h: HandHost): number {
  if (!i) return 0;
  const k = h.kind(kindOf(g, i)), picture = k?.[2] ?? 0;
  return kindWord(k, 3) & 0x200 ? (picture + (itemWord(g, i, 0x0e) & 0x1fff) - 1) & 0xffff : picture;
}

/** `0845:0acf`: puts `i` into the hand (0: empties it); the pointer then shows it */
export function setHand(g: HandMemory, i: number, h: HandHost): void {
  if (i && kindWord(h.kind(kindOf(g, i)), 3) & 0x80) {
    h.itemScript(-1, i);
    if (itemWord(g, i, 0x0e) & 0x8000) i = 0;            // the script used it up
  }
  if (i && !(g.u16(0x806a) & 0x200)) h.taken(kindWord(h.kind(kindOf(g, i)), 0));
  g.w16(HAND, i);
}

export interface RowOp { x: number; icon: number; mirror: boolean }

/** what place `n` of the nine shown holds, as `0c59` +0x55 draws it */
export function rowPlace(g: HandMemory, n: number, h: HandHost): RowOp {
  const at = (g.u16(SCROLL) + n) % ROW_PLACES, item = g.u16(ROW + 2 * at);
  return { x: ROW_X[n]!, icon: itemIcon(g, item, h), mirror: !(at & 1) };
}
export const drawRow = (g: HandMemory, h: HandHost): RowOp[] => Array.from({ length: SHOWN }, (_, n) => rowPlace(g, n, h));

/** an arrow of the row (-1 or 1), nine places at once with the shift flag */
export function scrollRow(g: HandMemory, step: number, shift = false): void {
  let at = g.u16(SCROLL) + (shift ? step * SHOWN : step);
  at = (at << 16) >> 16;
  if (at < 0) at += ROW_PLACES;
  if (at >= ROW_PLACES) at -= ROW_PLACES;
  g.w16(SCROLL, at);
}

/** the program's one pair of kinds that make a third thing when put on each other, and what they make (code) */
export const COMBINED = { pair: [0x119, 0xdc], makes: 0x118 } as const;

/**
 * A click on place `n` of those shown: hand and place change over. The pair of `COMBINED` makes its third
 * thing in the place instead; the program shows an animation there, which the remake leaves out.
 */
export function clickPlace(g: HandMemory, n: number, h: HandHost): void {
  const at = (g.u16(SCROLL) + n) % ROW_PLACES, hand = g.u16(HAND), there = g.u16(ROW + 2 * at);
  const a = kindOf(g, hand), b = kindOf(g, there);
  if (COMBINED.pair.every(k => a === k || b === k)) {
    deleteItem(g, hand); deleteItem(g, there);
    setHand(g, 0, h);
    g.w16(ROW + 2 * at, makeItem(g, COMBINED.makes));
    return;
  }
  setHand(g, there, h);
  g.w16(ROW + 2 * at, hand);
}

/** script function 12: the thing in the hand is gone */
export function deleteHand(g: HandMemory, h: HandHost): number {
  const i = g.u16(HAND);
  deleteItem(g, i);
  setHand(g, 0, h);
  return i;
}
/** script function 73: a new thing into the empty hand */
export function makeInHand(g: HandMemory, kind: number, flags: number, h: HandHost): number {
  if (g.u16(HAND)) return 0;
  setHand(g, makeItem(g, kind, flags), h);
  return 1;
}

/** script function 18: a property of an item (16 bits); 0xffff for a property there is none of */
export function itemProperty(g: HandMemory, i: number, n: number, h: HandHost): number {
  if (((i << 16) >> 16) < 1) return 0;
  const k = h.kind(kindOf(g, i)), byte = (at: number) => k?.[at] ?? 0, item = (at: number) => itemWord(g, i, at);
  switch (n) {
    case 0: return item(5);
    case 1: return item(7);
    case 2: return item(9);
    case 3: return item(0x0b) & 0xff;
    case 4: return item(0x0c);
    case 5: return item(0x0e);
    case 6: return kindWord(k, 0);
    case 8: return byte(2);
    case 9: return kindWord(k, 5);
    case 10: return byte(7);
    case 11: case 12: case 13: return byte(n - 3);
    case 14: return kindWord(k, 11);
    case 15: return item(0x0e) & 0x1fff;
    case 16: return kindWord(k, 3);
    case 17: return kindWord(k, 8);
    default: return 0xffff;
  }
}

export interface UseHost {
  kind(k: number): ItemKind | undefined;
  /** a line of the game's own by its string number, with a member's name where it takes one */
  line(id: number, name?: Uint8Array): void;
  /** `07bc:047f`: the thing's own script hears of it */
  itemScript(member: number, item: number, flags: number): void;
  /** `0845:1343`: then the square's script */
  blockScript(block: number, flags: number, item: number): void;
}

/** `0ca0:04dc`: the thing in hand is used on a member */
export function useOnMember(g: HandMemory & { f8(a: number): number; f16(a: number): number }, member: number, h: UseHost): void {
  const item = g.u16(HAND);
  if (!item) return;
  const flags = kindWord(h.kind(kindOf(g, item)), 3);
  if (!(flags & 1)) { h.line(flags & 8 ? 0x4029 : flags & 0x10 ? 0x402a : 0x402b); return; }
  const a = 0x362d + 0x82 * member;
  if (g.f16(a) & 8 && !(flags & 0x20)) {
    const name = Uint8Array.from({ length: 11 }, (_, i) => g.f8(a + 2 + i));
    h.line(0x402c, name.subarray(0, Math.max(0, name.indexOf(0))));
    return;
  }
  h.itemScript(member, item, 0x400);
  h.blockScript(g.u16(0x7fd0), 0x400, item);
}
