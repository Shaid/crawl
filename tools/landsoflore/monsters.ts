/**
 * Monsters in Lands of Lore: defining a kind (script function 63), the bookkeeping of a kind's shapes (function 11),
 * placing a monster (function 56 with `0d6c:0338`, `0995`, `0742`, `0073`, `0034`), the colour variants of the frames
 * (`58bb:09cb`) and the view's monster pass (`2cda` +0x120b). Compared with the program in `rules_oracle/monsters.py`.
 *
 * Far segment: 30 monsters of 0x2e bytes from 15fa, kinds of 0x53 bytes from 1b5e, and per shape slot (64 bytes) the 16
 * variant tables' pointers from 40a and the 16 frames' from 4ca; byte 53 + slot is how the frames are chosen. Data
 * segment: from 7672 the parts a monster may wear, 512 bytes a slot (4 parts x 16 frames x a pointer and two words).
 */
import { blockAt, drop, placeOf, remove, seenFrom, type FloorHost, type FloorMemory } from './floor.ts';
import { scaled, VIEW_SEG, BLOCKS } from './view-draw.ts';

export interface MonsterMemory extends FloorMemory {
  f8(a: number): number; f16(a: number): number; fw8(a: number, v: number): void; w16(a: number, v: number): void;
  /** `0845:0636` */
  roll(times: number, pips: number): number;
}
export interface MonsterHost extends FloorHost {
  /** `067a:02f5`: the sound of a monster moving, from a block */
  sound?(id: number, block: number): void;
}

export const MONSTERS = 0x15fa, MONSTER = 0x2e, KINDS = 0x1b5e, KIND = 0x53, SLOT = 0x40;
export const FRAMES = 0x4ca, VARIANTS = 0x40a, ANIM = 0x53, PARTS = 0x7672, BLOOD = 0xbe;
/** the loaded program's far segment, as a monster's pointer to its kind holds it (nothing reads it here) */
const FAR_SEGMENT = 0x3803;
const PARTY = 0x7fd0, PARTY_X = 0x7fd2, PARTY_Y = 0x7fd4, DIR = 0x7fdf, LEVEL = 0x7fe5, PFLAGS = 0x7fda;

const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
const w = (g: MonsterMemory, at: number, v: number) => { g.fw8(at, v); g.fw8(at + 1, v >> 8); };
const dword = (g: MonsterMemory, at: number) => (g.f16(at) | (g.f16(at + 2) << 16)) >>> 0;
const setDword = (g: MonsterMemory, at: number, v: number) => { w(g, at, v & 0xffff); w(g, at + 2, v >>> 16); };
export const monsterAt = (i: number) => MONSTERS + i * MONSTER;
const kindAt = (g: MonsterMemory, at: number) => g.f16(at + 0x21);
/** a percent as a fraction of 256, the program's signed division */
const share = (v: number) => Math.trunc((s16(v) * 256) / 100) & 0xffff;
/** `1aff:0420` */
const mul256 = (a: number, b: number) => (((a & 0xffff) * (b & 0xffff)) >>> 8) & 0xffff;

/** script function 63: `a` are its 42 arguments; `widths` the widths of the 16 frames of the kind's shape slot */
export function defineKind(g: MonsterMemory, a: readonly number[], widths: readonly number[]): void {
  const k = (KINDS + (a[0]! & 0xffff) * KIND) & 0xffff;
  g.fw8(k, a[1]!);
  g.fw8(k + 1, Math.max(0, ...widths.map(s16)));
  w(g, k + 2, share(a[2]!)); w(g, k + 4, 0x100); w(g, k + 6, share(a[3]!)); w(g, k + 8, a[4]!);
  for (let i = 0; i < 4; i++) w(g, k + 0xa + 2 * i, share(a[5 + i]!));
  w(g, k + 0x12, 0);
  for (let i = 0; i < 8; i++) w(g, k + 0x18 + 2 * i, a[9 + i]!);
  for (let i = 0; i < 8; i++) w(g, k + 0x28 + 2 * i, share(a[17 + i]!));
  w(g, k + 0x14, k + 2); w(g, k + 0x16, FAR_SEGMENT);
  w(g, k + 0x38, a[25]!); w(g, k + 0x3a, a[26]!); w(g, k + 0x3e, a[27]!);
  g.fw8(k + 0x3c, 1);
  w(g, k + 0x40, a[28]!); w(g, k + 0x40, a[29]!);
  for (let i = 0; i < 5; i++) w(g, k + 0x42 + 2 * i, a[30 + i]!);
  for (let i = 0; i < 2; i++) g.fw8(k + 0x4c + i, a[35 + i]!);
  for (let i = 0; i < 2; i++) g.fw8(k + 0x4e + i, a[37 + i]!);
  for (let i = 0; i < 3; i++) g.fw8(k + 0x50 + i, a[39 + i]!);
}

/** what a loaded shape file leaves behind: the pointers to the 16 frames, their variant tables and the worn parts (0:
 *  the file has none), with the two words the program reads from a part's shape */
export interface ShapeSet {
  frames: readonly number[]; variants: readonly number[];
  parts: readonly (readonly [ptr: number, second: number, first: number])[];
}
/** `58bb:0baa` after the files are read (script function 11) */
export function setShapes(g: MonsterMemory, slot: number, anim: number, set: ShapeSet): void {
  for (let i = 0; i < 16; i++) {
    setDword(g, slot * SLOT + FRAMES + 4 * i, set.frames[i] ?? 0);
    setDword(g, slot * SLOT + VARIANTS + 4 * i, set.variants[i] ?? 0);
  }
  for (let p = 0; p < 4; p++) for (let i = 0; i < 16; i++) {
    const at = (slot * 512 + p * 128 + i * 8 + PARTS) & 0xffff, [ptr, second, first] = set.parts[16 * p + i] ?? [0, 0, 0];
    g.w16(at, ptr & 0xffff); g.w16(at + 2, ptr >>> 16); g.w16(at + 4, second); g.w16(at + 6, first);
  }
  g.fw8(ANIM + slot, anim);
}

/**
 * `58bb:09cb`: the eight colour variants of a frame. `strip` is shape 16 drawn at the top left of an empty page: column
 * 0 holds the colours that may change, columns 1 to 8 what each variant makes of them (0: the colour stays). `record`
 * is the frame's bytes from its colour count on. The result is 8 tables of `count` colours.
 */
export function variantTables(strip: (x: number, y: number) => number, record: ArrayLike<number>): Uint8Array {
  const count = record[0] ?? 0, colours = Array.from({ length: count }, (_, i) => record[1 + i] ?? 0);
  const rows = colours.map(c => { for (let y = 0; y < 64; y++) if (strip(0, y) === c) return y; return -1; });
  const out = new Uint8Array(8 * count);
  for (let v = 0; v < 8; v++) out.set(colours.map((c, i) => (rows[i]! < 0 ? 0 : strip(v + 1, rows[i]!)) || c), v * count);
  return out;
}

// ---- placing ------------------------------------------------------------------------------------------------------

/** `0845:0cf7` with no direction: a marked block, or a wall on any side with one of the flag bits */
function walled(g: MonsterMemory, b: number, mask: number): boolean {
  const at = BLOCKS + 10 * b;
  if (g.u8(at + 9) & 0x10) return true;
  for (let d = 0; d < 4; d++) if (g.u8((0x531e + s8(g.u8(at + d))) & 0xffff) & mask) return true;
  return false;
}

/** `0d6c:0278`: what stands in the way of a thing of this size on one block: 1 a wall, 2 a monster, 0 nothing */
function inTheWay(g: MonsterMemory, b: number, x: number, y: number, size: number, what: number, mask: number): number {
  if (b === g.u16(PARTY)) what &= ~1;
  if (what & 1) {
    g.w16(0x4d5e, b);
    if (walled(g, b, mask)) return 1;
    g.w16(0x4d5e, 0);
  }
  if (what & 2) {
    let id = g.u16(BLOCKS + 10 * b + 4);
    for (let n = 0; id & 0x8000 && n < 500; n++) {
      const at = monsterAt(id & 0x7fff);
      if (s8(g.f8(at + 0x14)) < 13) {
        const far = (Math.abs(s16(x) - s16(g.f16(at + 7))) + Math.abs(s16(y) - s16(g.f16(at + 9)))) & 0xffff;
        if (s16(size + s8(g.f8(kindAt(g, at) + 1))) > s16(far)) return 2;
      }
      id = g.f16(at);
    }
  }
  return 0;
}

/** `0d6c:0338`: is there room for a thing of this size at a place? 0 yes, else what is in the way (4: the party) */
export function room(g: MonsterMemory, x: number, y: number, size: number, what: number, mask: number): number {
  g.w16(0x4d60, 0);
  const at = (bx: number, by: number) => inTheWay(g, blockAt(bx & 0xffff, by & 0xffff), x, y, size, what, mask);
  const party = (bx: number, by: number) => !!(what & 4) && blockAt(bx & 0xffff, by & 0xffff) === g.u16(PARTY);
  let r = at(x, y);
  if (r) return r;
  if (party(x, y)) return 4;
  /** the neighbour the thing reaches into across one axis: how far, which way (0: none) */
  const over = (v: number): [number, number] => {
    const step = v & 0x80 ? 1 : -1, edge = (v & 0xff) + step * size;
    return edge & 0xff00 ? [(v + step * size) & 0xffff, step] : [v, 0];
  };
  const [nx, dx] = over(x), [ny, dy] = over(y);
  if (dx) {
    g.w16(0x4d60, dx > 0 ? 2 : 6);
    if ((r = at(nx, y))) return r;
    if (party(x + dx, y)) return 4;
  }
  if (!dy) return 0;
  g.w16(0x4d60, dy > 0 ? 4 : 0);
  if ((r = at(x, ny))) return r;
  if (party(x, y + dy)) return 4;
  if (!dx) return 0;
  if ((r = at(nx, ny))) return r;
  return party(x + dx, y + dy) ? 4 : 0;
}

/** `1afa:0010`: which of the eight directions leads from one place to another */
export function direction(far: (seg: number, ofs: number) => number, x: number, y: number, tx: number, ty: number): number {
  let code = 0, up = s16(y - ty), right = s16(tx - x);
  if (up < 0) { code = 1; up = -up; }
  code <<= 1;
  if (right < 0) { code++; right = -right; }
  let big = up & 0xffff, small = right & 0xffff;
  const wide = small >= big;
  if (wide) [big, small] = [small, big];
  code = (code << 1) | (wide ? 0 : 1);
  code = (code << 1) | (small < ((big + 1) >>> 1) ? 1 : 0);
  return far(0x1afa, code);
}

/** `0d6c:0073`: turn to face a direction; the facing of the pictures follows the even ones at once */
export function turn(g: MonsterMemory, at: number, d: number): void {
  g.fw8(at + 0x17, d);
  if (!(d & 1) || s8(g.f8(at + 0x17)) - 2 * s8(g.f8(at + 0x18)) >= 2) g.fw8(at + 0x18, s8(g.f8(at + 0x17)) >> 1);
}

/** `0d6c:0742`: the monster goes to a place, changing its block's list */
export function moveMonster(g: MonsterMemory, at: number, x: number, y: number, h: MonsterHost): void {
  let moved = true;
  const old = g.f16(at + 5), id = (0x8000 | s8(g.f8(at + 0x16))) & 0xffff;
  if (old) {
    remove(g, old, id);
    g.ds[BLOCKS + 10 * old + 8] = 5;
  } else moved = false;
  const b = blockAt(x, y);
  w(g, at + 5, b);
  if (g.f16(at + 7) !== x || g.f16(at + 9) !== y) {
    w(g, at + 7, x); w(g, at + 9, y);
    g.fw8(at + 0x13, (g.f8(at + 0x13) + 1) & 3);
  }
  if (!b) return;
  w(g, monsterAt(id & 0x7fff), g.u16(BLOCKS + 10 * b + 4));
  g.w16(BLOCKS + 10 * b + 4, id);
  g.ds[BLOCKS + 10 * b + 8] = 5;
  const k = kindAt(g, at), noise = g.f8(k + 0x50);
  if (!noise || !moved) return;
  const step = !!(g.f16(k + 0x3e) & 0x100) && !!(g.f8(at + 0x13) & 1);
  if (!step && b === old) return;
  if (b !== old) h.blockScript(b, 0x800, s8(g.f8(at + 0x16)) & 0xffff);
  if (!(g.u16(0x7fd6) & 1)) h.sound?.(noise, b);
}

/** `0d6c:0034`: what a monster carried is put down where it is */
export function dropCarried(g: MonsterMemory, at: number, h: MonsterHost): void {
  let id = g.f16(at + 0x28);
  for (let n = 0; id && n < 400; n++) {
    const after = g.f16(0x1cfd + 16 * id);
    drop(g, id, g.f16(at + 7), g.f16(at + 9), 0, true, h);
    id = after;
  }
}

/** `0d6c:0995`: a monster changes its state */
export function setState(g: MonsterMemory, at: number, state: number, far: (seg: number, ofs: number) => number, h: MonsterHost): void {
  if (s8(g.f8(at + 0x14)) === 13 && state !== 14) return;
  const px = g.u16(PARTY_X), py = g.u16(PARTY_Y);
  if (state === 7) { w(g, at + 0xc, px); w(g, at + 0xe, py); }
  if (g.f8(at + 0x14) === 1 && state === 7) {
    // one that wakes wakes all that wait as it did
    for (let i = 0; i < 30; i++) {
      const m = monsterAt(i);
      if (g.f8(m + 0x14) !== 1) continue;
      g.fw8(m + 0x14, state); g.fw8(m + 0x15, 0);
      w(g, m + 0xc, px); w(g, m + 0xe, py);
      turn(g, m, direction(far, g.f16(m + 7), g.f16(m + 9), px, py));
    }
    return;
  }
  g.fw8(at + 0x14, state); g.fw8(at + 0x15, 0);
  if (state === 14) w(g, at + 0x1d, 0);
  if (state !== 13 || !(g.f16(at + 0x19) & 0x20)) return;
  g.fw8(at + 0x14, 0);
  dropCarried(g, at, h);
  if (g.u8(LEVEL) !== 0x1d) setState(g, at, 14, far, h);
  h.blockScript(0x404, 0xffff, s8(g.f8(at + 0x16)) & 0xffff);
  if (g.f8(at + 0x14) === 14) moveMonster(g, at, 0, 0, h);
}

/** `070c:012a` for a monster: a number divided by the kind's fourth share, and reduced by a field the program reads
 *  at the member's place in the table, whatever it is given (so beyond the four members for a monster) */
function quickness(g: MonsterMemory, i: number, v: number): number {
  const of = g.f16(kindAt(g, monsterAt(i)) + 0xa);
  let out = of ? Math.floor((v * 256) / of) & 0xffff : 0;
  const field = s8(g.f8((0x3694 + i * 0x82) & 0xffff));
  if (field > 7) out = (out - (s16(out) >> 1)) & 0xffff;
  else if (field > 3) out = (out - (s16(out) >> 2)) & 0xffff;
  return out;
}

/**
 * Script function 56 (`0fbe:1239`): `a` = block, x and y within it, facing, kind, flags (the low three bits: a colour
 * variant), state, four worn parts. The monster's number, or 0xffff when there is no room or no record is free.
 */
export function placeMonster(g: MonsterMemory, a: readonly number[], far: (seg: number, ofs: number) => number, h: MonsterHost): number {
  const [x, y] = placeOf(a[0]!, a[1]!, a[2]!);
  const kind = a[4]! & 0xffff, k = (KINDS + kind * KIND) & 0xffff;
  if (room(g, x, y, s8(g.f8(k + 1)), 7, 7)) return 0xffff;
  let i = 0;
  while (i < 30 && (g.f16(monsterAt(i) + 0x1d) || g.f8(monsterAt(i) + 0x14) === 13)) i++;
  if (i === 30) return 0xffff;
  const at = monsterAt(i);
  for (let n = 0; n < MONSTER; n++) g.fw8(at + n, 0);
  g.fw8(at + 0x16, i);
  w(g, at + 7, x); w(g, at + 9, y);
  g.fw8(at + 0x18, a[3]!);
  g.fw8(at + 0x20, kind);
  w(g, at + 0x21, k); w(g, at + 0x23, FAR_SEGMENT);
  g.fw8(at + 0x17, a[3]! << 1);
  let hp = mul256(g.f16(k + 0x3a), g.f16(0x2c + 2 * ((g.u16(PFLAGS) & 0x30) >> 4)));
  if (!(g.u8(LEVEL) === 0xc && g.f8(at + 0x20) === 2)) hp = mul256(hp, g.roll(1, 0x80) + 0xc0);
  w(g, at + 0x1d, s16(hp) > 0 ? hp : 1);
  g.fw8(at + 0x25, g.f8(k + 0x42));
  g.fw8(at + 0x27, g.roll(1, quickness(g, i, 8)) - 1);
  g.fw8(at + 4, 2);
  w(g, at + 0x19, a[5]!);
  w(g, at + 0x28, 0);
  setState(g, at, s16(a[6]!), far, h);
  moveMonster(g, at, g.f16(at + 7), g.f16(at + 9), h);
  w(g, at + 0xc, g.f16(at + 7)); w(g, at + 0xe, g.f16(at + 9));
  g.fw8(at + 0x10, g.f8(at + 0x17));
  for (let j = 0, none = false; j < 4; j++) {
    if (!(a[7 + j]! & 0xffff)) none = true;
    g.fw8(at + 0x2a + j, none ? 0 : a[7 + j]!);
  }
  return i;
}

// ---- the view -----------------------------------------------------------------------------------------------------

/** what `1fd6:000a` is asked to draw for a monster: pointers are the program's 32-bit values */
export interface MonsterDraw {
  ptr: number; x: number; y: number; flags: number; sw: number; sh: number;
  /** flag 0x100: the light table, and whether it is applied (1) */
  table: number; count: number;
  /** flag 0x8000: the colour variant's table */
  frame?: number;
  /** flag 0x1000: the two tables of a see-through monster */
  ghost?: [number, number];
  /** flag 0x2000: the table under colour 255 */
  shadow?: number;
  /** a table the drawer makes itself (the mark of a blow), 256 colours */
  made?: Uint8Array;
}
export interface MonsterView {
  g: MonsterMemory;
  far(seg: number, ofs: number): number;
  width(ptr: number): number;
  height(ptr: number): number;
  /** the number of colours of a shape's own table (its byte +0xa) */
  colours(ptr: number): number;
  /** for a monster with no frame to show the program places the mark of a blow by a local it has not set; this says
   *  what it holds (default: what the kind would have set it to; which the game has there is not known) */
  leftover?: boolean;
}

/** `1fd1:0024` and `003d` */
const size = (v: number, s: number) => (((v & 0xffff) * (s & 0xffff)) >>> 8) & 0xffff;

/** `2cda` +0x0fe4, +0x1094, +0x1186, +0x1125: the frame a monster shows from this side; 0xffff: none */
export function frameOf(g: MonsterMemory, at: number, side: number): number {
  const k = kindAt(g, at), anim = s8(g.f8(ANIM + s8(g.f8(k))));
  const state = s8(g.f8(at + 0x14)), count = s8(g.f8(at + 0x15)), walk = s8(g.f8(at + 0x13)), hit = g.f16(at + 0x1b);
  let out = side;
  if (anim === 0) {
    if (side) out = state === 13 ? -1 : side + walk;
    else if (hit) out = 0xc;
    else if (state === 5) out = g.f16(k + 0x3e) & 4 ? 0xd : 0;
    else if (state === 8) out = count + 0xd;
    else if (state === 11) out = 0xe;
    else if (state === 13) out = -1;
    else out = walk;
  } else if (anim === 1) {
    const most = mul256(g.f16(k + 0x3a), g.f16(0x2c + 2 * ((g.u16(PFLAGS) & 0x30) >> 4)));
    const hp = s16(g.f16(at + 0x1d));
    const worn = hp > s16(most) >> 1 ? 0 : hp > s16(most) >> 2 ? 4 : 8;
    out = state === 8 ? worn + count : state === 11 ? 0xc : state === 13 ? count + 0xc : worn;
  } else if (anim === 2) out = count >= 0xd ? 0xd : count;
  else if (anim === 3) {
    if (state === 5) out = hit ? 5 : 6;
    else if (state === 8) out = count + 6;
    else if (state === 11) out = 5;
    else out = hit ? 5 : walk;
  }
  return out & 0xffff;
}

/** `2cda` +0x0c8f: where a monster's picture stands (its middle) and how large; leaves them at DS:4000, 3ffe, 3ffc, 3ffa */
function place(v: MonsterView, x: number, y: number, ptr: number, standing: boolean): number {
  const g = v.g, [right, ahead] = seenFrom(g.u16(PARTY_X), g.u16(PARTY_Y), x, y, g.u16(DIR));
  if (s16(ahead) < 0) {
    for (const at of [0x3ffa, 0x3ffc, 0x3ffe, 0x4000]) g.w16(at, 0);
    return 0;
  }
  const depth = s16(ahead) >> 5;
  const base = g.u8(0xf0 + depth);
  g.w16(0x3ffe, base);
  g.w16(0x4000, scaled(right, g.u8(0x10e + depth)) + 0xc8);
  const at = (2 * base - 0x70) & 0xffff;
  const s = v.far(VIEW_SEG.scale, at) | (v.far(VIEW_SEG.scale, (at + 1) & 0xffff) << 8);
  g.w16(0x3ffa, s); g.w16(0x3ffc, s);
  const half = s16(size(v.height(ptr), s)) >> 1;
  g.w16(0x3ffe, standing ? (s16(0x78 - base) >> 1) + half : base - half);
  return depth;
}

/** flag bits of `+0x9c5` and `+0x0d63`: mirrored, see-through, upside down */
const modes = (flags: number) => (flags & 0x10 ? 1 : 0) | (flags & 0x20 ? 0x1000 : 0) | (flags & 0x40 ? 2 : 0);
const ghosts = (g: MonsterMemory): [number, number] => [(g.u16(0x4bec) | (g.u16(0x4bee) << 16)) >>> 0, (g.u16(0x4bf0) | (g.u16(0x4bf2) << 16)) >>> 0];
const ds32 = (g: MonsterMemory, at: number) => (g.u16(at) | (g.u16(at + 2) << 16)) >>> 0;
const xy = (g: MonsterMemory) => ({ x: s16(g.u16(0x4000)), y: s16(g.u16(0x3ffe)), sw: g.u16(0x3ffc), sh: g.u16(0x3ffa) });

/** `+0x0d63`: the body; returns the light table and leaves the picture's top left at DS:4000 / 3ffe */
function body(v: MonsterView, ptr: number, frame: number, x: number, y: number, mirror: number, standing: boolean, draw: (d: MonsterDraw) => void): number {
  const g = v.g, depth = place(v, x, y, ptr, standing);
  const fade = Math.max(0, Math.min(7, 7 - (Math.trunc(depth / 3) - 1)));
  const table = ds32(g, 0x7c72 + 4 * fade);
  let flags = modes(mirror);
  if (g.u8(LEVEL) !== 0x16) flags |= 0x2000;
  const half = s16(size(v.height(ptr), g.u16(0x3ffa))) >> 1;
  draw({ ptr, ...xy(g), flags: 0x124 | flags | (frame ? 0x8000 : 0), table, count: flags & 0x1000 ? 0 : 1,
    ...(frame ? { frame } : {}), ...(flags & 0x1000 ? { ghost: ghosts(g) } : {}), ...(flags & 0x2000 ? { shadow: ds32(g, 0x7c82) } : {}) });
  const width = size(v.width(ptr), g.u16(0x3ffc));
  g.w16(0x3ff8, width);
  g.w16(0x4000, g.u16(0x4000) - (s16(width) >> 1));
  g.w16(0x3ffe, g.u16(0x3ffe) - half);
  return table;
}

/** `2cda` +0x120b: one monster of a block's draw list */
export function drawMonster(v: MonsterView, i: number, draw: (d: MonsterDraw) => void): void {
  const g = v.g, at = monsterAt(i), k = kindAt(g, at), slot = s8(g.f8(k));
  const side = s8(g.u8((0x52f + (g.u16(DIR) << 2) + s8(g.f8(at + 0x18))) & 0xffff));
  const frame = frameOf(g, at, s16(side & 0xffef));
  const standing = !!(g.f16(k + 0x3e) & 0x200);
  const step = 2 * s8(g.f8(at + 0xb));
  const x = (g.f16(at + 7) + s8(g.u8(0x50f + step))) & 0xffff, y = (g.f16(at + 9) + s8(g.u8(0x510 + step))) & 0xffff;
  const shapeAt = (f: number) => dword(g, (slot * SLOT + FRAMES + 4 * s16(f)) & 0xffff);
  let ptr: number;
  if (frame !== 0xffff) {
    const variant = g.f16(at + 0x19) & 7, mirror = (side & 0x10) | (g.f16(k + 0x3e) & 0x800 ? 0x20 : 0);
    ptr = shapeAt(frame);
    let colours = 0;
    if (variant) {
      const base = dword(g, (slot * SLOT + VARIANTS + 4 * (frame & 0xf)) & 0xffff);
      // the program adds to the pointer's low word only
      colours = ((base & 0xffff0000) | ((base + (variant - 1) * v.colours(ptr)) & 0xffff)) >>> 0;
    }
    const table = body(v, ptr, colours, x, y, mirror, standing, draw);
    for (let n = 0; n < 4; n++) {
      const part = s8(g.f8(at + 0x2a + n)) - 1;
      if (part === -1) break;
      const rec = (slot * 512 + part * 128 + s16(frame) * 8 + PARTS) & 0xffff, p = ds32(g, rec);
      if (!p) continue;
      const flags = modes(mirror);
      draw({ ptr: p, ...xy(g), flags: 0x104 | flags, table, count: 1, ...(flags & 0x1000 ? { ghost: ghosts(g) } : {}) });
    }
  } else {
    ptr = shapeAt(0);
    place(v, x, y, ptr, v.leftover ?? standing);
  }
  const blow = g.f16(at + 0x1b);
  if (!blow) return;
  // the mark of a blow on the body: smaller the smaller the blow is against the kind's most hit points
  const halfW = s16(size(v.width(ptr), g.u16(0x3ffc))) >> 1, halfH = s16(size(v.height(ptr), g.u16(0x3ffa))) >> 1;
  let of = g.f8(at + 0x14) !== 0xd ? (blow & 0x7fff ? Math.trunc(s16(g.f16(k + 0x3a)) / (blow & 0x7fff)) : 4) : s8(g.f8(at + 0x15)) * 2;
  of = Math.max(1, Math.min(4, s16(of)));
  const colour = [0, 0x3f, 0xf, 0x4a][g.f16(k + 0x3e) >> 14]!;
  const made = Uint8Array.from({ length: 256 }, (_, c) => (c >= 2 && c <= 7 ? (c + colour) & 0xff : c));
  draw({
    ptr: dword(g, BLOOD), x: s16(g.u16(0x4000) + halfW + s8(g.f8(at + 0x11))), y: s16(g.u16(0x3ffe) + halfH + s8(g.f8(at + 0x12))),
    flags: 0x124, table: 0, count: colour ? 1 : 0, ...(colour ? { made } : {}),
    sw: Math.trunc(s16(g.u16(0x3ffc)) / of) & 0xffff, sh: Math.trunc(s16(g.u16(0x3ffa)) / of) & 0xffff,
  });
}
