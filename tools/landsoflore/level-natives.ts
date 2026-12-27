/**
 * Script functions a level's start and its people use: 30, 68, 72, 85 and 123. Compared with the program in
 * `rules_oracle/play.py`.
 */
import { unlink, type FloorHost, type FloorMemory } from './floor.ts';
import type { EmcState } from './emc.ts';
import { deleteItem } from './inventory.ts';
import { makeItem } from './party.ts';
import { direction, monsterAt, turn, type MonsterMemory } from './monsters.ts';

export interface LevelMemory extends MonsterMemory { coords(block: number, xOff: number, yOff: number): [number, number] }

const TIMERS = 0x2298, TIMER = 19, CLOCK = 0x3858;
const s8 = (v: number) => (v << 24) >> 24;
const w = (g: MonsterMemory, at: number, v: number) => { g.fw8(at, v); g.fw8(at + 1, v >> 8); };

/** `0845:046c`: the screen is redrawn if the square is one of those in view, or the party's */
function changed(g: LevelMemory, block: number): void {
  if (g.u16(0x7fb6)) return;
  if (block === g.u16(0x7fd0) || Array.from({ length: 15 }, (_, i) => g.u16(0x4eac + 2 * i)).includes(block)) g.w16(0x7fb6, 1);
}

/** the three records a level's script can set going: the function each runs, and the program tick after which it is due */
export function scriptTimers(g: LevelMemory, clock: number): number[] {
  const out: number[] = [];
  for (let n = 0; n < 3; n++) {
    const at = TIMERS + TIMER * (n + 5);
    const due = (g.u16(at + 8) | (g.u16(at + 10) << 16)) >>> 0;
    if (!g.u8(at + 0x12) || due >= clock) continue;
    const next = clock + (g.u16(at + 4) | (g.u16(at + 6) << 16));
    g.w16(at + 8, next & 0xffff); g.w16(at + 10, next >>> 16);
    out.push(0x401 + n);
  }
  return out;
}

/** `130a:0360`: a square's wall on one side, or on all four (-1); a wall of automap kind 0x11 marks the square */
export function setWall(g: LevelMemory, block: number, side: number, value: number): void {
  const at = 0x8203 + 10 * block;
  if (side === 0xffff) {
    for (let i = 0; i < 4; i++) g.w8(at + i, value);
    const flags = g.u8(at + 9);
    g.w8(at + 9, g.f8(0x3835 + (value & 0xffff)) === 0x11 ? (flags & 0xef) | 0x20 : flags & 0xdf);
  } else g.w8(at + side, value);
  changed(g, block);
}

/** script function 72 (`0fbe:17d9`): timer record 5 + `n` (each runs function 0x401 + `n` of the level's script) */
function scriptTimer(g: LevelMemory, n: number, period: number): void {
  const at = TIMERS + TIMER * (n + 5);
  const long = (a: number, v: number) => { g.w16(a, v & 0xffff); g.w16(a + 2, v >>> 16); };
  // (`0bbc:070e` switches one off, `0bbc:07b1` sets a period; both count the next time from the clock)
  g.w8(at + 0x12, period ? 1 : 0);
  if (period) long(at + 4, (period << 16) >> 16);
  const clock = g.u16(CLOCK) | (g.u16(CLOCK + 2) << 16), every = g.u16(at + 4) | (g.u16(at + 6) << 16);
  long(at + 8, clock + every);
}

/** `0c59:03a8`: an item into the first free place of the pack from the row's start on, the row turned until it shows */
export function packItem(g: LevelMemory, item: number): boolean {
  const first = g.u16(0x8046);
  let n = 0, at = first;
  for (; n < 0x30; n++) {
    at = (first + n) % 0x30;
    if (!g.u16(0x7fe6 + 2 * at)) break;
  }
  if (n === 0x30) return false;
  while (g.u16(0x8046) > at || g.u16(0x8046) + 9 <= at) g.w16(0x8046, (g.u16(0x8046) + 1) % 0x30);
  g.w16(0x7fe6 + 2 * at, item);
  return true;
}

/** action 3 of a timed script (`157f:084f`): a new item for the pack; dropped again when the pack is full */
export function giveItem(g: LevelMemory, kind: number, flags: number, more: number): boolean {
  const item = makeItem(g, kind, flags, more);
  if (packItem(g, item)) return true;
  deleteItem(g, item);
  return false;
}

/** action 4 (`157f:0887`): the party is put on a square (0) or turned (1) */
export function setParty(g: LevelMemory, what: number, value: number): void {
  if (what === 0) {
    g.w16(0x7fd0, value);
    const [x, y] = g.coords(value, 0x80, 0x80);
    g.w16(0x7fd2, x); g.w16(0x7fd4, y);
  } else if (what === 1) g.w16(0x7fdf, value);
}

/** what functions 91 and 127 have the monsters' own routines do (`0d6c:0995`, `059d`, `0742`) */
export interface LevelMonsters {
  state(at: number, state: number): void;
  clear(x: number, y: number, at: number): number;
  move(at: number, x: number, y: number): void;
}

/** function 74 (`0fbe:308b`): the sound of a swing with a thing of kind `kind`, whose record holds `group` at +9 */
export function swingSound(g: LevelMemory, kind: number, group: number): number {
  const k = (kind << 16) >> 16;
  if ((k >= 0x46 && k <= 0x4a) || (k >= 0x51 && k <= 0x59) || (k >= 0x5d && k <= 0x61) || (k >= 0x66 && k <= 0x6a)) return 0x0c;
  return g.u16(0x2798 + 2 * (group & 3));
}

export function levelNative(g: LevelMemory, k: number, e: EmcState, far: (seg: number, ofs: number) => number, m?: LevelMonsters): number | null {
  switch (k) {
    case 30: g.w16(0x0cf4, e.arg(0)); return 1;
    case 39: g.w16(0x20d5, 2); return 1;                  // `0845:08d9`: the palette fades to black (not shown)
    case 190: return s8(g.u8(0x20db)) & 0xffff;           // the language the texts are in
    case 68: {                                           // `0fbe:162c`: one who waits or stands is sent somewhere
      const a = monsterAt(e.arg(0));
      if (g.f8(a + 0x14) !== 1 && g.f8(a + 0x14) !== 2) return 1;
      const [x, y] = g.coords(e.arg(1), e.arg(2), e.arg(3));
      w(g, a + 0x0c, x); w(g, a + 0x0e, y);
      g.fw8(a + 0x10, e.arg(4) << 1);
      if (g.f16(a + 7) !== x || g.f16(a + 9) !== y) {
        turn(g, a, direction(far, g.f16(a + 7), g.f16(a + 9), x, y));
        changed(g, g.f16(a + 5));
      }
      return 1;
    }
    case 52: {                                           // `0fbe:1063`: a wall is changed back and forth between two
      const block = e.arg(0), side = e.arg(1), from = e.arg(2), to = e.arg(3);
      const now = s8(g.u8(0x8203 + 10 * block + (side === 0xffff ? 0 : side))) & 0xffff;
      setWall(g, block, side, now === from ? to : from);
      return 0;
    }
    case 91: {                                           // `0fbe:1b20`: something is done to a monster
      if (e.arg(0) === 0xffff) return 1;
      const a = monsterAt(e.arg(0) & 0x7fff), what = e.arg(1), value = e.arg(2);
      if (what === 0) m!.state(a, value);
      else if (what === 1) w(g, a + 0x1d, value);
      else if (what === 2) {                             // moved to a square, if there is room for it there
        const [x, y] = g.coords(value, g.f16(a + 7) & 0xff, g.f16(a + 9) & 0xff);
        if (!m!.clear(x, y, a)) m!.move(a, x, y);
      } else if (what === 3) { turn(g, a, (value << 1) & 0xffff); changed(g, g.f16(a + 5)); }
      else if (what === 6) w(g, a + 0x19, g.f16(a + 0x19) | value);
      return 1;
    }
    case 102: {                                          // `0fbe:1e28`: how many things (not monsters) lie on a square
      let id = g.u16(0x8207 + 10 * e.arg(0)), n = 0;
      for (let i = 0; id && i < 0x1000; i++) {
        if (!(id & 0x8000)) n++;
        id = g.f16(id & 0x8000 ? monsterAt(id & 0x7fff) : 0x1cfd + 16 * id);
      }
      return n;
    }
    case 127: {                                          // `0fbe:25d1`: a monster is taken off the level
      const i = e.arg(0) & 0x7fff, a = monsterAt(i);
      m!.state(a, 14);
      changed(g, g.f16(a + 5));
      m!.move(a, 0, 0);
      return 1;
    }
    case 72: scriptTimer(g, e.arg(0), e.arg(1)); return 1;
    case 85: {                                           // `0fbe:1a27`: a monster is given a thing to carry
      if (e.arg(0) === 0xffff) return 0;
      let link = monsterAt(e.arg(0)) + 0x28;
      for (let n = 0; g.f16(link) && n < 400; n++) link = 0x1cfd + 16 * g.f16(link);
      w(g, link, e.arg(1)); w(g, 0x1cfd + 16 * e.arg(1), 0);
      return 1;
    }
    case 123: {                                          // `0fbe:254c`: is the first monster with this tag no longer waiting?
      const tag = e.arg(0);
      for (let i = 0; i < 30; i++) {
        const a = monsterAt(i);
        if ((s8(g.f8(a + 0x20)) & 0xffff) === tag || tag === 0xffff) return g.f8(a + 0x14) === 1 ? 0 : 1;
      }
      return 1;
    }
    default: return null;
  }
}

/** script function 112 (`0fbe:20df`): a thing is used up; one lying on a square leaves its list first */
export function useUp(g: FloorMemory, item: number, h: FloorHost): number {
  const b = g.fs[0x1cfd + 16 * item + 5]! | (g.fs[0x1cfd + 16 * item + 6]! << 8);
  if (b) unlink(g, item, b, h);
  deleteItem(g, item);
  return 1;
}

/** `0845:155d`: a wall that crushes (its flags hold 4) takes every monster on the block: state 14, then off the map */
export function killInBlock(g: LevelMemory, block: number, io: Pick<LevelMonsters, 'state' | 'move'>): number {
  let id = g.u16(0x8207 + 10 * block), n = 0;
  for (let guard = 0; id && guard < 0x1000; guard++) {
    const at = id & 0x8000 ? (0x15fa + 0x2e * (id & 0x7fff)) & 0xffff : (0x1cfd + 16 * id) & 0xffff;
    const next = g.f16(at);
    if (id & 0x8000) { n++; io.state(at, 14); changed(g, g.f16(at + 5)); io.move(at, 0, 0); }
    id = next;
  }
  return n;
}

/**
 * Script functions 179 and 180 (`2d5f:00e3`, `00e8`): the controls are locked and freed. While locked every member
 * present carries flag 0x2000, so none acts; the byte `2803:0048` says so (2 when the argument has bit 1), and nothing
 * is locked while `2803:0045` is set. The greyed buttons are drawing (left to the view).
 */
export function lockParty(g: { f8(a: number): number; fw8(a: number, v: number): void }, how: number | null): number {
  if (how !== null && g.f8(0x45)) return 0;
  g.fw8(0x48, how === null ? 0 : how & 2 ? 2 : 1);
  for (let m = 0; m < 4; m++) {
    const at = 0x362d + 0x82 * m;
    if (g.f8(at) & 1) g.fw8(at + 1, how === null ? g.f8(at + 1) & 0xdf : g.f8(at + 1) | 0x20);
  }
  return 1;
}

/** script functions 90, 103, 104, 110 and 133 (harness): they read a wall, the members, the monsters and the pack.
 *  Null for any other number. `arg` is the script's argument, unsigned. */
export function lookNative(
  g: { u8(a: number): number; u16(a: number): number; f8(a: number): number; f16(a: number): number },
  k: number, arg: (i: number) => number, host: { size(): number; roll(times: number, sides: number): number },
): number | null {
  const member = (m: number) => 0x362d + 0x82 * m, s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;
  if (k === 90) {                                        // 0fbe:0110: the table byte for a block side's wall
    const wall = g.u8(0x8203 + 10 * arg(0) + (arg(1) & 3));
    return g.u8((0x531e + s8(wall)) & 0xffff);
  }
  if (k === 103) {                                       // 0fbe:1e6c: the member who manages a skill, or -1
    let best = 0, who = 0xffff;
    for (let m = 0; m < host.size(); m++) {
      const score = s16((s8(g.f8(member(m) + 0x66 + arg(0))) + s8(g.f8(member(m) + 0x69 + arg(0)))) * 10 + arg(1) + 0x19);
      if (score > best) { best = score; who = m; }
    }
    return host.roll(1, 100) > best ? 0xffff : who;
  }
  if (k === 104) {                                       // 0fbe:1f05: monsters left (with hit points, not in state 13)
    let n = 0;
    for (let i = 0; i < 30; i++) if (s16(g.f16(0x15fa + 0x2e * i + 0x1d)) > 0 && g.f8(0x15fa + 0x2e * i + 0x14) !== 13) n++;
    return n;
  }
  if (k === 110) {                                       // 0fbe:1f4e: is that one of the party?
    for (let m = 0; m < 4; m++) if (g.f16(member(m)) & 9 && g.f16(member(m) + 0x0e) === arg(0)) return 1;
    return 0;
  }
  if (k === 133) {                                       // 0fbe:27f6: does anybody have a thing of a kind?
    const kind = arg(1), kindOf = (item: number) => g.f16(0x1cfd + 16 * item + 0x0c);
    if (!arg(2)) {
      for (let i = 0; i < 0x30; i++) { const item = g.u16(0x7fe6 + 2 * i); if (item && kindOf(item) === kind) return 1; }
      if (kindOf(g.u16(0x8048)) === kind) return 1;
    }
    const all = arg(0) === 0xffff;
    for (let m = all ? 0 : s16(arg(0)); m <= (all ? 3 : s16(arg(0))); m++) {
      if (m < 0 || m >= 4 || !(g.f16(member(m)) & 1)) continue;
      for (let slot = 0; slot < 11; slot++) {
        const item = g.f16(member(m) + 0x50 + 2 * slot);
        if (item && kindOf(item) === kind) return 1;
      }
    }
    return 0;
  }
  return null;
}

/** script function 4 (`0fbe:0168`): the movement button of a number (harness). 0 to 3 step forward, right, back,
 *  left; 4 and 5 turn left and right; 6 to 9 step north, east, south, west. From 10 it is something else (`130a:0001`). */
export function padAction(n: number, facing: number): 'forward' | 'right' | 'back' | 'left' | 'turnLeft' | 'turnRight' | null {
  const i = n >= 6 && n <= 9 ? (n - 6 - facing) & 3 : n;
  return (['forward', 'right', 'back', 'left', 'turnLeft', 'turnRight'] as const)[i] ?? null;
}
