/**
 * Crystal Dragon (Amiga): one step of the party, read from the move routine (hunk 0 +0x0E9F6 ..
 * +0x0F94E) and checked against it (emu/move_oracle.py). Only the cell rules are here: monsters,
 * item effects and the pressure plates' later actions are not.
 */
import { lookup, GRID_BASE, LISTS, type CdExeTables } from './scene.ts';

const be16 = (d: Uint8Array, o: number) => ((d[o]! << 8) | d[o + 1]!) & 0xffff;
const s16 = (d: Uint8Array, o: number) => (be16(d, o) << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;

/** 32-byte records on the cell being left (2324(A5)): alternative cell images with a blocked side */
const CELL_CHAIN = 0x2424;

export type StepResult =
  | { kind: 'blocked' }
  /** `teleport`: the party stepped onto a teleport (+0x0E562 moves it on to `area,x,y`) */
  | { kind: 'moved'; area: number; x: number; y: number; facing: number; teleport: boolean }
  /** a level passage (+0x0EB28): `delta` is +1 or -1 */
  | { kind: 'level'; delta: 1 | -1; area: number; x: number; y: number };

/** True when the door record shared by a door's two cells lets the party through
 *  (+0x0F7B2: the height factor of phase byte 4 is under 0x4000). */
export function doorOpen(level: Uint8Array, index: number, doorPhase: Uint8Array): boolean {
  return be16(doorPhase, level[LISTS.doors + 32 * (index - 1) + 4]!) < 0x4000;
}

/** door record number (1-31) of a type 6 / 7 cell, 0 = none */
export function doorIndex(level: Uint8Array, at: number): number {
  return ((level[at]! & 0x38) | (level[at + 4]! & 0xc0)) >> 3;
}

/** Records on the cell being left can close one side of it (+0x0E640). */
function leavingBlocked(level: Uint8Array, at: number, dir: number): boolean {
  const w0 = be16(level, at);
  if ((w0 & 0x17) !== 0x15) return false;
  let n = (w0 & 0x7e0) >> 5;
  for (let guard = 0; n && guard < 64; guard++) {
    const entry = CELL_CHAIN + 32 * (n - 1) + 2;
    if (level[entry + 23]) return ((level[entry + 8]! >> 4) & 3) === dir;
    if (((entry - GRID_BASE) & 0xffff) === be16(level, at + 2)) return false;
    n = be16(level, entry) & 0x7ff;
  }
  return false;
}

/** Step in direction `dir` (0..3 = N, S, E, W) to the neighbouring cell (tx, ty) of `area`. */
function enter(level: Uint8Array, area: number, tx: number, ty: number, dir: number, facing: number, exe: CdExeTables, depth: number): StepResult {
  const c = lookup(level, area, tx, ty);
  // the game lets this through; plain rock is never next to an open cell in the shipped levels
  if (!c || depth > 8) return { kind: 'blocked' };
  if (c.orig) {
    const n = be16(level, c.orig + 6) & 0x3f;
    if (n && s8(level[LISTS.objects + 16 * n - 3]!) < 0) return { kind: 'blocked' };
  }
  const w0 = be16(level, c.eff), t = w0 & 7;
  const front = (((w0 >> 7) & 3) ^ 1) === dir;
  if (t === 7) {
    if (!front) return { kind: 'blocked' };
    const idx = doorIndex(level, c.eff);
    if (idx) {
      const r = LISTS.doors + 32 * (idx - 1);
      if (level[r + 7]) {
        if (w0 & 0x30 && !level[r + 6]) return { kind: 'blocked' };
        if (!doorOpen(level, idx, exe.doorPhase)) return { kind: 'blocked' };
      } else if (s16(level, r + 8) >= 0 && !doorOpen(level, idx, exe.doorPhase)) return { kind: 'blocked' };
    }
    const b2 = level[c.eff + 2]!;
    const na = b2 & 0x7f;
    const nx = (be16(level, c.eff + 4) & 0x3fff) | ((((w0 & 0x40) | (b2 & 0x80)) << 8) & 0xffff);
    const x = (nx << 16) >> 16, y = s16(level, c.eff + 6);
    const way = w0 & 0x30;
    if (!way) return enter(level, na, x, y, dir, facing, exe, depth + 1);
    return { kind: 'level', delta: way === 0x10 ? 1 : -1, area: na, x, y };
  }
  const moved: StepResult = { kind: 'moved', area, x: tx, y: ty, facing, teleport: false };
  if (t === 6) {
    const idx = front ? doorIndex(level, c.eff) : 0;
    if (idx) {
      const r = LISTS.doors + 32 * (idx - 1);
      if ((s16(level, r + 8) >= 0 || level[r + 7]) && !doorOpen(level, idx, exe.doorPhase)) return { kind: 'blocked' };
    }
  } else if (t & 1) return { kind: 'blocked' };
  else if (t >= 3 || (w0 & 0x1000)) return moved;
  const b = level[c.eff + 2]!;
  if (!b) return moved;
  const low = b & 3, high = b & 0xfc;
  if (low === 1) { // spinner
    const k = (high & 0x0c) - 4;
    // +0x0E9B2 LAB_09A9: new facing by (kind - 1) * 4 + facing
    return k >= 0 ? { ...moved, facing: be16(exe.spin, 2 * (k + facing)) } : moved;
  }
  if (low === 2) return s8(high) > 0 ? { kind: 'blocked' } : moved; // barrier
  if (low === 3 && s8(high) > 0) return { ...moved, teleport: true };
  return moved;
}

/** Teleport destination of the teleport cell byte 2 (+0x0E55A: 8-byte stride, three words). */
export function teleportTarget(level: Uint8Array, b2: number): { area: number; x: number; y: number } {
  const a = LISTS.teleports + ((b2 & 0xfc) - 4) * 2;
  return { area: be16(level, a), x: s16(level, a + 2), y: s16(level, a + 4) };
}

export function step(level: Uint8Array, from: { area: number; x: number; y: number; facing: number }, dir: number, exe: CdExeTables): StepResult {
  const here = lookup(level, from.area, from.x, from.y);
  if (here) {
    const at = here.orig || here.eff;
    if (leavingBlocked(level, at, dir)) return { kind: 'blocked' };
  }
  const [dx, dy] = [[0, 1], [0, -1], [1, 0], [-1, 0]][dir]!;
  return enter(level, from.area, from.x + dx!, from.y + dy!, dir, from.facing, exe, 0);
}
