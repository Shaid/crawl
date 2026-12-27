/**
 * Walking in Might & Magic III (Amiga), ported from the retail executable over the game's own memory layout (`Mem`).
 * The movement keys of the main loop `OV4+0x722E` (dispatch `0x7C52`, handlers `0x72B4..0x7AFA`), the wall read `OV4+0x3DA`,
 * the edge crossing `OV4+0x98B4` and the maze-block loader `OV4+0x9618`. Verified under Unicorn (rules_oracle/rules7.py,
 * __tests__/walk.test.ts). The clock tick a step runs is `stepTick` / `timePasses` (rules4 / rules3).
 *
 * Calls into parts that are not this module's (sound, skill check, who picks a lock, trap, level) go through `WalkHost`,
 * in the game's order.
 */
import { g, type Mem } from './rules-mem';
import { randRange as rand } from './rules';

export const MAZE = -0xde;               // four maze blocks of 0x340 bytes
export const BLOCK = 0x340;
export const W = {
  facing: -0x1668, x: -0x1667, y: -0x1666, map: -0x1665, count: -0x1672, block: 0xdb9, blockIds: -0x3f2f, blockDx: -0x3da1, blockDy: -0x3d9d,
  dx: -0x25e4, dy: -0x252c, mask: -0x2474, shift: -0x2314, outdoors: -0x3305, events: -0x32e1, chars: -0xc78,
} as const;
/** movement command codes, as the game's input routine returns them */
export const MOVE = { wait: 0x20, left: 0xf0, right: 0xf1, forward: 0xf2, back: 0xf3, strafeLeft: 0xf4, strafeRight: 0xf5 } as const;

export interface WalkHost {
  tick(): void;
  sound(n: number): void;
  /** party skill check `OV4+0x102B6` */
  skill(k: number): boolean;
  /** who picks the lock (`OV4+0xC222`, which answers 0 for a party of one): a member index, or -1 for "nobody" */
  pickMember(): number;
  /** thievery of a member `OV4+0xE65C` */
  thievery(member: number): number;
  level(member: number): number;
  trap(damage: number, kind: number, target: number): void;
  message(id: string): void;
  /** the guarded halls' next wave (`OV4+0x13D44`): `second` for the second hall */
  wave?(second: number): void;
  /** a part of the program that is not ported was reached */
  missing(what: string): void;
}

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const u8 = (m: Mem, d: number) => m.r8(g(d));

/** `OV4+0xE2`: which of the four loaded blocks holds map `id`; 0x1111 = none */
export function neighbour(m: Mem, id: number): number {
  for (let i = 0; i < 4; i++) if (u8(m, W.blockIds + i) === id) return i;
  return 0x1111;
}

/** block and in-block position for party-relative coordinates, or null = off the loaded maps */
export function locate(m: Mem, x: number, y: number): { b: number; x: number; y: number } | null {
  const cur = s8(u8(m, W.block));
  x = s16(x + u8(m, W.blockDx + cur));
  y = s16(y + u8(m, W.blockDy + cur));
  if (x < 0 || y < 0 || x > 31 || y > 31) return null;
  let b = 0;
  if (y > 15) { b = neighbour(m, u8(m, MAZE + b * BLOCK + 0x308)); if (b === 0x1111) return null; }
  if (x > 15) { b = neighbour(m, u8(m, MAZE + b * BLOCK + 0x309)); if (b === 0x1111) return null; }
  return { b, x, y };
}

/** `OV4+0x3DA`: the wall word at (x, y) of the current block, masked */
export function wallAt(m: Mem, x: number, y: number, mask: number): number {
  const none = () => (u8(m, W.outdoors) ? 0 : 0x1111);
  const c = locate(m, x, y);
  if (!c) return none();
  if (u8(m, W.outdoors)) {
    // two maps of the outdoor set read as empty, by the id of the block the party stands in
    const id = u8(m, W.blockIds + s8(u8(m, W.block)));
    const k = id - 0x2d;
    if (k >= 0 && k < 8) {
      const i = u8(m, W.blockIds + c.b);
      if (k < 4 ? i >= 0x31 && i <= 0x34 : i <= 0x30) return none();
    }
  }
  return m.r16(g(MAZE + c.b * BLOCK + ((c.y & 15) << 5) + ((c.x & 15) << 1))) & mask & 0xffff;
}

/** `OV4+0x57C`: the flag byte of the cell at (x, y), masked */
export function cellAt(m: Mem, x: number, y: number, mask: number): number {
  const c = locate(m, x, y);
  if (!c) return u8(m, W.outdoors) ? 0 : 0x1111;
  return u8(m, MAZE + 0x200 + c.b * BLOCK + ((c.y & 15) << 4) + (c.x & 15)) & mask & 0xffff;
}

/** `OV4+0x68E`: write value `v` into side `facing` of cell (x, y), block-relative */
export function setWall(m: Mem, x: number, y: number, facing: number, v: number): void {
  let b = s8(u8(m, W.block));
  if (y > 15) b = neighbour(m, u8(m, MAZE + b * BLOCK + 0x308));
  if (x > 15) b = neighbour(m, u8(m, MAZE + b * BLOCK + 0x309));
  const a = g(MAZE + b * BLOCK + ((y & 15) << 5) + ((x & 15) << 1));
  m.w16(a, m.r16(a) & m.r16(g(-0x21b4 + facing * 2)));
  m.w16(a, (m.r16(a) | (v << m.r16(g(W.shift + facing * 0x58 + 4)))) & 0xffff);
}

const offset = (m: Mem, facing: number, i: number) => ({
  x: s16(u8(m, W.x) + s8(u8(m, W.dx + facing * 0x2e + i))),
  y: s16(u8(m, W.y) + s8(u8(m, W.dy + facing * 0x2e + i))),
});
const step = (m: Mem, d: number, by: number) => m.w8(g(d), (u8(m, d) + by) & 0xff);
/** per facing (N, S, E, W): coordinate and direction of a forward step, a back step, strafing left and right */
const FORWARD = [[W.y, 1], [W.y, -1], [W.x, 1], [W.x, -1]] as const;
const BACK = [[W.y, -1], [W.y, 1], [W.x, -1], [W.x, 1]] as const;
const SLEFT = [[W.x, -1], [W.x, 1], [W.y, 1], [W.y, -1]] as const;
const SRIGHT = [[W.x, 1], [W.x, -1], [W.y, -1], [W.y, 1]] as const;
export const TURN_LEFT = [3, 2, 0, 1] as const;
export const TURN_RIGHT = [2, 3, 1, 0] as const;
export const OPPOSITE = [1, 0, 3, 2] as const;
/** terrain class of a wilderness square -> the party skill that opens it (0 = never) */
const TERRAIN_SKILL = [0, 9, 11, 11, 0, 11, 9, 11, 9, 0, 11, 9] as const;

export interface WalkOpts { noDoor?: boolean; noTerrain?: boolean; noSpecial?: boolean }

/** one movement command, up to the point where the loop runs the square's events (`OV4+0x7D2E`) */
export function walk(m: Mem, code: number, h: WalkHost, o: WalkOpts = {}): void {
  if (code === MOVE.wait) { h.tick(); m.w8(g(W.events), 1); return; }
  if (![MOVE.left, MOVE.right, MOVE.forward, MOVE.back, MOVE.strafeLeft, MOVE.strafeRight].includes(code as never)) return;
  const facing = u8(m, W.facing);
  if (code === MOVE.left || code === MOVE.right) {
    if (facing < 4) m.w8(g(W.facing), (code === MOVE.left ? TURN_LEFT : TURN_RIGHT)[facing]);
    if (u8(m, -0x32e0)) h.missing('monster view');
    after(m, h);
    return;
  }
  const bump = () => h.sound(9);
  if (code === MOVE.forward) return forward(m, facing, h, o);
  let mask: number, table: typeof FORWARD | typeof BACK | typeof SLEFT | typeof SRIGHT;
  if (code === MOVE.back) { mask = m.r16(g(-0x32fa + 2 * s8(u8(m, -0x32ff + facing)))); table = BACK; }
  else if (code === MOVE.strafeLeft) { mask = m.r16(g(-0x32f2 + 2 * facing)); table = SLEFT; }
  else if (code === MOVE.strafeRight) { mask = m.r16(g(-0x32ea + 2 * facing)); table = SRIGHT; }
  else return;
  if (wallAt(m, u8(m, W.x), u8(m, W.y), mask)) return bump();
  m.w8(g(0x6fdc), u8(m, W.facing));
  h.tick();
  if (facing < 4) step(m, table[facing][0], table[facing][1]);
  after(m, h);
}

/** after a turn or a step (`0x7590`): the square's events are due, the footstep sounds */
function after(m: Mem, h: WalkHost): void {
  m.w8(g(W.events), 1);
  for (let i = 0; i < 0x96; i++) m.w8(g(0x3274 + i), 0);
  m.w8(g(-0x32d8), u8(m, -0x32d8) ^ 1);
  if (u8(m, W.outdoors) && !wallAt(m, u8(m, W.x), u8(m, W.y), 0x70)) return h.sound(0x1d);
  m.w8(g(-0x3399), u8(m, -0x3399) ^ 1);
  h.sound(7 + u8(m, -0x3399));
}

function move(m: Mem, facing: number, h: WalkHost): void {
  m.w8(g(0x6fdc), u8(m, W.facing));
  if (facing < 4) step(m, FORWARD[facing][0], FORWARD[facing][1]);
  m.w8(g(-0x32d8), u8(m, -0x32d8) ^ 1);
  h.tick();
  m.w8(g(-0x32d8), u8(m, -0x32d8) ^ 1);
  after(m, h);
}

/** the forward step's way through (`0x7370`), with one map's two guarded halls */
export function advance(m: Mem, facing: number, h: WalkHost, o: WalkOpts = {}): void {
  if (!o.noSpecial && u8(m, 0x241) === 0x16) {
    const alive = (from: number, to: number) => {
      for (let i = from; i < to; i++) if (((m.r16(g(0xdee + i * 2)) | m.r16(g(0xf42 + i * 2))) & 0xff) !== 0x80) return true;
      return false;
    };
    const hall = (flag: number, from: number, to: number, back: [number, number], msg: string, both: boolean): boolean => {
      if (alive(from, to)) { m.w8(g(W.x), back[0]); m.w8(g(W.y), back[1]); h.message(msg); after(m, h); return true; }
      if (both) { m.w8(g(-0x33a2), 1); m.w8(g(-0x33a1), 1); }
      if (h.wave) h.wave(both ? 0 : 1); else h.missing('hall cleared scene');
      if (!both) m.w8(g(flag), 1);
      return false;
    };
    const y = u8(m, W.y);
    if (y < 8 && !u8(m, -0x33a2)) { if (hall(-0x33a2, 29, 56, [16, 16], 'hall1', true)) return; }
    else if (y < 18 && !u8(m, -0x33a1)) { if (hall(-0x33a1, 56, 146, [15, 25], 'hall2', false)) return; }
  }
  move(m, facing, h);
}

function forward(m: Mem, facing: number, h: WalkHost, o: WalkOpts): void {
  const x = u8(m, W.x), y = u8(m, W.y);
  if (!wallAt(m, x, y, m.r16(g(-0x32fa + 2 * facing)))) return advance(m, facing, h, o);
  const side = wallAt(m, x, y, m.r16(g(W.mask + facing * 0x58 + 4))) >> m.r16(g(W.shift + facing * 0x58 + 4));
  if (side === 2 && !u8(m, W.outdoors) && !o.noDoor) return lock(m, facing, h);
  if (!u8(m, W.outdoors) || o.noTerrain) return h.sound(9);
  const a = offset(m, facing, 7);
  if (!wallAt(m, a.x, a.y, 0x70)) {
    if (u8(m, -0x165d)) return advance(m, facing, h, o);
    if (wallAt(m, a.x, a.y, 0x7000) && h.skill(14)) return advance(m, facing, h, o);
    return h.sound(9);
  }
  const t = offset(m, facing, 6);
  const kind = wallAt(m, t.x, t.y, 7);
  if (kind) {
    let b = s8(u8(m, W.block));
    if (t.x > 15) b += 1; else if (t.x < 0) b -= 1;
    if (t.y > 15) b += 2; else if (t.y < 0) b -= 2;
    const skill = TERRAIN_SKILL[u8(m, MAZE + 0x2ff + b * BLOCK + kind)] ?? 0;
    if (skill && h.skill(skill)) return advance(m, facing, h, o);
  }
  h.sound(9);
}

/** walking into a locked door: one member tries the lock */
function lock(m: Mem, facing: number, h: WalkHost): void {
  const who = h.pickMember();
  if (who < 0) return;
  const trailer = MAZE + s8(u8(m, W.block)) * BLOCK;
  if (rand(m, 1, 4) === 1) { const kind = rand(m, 0, 6); h.trap(u8(m, trailer + 0x31e), kind, who); }
  const skill = h.thievery(who);
  const roll = skill + rand(m, 1, 20);
  const difficulty = u8(m, trailer + 0x311);
  if (roll < difficulty) return;
  const xp = g(W.chars + who * 0x130 + 0x12c);
  m.w32(xp, (m.r32(xp) + Math.imul(h.level(who) & 0xffff, difficulty) * 10) >>> 0);
  setWall(m, u8(m, W.x), u8(m, W.y), u8(m, W.facing), 6);
  m.w16(g(-0x1c6), u8(m, W.x));
  m.w16(g(-0x1c8), u8(m, W.y));
  if (facing < 4) {
    const d = g(facing < 2 ? -0x1c8 : -0x1c6);
    m.w16(d, (m.r16(d) + (facing & 1 ? -1 : 1)) & 0xffff);
  }
  setWall(m, s16(m.r16(g(-0x1c6))), s16(m.r16(g(-0x1c8))), facing < 4 ? OPPOSITE[facing] : facing, 6);
  h.sound(0x2a);
  m.w8(g(W.events), 1);
}

export interface BlockHost {
  /** the 0x340-byte maze record of map `id` */
  maze(id: number): Uint8Array;
  /** party quest flag `id` */
  flag(id: number): boolean;
  /** the loaded blocks are written back before others are read (`R+0x7EDC`, the loader's first call) */
  keep?(): void;
}

/** `OV4+0x9618`: load map `id` as block 0 with its north / east / north-east neighbours */
export function loadBlocks(m: Mem, id: number, h: BlockHost): void {
  h.keep?.();
  m.w8(g(0x6fdd), 0xff);
  for (let i = 0; i < 4; i++) m.w8(g(W.blockIds + i), 0);
  m.w8(g(-0x33a2), 0);
  m.w8(g(-0x33a1), 0);
  let next = id;
  for (let i = 0; i < 4; i++) {
    let have: number = next;
    if (i) { have = u8(m, MAZE + 0x308 + u8(m, -0x3f24 + i) * BLOCK + (i % 2)); next = have; }
    if (have && u8(m, W.blockIds + u8(m, -0x3f24 + i)) !== 0xff) {
      const rec = h.maze(have);
      for (let k = 0; k < BLOCK; k++) m.w8(g(MAZE + i * BLOCK + k), rec[k]);
      if (u8(m, MAZE + i * BLOCK + 0x313) && u8(m, 0x6fdd) === 0xff) m.w8(g(0x6fdd), i);
      m.w8(g(W.blockIds + i), have);
    } else m.w8(g(W.blockIds + i), 0xff);
  }
  if (!h.flag(0x6e)) return;
  // a finished quest opens twelve squares on two maps
  for (let i = 0; i < 4; i++) {
    const map = u8(m, W.blockIds + i);
    const rows = map === 0x2e ? -0x3f14 : map === 0x2f ? -0x3f08 : 0;
    if (!rows) continue;
    for (let k = 0; k < 12; k++) m.w16(g(MAZE + i * BLOCK + (u8(m, rows + k) << 5) + u8(m, -0x3f20 + k) * 2), 0x50);
  }
}

/** where a new map puts the party (`OV4+0x60`): the block and square its trailer names */
export function startSquare(m: Mem): void {
  const b = s8(u8(m, 0x6fdd));
  const at = u8(m, MAZE + b * BLOCK + 0x313);
  m.w8(g(W.x), ((at & 15) + (b === 1 || b === 3 ? 16 : 0)) & 0xff);
  m.w8(g(W.y), ((at >> 4) + (b === 2 || b === 3 ? 16 : 0)) & 0xff);
}

export interface CrossHost extends BlockHost {
  /** the party reached another map: graphics (`R+0x8D3E`, only when the wall sets differ) and monsters (`OV4+0x14348`) */
  entered(map: number, graphics: boolean): void;
}

/** `OV4+0x98B4`, run before a square's events: keep the party inside the loaded blocks, loading neighbours (maps above 0x21) */
export function crossEdges(m: Mem, h: CrossHost, load: (m: Mem, id: number, h: BlockHost) => void = loadBlocks): void {
  if (u8(m, W.map) <= 0x21) return;
  const before = u8(m, W.map);
  const blk = () => s8(u8(m, W.block));
  const enter = () => { const id = u8(m, W.blockIds + blk()); m.w8(g(W.map), id); return id; };
  // the west and south neighbours are tested before loading; east and north are loaded as they stand (by the game)
  const reload = (side: number, turn: () => void, tested: boolean) => {
    const id = u8(m, side);
    if (tested && !id) return;
    load(m, id, h);
    turn();
    m.w8(g(0xdb8), enter());
  };
  const setBlock = (v: number) => m.w8(g(W.block), v & 0xff);
  if (u8(m, W.x) < 8 && !(blk() & 1)) reload(0x22d, () => setBlock(blk() | 1), true);
  else if (s8(u8(m, W.x)) > 7 && blk() & 1) reload(0x581, () => setBlock(blk() ^ 1), false);
  if (u8(m, W.y) < 8 && blk() < 2) reload(0x22c, () => setBlock(blk() + 2), true);
  else if (s8(u8(m, W.y)) > 7 && blk() > 1) reload(0x8c1, () => setBlock(blk() - 2), false);
  // past the edge of the current block
  const edge = (d: number, low: boolean, trailer: number, move: number) => {
    if (u8(m, MAZE + blk() * BLOCK + trailer)) { setBlock(blk() + move); m.w8(g(d), u8(m, d) & 15); }
    else m.w8(g(d), low ? 0 : 15);
    enter();
  };
  if (s8(u8(m, W.x)) < 0) edge(W.x, true, 0x30b, -1);
  else if (s8(u8(m, W.x)) > 15) edge(W.x, false, 0x309, 1);
  else if (s8(u8(m, W.y)) < 0) edge(W.y, true, 0x30a, -2);
  else if (s8(u8(m, W.y)) > 15) edge(W.y, false, 0x308, 2);
  const map = u8(m, W.map);
  if (map === before) return;
  let graphics = false;
  find: for (let i = 0; i < 4; i++) {
    if (u8(m, W.blockIds + i) !== before) continue;
    for (let k = 0; k < 7; k++) {
      if (u8(m, MAZE + blk() * BLOCK + 0x300 + k) !== u8(m, MAZE + i * BLOCK + 0x300 + k)) { graphics = true; break find; }
    }
    break;
  }
  h.entered(map, graphics);
  m.w8(g(0xdb8), map);
}
