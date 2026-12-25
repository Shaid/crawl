/**
 * Items of `START.EXE` (EOB2). The record (14 bytes at DS:71CA, 600 of them) and the circular lists of blocks are the
 * first game's, so the list routines are `tools/eotb/items.ts` under `EOB2_PROFILE`; the files' loaders (0x68BE2 for
 * ITEM.DAT, 0x68C95 for ITEMTYPE.DAT) are here. Checked against the program under Unicorn (`rules_oracle/items.py`).
 */
import type { Game } from '../eotb/rules.ts';
import { blockList, deleteOnBlock, identify, make, place, remove } from '../eotb/items.ts';
import { B, type Game2 } from './remake/rules.ts';

export { blockList, deleteOnBlock, identify, linkLevelItems, make, place, placeEnd, remove } from '../eotb/items.ts';

export const COUNT = 600, NAME = 35;
/** `hand`: the item on the pointer; `step`: the block offset of each direction; `floorPlace`: 4 x 4 places, by direction
 * and floor button (0, 1 under the party, 2, 3 ahead); `underfoot`: 4 x 4 places a made item may fall on */
export const H = { hand: 0x6dd6, step: 0x3518, floorPlace: 0x351c, underfoot: 0x2342, iconSize: 0x2590, side: 0x9444 } as const;

type Run = (block: number, flags: number) => void;

/**
 * The character records the item routines touch (0x159 bytes each, six from DS:E608): +1 flags (bit 0: in the party),
 * +0xDD 27 words of what is carried (0 and 1 the hands, 16 the list head of the quiver). docs/eotb2/dosvga.
 */
export const CH = { records: 0xe608, size: 0x159, count: 6, flags: 1, inventory: 0xdd, slots: 27, quiver: 16, current: 0x9317, view: 0xee3a } as const;
const member = (c: number) => CH.records + CH.size * c;
const rec = (i: number) => (B.items + 14 * i) & 0xffff;

/** 0x1CCE1 with slot -1, what a script does: the item on the pointer is gone */
export function deleteHand(g: Game): void {
  g.w16(rec(g.u16(H.hand)) + 6, 0xffff);
  setHand(g, 0);
}

/** 0x2618F: a member loses a small thing to the floor */
export function takeFromParty(g: Game, who: number, block: number, at: number): void {
  let c = who === -1 ? g.roll(1, 6, -1) : who;
  for (let n = 0; !(g.u8(member(c) + CH.flags) & 0xff); n++) {
    if (n > CH.count) return;                                    // nobody: the program looks for ever
    if (++c > 5) c = 0;
  }
  if (g.u8(CH.view) && g.s8(CH.current) === c) return;
  let slot = g.roll(1, CH.slots, 0), item = 0, n = 0;
  for (; n < CH.slots; n++) {
    if (!(!g.u8(CH.view) && slot <= 1) && slot !== CH.quiver) {
      item = g.u16(member(c) + CH.inventory + 2 * slot);
      if (item && g.s8(H.iconSize + g.s8(rec(item) + 3)) >= 0xf) break;
    }
    if (++slot >= CH.slots) slot = 0;
  }
  if (n >= CH.slots || !item) return;
  g.w16(member(c) + CH.inventory + 2 * slot, 0);
  place(g, blockList(g, block), block, item, at);
}

/** 0x271C5: the pointer's item (mode -1), or a block's items of a type (mode -2: all) */
export function scriptDelete(g: Game, mode: number, block: number): void {
  if (mode === -1) deleteHand(g);
  else deleteOnBlock(g, block, mode === -2 ? 0xffff : mode);
}

/** 0x273AD: a copy of record `proto`, its bytes overridden, put on a block; -1: the pointer or, if that is full,
 * underfoot; -2: underfoot */
export function scriptCreate(g: Game, proto: number, block: number, at: number, set: { value?: number; flags?: number; icon?: number }): void {
  const item = make(g, proto);
  if (set.value !== undefined) g.w8(rec(item) + 13, set.value);
  if (set.flags !== undefined) g.w8(rec(item) + 2, set.flags);
  if (set.icon !== undefined) g.w8(rec(item) + 3, set.icon);
  if (!item) return;
  if (block === 0xffff && !g.u16(H.hand)) { setHand(g, item); return; }
  if (block === 0xffff || block === 0xfffe) {
    const party = g.u16(B.party), place4 = g.s8(H.underfoot + g.u16(B.dir) * 4 + g.roll(1, 2, -1));
    place(g, blockList(g, party), party, item, place4);
  } else place(g, blockList(g, block), block, item, at);
}

/** 0x25EAD, the item side of the teleport instruction: the items of a type (0xFFFF: any) on one level's block go to
 * another's */
export function moveItems(g: Game, type: number, fromLevel: number, from: number, toLevel: number, to: number): void {
  const level = g.u16(B.level);
  if (fromLevel !== level) {
    for (let i = 0; i < COUNT; i++) {
      if (g.u8(rec(i) + 12) !== fromLevel || g.u16(rec(i) + 6) !== from) continue;
      g.w8(rec(i) + 12, toLevel);
      g.w16(rec(i) + 6, to);
    }
    return;
  }
  for (let n = 0; n < COUNT; n++) {
    const item = count(g, blockList(g, from), 0xffff, type, 0, 1);
    if (!item) break;
    const at = g.s8(rec(item) + 5);
    remove(g, blockList(g, from), 0, item);
    if (toLevel === level) place(g, blockList(g, to), to, item, at);
    else {
      g.w8(rec(item) + 12, toLevel);
      g.w16(rec(item) + 6, to);
      if (at < 8) g.w8(rec(item) + 5, at & 3);
    }
  }
  for (let i = 0; i < 10; i++) {                                 // and what is in the air over the block
    const o = 0xcc5c + 0x12 * i;
    if (g.u8(o) !== 1 || g.u16(o + 4) !== from) continue;
    if (toLevel === level) g.w16(o + 4, to);
    else g.w8(o, 0);
  }
}

/** 0x27598: what lies on a block is identified; on the party's block what the members carry too */
export function scriptIdentify(g: Game, block: number): void {
  if (block === g.u16(B.party)) {
    for (let c = 0; c < CH.count; c++) {
      if (!(g.u8(member(c) + CH.flags) & 1)) continue;
      for (let s = 0; s < CH.slots; s++) {
        const item = g.u16(member(c) + CH.inventory + 2 * s);
        if (item) g.w8(rec(item) + 2, g.u8(rec(item) + 2) | 0x40);
      }
      identify(g, member(c) + CH.inventory + 2 * CH.quiver);
    }
  }
  identify(g, blockList(g, block));
}

/** the item goes on the pointer (18AE:0197; the pointer's picture is the view's) */
function setHand(g: Game, item: number): void { g.w16(H.hand, item); g.call('item.picked', item); }

/** 1BB3:0605, the four floor places of the view. The keyboard's way of holding an item is not ported */
export function floorClick(g: Game, sub: number, run: Run): void {
  const dir = g.u16(B.dir);
  let b = g.u16(B.party);
  if (sub >= 2) {
    b = (b + g.s8(H.step + dir)) & 0x3ff;
    if (!(g.u8(B.wallFlags + g.s8(g.block(b) + g.s8(H.side))) & 0xb)) return;
  }
  const at = g.s8(H.floorPlace + dir * 4 + sub), hand = g.u16(H.hand);
  if (!hand) {
    const item = remove(g, blockList(g, b), at, 0xffff);
    if (!item) return;
    setHand(g, item);
    run(b, 8);
  } else {
    place(g, blockList(g, b), b, hand, at);
    setHand(g, 0);
    run(b, 4);
  }
  g.w8(B.redraw, 1);
}

/** 0x2574F, a wall niche (special type 10): its items lie at place 8 of the niche's block */
export function nicheClick(g: Game, block: number, side: number, run: Run): number {
  if (!g.call('hit', g.s8(B.wallShape + g.s8(g.block(block) + side)))) return 0;
  const hand = g.u16(H.hand);
  if (!hand) {
    const item = remove(g, blockList(g, block), 8, 0xffff);
    if (item) {
      run(block, 8);
      setHand(g, item);
      g.w8(B.redraw, 1);
    }
  } else if (g.s8(H.iconSize + g.s8(B.items + 14 * hand + 3)) > 0xe) {
    place(g, blockList(g, block), block, hand, 8);
    run(block, 4);
    setHand(g, 0);
    g.w8(B.redraw, 1);
  } else g.call('print', 0x5bb3, 0);
  return 1;
}

/**
 * ITEM.DAT: a count, the records, then a count of names and the names (35 bytes each, kept in a segment of their own).
 * The records past the file's are only marked free (block -1). Returns the names; the game's words stay out of the
 * data segment and of saves. ITEMTYPE.DAT: a count and 16 bytes a type.
 */
export function loadItems(g: Game2, items: Uint8Array, types: Uint8Array): string[] {
  const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
  const n = u16(items, 0), names = u16(items, 2 + 14 * n);
  for (let i = 0; i < COUNT; i++) g.w16(B.items + 14 * i + 6, 0xffff);
  g.d.set(items.subarray(2, 2 + 14 * n), B.items);
  g.w16(B.itemNameCount, names);
  g.d.set(types.subarray(2, 2 + 16 * u16(types, 0)), B.itemTypes);
  return Array.from({ length: names }, (_, i) => {
    const at = 2 + 14 * n + 2 + NAME * i, raw = items.subarray(at, at + NAME), end = raw.indexOf(0);
    return String.fromCharCode(...raw.subarray(0, end < 0 ? NAME : end));
  });
}

/**
 * 0x1CF67: walk a list; an entry matches any item (item = type = 0xffff), a type (item 0xffff) or one item (type
 * 0xffff). Unlike the first game, entries at places 4 to 7 count only with `hidden`. With `countAll` the number of
 * matches, else the first match.
 */
export function count(g: Game, head: number, item: number, type: number, countAll: number, hidden = 0): number {
  item &= 0xffff; type &= 0xffff;
  let si = g.u16(head);
  if (!si) return 0;
  const first = si;
  let n = 0;
  for (let guard = 0; guard < COUNT; guard++) {
    const r = B.items + 14 * si;
    const hit = (item === 0xffff && type === 0xffff) || (item === 0xffff && (g.s8(r + 4) & 0xffff) === type) || (type === 0xffff && si === item);
    if (hit && (hidden || g.s8(r + 5) < 4 || g.s8(r + 5) > 7)) {
      if (!countAll) return si;
      n++;
    }
    si = g.u16(r + 10);
    if (si === first) break;
  }
  return countAll ? n : 0;
}
