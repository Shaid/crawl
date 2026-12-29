/**
 * Taking over the party of the first game: the routines of `START.EXE`'s overlay unit at file offset 0x4C150, checked
 * against the program under Unicorn (`rules_oracle/transfer.py`). The program reads `EOBDATA.SAV` of the first game
 * (six member records of 0xF3 bytes, 0x40 bytes it does not use, 500 item records of 14 bytes; `EOB1` below), turns
 * every record into one of its own, lets the player pick four, converts what those four carry into records of its own
 * item table (a fresh `ITEM.DAT`) and gives the party one more thing (record 0x5D of that table).
 * docs/eotb2/dosvga/game-rules.md, "Taking over the first game's party".
 *
 * The tables are the program's and are read from the user's file: which item types cross (DS:16CE), the spell numbers
 * (segment 0x2500), the experience limits (segment 0x2504), the classes of a class (DS:3262) and what the item's kind
 * does to the magic mark (`KINDS`).
 */
import type { Game } from '../eotb/rules.ts';
import { make, place } from '../eotb/items.ts';
import { CH } from './items.ts';

export const EOB1 = { size: 33101, member: 0xf3, members: 6, items: 6 * 0xf3 + 0x40, itemCount: 500, itemSize: 14 } as const;

/** what the program's tables say: `far` reads the program's image by segment and offset, `kinds` is one entry for each
 * item kind from 1: 0 nothing, 1 marked magic when the item's value is not 0, 2 always marked magic */
export interface TransferTables { far: (segment: number, offset: number) => number; kinds: number[] }

/** the eighteen-way jump of the item routine, at file offset 0x4C803: which of its three ends each kind takes */
export function readKinds(exe: Uint8Array): number[] {
  return Array.from({ length: 18 }, (_, k) => {
    const at = 0x4c803 + 2 * k, target = (exe[at] ?? 0) | ((exe[at + 1] ?? 0) << 8);
    const how = [0x53a, 0x521, 0x532].indexOf(target);
    if (how < 0) throw new Error('START.EXE: the transfer routine is not where it was expected');
    return how;
  });
}

const s8 = (v: number) => (v << 24) >> 24;
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const member = (c: number) => CH.records + CH.size * c;
const rec = (i: number) => (0x71ca + 14 * i) & 0xffff;
const PORTRAIT_POINTER = 0x35;

/** the six members of a first game's save: their names and whether they are in the party */
export function eob1Members(save: Uint8Array): { name: string; present: boolean }[] {
  return Array.from({ length: EOB1.members }, (_, c) => {
    const r = save.subarray(c * EOB1.member, (c + 1) * EOB1.member);
    let name = '';
    for (let i = 2; i < 13 && r[i]; i++) name += String.fromCharCode(r[i]!);
    return { name, present: !!(r[1]! & 1) };
  });
}

/** unit +0x0C6: the first game's known mage spells, a bit each, as this game numbers them */
function spellBits(t: TransferTables, old: number): number {
  let out = 0;
  for (let i = 0; i < 25; i++) {
    if (!(old & (1 << i))) continue;
    const bit = s8(t.far(0x2500, 1 + i)) - 1;
    if (bit !== -1) out |= 1 << (bit & 31);
  }
  return out >>> 0;
}

/** unit +0x133, one member: the first game's record into this game's (bytes it does not name stay) */
function convertMember(g: Game, t: TransferTables, c: number, old: Uint8Array): void {
  const m = member(c);
  g.d.set(old.subarray(0, 0x1b), m);
  g.d.set(old.subarray(0x1f, 0x33), m + 0x21);
  g.d.set(old.subarray(0x77, 0xad), m + CH.inventory);
  g.w32(m + 0xd9, spellBits(t, u32(old, 0x73)));
  g.w16(m + 0x1d, s8(old[0x1c]!));
  g.w8(m + 0x1f, old[0x1d]!);
  g.w8(m + 1, g.u8(m + 1) & 1);
  g.w16(m + 0x1b, g.u16(m + 0x1d));                                 // whole again
  g.w8(m + 0x25, 100);                                             // and fed
  if (g.s8(m + 0x24) < 0) g.w8(m + 0x24, -g.s8(m + 0x24) + 0x2b); // a face of someone who joined on the way
  for (let k = 0; k < 3; k++) {
    const single = g.s8(0x3262 + g.s8(m + 0x22) * 3 + k);
    if (single === -1) continue;
    const at = (single * 4) & 0xffff;
    const cap = [0, 1, 2, 3].reduce((v, i) => (v | (t.far(0x2504, at + i) << (8 * i))) >>> 0, 0);
    if (cap < g.u32(m + 0x29 + 4 * k)) g.w32(m + 0x29 + 4 * k, cap);
  }
}

/** unit +0x37F: one item of the first game into a record of this game's table; 0 = it does not cross */
function convertItem(g: Game, t: TransferTables, items: Uint8Array, index: number, lost: { count: number }): number {
  if (!index) return 0;
  // a number past the save's items would read the program's stale memory; nothing crosses here
  if ((index + 1) * 14 > items.length) return 0;
  const old = items.slice(index * 14, index * 14 + 14);
  if (!g.u8(0x16ce + s8(old[4]!))) return 0;
  const made = make(g, 1), n = rec(made);
  g.w8(n + 2, old[2]! | 0x40);                                     // identified
  g.w8(n + 3, old[3]!);
  g.w8(n + 4, old[4]!);
  g.w8(n + 12, 0xff);
  const type = g.s8(n + 4);
  if (type === 0x22 || type === 0x23) {                            // a scroll: the spell's number in this game
    const value = type === 0x23 ? s8(old[13]! + 0x19) : s8(old[13]!);
    g.w8(n + 13, t.far(0x2500, value & 0xffff));
    if (!g.u8(n + 13)) { g.w16(n + 6, 0xffff); return 0; }
  } else if (type === 0x30) {
    if (old[13] === 5) { g.d.fill(0, n, n + 14); g.w16(n + 6, 0xffff); return 0; }
    g.w8(n + 13, old[13]!);
    g.w8(n + 2, (old[2]! & 0x3f) + 3);
  } else if (type === 0x27) g.w8(n + 13, old[13]! - 1);
  else {
    if (type === 0x12) g.w8(n + 3, 0x13);
    g.w8(n + 13, old[13]!);
  }
  const kind = (g.u16(0x946e + 14 + 16 * g.s8(n + 4)) & 0x7f) - 1;
  if (t.kinds[kind] === 2 || (t.kinds[kind] === 1 && g.u8(n + 13))) g.w8(n + 2, g.u8(n + 2) | 0x80);
  // the name is that of the first record of this game's table with the same type and icon, else the same type
  for (const icon of [true, false]) {
    for (let i = 1; i < 600; i++) {
      if (i === 0x3c || i === 0x3e || i === 0x3f || i === 0x53) continue;
      const r = rec(i);
      if (g.u8(r + 12) !== 0 || g.u16(r + 6) === 0xfffe || g.u8(r + 4) !== g.u8(n + 4)) continue;
      if (icon && g.u8(r + 3) !== g.u8(n + 3)) continue;
      g.w8(n, g.u8(r));
      g.w8(n + 1, g.u8(r + 1));
      g.w8(n + 12, 0);
      return made;
    }
  }
  lost.count++;                                                    // the program says "Item conversion matching failure"
  g.d.fill(0, n, n + 14);
  g.w16(n + 6, 0xffff);
  return 0;
}

/** unit +0x6D7: what one member carries, the quiver as a list of its own */
function convertCarried(g: Game, t: TransferTables, c: number, items: Uint8Array, lost: { count: number }): void {
  for (let slot = 0; slot < CH.slots; slot++) {
    const at = member(c) + CH.inventory + 2 * slot;
    if (slot !== CH.quiver) { g.w16(at, convertItem(g, t, items, g.u16(at), lost)); continue; }
    const head = g.u16(at);
    g.w16(at, 0);
    // the program follows the ring until it is at its head again; a broken one must not hang the remake
    for (let i = head, n = 0; i && n < EOB1.itemCount && !(n && i === head); n++) {
      place(g, at, 0xfffe, convertItem(g, t, items, i, lost), 0);
      i = (i + 1) * 14 > items.length ? 0 : u16(items, i * 14 + 10);
    }
  }
}

/** 0x3ACD:0x20 as this unit calls it: a copy of record 0x5D, identified, into the first free place of the pack */
function give(g: Game, c: number): void {
  const made = make(g, 0x5d), n = rec(made);
  g.w8(n + 2, g.u8(n + 2) | 0x40);
  // the value passed is -1, "leave it": not 0, so a thing of a low kind would be marked magic
  if ((g.u16(0x946e + 14 + 16 * g.s8(n + 4)) & 0x7f) < 4) g.w8(n + 2, g.u8(n + 2) | 0x80);
  for (let slot = 2; slot < 16; slot++) {
    const at = member(c) + CH.inventory + 2 * slot;
    if (!g.u16(at)) { g.w16(at, made); return; }
  }
}

/** unit +0xE66: a record emptied, but for its first byte and the portrait's pointer */
function emptyMember(g: Game, c: number): void {
  const m = member(c), first = g.u8(m), face = g.d.slice(m + PORTRAIT_POINTER, m + PORTRAIT_POINTER + 4);
  g.d.fill(0, m, m + CH.size);
  g.d.set(face, m + PORTRAIT_POINTER);
  g.w8(m, first);
}

/**
 * Unit +0xEB4 with the choice made: `chosen` has a bit for each member of the save that goes (the program's screen
 * asks for exactly four), 0 = called off. `g` holds a fresh item table. Returns how many items found no name in it.
 */
export function transferParty(g: Game, t: TransferTables, save: Uint8Array, chosen: number): number {
  if (save.length < EOB1.items + EOB1.itemCount * EOB1.itemSize) throw new Error('not a saved game of the first game');
  const items = save.slice(EOB1.items, EOB1.items + EOB1.itemCount * EOB1.itemSize), lost = { count: 0 };
  for (let c = 0; c < EOB1.members; c++) convertMember(g, t, c, save.subarray(c * EOB1.member, (c + 1) * EOB1.member));
  if (!chosen) {
    for (let c = 0; c < CH.count; c++) emptyMember(g, c);
    return 0;
  }
  let to = 0;
  for (let c = 0; c < CH.count; c++) {
    if (!(chosen & (1 << c))) continue;
    const face = g.d.slice(member(to) + PORTRAIT_POINTER, member(to) + PORTRAIT_POINTER + 4);
    g.d.copyWithin(member(to), member(c), member(c) + CH.size);
    g.d.set(face, member(to) + PORTRAIT_POINTER);
    to++;
  }
  emptyMember(g, 4);
  emptyMember(g, 5);
  for (let c = 0; c < 4; c++) convertCarried(g, t, c, items, lost);
  for (let c = 0; c < 4; c++) {
    for (let slot = 2; slot < 16; slot++) {
      if (g.u16(member(c) + CH.inventory + 2 * slot)) continue;
      give(g, c);
      return lost.count;
    }
  }
  g.w16(member(0) + CH.inventory + 4, 0);                          // every pack full: the first place is given up
  give(g, 0);
  return lost.count;
}
