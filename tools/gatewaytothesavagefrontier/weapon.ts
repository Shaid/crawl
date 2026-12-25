/**
 * Gateway to the Savage Frontier (Amiga): the computer's choice of what to
 * hold, 0x1660A with its scoring 0x16500. Checked against it under Unicorn
 * with the game's own recalculation and readying (oracle/weapon.py,
 * `__tests__/weapon.test.ts`).
 */
import { mainAttacks, type CombatEnv, type Fighter } from './combat.ts';
import { ready, recalculate } from './items.ts';

export interface Armed {
  fighter: Fighter;
  items: readonly Uint8Array[];
  /** the one aimed at (combat block +0xC) */
  target: Fighter | null;
  /** is an enemy next to it */
  pressed(): boolean;
  /** area word 0x4CF7: nothing that flies is taken up */
  noMissiles: boolean;
}

const s8 = (v: number) => (v << 24) >> 24;

/** 0x16500: how good a weapon is */
function score(a: Armed, types: Uint8Array, item: Uint8Array): number {
  const r = a.fighter.record, t = types.subarray(item[0x2e] * 16, item[0x2e] * 16 + 16);
  let v = (t[9] * t[10]) & 0xff;
  if (s8(item[0x33]) > 0) v = (v + (s8(item[0x33]) << 3)) & 0xff;
  if (s8(t[11]) > 0) v = (v + 2 * s8(t[11])) & 0xff;
  if (item[0x2e] === 0x55 && a.target && s8(a.target.record[0xe9]) > 0) v = 8;
  if (t[14] & 8) v = (v + 2 * t[5] - 2) & 0xff;
  if (t[1] <= 1) v = (v + 3) & 0xff;
  if (t[1] + r[0x18a] > 3) v = 0;
  if (item[0x41] === 0x84 && (item[0x40] & 0xf) !== s8(r[0x11c])) v = 0;
  if (item[0x40] === 0x53 || item[0x37]) v = 0;
  return v;
}

/** 0x1660A: returns the places as recalculated afterwards */
export function chooseWeapon(env: CombatEnv, a: Armed): (Uint8Array | null)[] {
  const f = a.fighter, r = f.record, types = env.itemTypes;
  const row = (item: Uint8Array, at: number) => types[item[0x2e] * 16 + at];
  let slots = recalculate(r, a.items, types).slots;
  const redo = () => { slots = recalculate(r, a.items, types).slots; };
  const toggle = (item: Uint8Array) => { ready(r, item, types, slots, true); };
  const hands = (item: Uint8Array | null) => { if (item) r[0x18a] -= row(item, 1); };
  // the hands are counted as if empty while the things are weighed
  const held = slots[0], shield = slots[1];
  hands(held);
  hands(shield);

  let missile: Uint8Array | null = null, melee: Uint8Array | null = null, guard: Uint8Array | null = null;
  let bestMissile = 1, bestGuard = 0;
  let bestMelee = (r[0x11f] * r[0x121]) & 0xff;
  if (s8(r[0x123]) > 0) bestMelee = (bestMelee + 2 * s8(r[0x123])) & 0xff;
  for (const item of a.items) {
    if (row(item, 0) === 0 && row(item, 13) & r[0x12c]) {
      const v = score(a, types, item);
      if (row(item, 14) & 0x18 && v > bestMissile) {
        missile = item;
        bestMissile = v;
      }
      if (!(row(item, 14) & 8) && v > bestMelee) {
        melee = item;
        bestMelee = v;
      }
    }
    if (row(item, 0) === 1 && (row(item, 13) & r[0x12c]) !== 0) {
      const v = s8(item[0x33]) >= 0 ? (item[0x33] + 1) & 0xff : 0;
      if (v > bestGuard) {
        guard = item;
        bestGuard = v;
      }
    }
  }

  const thrownToo = !!missile && row(missile, 12) > 1 && (row(missile, 14) & 0x14) === 0x14;
  let armed = false;
  if (missile) {
    const flags = row(missile, 14);
    let ammo: Uint8Array | null = null;
    if (flags & 0x10) ammo = missile;
    if (flags & 8) {
      if (flags & 1) ammo = slots[11];
      if (flags & 0x80) ammo = slots[12];
    }
    armed = !!ammo || flags === 0x0a;
  }
  const want = missile && !a.noMissiles && bestMelee >> 1 < bestMissile && armed && (thrownToo || !a.pressed()) ? missile : melee;

  if (!(held && (held === want || held[0x37]))) {
    if (held) toggle(held);
    redo();
    if (slots[1] && !slots[1][0x37]) hands(slots[1]);
    if (want) toggle(want);
  }
  redo();
  arm(env, f, slots);
  mainAttacks(env, f);
  const worn = slots[1];
  const stuck = !!worn && (worn === guard || !!worn[0x37]);
  if (r[0x18a] > 2) {
    if (worn && !worn[0x37]) toggle(worn);
    else if (want) toggle(want);
  } else if (r[0x18a] < 2 && !stuck) {
    if (worn) toggle(worn);
    redo();
    if (guard) toggle(guard);
  }
  redo();
  arm(env, f, slots);
  return slots;
}

/** the weapon held and what it shoots, as combat.ts wants them */
export function arm(env: CombatEnv, f: Fighter, slots: readonly (Uint8Array | null)[]): void {
  f.weapon = slots[0];
  f.arrows = slots[11];
  f.bolts = slots[12];
  const flags = f.weapon ? env.itemTypes[f.weapon[0x2e] * 16 + 14] : 0;
  let ammo = flags & 0x10 ? f.weapon : null;
  if (flags & 8 && flags & 1) ammo = slots[11];
  if (flags & 8 && flags & 0x80) ammo = slots[12];
  f.ammo = ammo;
}
