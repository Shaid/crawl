/**
 * The monsters of `START.EXE` (DOS): their records and type table as the level loader fills them, and their turn as far
 * as it is movement: noticing the party, the movement modes, places on a square, doors, the gate of a spell. Our own
 * code from the disassembly of the user's program (unit 0x1997 and the loader's overlay at 0x698F0), compared with it
 * under Unicorn (`rules_oracle/monsters.py`). Attacks, spell effects, damage and death are not ported: a monster that
 * would attack or cast tells the host and does nothing.
 *
 * Record, 30 bytes at DS:6E2A, 30 of them: +0 type, +1 timer group, +2 square, +4 quarter (4 = middle), +5 facing,
 * +6 step picture, +7 picture set, +8 mode, +9 wall-follow state, +0xA pose, +0xB pause, +0xC/+0xE hit points,
 * +0x10 goal, +0x12/+0x14 carried items, +0x16 flags, +0x18 spell index, +0x19 spells left, +0x1A frame offset,
 * +0x1B "turned with its square", +0x1C spell wait, +0x1D sub-level.
 *
 * Type, 46 bytes at DS:CD1A: +3..+5 hit point dice, +0x12 flags (long), +0x1E size, +0x1F attack sound, +0x20 step sound, +0x21 spells,
 * +0x22 caster class, +0x23 number of spells, +0x24 the spells.
 */
import { flyingUpdate } from './flight.ts';
import { blockList, make, place } from './items.ts';
import { B, type Game2 } from './remake/rules.ts';

export const M = { base: 0x6e2a, size: 30, count: 30 } as const;
export const T = { base: 0xcd1a, size: 46, count: 8 } as const;
/** the program's timer table: 16 bytes each, interval at +4, next time at +8; monsters are timers 2..5 (group 0..3) */
export const TIMERS = { base: 0x5bfc, size: 16, first: 2 } as const;
/** the step pattern's counter and switch; the byte the large monsters' quarter turns to; party flags of the alarm */
export const WANDER = { which: 0x3062, count: 0x3064 } as const;
const LARGE_DIR = 0x92a6, ALARM_FLAGS = 0x6e26, AHEAD = 0x9460;

const s8 = (v: number) => (v << 24) >> 24;
export const monAt = (i: number) => M.base + M.size * i;
const typeOf = (g: Game2, m: number) => T.base + T.size * g.s8(m);
const squareOf = (g: Game2, m: number) => g.u16(m + 2);
const countOn = (g: Game2, b: number) => g.u8(g.block(b) + 4) & 7;
const typeFlags = (g: Game2, m: number) => g.u16(typeOf(g, m) + 0x12);
const sizeOf = (g: Game2, m: number) => g.s8(typeOf(g, m) + 0x1e);
const wallFlags = (g: Game2, b: number, side: number) => g.u8(B.wallFlags + g.s8(g.block(b) + side));

/** a script that a monster's leaving (0x400) or arriving (0x200) may start */
export type Run = (block: number, flags: number) => void;

/** 0x2B65B: half the shorter leg plus the longer */
export function distance(a: number, b: number): number {
  const dx = Math.abs((b & 0x1f) - (a & 0x1f)), dy = Math.abs(((b >> 5) & 0xff) - ((a >> 5) & 0xff));
  return (Math.min(dx, dy) >> 1) + Math.max(dx, dy);
}
/** 0x2A999: the eight-way direction from `a` towards `b` (the program's table at DS:6180) */
export function direction(g: Game2, a: number, b: number): number {
  const dy = ((a >> 5) & 0xff) - ((b >> 5) & 0xff), dx = (b & 0x1f) - (a & 0x1f);
  let i = 0;
  if (2 * dy >= Math.abs(dx)) i |= 8;
  if (-2 * dy >= Math.abs(dx)) i |= 4;
  if (2 * dx >= Math.abs(dy)) i |= 2;
  if (-2 * dx >= Math.abs(dy)) i |= 1;
  return g.u8(0x6180 + i);
}

// ------------------------------------------------------------------ noticing
/** 0x19C1A: a monster close by, or behind the party, starts to hunt */
export function notice(g: Game2, m: number): void {
  const mode = g.s8(m + 8);
  if ((mode >= 7 && mode <= 10) || g.s16(m + 0xe) <= 0) return;
  const party = g.u16(B.party), d = distance(squareOf(g, m), party);
  if (d >= 4) return;
  let turn = direction(g, squareOf(g, m), party) - 2 * g.s8(m + 5) - 3;
  if (turn < 0) turn += 8;
  if (turn <= 2 && d >= 2) return;
  g.w8(m + 8, 0);
  g.w16(m + 0x10, party);
}
/** 0x19CAD: every monster looks for the party (before and after a step) */
export function noticeAll(g: Game2): void {
  for (let i = 0; i < M.count; i++) notice(g, monAt(i));
}
/** 0x19BAC: wake every waiting monster (mode 8) */
export function alarm(g: Game2): void {
  let last = -1;
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (g.s8(m + 8) !== 8) continue;
    g.w8(m + 8, 0);
    g.w16(m + 0x10, g.u16(B.party));
    last = m;
  }
  if (last < 0) return;                                 // the original reads an unset pointer here
  if (g.u8(last) === 7) g.w16(ALARM_FLAGS + 2, g.u16(ALARM_FLAGS + 2) | 4);
  if (g.u8(last) === 0xc) g.w16(ALARM_FLAGS + 2, g.u16(ALARM_FLAGS + 2) | 0x800);
}
/** 0x1A0D5: a monster that was hit hunts the party */
function retaliate(g: Game2, m: number): void {
  if (!(g.u8(m + 0x16) & 1) || g.s8(m + 8) === 10) return;
  if (g.s8(m + 8) === 8) { alarm(g); return; }
  g.w8(m + 8, 0);
  g.w16(m + 0x10, g.u16(B.party));
}

// ------------------------------------------------------------------ places on a square
/** 0x19CDC: the quarters (size 0) or sides (size 1) taken as a bit set; -2 full, -1 another size stands there */
function taken(g: Game2, block: number, size: number): number {
  let n = countOn(g, block), mask = 0;
  if (n === 4) return -2;
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (squareOf(g, m) !== block) continue;
    if (sizeOf(g, m) !== size) return -1;
    if (g.s8(m + 4) === 4 && !(g.u8(m + 0x16) & 0x20)) g.w8(m + 4, sizeOf(g, m) === 1 ? 0 : g.u8(0x3066 + g.s8(m + 5)));
    mask |= 1 << g.u8(m + 4);
    if (--n === 0) break;
  }
  return mask;
}
/** 0x19DA7: the place a monster would take on `block`, -1 when there is none */
export function placeOn(g: Game2, m: number, block: number): number {
  const size = sizeOf(g, m);
  if (size === 2) return -1;
  const mask = taken(g, block, size);
  if (mask < 0) return -1;
  if (size === 1) {
    if (mask === 9) return -1;
    const p = g.s8(0x307a + mask);
    if (p !== -1) g.w8(m + 5, g.u8(LARGE_DIR));
    return p;
  }
  const table = 0x306a + g.s8(m + 5) * 4;
  for (let i = 0; i < 4; i++) {
    const p = s8(g.u8(m + 5) ^ g.u8(table + i));
    if (!((mask & (1 << (p & 0x1f))) & 0xffff)) return p;
  }
  return -1;
}

/** 0x19E5A: put a monster on a square (0xFFFF = leave it) and turn it (-1 = leave it) */
export function relocate(g: Game2, m: number, block: number, dir: number, run: Run): void {
  let at = block;
  if (block !== 0xffff) {
    g.seen(squareOf(g, m));
    const old = squareOf(g, m), oldAt = g.block(old) + 4;
    if (g.u8(oldAt) & 7) { g.w8(oldAt, g.u8(oldAt) - 1); run(squareOf(g, m), 0x400); }
    g.w16(m + 2, block);
    const now = g.block(block) + 4;
    g.w8(now, g.u8(now) + 1);
    run(squareOf(g, m), 0x200);
  }
  if (dir !== -1) { g.w8(m + 5, dir); at = squareOf(g, m); }
  g.seen(at);
}

/** 0x19EF5: try to go to `block` (0xFFFF = stay) facing `dir` (-1 = as it faces); true when done */
export function tryStep(g: Game2, m: number, block: number, dir: number, run: Run): boolean {
  const from = squareOf(g, m), t = typeOf(g, m);
  if (from !== block && block !== 0xffff) {
    if (g.u8(m + 0x16) & 8 && distance(block, g.u16(B.party)) < distance(squareOf(g, m), g.u16(B.party))) return false;
    if (block === g.u16(B.party)) return false;
    if (dir === -1) dir = g.s8(m + 5);
    const side = dir ^ 2, w = g.s8(g.block(block) + side);
    if (!(g.u8(B.wallFlags + w) & 4)) {
      // a type with flag 0x1000 opens a door (a wall without a shape); one with flag 4 and type 1 breaks a stuck one
      if (!(typeFlags(g, m) & 0x1000) || g.u8(B.wallShape + w) !== 0xff) return false;
      // (as compiled: the door is only worked when its wall has bit 0x20; else the monster just turns to it)
      if (g.u8(B.wallFlags + w) & 0x20) {
        if (typeFlags(g, m) & 4 && g.u8(m) === 1) {
          g.w8(g.block(block) + dir, 0x48);
          g.w8(g.block(block) + (dir ^ 2), 0x48);
        } else g.openDoor(block);
      }
      if (dir !== -1) { g.w8(m + 5, dir); g.seen(squareOf(g, m)); }
      return true;
    }
    if (countOn(g, block) && block !== 0) {
      const p = placeOn(g, m, block);
      if ((p & 0xff) === 0xff) return false;
      g.w8(m + 4, p);
    }
    relocate(g, m, block, dir, run);
    dir = -1;
  }
  if (dir !== -1) g.w8(m + 5, dir);
  g.seen(from);
  if (!g.u8(0xe4d2) && g.u8(t + 0x20)) g.call('sound.at', g.s8(typeOf(g, m) + 0x20), squareOf(g, m));
  return true;
}

/** 0x1A107: move to the front of its square (to a quarter that reaches the party) */
function toFront(g: Game2, m: number): void {
  const b = squareOf(g, m);
  if (countOn(g, b) === 1) g.w8(m + 4, 4);
  else {
    const p = placeOn(g, m, b);
    if (p < 0) return;
    g.w8(m + 4, p);
  }
  g.seen(squareOf(g, m));
}
/** 0x1AC1F: whether it can strike from where it stands */
function inReach(g: Game2, m: number): boolean {
  if (g.s8(m + 4) === 4 || sizeOf(g, m) === 1) return true;
  return g.s8(0x3086 + 4 * g.s8(m + 5) + g.s8(m + 4)) !== 0;
}
/**
 * 0x1A168: false when the party is not on `block` (0xFFFF = the square ahead). Else the monster comes to the front,
 * or, being there, every second turn it attacks: that is not ported, the host is told.
 */
export function engage(g: Game2, m: number, block: number): boolean {
  if (block === 0xffff) block = g.step(squareOf(g, m), g.s8(m + 5));
  if (block !== g.u16(B.party)) return false;
  if (!inReach(g, m)) { toFront(g, m); return true; }
  g.w8(m + 0x16, g.u8(m + 0x16) ^ 4);
  if (g.u8(m + 0x16) & 4) {
    g.call('sound.door', g.s8(typeOf(g, m) + 0x1f));      // the type's attack sound
    g.call('monsters.attack', (m - M.base) / M.size);
    if (squareOf(g, m) === g.u16(AHEAD)) {              // seen straight ahead: its swing picture, then on
      g.w8(m + 0xa, 0);
      g.w8(m + 6, g.u8(m + 6) ^ 1);
      g.w8(B.redraw, 1);
    }
  }
  return true;
}

/**
 * 0x1A333: whether it casts this turn (party within three squares, straight ahead, nothing between). The spell's
 * effect is not ported: the counters move as the program's do and the host is told.
 */
export function casts(g: Game2, m: number): boolean {
  if (!g.u8(m + 0x19)) return false;
  const roll = g.roll(1, 3, 0);
  if (roll > g.s8(m + 0x1c)) { g.w8(m + 0x1c, g.u8(m + 0x1c) + 1); return false; }
  const party = g.u16(B.party);
  if (distance(squareOf(g, m), party) > 3 || direction(g, squareOf(g, m), party) !== 2 * g.s8(m + 5)) return false;
  const dir = g.s8(m + 5);
  for (let b = g.step(squareOf(g, m), dir), n = 0; b !== party; b = g.step(b, dir)) {
    if (!(wallFlags(g, b, dir ^ 2) & 3) || countOn(g, b)) return false;
    if (++n > 1024) return false;
  }
  const t = typeOf(g, m), kind = g.s8(t + 0x22), count = g.s8(t + 0x23);
  let k = 0;
  if (kind === 1) {
    k = g.s8(m + 0x18);
    g.w8(m + 0x18, g.u8(m + 0x18) + 1);
    if (g.s8(m + 0x18) >= count) g.w8(m + 0x18, 0);
  } else if (kind === 2) k = g.roll(1, count, -1);
  g.call('monsters.cast', (m - M.base) / M.size, g.s8(t + 0x24 + k));
  if (g.u8(m + 0x19) !== 0xff) g.w8(m + 0x19, g.u8(m + 0x19) - 1);
  g.w8(m + 0x1c, 0);
  return true;
}

/** 0x19974: one move towards `goal`, sidestepping by the pattern at DS:3042 / 3052 */
export function approach(g: Game2, m: number, goal: number, run: Run): void {
  g.w16(WANDER.count, g.u16(WANDER.count) + 1);
  if (g.s16(WANDER.count) > 10) { g.w16(WANDER.count, 0); g.w16(WANDER.which, g.u16(WANDER.which) ^ 1); }
  const table = g.u16(WANDER.which) ? 0x3052 : 0x3042;
  let h = g.s8(m + 5) << 1;
  const cur = squareOf(g, m);
  let d = direction(g, cur, goal);
  if (d === 0xffff) return;
  if (g.u8(m + 0x16) & 8) {
    g.w8(m + 0xb, g.u8(m + 0xb) - 1);
    if (g.s8(m + 0xb) > 0) d ^= 4;
    else { g.w8(m + 0xb, 0); g.w8(m + 0x16, g.u8(m + 0x16) & 0xf7); }
  }
  const rel = (d - h) & 7;
  if (((cur + g.s8(0x302a + d)) & 0xffff) === goal) {
    if (!(d & 1)) { tryStep(g, m, 0xffff, d >> 1, run); return; }
    const side = g.s8(0x3032 + (d - 1) * 2 + g.s8(m + 5));
    if (side && !(typeFlags(g, m) & 0x200 && g.roll(1, 4, 0) >= 4)) {
      if (tryStep(g, m, (side + cur) & 0xffff, -1, run)) return;
    }
  }
  if (rel) {
    if (d & 1) h += rel < 5 ? 1 : -1;
    else h += rel < 5 ? 2 : -2;
    h &= 7;
  }
  for (let k = 7; k > -1; k--) {
    h = (h + g.u16(table + 2 * k)) & 7;
    const next = h & 1 ? 0 : g.step(cur, h >> 1);
    if (next && tryStep(g, m, next, h >> 1, run)) return;
  }
}

/** 0x1A5A3, mode 0 */
function hunt(g: Game2, m: number, run: Run): void {
  const toParty = direction(g, squareOf(g, m), g.u16(B.party));
  // a type with flag 0x800 also reaches a square beside it when the party is not diagonal
  const d = typeFlags(g, m) & 0x800 && !(toParty & 1) ? s16(toParty) >> 1 : g.s8(m + 5);
  const ahead = g.step(squareOf(g, m), d);
  if (g.u16(m + 0x10) === ahead && ahead !== g.u16(B.party)) { g.w8(m + 8, g.roll(1, 2, -1) + 5); return; }
  if (casts(g, m) || engage(g, m, ahead)) return;
  g.w8(m + 0xa, 0);
  approach(g, m, g.u16(m + 0x10), run);
  if (typeFlags(g, m) & 8) engage(g, m, 0xffff);
}
const s16 = (v: number) => (v << 16) >> 16;
/** 0x1A6A3, modes 1-3: go on, and turn when the way is shut */
function patrol(g: Game2, m: number, turn: number, run: Run): void {
  if (tryStep(g, m, g.step(squareOf(g, m), g.s8(m + 5)), -1, run)) return;
  g.w8(m + 5, (g.u8(m + 5) + turn) & 3);
  tryStep(g, m, 0xffff, g.s8(m + 5), run);
}
/** 0x1A706, modes 5 and 6: keep a wall on one side */
function follow(g: Game2, m: number, side: number, run: Run): void {
  if (g.s8(m + 9) >= 0) {
    if (!g.u8(m + 9)) patrol(g, m, -side, run);
    const d = (g.s8(m + 5) + side) & 3;
    const open = wallFlags(g, g.step(squareOf(g, m), d), g.s8(0x22b8 + d)) & 4;
    if (!g.u8(m + 9)) { if (!open) g.w8(m + 9, 0xff); return; }
    if (open) { tryStep(g, m, 0xffff, d, run); g.w8(m + 9, 0xff); return; }
  }
  if (tryStep(g, m, g.step(squareOf(g, m), g.s8(m + 5)), -1, run)) { g.w8(m + 9, 1); return; }
  tryStep(g, m, 0xffff, (g.s8(m + 5) - side) & 3, run);
  g.w8(m + 9, 0);
}

/** 0x1A88C, the timers' routine: the turn of every monster of a group */
export function monsterTurn(g: Game2, group: number, run: Run): void {
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (g.s8(m + 1) === group) {
      if (g.s16(m + 0xe) <= 0 || g.u8(m + 0x16) & 0x20) continue;
      if (g.u8(m + 0x1b)) { g.w8(m + 0x1b, 0); continue; }
      notice(g, m);
      if (g.s8(m + 8) > 0) retaliate(g, m);
      const mode = g.s8(m + 8);                          // the program's jump table: 4, 8 and 9 do nothing
      if (mode === 0) hunt(g, m, run);
      else if (mode >= 1 && mode <= 3) patrol(g, m, g.s8(0x3082 + mode), run);
      else if (mode === 5 || mode === 6) follow(g, m, g.s8(0x307f + mode), run);
      else if ((mode === 7 || mode === 10) && g.u8(m + 0xb)) {
        g.w8(m + 0xb, g.u8(m + 0xb) - 1);
        if (!g.u8(m + 0xb)) g.w8(m + 8, 0);
      }
      if (g.s8(m + 8) !== 4 && g.s8(m + 8) !== 7 && g.s8(m + 8) !== 8) g.w8(m + 6, g.u8(m + 6) ^ 1);
    }
    // large ones (size 1) sharing a square turn together
    if (sizeOf(g, m) === 1) for (let j = 0; j < M.count; j++) {
      const o = monAt(j);
      if (g.u16(o + 2) === squareOf(g, m) && g.s8(o + 5) !== g.s8(m + 5)) { g.w8(o + 5, g.u8(m + 5)); g.w8(o + 0x1b, 1); }
    }
  }
  flyingUpdate(g, run);
}

/** 0x28119 (the scheduler's part for timers 2..5): every monster timer whose time has come runs once */
export function runMonsterTimers(g: Game2, clock: number, run: Run): void {
  for (let i = 0; i < 4; i++) {
    const t = TIMERS.base + TIMERS.size * (TIMERS.first + i);
    if (!g.u8(t + 0xf) || g.u32(t + 8) >= clock) continue;
    monsterTurn(g, g.u16(t + 0xc), run);
    if (g.u8(t + 0xf)) g.w32(t + 8, (clock + g.u32(t + 4)) >>> 0);
  }
}

/** 0x6AF8A: the level's intervals (pairs of picture set and ticks, two timers each) and the first times */
export function monsterTimers(g: Game2, pairs: [number, number][], clock: number): void {
  for (const [set, ticks] of pairs) {
    for (let k = 0; k < 2; k++) g.w32(TIMERS.base + TIMERS.size * (TIMERS.first + 2 * set + k) + 4, s8(ticks) >>> 0);
  }
  for (let i = 0; i < 4; i++) {
    const t = TIMERS.base + TIMERS.size * (TIMERS.first + i), interval = g.u32(t + 4);
    g.w32(t + 8, (clock + (i & 1 ? interval >>> 1 : interval)) >>> 0);
  }
}

export interface MonsterEntry { slot: number; group: number; block: number; place: number; dir: number; type: number; picture: number; mode: number; pause: number; items: [number, number] }

/** 0x1AFB2: fill one record (square 0 = an empty one) */
export function addMonster(g: Game2, e: MonsterEntry, run: Run): void {
  const m = monAt(e.slot);
  g.d.fill(0, m, m + M.size);
  if (!e.block) return;
  const t = T.base + T.size * e.type;
  g.w8(m + 0x1c, g.roll(1, 3, 0));
  g.w8(m, e.type);
  g.w8(m + 0x19, g.u8(t + 0x21));
  g.w8(m + 1, e.group * 2 + (e.slot & 1));
  g.w8(m + 4, e.place);
  g.w8(m + 7, e.picture);
  g.w8(m + 8, e.mode);
  g.w8(m + 0xb, e.pause);
  g.w8(m + 5, e.dir);
  g.w8(m + 0x1a, e.slot % 3);
  const hp = g.roll(g.u8(t + 3), g.u8(t + 4), g.u8(t + 5));
  g.w16(m + 0xc, hp);
  g.w16(m + 0xe, hp);
  g.w16(m + 0x12, e.items[0]);
  g.w16(m + 0x14, e.items[1]);
  g.w8(m + 0x1d, g.u8(B.sub));
  relocate(g, m, e.block, e.dir, run);
}

// ------------------------------------------------------------------ what a level's script does with monsters
/**
 * 0x1AAC1: the monster is dead, what it carries falls (the first thing one time in ten), the party learns from it
 * (`reward`), and its record leaves the map. On level 16, sub-level 1, a type with flag 4 does not leave (0x1AB8F):
 * a monster of the first type rises again as the next one, any other ends the game (`../finale.ts`).
 */
export function removeMonster(g: Game2, m: number, run: Run, reward?: (experience: number) => void): void {
  g.w16(m + 0xe, 0xffff);
  let at = g.s8(m + 4);
  if (at === 4) at = (g.roll(1, 4, -1) << 24) >> 24;
  const drop = (proto: number) => { const block = squareOf(g, m); place(g, blockList(g, block), block, make(g, proto), at); };
  if (g.u16(m + 0x12) && g.roll(1, 10, 0) === 1) drop(g.u16(m + 0x12));
  if (g.u16(m + 0x14)) drop(g.u16(m + 0x14));
  reward?.(g.u16(typeOf(g, m) + 0x1a));
  if (g.u16(B.level) === 16 && g.u16(B.sub) === 1 && typeFlags(g, m) & 4) {
    if (g.u8(m)) { g.call('game.won'); return; }
    g.w16(m + 0xe, 0x96);                                        // 150 hit points, the next type, a phase further
    g.w8(m + 0x18, 0);
    g.w8(m + 0x19, 0xff);
    g.w8(m + 7, g.u8(m + 7) + 1);
    g.w8(m, g.u8(m) + 1);
    g.call('monster.reborn', m);
    return;
  }
  relocate(g, m, 0, -1, run);
  if (g.s8(m + 8) === 8) alarm(g);
}

/**
 * 0x1B0EE (script instruction 0x250D1's): put a new monster on a square, unless the party is there, the square is
 * full or holds a large one. It takes a dead record, else that of the farthest monster the level did not start with,
 * which then dies first.
 */
export function createMonster(g: Game2, e: Omit<MonsterEntry, 'slot'>, run: Run): void {
  const n = countOn(g, e.block), size = (i: number) => g.s8(T.base + T.size * i + 0x1e);
  if (n === 7 || g.u16(B.party) === e.block) return;
  if (n !== 0 && (size(e.type) !== 0 || e.place === 4)) return;
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (squareOf(g, m) === e.block && (g.s8(m + 4) === 4 || sizeOf(g, m) !== 0)) return;
  }
  let slot = -1, far = 0;
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (g.s16(m + 0xe) <= 0) { slot = i; break; }
    if (g.u8(m + 0x16) & 0x40) continue;
    const d = distance(squareOf(g, m), g.u16(B.party));
    if (d > far) { far = d; slot = i; }
  }
  if (slot < 0) return;
  const old = monAt(slot);
  if (g.s16(old + 0xe) > 0) removeMonster(g, old, run);
  addMonster(g, { ...e, slot }, run);
}

/** 0x25FB0 (teleport, monsters): everything on `from` goes to `to`; its quarter is handed over as the facing (sic) */
export function moveMonsters(g: Game2, from: number, to: number, run: Run): void {
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (squareOf(g, m) === from) relocate(g, m, to, g.s8(m + 4), run);
  }
}

/** 0x27174: how many records of a type on this sub-level have no less than 0 hit points (empty records count) */
export function countType(g: Game2, type: number): number {
  let n = 0;
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (g.s8(m) === type && g.s8(m + 0x1d) === g.s16(B.sub) && g.s16(m + 0xe) >= 0) n++;
  }
  return n;
}

/** "set flag" of a monster: a bit of its flags, and its mode back to hunting */
export function markMonster(g: Game2, i: number, bit: number): void {
  const m = monAt(i);
  g.w8(m + 0x16, g.u8(m + 0x16) | (1 << bit));
  g.w8(m + 8, 0);
}
