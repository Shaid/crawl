/**
 * Things on the floor in Lands of Lore: ports of the block lists (unit `080e`), dropping and unlinking (`07bc`),
 * placing into a level (`130a:0052`, script function 17), a level's storing and replacing of its things, the view's
 * item pass (`2cda` +0x1655 with +0x0c8f and +0x0d63), the pick page (+0x23c2) and the two clicks on the view
 * (`0ca0:07e9`, `0ca0:08af`). Compared with the program in `rules_oracle/floor.py`.
 *
 * An object is an item (16 bytes from 1cfd in the far segment) or, with bit 15 set, a monster (46 bytes from 15fa).
 * Both begin alike: +0 the next of a block's list, +2 the next of its draw list, +4 height, +5 block, +7 x, +9 y.
 * A block record (10 bytes from 8203 in the data segment) has its list at +4, its draw list at +6 and at +8 the
 * direction the draw list was sorted for (5: none).
 */
import { HAND, kindOf, setHand, type HandHost, type HandMemory } from './inventory.ts';
import { ITEM, ITEMS } from './party.ts';
import { scaled, VIEW_SEG, BLOCKS } from './view-draw.ts';
import { FLYING, FLY_SLOT, FLY_SLOTS } from './flying.ts';

export interface FloorMemory extends HandMemory { ds: Uint8Array; u8(a: number): number; w8(a: number, v: number): void }
export interface FloorHost extends HandHost {
  /** `0845:1343`: the block's level script, told that `item` came (0x80) or went (0x100) */
  blockScript(block: number, flags: number, item: number): void;
}
const MONSTERS = 0x15fa, MONSTER = 0x2e, ITEM_COUNT = 400, LEVEL = 0x7fe5, DIR = 0x7fdf, PARTY = 0x7fd0, PARTY_X = 0x7fd2;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;

/** a word somewhere in one of the two segments: a list's head or a record's link */
interface Ref { b: Uint8Array; at: number }
const get = (r: Ref) => r.b[r.at]! | (r.b[r.at + 1]! << 8);
const set = (r: Ref, v: number) => { r.b[r.at] = v & 0xff; r.b[r.at + 1] = (v >> 8) & 0xff; };

/** `080e:000b`: where an object's record begins in the far segment */
export const objectAt = (id: number) => (id & 0x8000 ? MONSTERS + (id & 0x7fff) * MONSTER : ITEMS + id * ITEM);
const next = (g: FloorMemory, id: number): Ref => ({ b: g.fs, at: objectAt(id) });
const drawn = (g: FloorMemory, id: number): Ref => ({ b: g.fs, at: objectAt(id) + 2 });
const byte = (g: FloorMemory, id: number, at: number) => g.fs[objectAt(id) + at]!;
const word = (g: FloorMemory, id: number, at: number) => get({ b: g.fs, at: objectAt(id) + at });
const setByte = (g: FloorMemory, id: number, at: number, v: number) => { g.fs[objectAt(id) + at] = v & 0xff; };
const setWord = (g: FloorMemory, id: number, at: number, v: number) => set({ b: g.fs, at: objectAt(id) + at }, v);
const block = (b: number) => BLOCKS + 10 * b;
const listOf = (g: FloorMemory, b: number): Ref => ({ b: g.ds, at: block(b) + 4 });
const drawList = (g: FloorMemory, b: number): Ref => ({ b: g.ds, at: block(b) + 6 });

/** `080e:005f`: into a list, behind the monsters at its head */
export function insert(g: FloorMemory, b: number, id: number): void {
  let p = listOf(g, b);
  for (let n = 0; get(p) & 0x8000 && n < 500; n++) p = next(g, get(p));
  set(next(g, id), get(p));
  setByte(g, id, 0x0b, 0xff);
  set(p, id);
}

/** `080e:00b4`: an object with its own chain goes in front of what the list holds */
export function prepend(g: FloorMemory, b: number, id: number): void {
  let p = listOf(g, b);
  for (let n = 0; get(p) & 0x8000 && n < 500; n++) p = next(g, get(p));
  setByte(g, id, 0x0b, 0xff);
  const old = get(p);
  if (old === id) return;
  set(p, id);
  p = next(g, id);
  for (let n = 0; get(p) && n < 500; n++) p = next(g, get(p));
  set(p, old);
}

/** `080e:013c`: out of a block's list */
export function remove(g: FloorMemory, b: number, id: number): void {
  let p = listOf(g, b);
  for (let n = 0; get(p) && n < 500; n++) {
    if (get(p) === id) { set(p, get(next(g, id))); set(next(g, id), 0); return; }
    p = next(g, get(p));
  }
}

/** `080e:01a6`: the `n`-th item of a draw list (from 1), monsters not counted; 0xffff when there is none */
export function nthDrawn(g: FloorMemory, b: number, n: number): number {
  let p = drawList(g, b);
  for (let i = 0; get(p) && i < 500; i++) {
    const id = get(p);
    if (!(id & 0x8000) && !(--n & 0xffff)) return id;
    p = drawn(g, id);
  }
  return 0xffff;
}

/** `1aff:0341`: a place as seen from the party: how far to the right and how far ahead */
export function seenFrom(px: number, py: number, x: number, y: number, dir: number): [number, number] {
  const right = (x - px) & 0xffff, ahead = (py - y) & 0xffff, neg = (v: number) => -v & 0xffff;
  if (!dir) return [right, ahead];
  if (dir === 2) return [neg(right), neg(ahead)];
  return dir === 1 ? [neg(ahead), right] : [ahead, neg(right)];
}
const seen = (g: FloorMemory, id: number, dir: number) => seenFrom(g.u16(PARTY_X), g.u16(PARTY_X + 2), word(g, id, 7), word(g, id, 9), dir);
/** `080e:01f3`: the order of the draw list: height first, then the farther one */
const drawKey = (g: FloorMemory, id: number, dir: number) => (((byte(g, id, 4) << 12) | ((0xfff - Math.max(0, s16(seen(g, id, dir)[1]))) & 0xffff)) << 16) >> 16;

/** `080e:0245`: into a block's draw list; `ties` puts an equal one in front of those already there */
export function drawInsert(g: FloorMemory, dir: number, id: number, b: number, ties: boolean): void {
  if (s8(g.ds[block(b) + 8]!) !== s16(dir)) { g.ds[block(b) + 8] = 5; return; }
  const key = drawKey(g, id, dir);
  let p = drawList(g, b);
  for (let n = 0; get(p) && n < 500; n++) {
    const other = drawKey(g, get(p), dir);
    if (ties ? other >= key : other > key) break;
    p = drawn(g, get(p));
  }
  set(drawn(g, id), get(p));
  set(p, id);
}

/** `080e:02f5`: out of a block's draw list */
export function drawRemove(g: FloorMemory, b: number, id: number): void {
  if (g.ds[block(b) + 8] === 5) return;
  let p = drawList(g, b);
  for (let n = 0; get(p) && n < 500; n++) {
    if (get(p) === id) { set(p, get(drawn(g, id))); set(drawn(g, id), 0); return; }
    p = drawn(g, get(p));
  }
}

/** `1aff:030e`: a block and the offsets within it as a place */
export const placeOf = (b: number, xoff: number, yoff: number): [number, number] =>
  [(((b & 0x1f) << 8) | (xoff & 0xffff)) & 0xffff, ((((b & 0xffe0) << 3) & 0xffff) | (yoff & 0xffff)) & 0xffff];
/** `1aff:039a`: the block of a place */
export const blockAt = (x: number, y: number) => (((y & 0xff00) >> 3) | (x >> 8)) & 0xffff;

/** `07bc:0272`: an item comes to lie at a place; `exact` keeps the place, else it goes to the square's quarter */
export function drop(g: FloorMemory, id: number, x: number, y: number, height: number, script: boolean, h: FloorHost): void {
  if (!(height & 0xffff)) { x = (x & 0xffc0) | 0x40; y = (y & 0xffc0) | 0x40; }
  const b = blockAt(x, y);
  setWord(g, id, 7, x); setWord(g, id, 9, y); setWord(g, id, 5, b); setByte(g, id, 4, height);
  setWord(g, id, 0x0e, script ? word(g, id, 0x0e) | 0x4000 : word(g, id, 0x0e) & 0xbfff);
  insert(g, b, id);
  drawInsert(g, g.u16(DIR), id, b, false);
  if (script) h.blockScript(b, 0x80, id);
}

/** `07bc:0367`: an item leaves its block */
export function unlink(g: FloorMemory, id: number, b: number, h: FloorHost): void {
  remove(g, b, id);
  drawRemove(g, b, id);
  h.blockScript(b, 0x100, id);
  setWord(g, id, 5, 0);
  setByte(g, id, 0x0b, 0);
}

/** `130a:0052` (script function 17): puts an item on a square of a level, this one or another */
export function placeInLevel(g: FloorMemory, id: number, level: number, b: number, xoff: number, yoff: number, height: number, h: FloorHost): void {
  const [x, y] = placeOf(b, xoff, yoff);
  setWord(g, id, 7, x); setWord(g, id, 9, y);
  if (word(g, id, 5)) unlink(g, id, word(g, id, 5), h);
  if (s8(g.ds[LEVEL]!) === s16(level)) { drop(g, id, word(g, id, 7), word(g, id, 9), height, true, h); return; }
  setByte(g, id, 0x0b, level); setWord(g, id, 5, b); setByte(g, id, 4, height);
  setWord(g, id, 0x0e, word(g, id, 0x0e) | 0x4000);
}

/** on leaving a level (`58bb` +0x10d5): each block's items are stamped with level and block, and taken off it */
export function storeLevel(g: FloorMemory): void {
  for (let b = 0; b < 0x400; b++) {
    g.ds[block(b) + 8] = 5;
    let p = listOf(g, b);
    for (let n = 0; get(p) & 0x8000 && n < 500; n++) p = next(g, get(p));
    if (!get(p)) continue;
    // the program walks no further than the first item: the rest stay chained to it
    setByte(g, get(p), 0x0b, g.ds[LEVEL]!);
    setWord(g, get(p), 5, b);
    set(p, 0);
  }
}

/** on entering a level (`58bb` +0x1172): the items stored for it go back onto their blocks */
export function placeLevel(g: FloorMemory): void {
  for (let i = 0; i < ITEM_COUNT; i++) {
    if (byte(g, i, 0x0b) === g.ds[LEVEL]) {
      const b = word(g, i, 5);
      prepend(g, b, i);
      g.ds[block(b) + 8] = 5;
    }
    // (every record's draw link is cleared, placed here or not)
    setWord(g, i, 2, 0);
  }
}

// ---- the view -----------------------------------------------------------------------------------------------------

export interface FloorView {
  g: FloorMemory;
  /** a byte of the program's image at a load-relative segment */
  far(seg: number, ofs: number): number;
  height(ptr: number): number;
  kind: HandHost['kind'];
  /** the program's pointer to an item kind's picture on the floor (`ITEMSHP.SHP`; kinds with flag 0x40 are in
   *  `GAMESHP.SHP`, its list at far 00a6) */
  picture(game: boolean, index: number): number;
  /** the pointer to a picture of a thing in flight (`THROWN.SHP`, DS:4e54) */
  flyer(index: number): number;
  /** `2cda` +0x120b: a monster of the list (not ported) */
  monster?(id: number): void;
}
/** what `1fd6:000a` is asked to draw; the place is the shape's middle. `value` (the pick page) paints it one colour */
export interface ItemDraw { ptr: number; x: number; y: number; flags: number; table: number; sw: number; sh: number; value?: number }

const TABLES_37B1 = 0x27b1;

const kindByte = (v: FloorView, id: number, at: number) => v.kind(kindOf(v.g, id))?.[at] ?? 0;
const kindFlags = (v: FloorView, id: number) => kindByte(v, id, 3) | (kindByte(v, id, 4) << 8);
/** an item still flying, which the program draws with other pictures (`flightLook`) */
const flying = (v: FloorView, id: number) => !!(kindFlags(v, id) & 0x1000) && !(word(v.g, id, 0x0e) & 0xc000);

/** +0x0c8f and +0x0d63 for one item; one behind the party is asked for with no place and no size */
/**
 * How a thing in flight looks (`2cda` +0x1791): by the side it is seen from, a shape out of its kind's record at
 * 24dc:0082, with the record's marks (1 mirrored, 0x1000 see-through, 2 upside down in the drawer's own flags). A
 * thing that no flight holds is not drawn.
 */
function flightLook(v: FloorView, id: number): { index: number; marks: number } | null {
  const g = v.g, ds = g.ds;
  const n = kindFlags(v, id) & 0x800 ? 7 : kindByte(v, id, 2);
  const rec = (at: number) => v.far(0x24dc, 0x82 + 10 * n + at) | (v.far(0x24dc, 0x83 + 10 * n + at) << 8);
  let slot = 0;
  while (slot < FLY_SLOTS && !(ds[FLYING + FLY_SLOT * slot] && g.u16(FLYING + FLY_SLOT * slot + 4) === id)) slot++;
  if (slot === FLY_SLOTS) return null;
  let marks = rec(6);
  if (rec(8) && (word(g, id, 7) ^ word(g, id, 9)) & 0x20) marks |= rec(8);
  const side = (g.u16(DIR) - (s8(ds[FLYING + FLY_SLOT * slot + 0x0b]!) >> 1)) & 3;
  if (side === 3) marks |= 0x10;
  return { index: rec([2, 4, 0, 4][side]!), marks };
}

function itemDraw(v: FloorView, id: number, value?: number): ItemDraw | null {
  const g = v.g, ds = g.ds, z = byte(g, id, 4);
  const game = !!(kindFlags(v, id) & 0x40), n = kindByte(v, id, 2);
  const flight = flying(v, id) ? flightLook(v, id) : null;
  if (flying(v, id) && !flight) return null;
  const ptr = flight ? v.flyer(flight.index) : v.picture(game, game ? n : v.far(TABLES_37B1, 0x4c + 2 * n));
  if (!ptr) return null;
  const table8 = (at: number) => ds[at]! | (ds[at + 1]! << 8) | (ds[at + 2]! << 16) | (ds[at + 3]! << 24);
  const [right, ahead] = seen(g, id, g.u16(DIR));
  const behind = s16(ahead) < 0, si = behind ? 0 : s16(ahead) >> 5;
  let y = 0, x = 0, s = 0;
  if (!behind) {
    y = ds[0xf0 + si]!;
    x = (scaled(right, ds[0x10e + si]!) + 0xc8) & 0xffff;
    s = v.far(VIEW_SEG.scale, (2 * y - 0x70) & 0xffff) | (v.far(VIEW_SEG.scale, (2 * y - 0x6f) & 0xffff) << 8);
    y = (y - (s16(((v.height(ptr) * s) >>> 8) & 0xffff) >> 1)) & 0xffff;
  }
  // the pick page has its own copy of the scatter table
  const scatter = value === undefined ? 0x53f : 0x6e1;
  const px = s8(ds[scatter + (id & 7)]!) * 2;
  let py = s8(ds[scatter + ((id >> 1) & 7)]!) + 5;
  if (z >= 2) py -= (z - 1) * 6;
  if (flight) py += s16(v.height(ptr)) >> 2;
  if (px) x = (x + scaled(px, s)) & 0xffff;
  if (py) y = (y + scaled(py, s)) & 0xffff;
  const marks = flight?.marks ?? 0;
  const flags = 0x124 | (g.ds[LEVEL] === 0x16 ? 0 : 0x2000) | (marks & 0x10 ? 1 : 0) | (marks & 0x20 ? 0x1000 : 0) | (marks & 0x40 ? 2 : 0);
  if (value !== undefined) return { ptr, x: s16(x), y: s16(y), flags: flags | 0x8000, table: table8(0x7c8e), sw: s, sh: s, value };
  const fade = Math.max(0, Math.min(7, 7 - (Math.trunc(si / 3) - 1)));
  return { ptr, x: s16(x), y: s16(y), flags, table: table8(0x7c72 + 4 * fade), sw: s, sh: s };
}

/** +0x1655: the items of view slot `slot`, in the order of its block's draw list (sorted anew after a turn) */
export function drawItems(v: FloorView, slot: number, draw: (d: ItemDraw) => void): void {
  const g = v.g, at = g.u16(0x4d84 + 4 * slot), b = (at - BLOCKS) / 10;
  if (s8(g.ds[at + 8]!) !== s16(g.u16(DIR))) {
    const head = g.u16(at + 4);
    g.w16(at + 6, 0);
    g.ds[at + 8] = g.ds[DIR]!;
    for (let id = head, n = 0; id && n < 500; id = get(next(g, id)), n++) drawInsert(g, g.u16(DIR), id, b, true);
  }
  for (let id = g.u16(at + 6), n = 0; id && n < 500; n++) {
    if (id & 0x8000) {
      if (slot < 15) v.monster?.(id & 0x7fff);
      id = word(g, id, 2);
      continue;
    }
    if (!(byte(g, id, 4) >= 2 && slot >= 15)) {
      const d = itemDraw(v, id);
      if (d) draw(d);
    }
    id = word(g, id, 2);
  }
}

/**
 * +0x23c2: what can be picked up, drawn each in a colour of its own on the hidden page: the items on the square ahead
 * and on the party's own that lie near enough. `span` sets the window of a view slot.
 */
export function pickDraws(v: FloorView, span: (slot: number) => void, draw: (slot: number, d: ItemDraw) => void): void {
  const g = v.g;
  for (let k = 0; k < 2; k++) {
    const slot = s8(g.ds[0x6e9 + k]!);
    span(slot);
    let value = k * 128 + 1;
    for (let id = g.u16(g.u16(0x4d84 + 4 * slot) + 6), n = 0; id && n < 500; n++) {
      if (id & 0x8000) { id = word(g, id, 2); continue; }
      const near = Math.abs(s16(word(g, id, 7) - g.u16(PARTY_X))) + Math.abs(s16(word(g, id, 9) - g.u16(PARTY_X + 2)));
      if (word(g, id, 0x0e) & 0x4000 && s16(near) < 0x140) {
        const d = itemDraw(v, id, value);
        if (d) draw(slot, d);
      }
      id = word(g, id, 2);
      value++;
    }
  }
}

/** the colour under the mouse on the pick page, looked for around it in the program's order (0: nothing) */
export function pickAt(g: FloorMemory, pixel: (x: number, y: number) => number, x: number, y: number): number {
  for (let i = 0; i < 21; i++) {
    const c = pixel(x + s8(g.ds[0x23bc + i]!), y + s8(g.ds[0x23d1 + i]!));
    if (c) return c;
  }
  return 0;
}

/** `0ca0:07e9` once the colour is read: takes the item up into an empty hand; `front` is the square ahead */
export function pickUp(g: FloorMemory, value: number, front: number, h: FloorHost): boolean {
  if (g.u16(0x7fd6) & 1 || g.u16(HAND) || !value) return false;
  const b = value > 0x80 ? g.u16(PARTY) : front, id = nthDrawn(g, b, value & 0x7f);
  if (id !== 0xffff) {
    unlink(g, id, b, h);
    setHand(g, id, h);
  }
  return true;
}

/** `0ca0:08af`: puts the thing in the hand down in a quarter of the view (0, 1 the party's square; 2, 3 the one ahead) */
export function putDown(v: Pick<FloorView, 'g' | 'far'>, quarter: number, front: number, h: FloorHost): boolean {
  const g = v.g;
  if (g.u16(0x7fd6) & 1 || !g.u16(HAND)) return false;
  let b = g.u16(PARTY);
  if (quarter > 1) {
    const wall = s8(g.ds[block(front) + (g.u16(DIR) ^ 2)]!), flags = g.ds[(0x531e + wall) & 0xffff]!;
    if (!(flags & 0x80) || flags & 2) return true;
    b = front;
  }
  const i = s8(v.far(0x27dd, (g.u16(DIR) << 2) + quarter)) & 0xffff;
  const [x, y] = placeOf(b, g.ds[0x23e6 + i]!, g.ds[0x23ea + i]!);
  drop(g, g.u16(HAND), x, y, 0, true, h);
  setHand(g, 0, h);
  return true;
}
