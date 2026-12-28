/**
 * The indoor 3-D view of Might & Magic III (Amiga): the wall sampler `OV4+0x778/0xA7A/0xAE0`, the composer's floor and near
 * scenery (`OV4+0x3314`) and the wall builder (`OV4+0x2ACE`), over the game's own memory (`Mem`). They write the game's
 * draw list at A4+0x21FE; `drawList` reads it back the way the blitter `R+0x2398` does. Verified under Unicorn
 * (rules_oracle/rules7.py, __tests__/walk.test.ts). The decision tables are generated (`view-tables.ts`).
 *
 * Objects are in `objects.ts`, monsters in `monsters-view.ts`. Missiles are drawn here; other spell pictures over the view are not ported.
 */
import { g, type Mem } from './rules-mem';
import { objectLayer, objectsSeen, stepFrames, FAR, MID, NEAR, HERE, type Spot, type Writer } from './objects';
import { monsterLayer, monstersSeen, FAR_MONSTERS, MID_MONSTERS, NEAR_MONSTERS, HERE_MONSTERS, type MonsterSpot } from './monsters-view';
import { cellAt, wallAt, BLOCK, MAZE, W } from './walk';
import { GROUND, MIDDLE, OUTDOOR, SAMPLES, WALLS_FAR, WALLS_NEAR, type Graph, type Item } from './view-tables';

export const LIST = 0x21fe;
/** the slot of the picture the missiles in flight are drawn with */
export const MISSILE_SHEET = 0xdca;
/** what stands in for a loaded `pow<n>.icn` in that slot and in draw lists (the program keeps its address there) */
export const missileMark = (n: number) => (0x00bb0000 + n) >>> 0;
export const missileOf = (mark: number) => ((mark & 0xffff0000) >>> 0 === 0x00bb0000 ? mark & 0xffff : -1);
/** pointers to the loaded sprite sheets (and two other A4 slots the list names) */
export const SHEET = { wall1: 0xc6a, wall2: 0xc6e, wall3: 0xc72, wall4: 0xc76, sky: 0xc86, wall5: 0xc7a, wall6: 0xc7e, wall7: 0xc82, water: 0xc8a } as const;

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const u8 = (m: Mem, d: number) => m.r8(g(d));
export interface ViewOpts {
  noLight?: boolean; noOcclusion?: boolean; oneFrameTorch?: boolean;
  /** a sound the composer asks for (`R+0x971C`) */
  sound?: ((n: number) => void) | undefined;
}
/** a missile stopped by a wall */
const STOPPED = 9;

/** `OV4+0x778`: clear the view's flags; `0xA7A`: the light; `0xAE0`: sample the walls ahead */
export function sampleView(m: Mem, o: ViewOpts = {}): void {
  for (let d = 0x6fde; d <= 0x709a; d++) m.w8(g(d), 0);
  m.w8(g(0xd3e), 0);
  if (u8(m, W.events)) light(m, o);
  const f = u8(m, W.facing), px = u8(m, W.x), py = u8(m, W.y);
  const read = (i: number, mask: number) => wallAt(m,
    s16(px + s8(u8(m, W.dx + f * 0x2e + i))), s16(py + s8(u8(m, W.dy + f * 0x2e + i))), mask);
  const value = (i: number) => read(i, m.r16(g(W.mask + f * 0x58 + i * 2))) >> m.r16(g(W.shift + f * 0x58 + i * 2));
  // the hint for a hidden way: a wall 1 or 3 ahead with a map square behind it
  const ahead = value(2);
  if ((ahead === 1 || ahead === 3) && read(7, 0x7777) !== 0x1111) m.w8(g(0xd3e), 1);
  SAMPLES.forEach((flags, i) => {
    const v = value(i);
    for (const d of flags[v] ?? []) m.w8(g(d), u8(m, d) + 1);
  });
  m.w8(g(0x706e), u8(m, MAZE + 0x200 + py * 16 + px) & 0x20);
}

function light(m: Mem, o: ViewOpts): void {
  if (cellAt(m, u8(m, W.x), u8(m, W.y), 8) && m.r16(g(-0x1324))) m.w16(g(-0x1324), m.r16(g(-0x1324)) - 1);
  const dark = !m.r16(g(-0x1324)) && u8(m, MAZE + s8(u8(m, W.block)) * BLOCK + 0x30d) === 0;
  m.w8(g(0x21fb), dark && !o.noLight ? 4 : 0);
}

/** the list writer: `at` is the A4 displacement of the last word written */
class List implements Writer {
  private at: number;
  private readonly m: Mem; private readonly o: ViewOpts;
  constructor(m: Mem, o: ViewOpts, at = 0x2218) { this.m = m; this.o = o; this.at = at; }
  word(v: number) { this.at += 2; this.m.w16(g(this.at), v & 0xffff); }
  long(v: number) { this.at += 2; this.m.w32(g(this.at), v); this.at += 2; }
  sheet(d: number) { this.word(0xffff); this.long(this.m.r32(g(d))); }
  put(x: number, y: number, flags: number, frame: number) { this.word(x); this.word(y); this.word(flags); this.word(frame); }
  item(it: Item) {
    if ('sheet' in it) return this.sheet(it.sheet);
    const [x, y, flags, frame] = it;
    this.word(x); this.word(y); this.word(flags);
    this.word(frame === 'torch' ? (this.o.oneFrameTorch ? 1 : u8(this.m, -0x3303) + 1) : frame);
  }
  run(graph: Graph) {
    for (let n = graph.root; n >= 0;) {
      const node = graph.nodes[n];
      if ('d' in node) { for (const it of node.d) this.item(it); n = node.n; }
      else n = (this.o.noOcclusion ? node.f.some(d => u8(this.m, d)) : node.f.every(d => u8(this.m, d))) ? node.t : node.e;
    }
  }
}

/** one of the four layers between the walls: its objects, then its monsters */
function layer(m: Mem, list: Writer, objects: readonly Spot[], monsters: readonly MonsterSpot[]) {
  objectLayer(m, list, objects);
  monsterLayer(m, list, monsters);
}

/** the wall kinds ahead that stop a missile out of doors */
const STOPS = new Set([1, 3, 5, 6, 7, 8, 11]);
/** by a missile's step: the two wall flags indoors, the two squares looked at out of doors (-1 = the party's own) */
const FLIGHT = [
  { walls: [0x707f, 0x7032], ahead: [-1, 7] },
  { walls: [0x7084, 0x7035], ahead: [7, 0x0e] },
  { walls: [0x708b, 0x7038], ahead: [0x0e, 0x1b] },
  { walls: [0x7094, 0x703d], ahead: [0x1d, 0x28] },
] as const;

/**
 * The missiles of one depth (`k` = 3 farthest .. 0 the party's square): eight slots at `A4+0x21E8` (0 = free, else the
 * step 1..4), with the step less one noted at `-0x333A` as the redraw began. A missile going out (`A4-0x33A9` clear)
 * ends at a wall, with a sound; each one drawn moves on a step, out (1, 2, 3, 4, gone) or in (down to 0).
 */
function missiles(m: Mem, list: List, k: number, stopped: (walls: readonly number[], ahead: readonly number[]) => boolean, sound?: ViewOpts['sound']): void {
  const { walls, ahead } = FLIGHT[k]!;
  for (let i = 0; i < 8; i++) {
    if (!u8(m, 0x21e8 + i) || u8(m, 0x333a + i) !== k) continue;
    if (!u8(m, -0x33a9) && stopped(walls, ahead)) { m.w8(g(0x21e8 + i), 0); sound?.(STOPPED); continue; }
    list.sheet(MISSILE_SHEET);
    const arrow = m.r16(g(-0x351a)) !== 0;
    list.put(u8(m, -0x3361 - 18 * k + i), u8(m, -0x3358 - 18 * k + i), (k << 8) | (arrow ? 0 : i % 2), arrow ? (i % 2) * 3 + (k % 3) : k % 3);
    m.w8(g(0x21e8 + i), u8(m, -0x33a9) ? u8(m, 0x21e8 + i) - 1 : (u8(m, 0x21e8 + i) + 1) % 5);
  }
}

/** when the last missile is gone the composer frees their picture, which is what the fight's redraw loops wait for */
function landed(m: Mem): void {
  let flying = false;
  for (let i = 0; i < 8; i++) if (u8(m, 0x21e8 + i)) flying = true;
  if (m.r32(g(MISSILE_SHEET)) && !flying) { m.w32(g(MISSILE_SHEET), 0); m.w8(g(-0x33ab), 0); }
}

/** `OV4+0x3314` without the other spell effects: animation counters, the sky and floor, the scenery, the walls and what stands between them */
export function composeIndoor(m: Mem, o: ViewOpts = {}): void {
  stepFrames(m);
  for (let i = 0; i < 8; i++) m.w8(g(0x333a + i), u8(m, 0x21e8 + i) - 1);
  const count = (d: number, n: number) => m.w8(g(d), ((u8(m, d) + 1) & 0xff) % n);
  count(-0x332b, 18); count(-0x332a, 18); count(-0x3329, 18); count(-0x3303, 3);
  const w = (d: number, v: number) => m.w16(g(d), v);
  w(0x220c, 0xffff); w(LIST, 0xffff); w(0x2212, 8); w(0x2206, 8); w(0x2204, 8); w(0x2210, 0); w(0x220e, 0); w(0x220a, 0);
  w(0x2202, 0); w(0x2200, 0); w(0x2218, 0x1d); w(0x2214, 0x43); w(0x2208, 0x4000); w(0x2216, 0x4000);
  m.w32(g(0x2200), m.r32(g(SHEET.sky)));
  m.w32(g(0x220e), m.r32(g(SHEET.wall4)));
  const list = new List(m, o);
  list.run(GROUND);
  const walled = (walls: readonly number[]) => walls.some(d => u8(m, d) !== 0);
  layer(m, list, FAR, FAR_MONSTERS);
  missiles(m, list, 3, walled, o.sound);
  list.sheet(SHEET.wall3);
  list.run(MIDDLE);
  layer(m, list, MID, MID_MONSTERS);
  missiles(m, list, 2, walled, o.sound);
  list.sheet(SHEET.wall2);
  list.run(WALLS_FAR);
  layer(m, list, NEAR, NEAR_MONSTERS);
  missiles(m, list, 1, walled, o.sound);
  list.sheet(SHEET.wall1);
  list.run(WALLS_NEAR);
  layer(m, list, [HERE], HERE_MONSTERS);
  missiles(m, list, 0, walled, o.sound);
  list.word(0xffff); list.word(0); list.word(0);
  landed(m);
}

/** one redraw of an indoor view */
export function redrawIndoor(m: Mem, o: ViewOpts = {}): void {
  sampleView(m, o);
  objectsSeen(m);
  monstersSeen(m);
  composeIndoor(m, o);
}

/**
 * `OV4+0x50B2`, the outdoor composer: the counters, the sky, 25 squares of ground (the wall word's
 * bits 4-6 pick one of the map record's ground pictures, 0 is water), what stands on 23 of them (bits 0-2) and the four
 * layers of objects and monsters between.
 */
export function composeOutdoor(m: Mem, o: { plainGround?: boolean; noThings?: boolean; sound?: ViewOpts['sound'] } = {}): void {
  for (let i = 0; i < 8; i++) m.w8(g(0x333a + i), u8(m, 0x21e8 + i) - 1);
  const count = (d: number) => m.w8(g(d), ((u8(m, d) + 1) & 0xff) % 18);
  count(-0x332b); count(-0x332a); count(-0x3329);
  m.w16(g(-0x219a), s16(m.r16(g(-0x219a)) + 1) % 4);
  stepFrames(m);
  const w = (d: number, v: number) => m.w16(g(d), v);
  w(LIST, 0xffff); w(0x2206, 8); w(0x2204, 8); w(0x220a, 0); w(0x2202, 0); w(0x2200, 0); w(0x2208, 0x4000);
  m.w32(g(0x2200), m.r32(g(SHEET.sky)));
  const list = new List(m, {}, 0x220a);
  const px = u8(m, W.x), py = u8(m, W.y), f = u8(m, W.facing);
  const read = (i: number, mask: number) => i < 0 ? wallAt(m, px, py, mask)
    : wallAt(m, s16(px + s8(u8(m, W.dx + f * 0x2e + i))), s16(py + s8(u8(m, W.dy + f * 0x2e + i))), mask);
  const sheet = (kind: number) => SHEET.wall1 + 4 * (kind - 1);
  // out of doors the two squares are read afresh: a kind that stops at the nearer, then ground that rises at the farther
  const blocked = (_: readonly number[], [near, far]: readonly number[]) => {
    if (STOPS.has(read(near!, 7))) return true;
    if (read(far!, 0x70)) return u8(m, -0x33a6) !== 0;
    return read(near!, m.r16(g(-0x32fa + 2 * f))) !== 0 && read(far!, 0x70) !== 0;
  };
  const layers = [[FAR, FAR_MONSTERS], [MID, MID_MONSTERS], [NEAR, NEAR_MONSTERS], [[HERE], HERE_MONSTERS]] as const;
  for (const row of OUTDOOR) {
    if ('layer' in row) { const [objects, monsters] = layers[row.layer]!; layer(m, list, objects, monsters); missiles(m, list, 3 - row.layer, blocked, o.sound); }
    else if ('ground' in row) {
      const kind = o.plainGround ? 0 : read(row.ground, 0x70) >> 4;
      list.sheet(kind ? sheet(kind) : SHEET.water);
      list.item(row.item);
    } else {
      const kind = o.noThings ? 0 : read(row.thing, 7);
      if (!kind) continue;
      list.sheet(sheet(kind));
      for (const it of row.items) list.item(it);
    }
  }
  list.word(0xffff); list.word(0); list.word(0);
  landed(m);
}

/** one redraw of an outdoor view (`OV4+0x5068`): the flags are cleared and no walls are sampled */
export function redrawOutdoor(m: Mem, o: Parameters<typeof composeOutdoor>[1] = {}): void {
  for (let d = 0x6fde; d <= 0x709a; d++) m.w8(g(d), 0);
  m.w8(g(0xd3e), 0);
  if (u8(m, W.events)) light(m, {});
  objectsSeen(m);
  monstersSeen(m);
  composeOutdoor(m, o);
}

/** `first` marks the item straight after a sheet header */
/** `again`: the header over this item names the same sheet as the header before it (`R+0x23CE`), empty headers counted */
export interface Draw { sheet: number; x: number; y: number; flags: number; frame: number; again?: boolean }
/**
 * The list as the blitter reads it. A header is a marker word, then a sheet pointer (0 = the end of the list). Straight
 * after a header only 0xFFFF starts the next header; after a drawn item any negative word does.
 */
export function drawList(m: Mem, list: number = LIST): Draw[] {
  const out: Draw[] = [];
  let at = list, sheet = 0, fresh = false, again = false;
  for (let n = 0; n < 2000; n++) {
    const first = m.r16(g(at));
    if (fresh ? first === 0xffff : (first & 0x8000) !== 0) {
      const next = m.r32(g(at + 2)); at += 6;
      if (!next) return out;
      again = next === sheet;
      sheet = next;
      fresh = true;
      continue;
    }
    out.push({ sheet, x: s16(first), y: s16(m.r16(g(at + 2))), flags: m.r16(g(at + 4)), frame: m.r16(g(at + 6)), ...(again ? { again } : {}) });
    fresh = false;
    at += 8;
  }
  return out;
}
