/**
 * Abandoned Places 2 (Amiga): picking up and dropping on the floor, chests and a character's item places
 * (`main` 0x9716..0x9904, 0xFB52..0xFC8C, 0x0C16 and 0x0DD4). Checked against those routines
 * (`__tests__/items.test.ts`, vectors from `oracle/items.py`). Item places, the floor quarter table and the
 * allowed item types come from the user's `main`.
 *
 * A thing is 10 bytes: description, previous and next in its pile, and the quarter of the floor (or the
 * chest slot) it lies in.
 */
import { CHARACTER_BYTES, DESC_BYTES, THING_BYTES } from './records.ts';
import type { Ap2World } from './world.ts';

const HUNK = 0x20;
const DELTA: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** floor quarters by facing, four per facing: near left, near right, far left, far right */
export const QUARTERS = 0x115ba;
/** (record offset, place number) of the 25 carried places */
export const PACK = 0x0cc0;
export const PACK_PLACES = 25;
/** eight worn places: place number, record offset, pointer to the list of item types allowed */
export const GEAR = 0x0ed8;
export const GEAR_PLACES = 8;
export const CHEST_SLOTS = 6;

/** message numbers of the game's table (0x15B2) */
export const SAY_THING = 0, SAY_LOCKED = 2, SAY_DOES_NOT_FIT = 3;

const rd = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = (v >>> 8) & 0xff; b[o + 1] = v & 0xff; };
const word = (w: Ap2World, a: number): number => rd(w.files.main, HUNK + a);
const thing = (w: Ap2World, n: number): Uint8Array => w.items.subarray(THING_BYTES * n, THING_BYTES * n + THING_BYTES);
const say = (w: Ap2World, id: number, param = 0): void => { w.events.push({ kind: 'say', id, param }); };
const sayThing = (w: Ap2World, n: number): void => say(w, SAY_THING, rd(thing(w, n), 0));

/** A click on the floor: `k` 0, 1 the party's square (left, right), 2, 3 the square in front. */
export function floorClick(w: Ap2World, k: 0 | 1 | 2 | 3): void {
  const p = w.party;
  const x = p.x + (k > 1 ? DELTA[p.facing]![0] : 0), y = p.y + (k > 1 ? DELTA[p.facing]![1] : 0);
  const c = w.cell(x, y);
  if (c[5]! & 1 || c[4]! & 0x30 || c[3]! & 6 || c[1]! & 1) return;
  const quarter = (w.files.main[HUNK + QUARTERS + 4 * p.facing + k]! << 24 >> 24) & 0xffff;
  if (p.held) {
    const held = thing(w, p.held);
    wr(held, 6, quarter);
    let last = rd(c, 6);
    for (let n = 0; last && rd(thing(w, last), 4) && n < 4096; n++) last = rd(thing(w, last), 4);
    if (last) {
      const at = thing(w, last);
      const after = rd(at, 4);
      wr(at, 4, p.held);
      wr(held, 2, last);
      wr(held, 4, after);
      if (after) wr(thing(w, after), 2, p.held);
    } else {
      wr(c, 6, p.held);
      wr(held, 2, 0);
      wr(held, 4, 0);
    }
    p.held = 0;
    return;
  }
  let found = 0;
  for (let n = rd(c, 6), g = 0; n && g < 4096; n = rd(thing(w, n), 4), g++) if (rd(thing(w, n), 6) === quarter) found = n;
  if (!found) return;
  p.held = found;
  const t = thing(w, found);
  const prev = rd(t, 2), next = rd(t, 4);
  if (next) {
    if (prev) { wr(thing(w, prev), 4, next); wr(thing(w, next), 2, prev); } else { wr(thing(w, next), 2, 0); wr(c, 6, next); }
  } else if (prev) wr(thing(w, prev), 4, 0);
  else wr(c, 6, 0);
  sayThing(w, found);
}

/** The chest on the square in front, if any (0xFC8C). */
export function chestAhead(w: Ap2World): Uint8Array | null {
  const p = w.party;
  const x = (p.x + DELTA[p.facing]![0]) & 0xffff, y = (p.y + DELTA[p.facing]![1]) & 0xffff;
  return w.chestRecords().find((c) => rd(c, 0) && rd(c, 2) === x && rd(c, 4) === y) ?? null;
}

/**
 * A click on the chest in front (0xFB52): a locked one needs the thing with its key description on the
 * pointer, which is used up. An opened chest's things are laid into the six slots; true when it opened.
 */
export function chestOpen(w: Ap2World, slots: Uint8Array): boolean {
  const c = chestAhead(w);
  if (!c) return false;
  const key = rd(c, 6);
  if (key) {
    if (rd(thing(w, w.party.held), 0) !== key) { say(w, SAY_LOCKED); return false; }
    w.party.held = 0;
    wr(c, 6, 0);
  }
  slots.fill(0);
  let n = rd(c, 10);
  if (n) wr(c, 10, 0);
  for (let g = 0; n && g < 4096; g++) {
    const t = thing(w, n);
    const slot = rd(t, 6);
    if (slot < CHEST_SLOTS) wr(slots, 2 * slot, n);
    n = rd(t, 4);
  }
  return true;
}

/** A click on slot `i` of the open chest: it changes places with the pointer. */
export function chestSwap(w: Ap2World, slots: Uint8Array, i: number): void {
  const had = rd(slots, 2 * i), held = w.party.held;
  if (had === held) return;
  wr(slots, 2 * i, held);
  w.party.held = had;
  if (had) sayThing(w, had);
}

/** Closing the chest (0xFC0E): the slots are strung together again, each thing keeping its slot. */
export function chestClose(w: Ap2World, slots: Uint8Array): void {
  const c = chestAhead(w);
  if (!c) return;
  let head = 0, last = 0;
  for (let i = 0; i < CHEST_SLOTS; i++) {
    const n = rd(slots, 2 * i);
    if (!n) continue;
    if (!head) head = n;
    if (last) wr(thing(w, last), 4, n);
    const t = thing(w, n);
    wr(t, 4, 0);
    wr(t, 2, last);
    wr(t, 6, i);
    last = n;
  }
  wr(c, 10, head);
}

/** The record offset of carried place `i`. */
export const packOffset = (w: Ap2World, i: number): number => word(w, PACK + 4 * i);
/** The record offset of worn place `i`, and the item types it takes. */
export function gearPlace(w: Ap2World, i: number): { offset: number; types: number[] } {
  const at = GEAR + 8 * i;
  const list = word(w, at + 4) * 0x10000 + word(w, at + 6);
  const types: number[] = [];
  for (let a = list; !(word(w, a) & 0x8000) && types.length < 16; a += 2) types.push(word(w, a));
  return { offset: word(w, at + 2), types };
}

function swapPlace(w: Ap2World, c: Uint8Array, offset: number): void {
  const had = rd(c, offset), held = w.party.held;
  if (had === held) return;
  wr(c, offset, held);
  w.party.held = had;
  if (had) sayThing(w, had);
}
const record = (w: Ap2World, who: number): Uint8Array => w.party.characters[who]!.subarray(0, CHARACTER_BYTES);

/** A click on carried place `i` of character `who`. */
export function packSwap(w: Ap2World, who: number, i: number): void {
  swapPlace(w, record(w, who), packOffset(w, i));
}
/** A click on worn place `i`: only the listed item types go there. */
export function gearSwap(w: Ap2World, who: number, i: number): void {
  const place = gearPlace(w, i);
  if (w.party.held) {
    const type = rd(w.files.itemDesc, DESC_BYTES * rd(thing(w, w.party.held), 0) + 0x18) & 0xf;
    if (!place.types.includes(type)) { say(w, SAY_DOES_NOT_FIT); return; }
  }
  swapPlace(w, record(w, who), place.offset);
}
