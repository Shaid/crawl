/**
 * The attribute recalculation 0x1ED54: the present value of one of the six
 * attributes from the best (natural) one, the readied items that carry a
 * power, and the effects on the character; for constitution also the hit
 * points that go with it. Checked against the game's routine
 * (oracle/recalc.py, __tests__/recalc.test.ts).
 */
import { makeEffect } from './camp.ts';

/** strength, intelligence, wisdom, dexterity, constitution, charisma */
export type Stat = 0 | 1 | 2 | 3 | 4 | 5;

export interface Recalc {
  record: Uint8Array;
  items: readonly Uint8Array[];
  effects: Uint8Array[];
}

/** the highest level of each class that still gains hit dice (A4-0x5E9D) */
export const hitDiceLimits = (data: Uint8Array) => data.subarray(0x7ffe - 0x5e9d, 0x7ffe - 0x5e9d + 8);

const s8 = (v: number) => (v << 24) >> 24;
const find = (c: Recalc, id: number) => c.effects.find((e) => e[0] === id);
const FEEBLE = 0x44, FRIENDS = 0x0e, ENLARGED = 0x0c, STRENGTH = 0x26, GIRDLE = 0x92, CON_GUARD = 0x3e;

/** the hit dice one class adds for constitution; `bonus` is a byte */
function conBonus(r: Uint8Array, cls: number, level: number, con: number, bonus: number, limits: Uint8Array): number {
  let dice = level;
  if (dice >= limits[cls]) dice = (limits[cls] - 1) & 0xff;
  if (cls === 4 && (!r[0xe6] || r[0x116] === r[0xe6])) dice = (dice + 1) & 0xff;
  let add = 0;
  if (cls === 2 || cls === 3 || cls === 4) {
    const at = (con - 15) & 0xff;
    if (at < 5) add = (con - 14) * dice;
    else if (at === 5) add = dice * 5;
    else if (at === 6 || at === 7) add = dice * 6;
    else if (at === 9 || at === 10) add = dice * 7;
  } else if (con > 15) add = dice * 2;
  else if (con === 15) add = dice;
  return (bonus + add) & 0xff;
}

export function recalcStat(c: Recalc, stat: Stat, limits: Uint8Array): void {
  const r = c.record;
  const base = 0x10 + 2 * stat;
  let value = r[base], exc = r[0x1d], forced = 0xff;
  /** a strength takes over when it is the greater one (0x1EBFA) */
  let other = 0, otherExc = 0;
  const offer = () => {
    if (other > value || (other === 0x12 && otherExc > exc)) { value = other; exc = otherExc; }
  };
  const inc = (by: number) => { value = (value + by) & 0xff; };

  for (const item of c.items) {
    if (item[0x41] <= 0x80 || !item[0x35]) continue;
    const kind = item[0x41] & 0x7f, x = item[0x40];
    switch (stat) {
      case 0:
        if (kind === 5) {
          if (x === 0) { other = 0x12; otherExc = 100; } else if (x < 7) other = 18 + x;
        } else if (kind === 8) {
          if (r[0x10] < 18 && x === 0) { other = (r[0x10] + 1) & 0xff; otherExc = 0; }
        } else if (kind === 13) forced = 3;
        offer();
        break;
      case 1:
        if (kind === 8) { if (r[0x12] < 18 && x === 1) inc(1); } else if (kind === 12) forced = 7; else if (kind === 13) forced = 3;
        break;
      case 2:
        if (kind === 8 && r[0x14] < 18 && x === 2) inc(1);
        break;
      case 3:
        if (kind === 2) inc(r[0x16] >= 14 ? 1 : r[0x16] < 7 ? 4 : 2);
        else if (kind === 8) { if (r[0x16] < 18 && x === 3) inc(1); } else if (kind === 10) inc(-2);
        break;
      case 4:
        if (kind === 6) inc(1); else if (kind === 8 && r[0x18] < 18 && x === 4) inc(1);
        break;
      case 5:
        if (kind === 6) inc(-1); else if (kind === 8 && r[0x1a] < 18 && x === 5) inc(1);
        break;
    }
  }

  switch (stat) {
    case 0: {
      /** 0x1EB78: what a strength effect's data stands for */
      const decode = (e: Uint8Array) => {
        const v = e[4] & 0x7f;
        other = v > 101 ? (v - 100) & 0xff : 0x12;
        otherExc = v > 101 ? 0 : (v - 1) & 0xff;
      };
      const spell = find(c, STRENGTH);
      if (spell) {
        decode(spell);
        // the spell adds to the strength there is
        if (value <= 18 && exc < 100) {
          other = (other + value) & 0xff;
          if (other > 18) {
            if ([0x10c, 0x114, 0x10d, 0x115, 0x10e, 0x116].some((a) => s8(r[a]) > 0)) otherExc = Math.min((r[0x1c] + other * 10 - 180) & 0xff, 100);
            other = 0x12;
          }
        }
        // offered whether it could be added or not
        offer();
      }
      for (const id of [GIRDLE, ENLARGED]) {
        const e = find(c, id);
        if (e) { decode(e); offer(); }
      }
      if (forced !== 0xff) { r[0x11] = forced; r[0x1c] = 0; } else { r[0x11] = value; r[0x1c] = exc; }
      return;
    }
    case 1: case 2:
      if (find(c, FEEBLE) && forced > 7) forced = 3;
      r[base + 1] = forced !== 0xff ? forced : value;
      return;
    case 3:
      r[0x17] = forced !== 0xff ? forced : value;
      return;
    case 5: {
      const friends = find(c, FRIENDS);
      if (friends) inc(friends[4]);
      r[0x1b] = value;
      return;
    }
    case 4: break;
  }

  // constitution: the hit points are made up again from those rolled (+0x12D)
  const before = r[0x78];
  r[0x78] = r[0x12d];
  let bonus = 0, classes = 0;
  for (let i = 0; i < 8; i++) {
    const old = s8(r[0x112 + i]);
    if (old !== 0) bonus = conBonus(r, i, old & 0xff, value, bonus, limits);
    let level = s8(r[0x10a + i]);
    if (level === 0) continue;
    classes++;
    level &= 0xff;
    if (level >= limits[i]) level = limits[i];
    // levels up to the old class's (+0xE6) add nothing
    if (level <= s8(r[0xe6])) continue;
    level = (level - s8(r[0xe6])) & 0xff;
    bonus = conBonus(r, i, level, value, bonus, limits);
  }
  if (classes) r[0x78] = (r[0x78] + Math.floor(bonus / classes)) & 0xff;
  const max = r[0x78];
  if (max > before) r[0x1a9] = (r[0x1a9] + max - before) & 0xff;
  else if (max < before) r[0x1a9] = before - max < r[0x1a9] ? r[0x1a9] - (before - max) : 0;
  r[0x19] = value;
  if (value >= 20) {
    if (!find(c, CON_GUARD)) c.effects = [...c.effects, makeEffect(CON_GUARD, 0x3c, 0xff, 1)];
  } else {
    const guard = find(c, CON_GUARD);
    if (guard) c.effects = c.effects.filter((e) => e !== guard);
  }
}

/** 0x1E2C4 for the effects that carry an attribute: it is made up again once they are gone */
export function recalcAfter(c: Recalc, effect: number, limits: Uint8Array): void {
  if (effect === FRIENDS) recalcStat(c, 5, limits);
  else if (effect === ENLARGED || effect === STRENGTH || effect === GIRDLE) recalcStat(c, 0, limits);
}

/**
 * For callers that only note a recalculation in their log (camp.ts): do it,
 * and give back the rest of the log. The end routines of the four effects that
 * carry an attribute are empty in the game, so those entries go too.
 */
export function settleAttributes<T extends { member: number; effect: number; what: string }>(
  members: Recalc[], log: readonly T[], limits: Uint8Array,
): T[] {
  return log.filter((l) => {
    if (![FRIENDS, ENLARGED, STRENGTH, GIRDLE].includes(l.effect)) return true;
    if (l.what === 'attribute') recalcAfter(members[l.member], l.effect, limits);
    return false;
  });
}

/** what enlarge gives by caster level: strength and its exceptional part */
const ENLARGE: [number, number][] = [
  [18, 0], [18, 0], [18, 1], [18, 51], [18, 76], [18, 91], [18, 100], [19, 0], [20, 0], [21, 0], [22, 0], [22, 0],
];

/**
 * The routines of enlarge (spell 12, 0x3DB22) and strength (35, 0x3E59C) on one
 * character. False: the character is as strong already.
 */
export function strengthen(
  c: Recalc, spell: 12 | 35, level: number, turns: () => number, dice: (count: number, sides: number) => number, limits: Uint8Array,
): boolean {
  const r = c.record;
  let str = 0, pct = 0, data = 0;
  if (spell === 12) {
    [str, pct] = ENLARGE[level] ?? [18, 0];
  } else {
    // a die by the classes, the best of them
    const has = (at: number) => s8(r[at]) > 0;
    const held = (at: number) => s8(r[at]) > s8(r[0xe6]);
    let die = 0;
    if (has(0x10f) || held(0x117)) die = dice(1, 4);
    if (has(0x10a) || held(0x112) || has(0x110) || held(0x118)) die = dice(1, 6);
    if (has(0x10c) || held(0x114)) die = dice(1, 8);
    str = (r[0x11] + die) & 0xff;
    if (str > 18) {
      if ([0x10c, 0x10d, 0x10e].some(has) || [0x114, 0x115, 0x116].some(held)) pct = Math.min((r[0x1c] + str * 10 - 180) & 0xff, 100);
      str = 18;
    }
    data = die + 100;
  }
  // 0x1EBB8: against the natural strength
  if (!(str > r[0x10] || (str === 18 && pct > r[0x1d]))) return false;
  if (spell === 12) data = str === 18 ? pct + 1 : str + 100;
  c.effects = [...c.effects, makeEffect(spell === 12 ? ENLARGED : STRENGTH, turns(), data & 0xff, 1)];
  recalcStat(c, 0, limits);
  return true;
}

/** all six, in the game's order */
export function recalcAll(c: Recalc, limits: Uint8Array): void {
  for (const stat of [0, 1, 2, 3, 4, 5] as const) recalcStat(c, stat, limits);
}
