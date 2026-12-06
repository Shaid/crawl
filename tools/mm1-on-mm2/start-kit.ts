/**
 * MM1 on the MM2 engine, R8 `m1m2-start-kit` (user's decision 2026-12-07): a character made in this mode starts with the gold MM2's own pre-made roster
 * gives its first character. MM2's creation (OVL+0x185A) clears the record and never writes gold (game-rules 14.2: starting gold = 0); its playable start is
 * the pre-made roster, which this mode empties (R4). The amount is read from the user's roster.dat at load (u32 little endian at +0x66 of the record in
 * `START_KIT_SLOT`, the slot checked against the user's file), never written here. It is **per character**, like MM2's gold field (+0x66 is per
 * record; the party pool routines share it out), so six new characters carry six times the amount.
 *
 * Applied through the engine's optional hook H9 `afterFront` (world.ts): after every replay of a front-end screen, a roster record that was all zero at the
 * screen's start and holds a character now is a new creation; its memory-form gold (+0x66, big endian in the resident roster) is set to the kit, before the
 * screen's roster save is taken. MM2's rules are untouched; plain MM2 is unchanged.
 */
import { g } from '../mm2/rules-mem';
import type { FlatMem } from '../mm2/remake/image';

/** the roster.dat slot of MM2's pre-made character whose gold is the kit (code constant; verified against the user's file, the amount is read at load) */
export const START_KIT_SLOT = 0;
const ROSTER = -10814, CH = 130, GOLD = 0x66;

/** the kit's gold from a roster.dat (on-disk form: little endian) */
export function startGoldOf(rosterRaw: Uint8Array): number {
  const o = START_KIT_SLOT * CH + GOLD;
  if (rosterRaw.length < o + 4) return 0;
  return (rosterRaw[o] | (rosterRaw[o + 1] << 8) | (rosterRaw[o + 2] << 16) | (rosterRaw[o + 3] << 24)) >>> 0;
}

/** which of the 48 resident roster records are empty (all zero) */
export function emptySlots(m: FlatMem): boolean[] {
  const base = g(ROSTER), out: boolean[] = [];
  for (let k = 0; k < 48; k++) { let e = true; for (let i = 0; i < CH && e; i++) if (m.r8(base + k * CH + i)) e = false; out.push(e); }
  return out;
}

/** H9 (`afterFront`): every record empty at the screen's start (`snap`) that holds a character after the replay gets the kit (idempotent: the replay of
 *  every key starts from `snap` again); returns the slots given */
export function giveStartKit(mem: FlatMem, snap: FlatMem, gold: number): number[] {
  if (!gold) return [];
  const was = emptySlots(snap), now = emptySlots(mem), base = g(ROSTER), given: number[] = [];
  for (let k = 0; k < 48; k++) if (was[k] && !now[k]) { mem.w32(base + k * CH + GOLD, gold >>> 0); given.push(k); }
  return given;
}
