/**
 * Two of the scenes a script has the program play itself: a companion asks to join (instruction 0xE6 kind 0, 0x6D16C)
 * and the dead are raised (instruction 0xE2 kind 3, 0x6D835), with what both use to take a companion in (0x6CE67,
 * 0x6CF1B). Compared with `START.EXE` under Unicorn (`rules_oracle/scenes.py`). The companions' records stand in the
 * program's image and are read from the user's copy when one joins.
 */
import { blockList, CH, H, place, remove } from './items.ts';
import { present, recalcArmor } from './party.ts';
import type { Game2 } from './remake/rules.ts';

export type Far = (segment: number, offset: number) => number;
/** the companions' records in the program's image, one member record each */
const NPC_SEGMENT = 0x247a;
/** the type of a dead companion's bones; an item's value says whose, from 1 */
const BONES = 0x21;
const ITEMS = 0x71ca, KEYBOARD = 0x6655, MEMBERS = 6, SLOTS = 27;
/** where on the square a dropped member's things land, by facing: two places each */
const DROP_AT = 0x2342;
/** the slots a joining companion brings copies of */
const BROUGHT = 25;
/** what the list's last line stands for */
export const ABORT = 0x63;

const rec = (i: number) => (ITEMS + 14 * i) & 0xffff;
const at = (c: number) => CH.records + CH.size * c;
const s8 = (v: number) => (v << 24) >> 24;

/** 0x1E452 (with 0x1E388): the party loses every item of a type and value, the pointer's too */
export function takeAll(g: Game2, type: number, value: number): void {
  const is = (i: number) => g.s8(rec(i) + 4) === type && g.s8(rec(i) + 13) === value;
  for (let c = 0; c < MEMBERS; c++) {
    if (!present(g, c, 1)) continue;
    for (let s = 0; s < SLOTS; s++) {
      const slot = at(c) + CH.inventory + 2 * s, i = g.u16(slot);
      if (!i || !is(i)) continue;
      g.w16(rec(i) + 6, 0xffff);
      g.w16(slot, 0);
    }
  }
  const held = g.u16(H.hand);
  if (!g.u8(KEYBOARD) && held && is(held)) {
    g.call('item.picked', 0);
    g.w16(rec(held) + 6, 0xffff);
  }
}

/** 0x1D50B: a copy of an item record in the first free one; 0 when there is nothing to copy or nowhere to */
function copyItem(g: Game2, i: number): number {
  if (g.u16(rec(i) + 6) === 0xffff) return 0;
  for (let n = 1; n < 600; n++) {
    if (g.u16(rec(n) + 6) !== 0xffff) continue;
    g.d.copyWithin(rec(n), rec(i), rec(i) + 14);
    return n;
  }
  return 0;
}

/** 0x6CF1B: companion `npc` takes the first free place, with copies of what the record lists */
function takeIn(g: Game2, far: Far, npc: number): number {
  let c = 0;
  while (c < MEMBERS && g.u8(at(c) + 1) & 1) c++;
  if (c === MEMBERS) c = 0;
  const portrait = g.d.slice(at(c) + 0x35, at(c) + 0x39);
  for (let k = 0; k < CH.size; k++) g.w8(at(c) + k, far(NPC_SEGMENT, CH.size * npc + k));
  g.d.set(portrait, at(c) + 0x35);
  recalcArmor(g, c);
  for (let s = 0; s < BROUGHT; s++) {
    const slot = at(c) + CH.inventory + 2 * s, i = g.u16(slot);
    if (i) g.w16(slot, copyItem(g, i));
  }
  return c;
}

/**
 * 0x1E67C: member `c` leaves the party; what is carried, the quiver's arrows last, falls on the party's square
 */
export function dropMember(g: Game2, c: number): void {
  g.w8(at(c) + 1, 0);
  const block = g.u16(0x6dd2), head = () => blockList(g, block);
  const fall = (item: number) => place(g, head(), block, item, g.s8(DROP_AT + 4 * g.u16(0x6dd4) + g.roll(1, 2, -1)) & 0xffff);
  const quiver = at(c) + CH.inventory + 2 * CH.quiver;
  for (let s = 0; s < SLOTS; s++) {
    const slot = at(c) + CH.inventory + 2 * s, item = g.u16(slot);
    if (s === CH.quiver || !item) continue;
    fall(item);
    g.w16(slot, 0);
  }
  while (g.u16(quiver)) {
    const item = remove(g, quiver, 0, 0xffff);
    if (item) fall(item);
  }
  g.w16(quiver, 0);
  if (g.s8(CH.current) === c) g.w8(CH.current, 0);
}

/** 0x65020: the camp's Drop Character; a front place left empty is filled from the last one or the one before */
export function campDrop(g: Game2, c: number): void {
  if (c < 0 || !present(g, c, 1)) return;
  dropMember(g, c);
  if (c >= 4) return;
  const other = at(present(g, 5, 1) ? 5 : 4), mine = g.d.slice(at(c), at(c) + CH.size);
  g.d.copyWithin(at(c), other, other + CH.size);
  g.d.set(mine, other);
}

/** how many the party may hold before a companion means somebody must go */
export const full = (g: Game2): boolean => [0, 1, 2, 3, 4, 5].reduce((n, c) => n + (g.u8(at(c) + 1) & 1), 0) > 5;

/**
 * 0x6CE67 then 0x6CF1B: the bones of `npc` leave the packs and the companion joins. With six in the party the program
 * asks whom to drop: `whom` answers a place, or 6 to turn the companion away. False when nobody joined
 */
export function join(g: Game2, far: Far, npc: number, whom: () => number): boolean {
  const out = full(g) ? whom() : -1;
  if (out === MEMBERS) return false;
  takeAll(g, BONES, npc + 1);
  if (out >= 0) dropMember(g, out);
  takeIn(g, far, npc);
  return true;
}

/** what the raising offers: a dead member by place (0-5), a companion's bones as minus the bones' value, and the abort */
export interface Offer { code: number; name: string }

/** 0x6D835, the list: the dead in the party, then the bones carried */
export function raiseOffers(g: Game2, far: Far, abort: string): Offer[] {
  const text = (read: (k: number) => number) => {
    let t = '';
    for (let k = 0; k < 11 && read(k); k++) t += String.fromCharCode(read(k));
    return t;
  };
  const out: Offer[] = [];
  for (let c = 0; c < MEMBERS; c++) {
    if (present(g, c, 1) && g.s16(at(c) + 0x1b) === -10) out.push({ code: c, name: text(k => g.u8(at(c) + 2 + k)) });
  }
  const bones = (i: number) => {
    const value = g.s8(rec(i) + 13);
    out.push({ code: s8(-value), name: text(k => far(NPC_SEGMENT, CH.size * (value - 1) + 2 + k)) });
  };
  for (let c = 0; c < MEMBERS; c++) {
    if (!present(g, c, 1)) continue;
    for (let s = 0; s < SLOTS; s++) {
      const i = g.u16(at(c) + CH.inventory + 2 * s);
      if (i && g.s8(rec(i) + 4) === BONES) bones(i);
    }
  }
  const held = g.u16(H.hand);
  if (!g.u8(KEYBOARD) && held && g.s8(rec(held) + 4) === BONES) bones(held);
  out.push({ code: ABORT, name: abort });
  return out;
}

/** 0x6D835, what the choice does; a companion rising into a full party asks `whom` to drop */
export function raise(g: Game2, far: Far, code: number, whom: () => number): void {
  if (code === ABORT) return;
  if (code >= 0) { g.w8(at(code) + 0x1b, 1); g.w8(at(code) + 0x1c, 0); return; }
  join(g, far, -code - 1, whom);
}

/** what a conversation of the program's puts on screen: a numbered text of TEXT.DAT, with two answers or with none */
export interface Talking {
  /** the answer from 1; `labels` is where the data segment keeps the two buttons' words */
  ask(text: number, labels: number): number;
  show(text: number): void;
  /** the party is too full for the companion: whom to drop, a place, or 6 for nobody */
  whom(): number;
}
const YES_NO = 0x146e;
const mark = (g: Game2, bit: number) => g.w16(0x6e26, g.u16(0x6e26) | bit);

/** 0x6D054: companion `npc` asks to join; true when the answer was yes (also with no room left) */
function companion(g: Game2, far: Far, ui: Talking, npc: number, question: number, yes: number, no: number): boolean {
  if (ui.ask(question, YES_NO) !== 1) { ui.show(no); return false; }
  ui.show(yes);
  join(g, far, npc, () => ui.whom());
  return true;
}

/** 0x6D41D (0xE2 kind 1): the living members one may choose from; the script reads the answer, 99 for nobody */
export const choosable = (g: Game2): number[] => [0, 1, 2, 3, 4, 5].filter(c => present(g, c, 3));
export const NOBODY = 0x63;

/** the choice as the script sees it (DS:6D7C) */
export function choose(g: Game2, c: number): void { g.w8(0x6d7c, c); }

/** instruction 0xE6, kinds 0 to 2 (0x6D2CB: 0x6D16C, 0x6D1A2, 0x6D230) */
export function meeting(g: Game2, far: Far, kind: number, ui: Talking): void {
  if (kind === 0) {
    if (companion(g, far, ui, 0, 1, 3, 2)) mark(g, 0x40);
  } else if (kind === 1) {
    if (ui.ask(4, 0x14a7) === 1) companion(g, far, ui, 1, 5, 6, 7);
    else mark(g, 0x20);
  } else if (ui.ask(8, 0x14af) === 1) {
    if (g.roll(1, 2, -1)) ui.show(9);
    else companion(g, far, ui, 2, 0x66, 0x67, 0x68);
    mark(g, 8);
  } else g.w16(0x6dd4, 0);                                        // turned away: the party faces north
}

