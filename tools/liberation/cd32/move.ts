/**
 * Liberation: Captive II (CD32) — the party's city movement rule, ported from
 * `captiveII` (CODE-hunk offsets, file = 0x2C + off):
 *
 *   +0x28CB0  player command dispatch (key codes, see MOVE_KEYS)
 *   +0x29390  step: relative direction + facing -> target cell
 *   +0x29806  city passability (stairs, ledges, buildings, the edge warning)
 *   +0x29C7E / +0x29BFE  climb up / climb down keys
 *   +0x28FD8  fall check (run again after each fall until the party rests)
 *   +0x28AE6  turns
 *
 * Checked command by command against the same code in the musashi harness
 * (`emu/gen.c` move mode, `verify-move.ts`). Not ported: everything about
 * entities (droids, people: none here), the split party (A5+12001), fall
 * damage, the sounds, and what entering a building or a lift does next.
 * Browser-safe.
 */
import { cellValue, MAP, type CityZone, type EngineTables } from './view-model.ts';

/** Key codes +0x28CB0 takes. */
export const MOVE_KEYS = { fwd: 0x3e, back: 0x2e, left: 0x2d, right: 0x2f, turnL: 0x3d, turnR: 0x3f, up: 0x1f, down: 0x1d } as const;
export type MoveOp = keyof typeof MOVE_KEYS;

/** Facing 0 N (-y), 1 E, 2 S, 3 W; z = height layer (0 underworld, 1 street, above = building levels and roofs),
 * kept to 4 bits like the game's position word. */
export interface PartyState {
  x: number; y: number; z: number; facing: number;
  /** edge warning (+0x299E0): refusals counted at `bumpPos`; the third attempt goes through */
  bumps: number; bumpPos: number;
}

/**
 * ok = moved or turned; blocked = -1; refused = -2 (edge warning, locked);
 * enter = -3 (building entrance: the pose does not change);
 * none = the command does nothing here; edge = off the map (the game loads the
 * neighbouring zone).
 */
export type MoveResult = 'ok' | 'blocked' | 'refused' | 'enter' | 'none' | 'edge';

export function newParty(x: number, y: number, z: number, facing: number): PartyState {
  return { x, y, z, facing: facing & 3, bumps: 0, bumpPos: -1 };
}

const posWord = (x: number, y: number, z: number) => (((z & 15) << 12) | (y << 6) | x) >>> 0;

/** One decoded cell at a layer (+0x282EE): value byte, its flags word, the aux byte a1. */
export function cellInfo(t: EngineTables, zone: CityZone, x: number, y: number, z: number) {
  const i = y * MAP + x;
  const c = cellValue(t, zone.planes[i]!, zone.planes[4096 + i]!, zone.planes[8192 + i]!, z & 15)!;
  return { v: c.v, a1: c.a1, f: t.flags[c.v & 0x3f]!, p1: zone.planes[4096 + i]! };
}

/** Relative direction (+0x29390): 0 left, 1 forward, 2 right, 3 back. */
const REL: Partial<Record<MoveOp, number>> = { left: 0, fwd: 1, right: 2, back: 3 };
/** Absolute direction (rel + facing) & 3 -> delta (+0x29BEE): W, N, E, S. */
const DELTA: ReadonlyArray<readonly [number, number]> = [[-1, 0], [0, -1], [1, 0], [0, 1]];

const ledge = (f: number) => (f & 0x90) === 0x90;
const onLadder = (v: number) => (v & 0x3f) === 0x0d || (v & 0x3f) === 0x0b;

/** +0x29806..: step to (nx, ny) on the same layer. `open` = the edge warning is skipped (climb-down key). */
function passStep(t: EngineTables, zone: CityZone, s: PartyState, rel: number, nx: number, ny: number, open: boolean): { s: PartyState; r: MoveResult } {
  const cur = cellInfo(t, zone, s.x, s.y, s.z);
  const dir = (rel + s.facing) & 3;
  const at = (z: number, r: MoveResult = 'ok'): { s: PartyState; r: MoveResult } => ({ s: { ...s, x: nx, y: ny, z: z & 15 }, r });
  const no = (r: MoveResult = 'blocked') => ({ s, r });
  // walking back off a ledge climbs down; walking forward into a ladder climbs up
  if (rel === 3 && s.z !== 0 && ledge(cur.f)) return { s: { ...s, z: s.z - 1 }, r: 'ok' };
  if (rel === 1 && onLadder(cur.v) && ((s.facing - cur.a1 - 1) & 3) === 0) return { s: { ...s, z: (s.z + 1) & 15 }, r: 'ok' };
  const next = cellInfo(t, zone, nx, ny, s.z);
  if (cur.f & 8) { // leaving a stair cell: its direction is the value's low two bits
    const d = (cur.v - dir + 3) & 3;
    if (d === 2) return at(s.z + 1);
    if (d === 0 && (next.f & 0x10)) return at(s.z - 1);
    return next.f & 2 ? no() : at(s.z);
  }
  const moved = (z: number) => { const m = at(z); m.s.bumps = 0; return m; };
  const value = next.v & 0x3f;
  if (next.f & 0x10) { // no floor there
    if (next.f & 0x80) return moved(s.z);
    if (cellInfo(t, zone, nx, ny, s.z - 1).f & 8) return at(s.z - 1); // stairs below
    if (open) return moved(s.z);
    const here = posWord(s.x, s.y, s.z);
    const bumps = (here === s.bumpPos ? s.bumps : 0) + 1;
    if (bumps > 2) return moved(s.z);
    return { s: { ...s, bumps, bumpPos: here }, r: 'refused' };
  }
  if (value === 6) return s.z === 1 && (next.p1 & 0x80) ? moved(s.z) : no();
  if (value < 6) { // building: walkable above its top, else only through an entrance
    const top = (next.p1 >> 4) + 1;
    if (s.z > top) return moved(s.z);
    if (s.z === 0) return no((next.p1 & 0x0c) === 8 ? 'enter' : 'blocked');
    if (s.z === 1) return no((next.p1 & 0x0c) === 4 ? 'enter' : 'blocked');
    return no();
  }
  if (next.f & 8) return ((value - dir + 3) & 3) === 2 ? at(s.z) : no(); // entering a stair from its foot
  if (next.f & 4) return no('refused');
  if (next.f & 2) return no();
  if (next.f & 0x200) return at(s.z); // trap / lift cell: entered; its effect is not ported
  return moved(s.z);
}

/** One player command (+0x28CB0), without the falling that may follow. */
export function command(t: EngineTables, zone: CityZone, s: PartyState, op: MoveOp): { s: PartyState; r: MoveResult } {
  if (op === 'turnL') return { s: { ...s, facing: (s.facing + 3) & 3 }, r: 'ok' };
  if (op === 'turnR') return { s: { ...s, facing: (s.facing + 1) & 3 }, r: 'ok' };
  let open = false;
  if (op === 'up') { // +0x29C7E
    const cur = cellInfo(t, zone, s.x, s.y, s.z);
    if (onLadder(cur.v) && ((s.facing - cur.a1 - 1) & 3) === 0) return { s: { ...s, z: (s.z + 1) & 15 }, r: 'ok' };
    return { s, r: 'none' };
  }
  if (op === 'down') { // +0x29BFE
    if (s.z === 0) return { s, r: 'none' };
    const cur = cellInfo(t, zone, s.x, s.y, s.z);
    if (cur.v & 0x80) return { s, r: 'none' };
    if (ledge(cur.f)) return { s: { ...s, z: s.z - 1 }, r: 'ok' };
    if (![0x12, 0x19, 0x0a, 0x18, 0x17].includes(cur.v & 0x3f)) return { s, r: 'none' };
    const [dx, dy] = DELTA[(s.facing + 1) & 3]!;
    const ax = s.x + dx, ay = s.y + dy;
    if (ax < 0 || ay < 0 || ax >= MAP || ay >= MAP) return { s, r: 'none' };
    const ahead = cellInfo(t, zone, ax, ay, s.z);
    if ((ahead.v & 0x80) || !(ahead.f & 0x10)) return { s, r: 'none' };
    open = true;
    op = 'fwd';
  }
  const rel = REL[op]!;
  const [dx, dy] = DELTA[(rel + s.facing) & 3]!;
  const nx = s.x + dx, ny = s.y + dy;
  if (nx < 0 || ny < 0 || nx >= MAP || ny >= MAP) return { s, r: 'edge' };
  return passStep(t, zone, s, rel, nx, ny, open);
}

/**
 * +0x28FD8: one fall check. Returns the state one layer down, or null when the
 * party rests. On a ledge (flags 0x90) a die roll against the lead droid comes
 * first (`holds`); if it succeeds the party hangs on only while it faces the
 * ladder below.
 */
export function fallStep(t: EngineTables, zone: CityZone, s: PartyState, holds = true): PartyState | null {
  if (s.z === 0) return null;
  const cur = cellInfo(t, zone, s.x, s.y, s.z);
  if (!(cur.f & 0x10)) return null;
  if ((cur.f & 0x80) && holds) {
    const below = cellInfo(t, zone, s.x, s.y, s.z - 1);
    if (((s.facing - below.a1 - 1) & 3) === 0) return null;
  }
  return { ...s, z: s.z - 1 };
}

/** `command` followed by every fall it causes. */
export function move(t: EngineTables, zone: CityZone, s: PartyState, op: MoveOp, holds = true): { s: PartyState; r: MoveResult; fell: number } {
  const c = command(t, zone, s, op);
  let cur = c.s, fell = 0;
  for (let n = fallStep(t, zone, cur, holds); n && fell < 32; n = fallStep(t, zone, cur, holds)) { cur = n; fell++; }
  return { s: cur, r: c.r, fell };
}
