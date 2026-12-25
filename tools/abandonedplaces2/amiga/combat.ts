/**
 * Abandoned Places 2 (Amiga): the party's blow with what a hand holds (right click on a hand, `main`
 * 0x9C2A, close weapons and bare hands 0x9DBC..0x9F88) and the hands' recovery (0xBCE8). Checked against
 * the routines (`__tests__/combat.test.ts`, vectors from `oracle/strikes.py`). Thrown and shot weapons,
 * the other item actions and spells are not ported.
 */
import type { Ap2World } from './world.ts';
import { DESC_BYTES, THING_BYTES } from './records.ts';
import { DEATH_PROGRAM, KIND_BYTES, KINDS, LEVEL_KINDS, CHARACTER_XP, CHARACTER_HP } from './monsters.ts';

const HUNK = 0x20;
const DELTA: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** which monster quarters a front-row position reaches, by facing */
export const REACH = 0x1165a;
/** record offsets: thing in each hand, frames until each may strike again, the delay, attack and damage values */
export const HANDS = [0x160, 0x162] as const, COOLDOWN = [0x13e, 0x140] as const;
export const DELAY = 0x128, ATTACK = 0x12c, DAMAGE = 0x12e, CLASS = 0xde;
/** description words: damage base, attack base, damage spread, class served, action flags, ammunition */
const D_DAMAGE = 0x28, D_SPREAD = 0x2a, D_ATTACK = 0x2c, D_CLASS = 0x16, D_FLAGS = 0x18, D_AMMO = 0x1a;

const rd = (b: Uint8Array, o: number): number => (b[o]! << 8) | b[o + 1]!;
const wr = (b: Uint8Array, o: number, v: number): void => { b[o] = (v >>> 8) & 0xff; b[o + 1] = v & 0xff; };
const s16 = (v: number): number => (v << 16) >> 16;

export type Strike =
  /** the hand is still recovering, or the character cannot act */
  | { kind: 'none' }
  | { kind: 'class' }
  | { kind: 'unported'; what: 'spell' | 'thrown, shot or used thing' }
  /** nothing in reach, or the back row */
  | { kind: 'air' }
  | { kind: 'miss' }
  | { kind: 'hit'; damage: number; killed: boolean };

/** Position `position` (0..3 of the marching order; 0 and 1 stand in front) strikes with hand `hand`. */
export function strike(w: Ap2World, level: number, position: number, hand: 0 | 1): Strike {
  const main = w.files.main, party = w.party;
  const word = (a: number): number => rd(main, HUNK + a);
  const c = party.characters[party.order[position]!]!;
  if (!rd(c, CHARACTER_HP)) return { kind: 'none' };
  const thing = rd(c, HANDS[hand]);
  const description = rd(w.items, THING_BYTES * thing);
  const d = w.files.itemDesc.subarray(DESC_BYTES * description, DESC_BYTES * description + DESC_BYTES);
  if (rd(d, D_CLASS) !== 2 && rd(d, D_CLASS) !== rd(c, CLASS)) return { kind: 'class' };
  if (!description && rd(c, CLASS)) return { kind: 'unported', what: 'spell' };
  if (rd(d, D_AMMO) || !(rd(d, D_FLAGS) & 0x10)) return { kind: 'unported', what: 'thrown, shot or used thing' };
  if (rd(c, COOLDOWN[hand])) return { kind: 'none' };
  wr(c, COOLDOWN[hand], rd(c, DELAY));
  const damage = (w.random(rd(d, D_SPREAD)) + rd(d, D_DAMAGE) + rd(c, DAMAGE)) & 0xffff;
  const attack = (w.random(8) + rd(d, D_ATTACK) + rd(c, ATTACK)) & 0xffff;
  if (position >= 2) return { kind: 'air' };
  const x = (party.x + DELTA[party.facing]![0]) & 0xffff, y = (party.y + DELTA[party.facing]![1]) & 0xffff;
  if (!(w.cell(x, y)[5]! & 0x80)) return { kind: 'air' };
  const at = HUNK + REACH + 16 * position + party.facing;
  const find = (quarter: number): Uint8Array | undefined => w.monsterRecords().find((m) => rd(m, 0) && rd(m, 0x12) === x && rd(m, 0x14) === y && rd(m, 0x18) === quarter);
  const m = find(main[at]!) ?? find(main[at + 4]!);
  if (!m) return { kind: 'air' };
  const kind = KINDS + KIND_BYTES * word(LEVEL_KINDS + 4 * level + (rd(m, 0) === 2 ? 2 : 0));
  if (s16(attack) < s16(word(kind + 2))) return { kind: 'miss' };
  const xp = (((rd(c, CHARACTER_XP) << 16) | rd(c, CHARACTER_XP + 2)) + word(kind + 0x12) * damage) >>> 0;
  wr(c, CHARACTER_XP, xp >>> 16);
  wr(c, CHARACTER_XP + 2, xp & 0xffff);
  const hp = rd(m, 0x1a);
  wr(m, 0x1a, hp - damage);
  const killed = hp < damage;
  if (killed && rd(m, 2) !== DEATH_PROGRAM) {
    wr(m, 2, DEATH_PROGRAM);
    wr(m, 4, 0);
    wr(m, 6, 0);
  }
  return { kind: 'hit', damage, killed };
}

/** One frame of the hands' recovery (0xBCE8). */
export function recover(characters: Uint8Array[]): void {
  for (const c of characters) for (const at of COOLDOWN) if (rd(c, at)) wr(c, at, rd(c, at) - 1);
}
