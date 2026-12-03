/**
 * Floor items in the 3D view and the dark-square view clear (game-rules 33). Renderer code of S_1, ported for the remake's view:
 *
 *   +0x2D46  the view redraw builds the draw list over the 12 squares depth 0..3 (outer), lateral 0, +1, -1 (inner) with the list key counting down from 11, walking
 *            each square's chain (+0x12); a record's position nibble (byte +4 & 0xF0) picks its kind: a corner pair (0x90 / 0x30 / 0x60 / 0xC0 = corner 0..3) goes to
 *            `+0x2B86(corner)`, one wall bit to kind 8 / 9 (prio 0x5A for types 0x16 / 0x20, else 0x59).
 *   +0x2B86  dir = (corner + 4 - facing) & 3; dir 2 / 3 (the near corners) on the party's own square (depth <= 0) are not enqueued; else AddRenderItem(kind = dir,
 *            prio 0x46 for dir 0 / 1, 0x32 for dir 2 / 3). AddRenderItem +0x27D7A sorts by key (far first), then priority (high first), ties in insertion order.
 *   +0x2A0E  kinds 0..3: types 0x22 / 0x0F go to the door lock / switch drawers; everything else to the corner drawer `+0x21C84(gfx, depth, lateral, dir)`.
 *   +0x21C84 group = the byte table +0x26FDE [gfx] (negative: nothing); (x, y) = P[depth][lateral][dir] (+0x21D5C, y < 0: nothing); vd = V[depth][dir] (+0x21E1C, the
 *            sprite size); minus the group's registration R[group][vd] (+0x27774); the counter byte C[depth][lateral][dir] (+0x21E2C) -= 1, below 0 -> 8; plus the
 *            scatter S[C] (+0x220CC, 9 (dx, dy)); blit +0x24BAE with the 10-byte record +0x271B6 + group * 30 + vd * 10 (frame `floor<group>-d<vd>`).
 *   +0x2806  kinds 8 / 9: dir = (bit(nibble) - facing) & 3 (+0x1FFE4); types 0x16 / 0x1D / 0x20 / 0x21 are the alcove / switch / plaque; anything else with dir 0 and
 *            depth < 3 goes to `+0x218FA(gfx, depth, lateral)`: (x, y) = A[depth][lateral] (+0x21992, y < 0: nothing) - R[group][depth]; on depth 0 the word A5+0x498
 *            -= 1 (below 0 -> 8) and S[A5+0x498] is added. So an item lying in the alcove the party faces.
 *   +0x24A7C the list reset of every redraw: the 48 counters = 0, or 4 with the mirror flag A5+0x48F set; A5+0x498 = 0.
 *   +0x35AE  after the list is drawn: party square cell bit 29 (dark) and the light counter A4+0x1754 = 0 -> `+0x230A0(0)`: six blits of D = 0 over 208 x 140 at the
 *            top left of each plane: the view is cleared to colour 0. (The same test runs at `+0x14050` after a screen change and gates the darkness wipe in MoveParty.)
 * Harness: `rules_oracle/make_vectors_flooritem.py` (`vectors_flooritem.json.gz`). Code: the builder's order and nibble switch (read; the nibble census is in
 * data-structure.md). Hyp: the remake's sprite clip (the blit's clip path +0x24D46 is taken as the 208 x 140 view), mirror flag tracking.
 * The tables are read from the user's S_1 (`extractFloorItemTables`, rules-tables.json `floorItem`); nothing of the game is in this file.
 */
import { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';
import { DIRS } from './bc-sim';

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const w16 = (v: number) => (v << 16) >> 16;

export interface FloorItemTables {
  /** gfx -> group bytes (+0x26FDE), 512 entries, raw (>= 0x80: no floor sprite) */ groups: number[];
  /** corner positions P (+0x21D5C): [depth 0..3][lateral -1..1][dir 0..3] as flat (x, y) pairs */ corner: number[];
  /** sprite size per (depth, dir) (+0x21E1C), 16 bytes */ vd: number[];
  /** registration R (+0x27774): (x, y) pairs by group * 3 + size (128 groups, raw) */ reg: number[];
  /** scatter S (+0x220CC): 9 (dx, dy) pairs */ scatter: number[];
  /** alcove anchors A (+0x21992): [depth 0..2][lateral -1..1] (x, y) pairs */ anchor: number[];
  /** the wall-bit table of +0x1FFE4 (high nibble path, +0x20007): 16 bytes */ bit: number[];
}

const pcrel = (s1: Uint8Array, at: number, op: number) => (u16(s1, at) === op ? at + 2 + s16(s1, at + 2) : -1);

/** read the tables from the user's S_1, each through the instruction that uses it; null when the image is not the one the port knows */
export function extractFloorItemTables(s1: Uint8Array): FloorItemTables | null {
  if (s1.length < 0x27774 + 128 * 12) return null;
  const groupsAt = pcrel(s1, 0x21cb0, 0x43fa), cAt = pcrel(s1, 0x21cde, 0x41fa), vAt = pcrel(s1, 0x21cfc, 0x41fa), rAt = pcrel(s1, 0x21d0a, 0x41fa);
  const sAt = pcrel(s1, 0x21d48, 0x45fa), rec = pcrel(s1, 0x21d32, 0x41fa), cnt = pcrel(s1, 0x21caa, 0x47fa);
  // +0x2192A LEA d8(PC,D1.W),A1 (brief extension: base = the extension word)
  const aAt = u16(s1, 0x2192a) === 0x43fb && (s1[0x2192c] & 0x0f) === 0x00 ? 0x2192c + ((s1[0x2192d] << 24) >> 24) : -1;
  if ([groupsAt, cAt, vAt, rAt, sAt, rec, cnt, aAt].some(v => v < 0) || pcrel(s1, 0x21908, 0x43fa) !== groupsAt || pcrel(s1, 0x2195a, 0x43fa) !== rAt || pcrel(s1, 0x2197c, 0x43fa) !== sAt) return null;
  // +0x1FFF8 MOVE.B d8(PC,D1.W),D0
  if (u16(s1, 0x1fff8) !== 0x103b) return null;
  const bitAt = 0x1fffa + ((s1[0x1fffb] << 24) >> 24);
  const words = (at: number, n: number) => Array.from({ length: n }, (_, i) => s16(s1, at + 2 * i));
  return { groups: Array.from(s1.subarray(groupsAt, groupsAt + 512)), corner: words(cAt, 96), vd: Array.from(s1.subarray(vAt, vAt + 16)), reg: words(rAt, 128 * 3 * 2),
    scatter: words(sAt, 18), anchor: words(aAt, 18), bit: Array.from(s1.subarray(bitAt, bitAt + 16)) };
}

/** one blit of +0x24BAE: top-left (x, y) of the sprite, its floor-sprite group and size (record +0x271B6 + group * 30 + size * 10) */
export interface FloorBlit { x: number; y: number; group: number; size: number }

/** +0x21C84(gfx, depth, lateral, dir) with the 48 counter bytes (mutated) */
export function cornerDraw(T: FloorItemTables, gfx: number, depth: number, lateral: number, dir: number, counters: Uint8Array): FloorBlit | null {
  const g = T.groups[gfx & 0x1ff]; if (g & 0x80) return null;
  const p = (depth * 12 + (lateral + 1) * 4 + dir) * 2;
  if (p < 0 || p >= T.corner.length || T.corner[p + 1] < 0) return null;
  const size = T.vd[(depth * 4 + dir) & 15], r = (g * 3 + size) * 2;
  const ci = depth * 12 + (lateral + 1) * 4 + dir;
  let c = ((counters[ci] - 1) << 24) >> 24; if (c < 0) c = 8; counters[ci] = c;
  return { x: w16(T.corner[p] - T.reg[r] + T.scatter[2 * c]), y: w16(T.corner[p + 1] - T.reg[r + 1] + T.scatter[2 * c + 1]), group: g, size };
}

/** +0x218FA(gfx, depth, lateral) with the word A5+0x498 (`w498`, returned updated) */
export function alcoveDraw(T: FloorItemTables, gfx: number, depth: number, lateral: number, w498: number): { blit: FloorBlit | null; w498: number } {
  const g = T.groups[gfx & 0x1ff]; if (g & 0x80) return { blit: null, w498 };
  const a = (depth * 12 + (lateral + 1) * 4) >> 1;
  if (a < 0 || a + 1 >= T.anchor.length || T.anchor[a + 1] < 0) return { blit: null, w498 };
  const r = (g * 3 + depth) * 2;
  let x = T.anchor[a] - T.reg[r], y = T.anchor[a + 1] - T.reg[r + 1];
  if (depth === 0) { w498 = w16(w498 - 1); if (w498 < 0) w498 = 8; x += T.scatter[2 * w498]; y += T.scatter[2 * w498 + 1]; }
  return { blit: { x: w16(x), y: w16(y), group: g, size: depth }, w498 };
}

/** the kinds 0..3 handler +0x2A0E's routing: the drawer a record goes to */
export function cornerRoute(type: number, dir: number): 'lock' | 'switch' | 'item' | null {
  if (type === 0x22) return dir >= 2 ? 'lock' : null;
  if (type === 0x0f) return dir >= 2 ? 'switch' : null;
  return 'item';
}

/** the kinds 8 / 9 handler +0x2806 for a non-structure record: dir from the wall bit, the gate of the item path (dir 0, depth < 3) */
export function alcoveDir(T: FloorItemTables, b4: number, facing: number): number { return (T.bit[(b4 & 0xf0) >> 4] - facing - 1) & 3; }
export const ALCOVE_TYPES = new Set([0x16, 0x1d, 0x20, 0x21]);

/** +0x2B86(corner): the list entry (kind = dir, priority) or null when it is not enqueued */
export function cornerEnqueue(corner: number, facing: number, depth: number): { kind: number; prio: number } | null {
  const dir = (corner + 4 - facing) & 3;
  if (dir > 1 && depth <= 0) return null;
  return { kind: dir, prio: dir <= 1 ? 0x46 : 0x32 };
}

/** the corner of a pair nibble (the builder's switch at +0x33D2): 0x90 -> 0, 0x30 -> 1, 0x60 -> 2, 0xC0 -> 3; -1 otherwise */
export const cornerOf = (b4: number) => ({ 0x90: 0, 0x30: 1, 0x60: 2, 0xc0: 3 } as Record<number, number>)[b4 & 0xf0] ?? -1;
/** one wall bit (kinds 8 / 9) */
export const singleWall = (b4: number) => [0x10, 0x20, 0x40, 0x80].includes(b4 & 0xf0);

/** the list reset +0x24A7C: counters and A5+0x498 */
export function resetCounters(mirror: number): { counters: Uint8Array; w498: number } { return { counters: new Uint8Array(48).fill(mirror ? 4 : 0), w498: 0 }; }

/** the blits of the view's floor items in the game's drain order (far first; per square: kinds 8 / 9, then dir 0 / 1, then dir 2 / 3, each in chain order) */
export interface FloorItemDraw extends FloorBlit { depth: number; lateral: number; obj: number; dir: number; /** drawn by +0x218FA (an item lying in the alcove faced) */ alcove: boolean; /** the list priority (+0x2B86 / the builder) */ prio: number }
export function floorItemsInView(T: FloorItemTables, a: A4Mem, mirror = 0): FloorItemDraw[] {
  const x0 = a.w(0x1742), y0 = a.w(0x1740), f = a.w(0x1744) & 3, [fx, fy] = DIRS[f], [rx, ry] = DIRS[(f + 1) & 3];
  let { counters, w498 } = resetCounters(mirror);
  const out: FloorItemDraw[] = [];
  for (let depth = 3; depth >= 0; depth--) for (const lateral of [-1, 1, 0]) {
    const x = x0 + depth * fx + lateral * rx, y = y0 + depth * fy + lateral * ry;
    if (x < 0 || y < 0 || x > 63 || y > 63) continue;
    const list: { prio: number; obj: number; dir: number; alcove: boolean }[] = [];
    let id = a.w(CELL(x, y) + 2) & 0xfff;
    for (let guard = 0; id && guard < 4096; guard++, id = a.w(OBJ(id) + 0x12)) {
      const o = OBJ(id), b4 = a.b(o + 4), type = a.b(o + 5);
      if (a.b(o) & 0x80) continue;
      const corner = cornerOf(b4);
      if (corner >= 0) { const e = cornerEnqueue(corner, f, depth); if (e && cornerRoute(type, e.kind) === 'item') list.push({ prio: e.prio, obj: id, dir: e.kind, alcove: false }); }
      else if (singleWall(b4) && !ALCOVE_TYPES.has(type)) list.push({ prio: type === 0x16 || type === 0x20 ? 0x5a : 0x59, obj: id, dir: alcoveDir(T, b4, f), alcove: true });
    }
    list.sort((p, q) => q.prio - p.prio);   // stable: ties keep the chain order
    for (const it of list) {
      const gfx = a.w(OBJ(it.obj));
      if (it.alcove) {
        if (it.dir !== 0 || depth >= 3) continue;
        const r = alcoveDraw(T, gfx, depth, lateral, w498); w498 = r.w498;
        if (r.blit) out.push({ ...r.blit, depth, lateral, obj: it.obj, dir: 0, alcove: true, prio: it.prio });
      } else {
        const b = cornerDraw(T, gfx, depth, lateral, it.dir, counters);
        if (b) out.push({ ...b, depth, lateral, obj: it.obj, dir: it.dir, alcove: false, prio: it.prio });
      }
    }
  }
  return out;
}

/** the drain's tail +0x35AE: the view is cleared to colour 0 when the party square is dark (cell bit 29) and the light counter A4+0x1754 is 0 */
export const darkCell = (cell: number) => ((cell >>> 29) & 1) === 1;
export function viewCleared(a: A4Mem): boolean {
  const x = a.w(0x1742), y = a.w(0x1740);
  return darkCell(((a.w(CELL(x, y)) << 16) | a.w(CELL(x, y) + 2)) >>> 0) && a.w(0x1754) === 0;
}
/** +0x230A0(0): per plane one blit, D = 0 (BLTCON0 0x100), 13 words x 140 rows (BLTSIZE 0x230D), modulo 14: the 208 x 140 view at the plane's start */
export function clearBlits(planes: number[]): number[][] { return planes.map(p => [0x100, 0, 0xffff, 0xffff, p, (140 << 6) | 13, 40 - 26]); }
