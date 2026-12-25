/**
 * Items of `EOB.EXE` (DOS), ported from the disassembly and checked against the original under Unicorn
 * (`rules_oracle/items.py`): the circular item lists of blocks and quivers, the routines the scripts call, the
 * pointer item, hand and inventory slot clicks, floor clicks and wall niches. docs/eotb/dosvga/game-rules.md section 8.
 *
 * A record is 14 bytes at DS:8DD0 + 14 * i: name unidentified, name, flags, icon, type, position, block s16,
 * two list links (+8, +10), level, value. A list head is a u16 in a block record (+5) or in the quiver slot.
 */
import { A, type Game } from './rules.ts';

export const I = {
  records: 0x8dd0, count: 500, size: 14,
  types: 0xa9f0,                 // 16 bytes each: +0 slot mask u16, +5 hand usage by class, +14 use
  names: 0x2f280,                // not in the data segment (far segment 2F28); the engine keeps names itself
  classMask: 0x1231, iconSize: 0x181f, slotMask: 0x1c8d,
  floorStep: 0x36bc, floorPos: 0x36c0,
  current: 0xa99a, inventory: 0xf51a, view: 0xfb44, keyboard: 0x814a,
  hand: 0xfbce, clickSide: 0xa9c6, quiverSlot: 16,
} as const;

const rec = (g: Game, i: number) => (g.p.items + 14 * ((i << 16) >> 16)) & 0xffff;
const chr = (c: number) => A.chars + 0xf3 * c;
export const invAddr = (c: number, slot: number) => (chr(c) + 0x77 + 2 * slot) & 0xffff;
export const blockList = (g: Game, b: number) => (g.block(b) + g.p.blockItems) & 0xffff;

export interface ItemRecord { id: number; nameUnid: number; name: number; flags: number; icon: number; type: number; pos: number; block: number; level: number; value: number }
export function itemAt(g: Game, i: number): ItemRecord {
  const r = rec(g, i);
  return { id: i, nameUnid: g.u8(r), name: g.u8(r + 1), flags: g.u8(r + 2), icon: g.u8(r + 3), type: g.u8(r + 4), pos: g.s8(r + 5), block: g.s16(r + 6), level: g.u8(r + 12), value: g.s8(r + 13) };
}

/** 1bd2:01d0: put `item` into the list at `head`; it becomes the new head (the list is circular) */
export function place(g: Game, head: number, block: number, item: number, pos: number): void {
  if (!(item & 0xffff)) return;
  const r = rec(g, item);
  const level = (block << 16) >> 16 < 0 ? 0xff : g.u8(g.p.level);
  const first = g.u16(head);
  if (!first) {
    g.w16(head, item);
    g.w16(r + 8, item);
    g.w16(r + 10, item);
    g.w8(r + 5, pos);
    g.w16(r + 6, block);
    g.w8(r + 12, level);
    return;
  }
  const h = rec(g, first), next = g.u16(h + 8), n = rec(g, next);
  g.w16(r + 6, block);
  g.w8(r + 5, pos);
  g.w8(r + 12, level);
  g.w16(r + 10, g.u16(n + 10));
  g.w16(r + 8, next);
  g.w16(n + 10, item);
  g.w16(h + 8, item);
  g.w16(head, item);
}

/** 1bd2:02b9: take `item` (or, with item 0xffff, the first one at `pos`) out of the list; 0 = none */
export function remove(g: Game, head: number, pos: number, item: number): number {
  let si = g.u16(head);
  if (!si) return 0;
  const first = si;
  for (let n = 0; n < I.count; n++) {
    const r = rec(g, si);
    if (((item & 0xffff) === 0xffff && g.s8(r + 5) === (pos << 16) >> 16) || (item & 0xffff) === si) {
      const a = g.u16(r + 8), b = g.u16(r + 10);
      g.w16(rec(g, a) + 10, b);
      g.w16(rec(g, b) + 8, a);
      g.w16(r + 10, 0);
      g.w16(r + 8, 0);
      g.w16(r + 6, 0);
      g.w8(r + 12, 0);
      if (g.u16(head) === si) g.w16(head, b);
      if (g.u16(head) === si) g.w16(head, 0);
      return si;
    }
    si = g.u16(r + 10);
    if (si === first) break;
  }
  return 0;
}

/**
 * 1bd2:0385: walk the list; an entry matches any item (item = type = 0xffff), a type (item 0xffff) or one item
 * (type 0xffff). With `countAll` the number of matches, else the first match.
 */
export function count(g: Game, head: number, item: number, type: number, countAll: number): number {
  item &= 0xffff; type &= 0xffff;
  let si = g.u16(head);
  if (!si) return 0;
  const first = si;
  let n = 0;
  for (let guard = 0; guard < I.count; guard++) {
    const t = g.s8(rec(g, si) + 4) & 0xffff;
    if ((item === 0xffff && type === 0xffff) || (item === 0xffff && t === type) || (type === 0xffff && si === item)) {
      if (!countAll) return si;
      n++;
    }
    si = g.u16(rec(g, si) + 10);
    if (si === first) break;
  }
  return countAll ? n : 0;
}

/** 1bd2:040e */
export function identify(g: Game, head: number): void {
  let si = g.u16(head);
  if (!si) return;
  const first = si;
  for (let guard = 0; guard < I.count; guard++) {
    g.w8(rec(g, si) + 2, g.u8(rec(g, si) + 2) | 0x40);
    si = g.u16(rec(g, si) + 10);
    if (si === first) break;
  }
}

/** 1bd2:0458: drop on a block behind what is already there (the head stays the head) */
export function placeEnd(g: Game, block: number, item: number, pos: number): void {
  const head = blockList(g, block);
  place(g, head, block, item, pos);
  if (g.u16(rec(g, item) + 10) !== (item & 0xffff)) g.w16(head, g.u16(rec(g, item) + 10));
}

/** 1bd2:04aa: delete the block's items of `type` (0xffff = all) */
export function deleteOnBlock(g: Game, block: number, type: number): void {
  const head = blockList(g, block);
  let si = g.u16(head);
  if (!si) return;
  g.w16(head, 0);
  const first = si;
  for (let guard = 0; guard < I.count; guard++) {
    const di = si, r = rec(g, di);
    const hit = (g.s8(r + 4) & 0xffff) === (type & 0xffff) || (type & 0xffff) === 0xffff;
    if (hit) { g.w16(r + 6, 0xffff); g.w8(r + 12, 0); }
    si = g.u16(r + 10);
    g.w16(r + 10, 0);
    g.w16(r + 8, 0);
    if (!hit) place(g, head, block, di, g.s8(r + 5));
    if (si === first) break;
  }
}

/** 1bd2:089e: a copy of record `proto` in the first free record (block -1); 0 when there is none */
export function make(g: Game, proto: number): number {
  const p = rec(g, proto);
  if (g.u16(p + 6) === 0xffff) return 0;
  for (let i = 1; i < I.count; i++) {
    if (g.u16(rec(g, i) + 6) !== 0xffff) continue;
    for (let k = 0; k < 14; k++) g.w8(rec(g, i) + k, g.u8(p + k));
    return i;
  }
  return 0;
}

/** 1d20:029c: the item on the pointer (in the keyboard mode: the selected slot's) */
export const handItem = (g: Game) => (g.u8(I.keyboard) | g.u8(I.keyboard + 1) ? g.u16(invAddr(g.s8(I.current), g.s8(I.inventory))) : g.u16(I.hand));

/** 17a9:010c, the state part: the item goes on the pointer (the cursor picture is the view's job) */
export function setHand(g: Game, item: number): void {
  if (g.u16(I.keyboard)) {
    g.w16(invAddr(g.s8(I.current), g.s8(I.inventory)), item);
    if (g.u8(I.view) === 1) g.call('slot.redraw', g.s8(I.inventory));
    else if (g.u8(I.view) === 0) g.call('char.redraw', g.s8(I.current));
  } else g.w16(I.hand, item);
  g.call('item.picked', item);
}

/** 1bd2:0106: destroy the pointer item (slot 0xffff) or a character's inventory item; returns its value */
export function deleteHand(g: Game, ch: number, slot: number): number {
  let item: number;
  if ((slot & 0xffff) === 0xffff) item = handItem(g);
  else item = g.u16(invAddr(ch, slot));
  g.w16(rec(g, item) + 6, 0xffff);
  if ((slot & 0xffff) === 0xffff) setHand(g, 0);
  else {
    g.w16(invAddr(ch, slot), 0);
    if (g.u8(I.view) === 1) g.call('slot.redraw', slot);
    else if (g.u8(I.view) === 0) g.call('char.redraw', ch);
  }
  return g.s8(rec(g, item) + 13) & 0xffff;
}

/**
 * 1bd2:000e, what a rusting blow does: from a random slot on, the first thing the member carries whose kind gives way
 * to it is gone. The two words said for it differ with bit 0 of the member's byte 0x1f.
 */
export function breakItem(g: Game, ch: number): void {
  const chr = A.chars + 0xf3 * ch;
  let slot = (g.roll(1, 27, -1) << 16) >> 16;
  for (let k = 0; k < 27; k++) {
    const item = g.u16(chr + 0x77 + 2 * slot);
    if (item && g.u16(I.types + 16 * g.s8(rec(g, item) + 4) + 0xe) & 0x80) {
      g.w16(chr + 0x77 + 2 * slot, 0);
      g.call('msg.broke', g.u8(chr + 0x1f) & 1 ? 0x3901 : 0x3912, ch, item);
      break;
    }
    slot = slot + 1 === 27 ? 0 : slot + 1;
  }
  g.call('char.redraw', ch);
}

/** 65e5:0951: link every item of the current level into its block's list */
export function linkLevelItems(g: Game): void {
  for (let i = 0; i < I.count; i++) {
    const r = rec(g, i);
    if (g.s8(r + 12) !== g.s16(g.p.level) || g.s16(r + 6) <= 0) continue;
    const b = g.u16(r + 6);
    place(g, blockList(g, b), b, i, g.s8(r + 5));
  }
}

/** 1bd2:11fd: may this character's class use the item (by the item type's usage byte) */
function classMayUse(g: Game, ch: number, item: number): boolean {
  if (!item) return true;
  const usage = g.u8(I.types + 16 * g.s8(rec(g, item) + 4) + 5);
  return (usage & g.u8(I.classMask + g.s8(chr(ch) + 0x20))) !== 0;
}

/** 1bd2:0af2: may the pointer item go into `slot` (and may what is there come out) */
function canPlace(g: Game, hand: number, ch: number, slot: number): boolean {
  if (slot === 0x11 && hand && !classMayUse(g, ch, hand)) { g.call('msg.classCannot', ch); return false; }
  if (g.u8(rec(g, g.u16(invAddr(ch, slot))) + 2) & 0x20) return false;
  const mask = hand ? g.u16(I.types + 16 * g.s8(rec(g, hand) + 4)) : 0xffff;
  if (!(g.u16(I.slotMask + 2 * slot) & mask)) { g.call('msg.cannotPlace'); return false; }
  return true;
}

/** 1bd2:0ba0: a click on a slot of the inventory page */
export function inventoryClick(g: Game, slot: number): void {
  const ch = g.s8(I.current);
  const old = g.u16(invAddr(ch, slot));
  const hand = handItem(g);
  if (!canPlace(g, hand, ch, slot)) return;
  if (slot !== I.quiverSlot) {
    setHand(g, old);
    g.w16(invAddr(ch, slot), hand);
    g.call('slot.redraw', slot);
    g.call('char.recalc', ch);
    return;
  }
  const quiver = invAddr(ch, I.quiverSlot);
  if (!hand) {
    const item = remove(g, quiver, 0, 0xffff);
    g.call('slot.redraw', slot);
    setHand(g, item);
  } else {
    place(g, quiver, 0xfffe, hand, 0);
    g.call('slot.redraw', slot);
    setHand(g, 0);
  }
}

/** 1bd2:0c8e: a click on a hand in the party panel (slot 0 or 1) */
export function handSlotClick(g: Game, ch: number, slot: number): void {
  const item = g.u16(invAddr(ch, slot));
  if (g.u8(rec(g, item) + 2) & 0x20) return;
  const hand = handItem(g);
  const type = g.s8(rec(g, hand) + 4);
  const mask = hand ? g.u8(I.types + 16 * type) : 0xff;
  if (g.u16(I.slotMask + 2 * slot) & mask) {
    setHand(g, item);
    g.w16(invAddr(ch, slot), hand);
    g.call('char.redraw', ch);
  }
  g.call('char.recalc', ch);
}

type Run = (block: number, flags: number) => void;

/** 1acd:0644: the four floor places under the view (0, 1 on the party's block, 2, 3 on the block ahead) */
export function floorClick(g: Game, sub: number, run: Run): void {
  const dir = g.u16(A.dir);
  let b: number;
  if (sub < 2) b = g.u16(A.party);
  else {
    b = (g.u16(A.party) + g.s8(I.floorStep + dir)) & 0xffff;
    if (!(g.u8(A.wallFlags + g.s8(g.block(b) + g.s8(I.clickSide))) & 0xb)) return;
  }
  const pos = g.s8(I.floorPos + dir * 4 + sub);
  if (!handItem(g)) {
    const item = remove(g, blockList(g, b), pos, 0xffff);
    if (!item) return;
    run(b, 8);
    setHand(g, item);
  } else {
    place(g, blockList(g, b), b, handItem(g), pos);
    run(b, 4);
    setHand(g, 0);
  }
  g.w8(A.redraw, 1);
}

/** 222e:06d0: a wall niche (special type 10); items lie at position 8 of the niche's block */
export function nicheClick(g: Game, block: number, side: number, run: Run): number {
  if (g.u16(A.clickFlags) === 0x40 && !g.call('hit', g.s8(A.wallShape + g.wall(block, side)))) return 0;
  if (g.u16(I.keyboard) && g.u8(I.inventory) === I.quiverSlot) {
    const item = remove(g, blockList(g, block), 8, 0xffff);
    if (g.s8(rec(g, item) + 4) === I.quiverSlot) {
      place(g, invAddr(g.s8(I.current), I.quiverSlot), 0xfffe, item, 0);
      g.call('slot.redraw', I.quiverSlot);
    } else {
      g.call('msg.notArrow');
      placeEnd(g, block, item, 8);
    }
    return 1;
  }
  const hand = handItem(g);
  if (!hand) {
    const item = remove(g, blockList(g, block), 8, 0xffff);
    if (item) {
      run(block, 8);
      setHand(g, item);
      g.w8(A.redraw, 1);
    }
  } else if (g.s8(I.iconSize + g.s8(rec(g, hand) + 3)) > 0xe) {
    place(g, blockList(g, block), block, handItem(g), 8);
    run(block, 4);
    setHand(g, 0);
    g.w8(A.redraw, 1);
  } else g.call('msg.doesNotFit');
  return 1;
}

/**
 * 1bd2:05b5: what an item is called. An identified item with a name of its own shows that; one without is named by
 * its type's use and its value ("+1", a scroll's spell, a ring of ...). The words and formats are the program's.
 */
export function itemTitle(g: Game, id: number, name: (i: number) => string): string {
  const r = itemAt(g, id);
  if (!(r.flags & 0x40)) return name(r.nameUnid);
  if (name(r.name)) return name(r.name);
  const text = (at: number) => { let t = ''; for (let i = at; g.u8(i) && t.length < 60; i++) t += String.fromCharCode(g.u8(i)); return t; };
  const fill = (at: number, ...args: (string | number)[]) => { let n = 0; return text(at).replace(/%[sd]/g, () => String(args[n++] ?? '')); };
  const row = (at: number, n: number) => { for (let i = 0; i < n; i++) { while (g.u8(at)) at++; at++; } return text(at); };
  const unnamed = name(r.nameUnid), v = r.value;
  switch (g.u8(I.types + 16 * r.type + 0xe) & 0x7f) {
    case 0: case 1: case 2: case 3: return !v ? unnamed : v < 0 ? fill(0x3926, unnamed, v) : fill(0x3933, unnamed, v);
    case 9: return fill(0x3965, text(0x393a), text(g.u16(0x1278 + 4 * v)));
    case 10: return fill(0x3965, text(0x3946), text(g.u16(0x12e0 + 4 * v)));
    case 14: return fill(0x3965, text(0x3959), row(0x37e1, v));
    case 16: return fill(0x3965, text(0x3954), row(0x37b4, v));
    case 18: return fill(0x3965, text(0x3960), row(0x3837, v));
    default: return unnamed;
  }
}
