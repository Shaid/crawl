/**
 * Things in flight in Lands of Lore (unit `0b6b`): the launch (`032f`), one step (`0472`), what is struck (`00f9`),
 * the fall to the floor (`0272`, `0006`), the timer that moves them (`0bbc:040b`), and who launches: a monster's
 * ranged attack (`0d6c:1630`), the party's throw (`0ca0:01cf`) and script function 114. Compared with the program in
 * `rules_oracle/turns.py flying`.
 *
 * Eight records of 17 bytes at DS:4dcc: +0 in use, +1 type (0 a thing that stays where it falls, 1 one that is gone),
 * +2 who launched it, +4 the item, +6 x, +8 y, +0xa height, +0xb direction (of eight), +0xc squares of range left,
 * +0xe priority, +0xf what stops it (1 a wall, 2 a monster, 4 the party), +0x10 the walls it cannot pass. A thing in
 * flight lies in its block's list like any other, at a height.
 */
import { drop, placeInLevel, placeOf, remove, drawRemove, type FloorMemory } from './floor.ts';
import { HAND, setHand } from './inventory.ts';
import { makeItem, ITEM, ITEMS } from './party.ts';
import { monsterAt, moveMonster, room, setState } from './monsters.ts';
import { ahead, type TurnMemory } from './monster-turn.ts';
import { experience, nearest } from './monster-blow.ts';
import type { AttackHost } from './attack.ts';

export const FLYING = 0x4dcc, FLY_SLOT = 0x11, FLY_SLOTS = 8;
/** the program's timer record 4 (DS:2298): a period of one of its 60 Hz ticks */
export const FLY_PERIOD = 1;

export interface FlyHost extends AttackHost {
  /** `07bc:047f` with event 0x8000: the thing's own script, told whom it has reached */
  struck(member: number, item: number, target: number): void;
}

const PARTY = 0x7fd0, PARTY_X = 0x7fd2, PARTY_Y = 0x7fd4, DIR = 0x7fdf, WINDOW = 0x7fd6, SHOWN = 0x7fe3, THROWN = 0x7fb6;
const RECORDS = 0x362d, RECORD = 0x82, NONE = 0xffff;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const slotAt = (n: number) => FLYING + n * FLY_SLOT;
const word = (g: TurnMemory, at: number) => g.ds[at]! | (g.ds[at + 1]! << 8);
const setWord = (g: TurnMemory, at: number, v: number) => { g.ds[at] = v & 0xff; g.ds[at + 1] = (v >> 8) & 0xff; };
const itemByte = (g: TurnMemory, item: number, o: number) => g.fs[ITEMS + item * ITEM + o]!;
const itemWord = (g: TurnMemory, item: number, o: number) => itemByte(g, item, o) | (itemByte(g, item, o + 1) << 8);
const kindFlags = (g: TurnMemory, item: number, h: FlyHost) =>
  h.kindByte(itemWord(g, item, 0x0c), 3) | (h.kindByte(itemWord(g, item, 0x0c), 4) << 8);
const blockOfPlace = (x: number, y: number) => (((y & 0xff00) >> 3) | (x >> 8)) & 0xffff;
/** `0845:04af` */
const gap = (g: TurnMemory, x: number, y: number) =>
  s16((Math.abs(s16(g.u16(PARTY_X) - x)) + Math.abs(s16(g.u16(PARTY_Y) - y))) & 0xffff);

/** out of the lists of the block of a place (`080e:013c`, `02f5`) */
function lift(g: FloorMemory, block: number, item: number): void {
  remove(g, block, item);
  drawRemove(g, block, item);
}

/** `0b6b:0006`: the thing is put where the record says: at its height, or on the floor; a spell's thing is gone there */
function place(g: TurnMemory, at: number, h: FlyHost): void {
  const type = s8(g.ds[at + 1]!), height = g.ds[at + 0x0a]!, item = word(g, at + 4), x = word(g, at + 6), y = word(g, at + 8);
  if (type !== 0 && type !== 1) return;
  if (type === 1 && !height) {
    h.deleteItem(item);
    h.redraw?.(blockOfPlace(x, y));
    return;
  }
  drop(g as unknown as FloorMemory, item, x, y, s8(height) & 0xffff, type === 0 && !height, h as never);
}

/** `070c:0322`: of all thirty monsters that are not dying, the nearest to a place */
export function nearestMonster(g: TurnMemory, x: number, y: number): number {
  let best = 0x7fff, found = NONE;
  for (let n = 0; n < 30; n++) {
    const a = monsterAt(n);
    if (s8(g.f8(a + 0x14)) >= 13) continue;
    const d = s16((Math.abs(s16(x - g.f16(a + 7))) + Math.abs(s16(y - g.f16(a + 9)))) & 0xffff);
    if (d < best) { best = d; found = 0x8000 | n; }
  }
  return found;
}

/** `0b6b:00f9`: what was in the way is struck: 1 the wall ahead (its square's script), 2 monsters, 4 the party */
function strikeAt(g: TurnMemory, at: number, x: number, y: number, what: number, h: FlyHost): void {
  const owner = word(g, at + 2), item = word(g, at + 4), block = itemWord(g, item, 5);
  const area = () => !!(kindFlags(g, item, h) & 0x4000);
  if (what === 1) {
    const front = (block + g.u16(0x2236 + 2 * (s8(g.ds[at + 0x0b]!) >> 1))) & 0x3ff;
    h.blockScript(front, 0x8000, item);
  } else if (what === 2) {
    if (area()) {
      for (let id = g.u16(0x8207 + 10 * block), n = 0; id & 0x8000 && n < 30; n++) {
        const next = g.f16(monsterAt(id & 0x7fff));
        h.struck(owner, item, id);
        id = next;
      }
    } else h.struck(owner, item, nearestMonster(g, x, y));
  } else if (what === 4) {
    setWord(g, 0x20d3, 1);
    if (area()) { for (let m = 0; m < 4; m++) if (g.f16(RECORDS + RECORD * m) & 1) h.struck(owner, item, m); }
    else h.struck(owner, item, nearest(g, x, y) & 0xffff);
  }
}

/** `0b6b:0272`: the flight ends; `what` stopped it (1, 2, 4) at the place it was about to enter, or 8: nothing did */
export function land(g: TurnMemory, at: number, x: number, y: number, what: number, h: FlyHost): void {
  lift(g as unknown as FloorMemory, blockOfPlace(word(g, at + 6), word(g, at + 8)), word(g, at + 4));
  if (what === 1) { x = word(g, at + 6); y = word(g, at + 8); }
  const type = s8(g.ds[at + 1]!);
  if (type === 0 || type === 1) {
    strikeAt(g, at, x, y, what, h);
    setWord(g, at + 6, (x & 0xffc0) | 0x40);
    setWord(g, at + 8, (y & 0xffc0) | 0x40);
    g.ds[at + 0x0a] = 0;
    place(g, at, h);
  }
  g.ds[at] = 0;
}

/** `0b6b:0472`: one step of a flying thing (32 of a square's 256) */
export function step(g: TurnMemory, at: number, h: FlyHost): void {
  const item = word(g, at + 4);
  const [x, y] = ahead(g, word(g, at + 6), word(g, at + 8), s8(g.ds[at + 0x0b]!));
  // (the program looks the size up in the table of kinds by the item's number, not by its kind: kept. Past the
  // table's end it reads whatever lies there; the port takes no flag then)
  const size = h.kindByte(item, 4) & 0x40 ? 0x100 : 0x3f;
  const what = room(g, x, y, size, s8(g.ds[at + 0x0f]!), s8(g.ds[at + 0x10]!));
  if (what) { land(g, at, x, y, what, h); return; }
  g.ds[at + 0x0c] = (g.ds[at + 0x0c]! - 1) & 0xff;
  if (!g.ds[at + 0x0c]) { land(g, at, x, y, 8, h); return; }
  // `008a`: out of the old square, into the new one
  const old = blockOfPlace(word(g, at + 6), word(g, at + 8));
  lift(g as unknown as FloorMemory, old, word(g, at + 4));
  setWord(g, at + 6, x);
  setWord(g, at + 8, y);
  place(g, at, h);
  h.redraw?.(old);
}

/** `0bbc:040b`, the timer: every thing in flight takes a step */
export function flyingTimer(g: TurnMemory, h: FlyHost): void {
  for (let n = 0; n < FLY_SLOTS; n++) if (g.ds[slotAt(n)]) step(g, slotAt(n), h);
}
export const anyFlying = (g: { ds: Uint8Array }) => Array.from({ length: FLY_SLOTS }, (_, n) => g.ds[slotAt(n)]!).some(v => v);

/** `0b6b:032f`: an item is sent off. With all eight records in use, the one farthest from the party (farther than the
 *  new one) is ended first. `owner` is a member's number, a monster's (bit 15) or 0xffff */
export function launch(g: TurnMemory, type: number, item: number, x: number, y: number, height: number, dir: number, owner: number, priority: number, h: FlyHost): boolean {
  let best = gap(g, x, y), farthest = -1, n = 0;
  for (; n < FLY_SLOTS; n++) {
    const at = slotAt(n);
    if (!g.ds[at]) { best = -1; break; }
    const d = gap(g, word(g, at + 6), word(g, at + 8));
    if (d > best) { best = d; farthest = n; }
  }
  if (best !== -1 && farthest !== -1) {
    n = farthest;
    // (the program passes the new thing's place, so the old one is looked for on the wrong square: kept)
    land(g, slotAt(n), x, y, 8, h);
  }
  if (n === FLY_SLOTS) return false;
  const at = slotAt(n);
  g.ds[at] = 1;
  g.ds[at + 1] = type & 0xff;
  setWord(g, at + 4, item);
  setWord(g, at + 6, x);
  setWord(g, at + 8, y);
  g.ds[at + 0x0a] = height & 0xff;
  g.ds[at + 0x0b] = dir & 0xff;
  g.ds[at + 0x0c] = 0xff;
  setWord(g, at + 2, owner);
  g.ds[at + 0x0f] = 7;
  g.ds[at + 0x10] = 2;
  g.ds[at + 0x0e] = priority & 0xff;
  if ((owner & 0xffff) !== NONE) {
    if (owner & 0x8000) g.ds[at + 0x0f]! &= 0xfd;
    else {
      g.ds[at + 0x0f]! &= 0xfb;
      experience(g, owner, 1, 2, h);
    }
  }
  place(g, at, h);
  return true;
}

/** `0d6c:1630`, the part that sends something off: `code` bits 14 and 15; `facing` (of four) is the line of sight */
export function monsterShot(g: TurnMemory, at: number, code: number, facing: number, h: FlyHost): void {
  const item = makeItem(g, code & 0x3fff, 0);
  if (!item) return;
  if (!launch(g, code & 0x4000 ? 0 : 1, item, g.f16(at + 7), g.f16(at + 9), 0x0c, facing << 1,
    0x8000 | (s8(g.f8(at + 0x16)) & 0xffff), 0x3f, h)) h.deleteItem(item);
}

/** `0ca0:01cf`: a click in the upper view with something in the hand throws it */
export function throwHand(g: TurnMemory, h: FlyHost): boolean {
  if (g.u16(WINDOW) & 1) return false;
  const dir = g.u16(DIR), front = (g.u16(PARTY) + g.u16(0x2236 + 2 * dir)) & 0x3ff;
  const wall = s8(g.u8(0x8203 + 10 * front + (dir ^ 2)));
  if (g.u8((0x531e + wall) & 0xffff) & 2) return false;
  const item = g.u16(HAND);
  if (!item) return false;
  const [x, y] = placeOf(g.u16(PARTY), 0x80, 0x80);
  if (!launch(g, 0, item, x, y, 0x0c, dir << 1, s8(g.u8(SHOWN)) & 0xffff, 0x3f, h)) return false;
  h.cry?.(0x12);
  setHand(g as never, 0, h);
  g.w16(THROWN, 1);
  return true;
}

/** script function 114 (`0fbe:2188`): type, item, block, x and y within it, height, direction (of four), a word the
 *  program does not use, and the owner; with the owner's bit 15 the offsets are used, else the block's middle */
export function launchNative(g: TurnMemory, a: readonly number[], h: FlyHost): number {
  const own = a[8]! & 0x8000;
  const [x, y] = placeOf(a[2]!, own ? a[3]! : 0x80, own ? a[4]! : 0x80);
  if (launch(g, a[0]!, a[1]!, x, y, a[5]!, a[6]! << 1, a[8]!, 0x3f, h)) return 1;
  h.deleteItem(a[1]!);
  return 0;
}

/**
 * Script function 117 (`0fbe:22fb`): what lies on block `from` goes to block `to` of `level`. With `things` the items
 * that may be picked up move (with `tell`, the new square's script hears of each when it is on this level); with
 * `monsters` the monsters there are taken off the level. 1 when anything was done
 */
export function moveContents(g: TurnMemory, from: number, to: number, level: number, monsters: number, tell: number, things: number, far: (seg: number, ofs: number) => number, h: FlyHost): number {
  let done = 0;
  for (let id = g.u16(0x8207 + 10 * from), n = 0; id && n < 500; n++) {
    if (id & 0x8000) {
      const a = monsterAt(id & 0x7fff);
      id = g.f16(a);
      if (!monsters) continue;
      setState(g, a, 14, far, h);
      h.redraw?.(g.f16(a + 5));
      moveMonster(g, a, 0, 0, h);
      done = 1;
      continue;
    }
    const item = id;
    id = itemWord(g, item, 0);
    if (!(itemWord(g, item, 0x0e) & 0x4000) || !things) continue;
    placeInLevel(g as unknown as FloorMemory, item, level, to, itemWord(g, item, 7) & 0xff, itemWord(g, item, 9) & 0xff, itemByte(g, item, 4), h as never);
    if (tell && s8(g.ds[0x7fe5]!) === s16(level)) h.blockScript(to, 0x80, item);
    done = 1;
  }
  return done;
}

/** `2d2c:1e74`, on leaving a level: the things that would stay on the floor come down where they are */
export function landThrown(g: TurnMemory, h: FlyHost): void {
  for (let n = 0; n < FLY_SLOTS; n++) {
    const at = slotAt(n);
    if (g.ds[at] && !g.ds[at + 1]) land(g, at, word(g, at + 6), word(g, at + 8), 1, h);
  }
}
