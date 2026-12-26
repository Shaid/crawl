/**
 * What EOB2's level scripts ask about the members and do to them: healing, damage with its saving throw, death,
 * experience and level gain. Ported from `START.EXE` (unit 1F55) and compared with it under Unicorn through the
 * scripts that call it (`rules_oracle/script.py`).
 */
import { ranged, weaponDamage } from './strike.ts';
import { CH } from './items.ts';
import { levelHits } from './create.ts';
import { present, recalcArmor } from './party.ts';
import { B, type Game2 } from './remake/rules.ts';

/** offsets in a member record that this file needs and `items.ts` does not name */
const M = {
  str: 0x0d, strMax: 0x0e, pct: 0x0f, pctMax: 0x10, con: 0x17, hp: 0x1b, hpMax: 0x1d, hands: 0x20, race: 0x21, cls: 0x22, portrait: 0x24,
  food: 0x25, level: 0x26, xp: 0x29, items: 0xdd, timers: 0x113, timerKind: 0x13b, shield: 0x145, effects: 0x149, shown: 0x14d,
} as const;
/** data segment: class group per class, classes per class, single class per (class, slot), saving throw and experience tables */
const T = { classFlags: 0x1f9a, group: 0x1ed7, hpShare: 0x1ec8, single: 0x3262, saves: 0x3238, levelCap: 0x3250, perStep: 0x3256, typeStride: 0x325c, conSave: 0x5545, xp: 0x344a, gained: 0x5590, unharmed: 0x55ac } as const;

const rec = (c: number) => CH.records + CH.size * c;
const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const six = [0, 1, 2, 3, 4, 5];

// ---- questions ----
/** 0x1ED91.. : how many places hold a member */
export const partySize = (g: Game2) => six.filter(c => present(g, c, 0xf)).length;
/** the first member, from a random place on, who answers `test`; makes that member the script's (DS:931C) */
function anyFrom(g: Game2, who: number, test: (o: number) => boolean): number {
  let c = s16(g.roll(1, 6, 0));
  for (let k = 0; k < 6; k++) {
    if (++c > 5) c = 0;
    if (!present(g, c, 5) || !test(rec(c))) continue;
    g.w8(who, c);
    return 1;
  }
  return 0;
}
export const anyOfRace = (g: Game2, who: number, race: number) => anyFrom(g, who, o => s8(g.u8(o + M.race)) >> 1 === race);
export const anyOfClass = (g: Game2, who: number, mask: number) => anyFrom(g, who, o => !!(g.u8(T.classFlags + g.s8(o + M.cls)) & mask));
/** is the person with this portrait among the living members */
export function hasPortrait(g: Game2, who: number, portrait: number): number {
  for (let c = 0; c < 6; c++) {
    if (present(g, c, 5) && g.s8(rec(c) + M.portrait) === portrait) { g.w8(who, c); return 1; }
  }
  return 0;
}
/** every member there is has effect bit 0x40 */
export const allWarded = (g: Game2) => (six.some(c => (g.u8(rec(c) + CH.flags) & 1) && !(g.u16(rec(c) + M.effects) & 0x40)) ? 0 : 1);
/** 0x1EDFC: how many members carry an item of `type` with `value` (0xFFFF = any) */
export function carrying(g: Game2, type: number, value: number): number {
  return six.filter(c => present(g, c, 1) && Array.from({ length: 27 }, (_, s) => g.u16(rec(c) + M.items + 2 * s)).some(item => {
    if (!item) return false;
    const at = B.items + 14 * item;
    return (type === 0xffff || (g.s8(at + 4) & 0xffff) === type) && (value === 0xffff || (g.s8(at + 13) & 0xffff) === value);
  })).length;
}

// ---- instructions ----
/** 0x20015 */
export function heal(g: Game2, c: number, amount: number): void {
  if (!present(g, c, 3)) return;
  const o = rec(c);
  g.w16(o + M.hp, g.u16(o + M.hp) + amount);
  if (g.s16(o + M.hp) > g.s16(o + M.hpMax)) g.w16(o + M.hp, g.u16(o + M.hpMax));
}

/** 0x2391B: nothing a member had going on survives */
export function clearMember(g: Game2, c: number): void {
  const o = rec(c);
  g.w32(o + M.effects, 0);
  for (let i = 0; i < 4; i++) g.w8(o + M.shield + i, 0);
  for (let i = 0; i < 10; i++) {
    const kind = g.s8(o + M.timerKind + i);
    if (kind < 0) g.call('spell.end', -kind, c, 0);
    g.w32(o + M.timers + 4 * i, 0);
    g.w8(o + M.timerKind + i, 0);
  }
  recalcArmor(g, c);
  g.w8(o + M.hands, 0);
  for (let i = 0; i < 3; i++) g.w8(o + M.shown + i, 0);
  g.w8(o + M.str, g.u8(o + M.strMax));
  g.w8(o + M.pct, g.u8(o + M.pctMax));
}

/** 0x209FF: `amount` points leave a member */
export function damage(g: Game2, c: number, amount: number): void {
  if (!present(g, c, 3)) return;
  const o = rec(c);
  if (g.u8(o + 0x148)) {
    g.w8(o + 0x148, g.u8(o + 0x148) - amount);
    if (g.s8(o + 0x148) < 0) g.w8(o + 0x148, 0);
  }
  g.w16(o + M.hp, g.u16(o + M.hp) - amount);
  g.w8(o + M.shown, amount);
  if (g.s16(o + M.hp) <= -10) {
    g.w16(o + M.hp, -10 & 0xffff);
    g.w8(o + CH.flags, g.u8(o + CH.flags) & 1);
    g.w8(o + M.food, 0);
    clearMember(g, c);
    g.call('sound', 0x16);
  } else g.call('sound', 0x15);
  if (g.s8(o + M.shield) > 0) {
    g.w8(o + M.shield, g.u8(o + M.shield) - amount);
    if (g.s8(o + M.shield) <= 0) {
      g.w8(o + M.shield, 0);
      g.call('skip:the end of a shield', 1, c, 1);
    }
  }
}

/** 0x20574: what a saved blow comes to */
export const halved = (points: number, onSave: number) => (onSave === 0 || onSave === 1 ? points >> 1 : onSave === 3 ? 0 : points);
/** 0x1B54D: what a member of `group` at `level` must roll to save against `type` */
export function saveNeed(g: Game2, group: number, level: number, type: number): number {
  const at = Math.min(level, g.s8(T.levelCap + group));
  const step = s8(s8(Math.trunc(at / g.s8(T.perStep + group))) + s8(g.s8(T.typeStride + group) * type));
  return g.s8((g.u16(T.saves + 4 * group) + step) & 0xffff);
}
/** 0x204DA: saving throw of `type` (5 = none) */
export function saves(g: Game2, c: number, type: number, raceShift = 0): boolean {
  if (type === 5) return false;
  const o = rec(c);
  let need = saveNeed(g, g.s8(T.group + g.s8(o + M.cls)), g.s8(o + M.level), type);
  const race = g.s8(o + M.race) >> raceShift, con = g.s8(o + M.con);
  if (((race === 3 || race === 5) && (type === 0 || type === 1 || type === 4)) || (race === 4 && (type === 1 || type === 4))) need -= g.s8(T.conSave + con);
  return s16(g.roll(1, 20, 0)) >= need;
}

/** one of the two rings carries protection `value` of type 0x2F */
const ringOf = (g: Game2, c: number, value: number) => [25, 26].some(s => {
  const item = g.u16(rec(c) + M.items + 2 * s), at = B.items + 14 * item;
  return !!item && g.u8(at + 4) === 0x2f && g.s8(at + 13) === value;
});

export interface Blow { times: number; pips: number; add: number; flags: number; save: number; onSave: number }
/** 0x20854: what the blow comes to for this member */
export function blowDamage(g: Game2, c: number, b: Blow): number {
  const o = rec(c);
  // damage out of a weapon (0x100): `pips` is the item, `times` whose strength counts when `add` is not 0
  let points = b.flags & 0x100 ? weaponDamage(g, b.add ? b.times : -1, -1, b.pips) : s16(g.roll(b.times, b.pips, b.add));
  if (b.save !== 5 && saves(g, c, b.save)) points = halved(points, b.onSave);
  if ((b.flags & 0x110) === 0x110 && !ranged(g, b.pips)) points = 1;
  if (b.flags & 4 && ringOf(g, c, 3)) points = 0;
  if (b.flags & 0x400) {
    if (g.u16(o + M.effects) & 0x2000) points = 0;
    else g.call('say', T.unharmed, c);
  }
  return points;
}

/** 0x2098E: the script's damage to one place */
export function strike(g: Game2, c: number, b: Blow): void {
  const points = blowDamage(g, c, b);
  if (points) damage(g, c, points);
}

/** 0x201BC: one level more in the class of `slot` */
function levelUp(g: Game2, c: number, slot: number): void {
  const o = rec(c);
  g.w8(o + M.level + slot, g.u8(o + M.level + slot) + 1);
  const hits = levelHits(g, c, 1 << slot);
  g.w16(o + M.hp, g.u16(o + M.hp) + hits);
  g.w16(o + M.hpMax, g.u16(o + M.hpMax) + hits);
  g.call('say', T.gained, c);
  g.call('sound', 0x17);
}

/** 0x2015F: experience shared among the members who can take it, each share again by the member's number of classes */
export function awardExperience(g: Game2, amount: number): void {
  const takers = six.filter(c => present(g, c, 3));
  if (!takers.length) return;
  const each = s16(Math.trunc(s16(amount) / takers.length));
  for (const c of takers) awardOne(g, c, each);
}

/** experience the member's class needs for one level more in the class of `slot`; 0xFFFFFFFF when there is none */
function needed(g: Game2, c: number, slot: number): number {
  const o = rec(c), single = g.s8(T.single + 3 * g.s8(o + M.cls) + slot), level = s8(g.u8(o + M.level + slot) + 1);
  if (single === -1) return 0xffffffff;                          // no class in that slot
  return g.u32((g.u16(T.xp + 4 * single) + 4 * (level - 1)) & 0xffff);
}

/** 0x2797D (0xE2 kind 2): for each of the member's classes, what is still missing for its next level, and one more */
export function awardNextLevel(g: Game2, c: number): void {
  const o = rec(c), classes = g.s8(T.hpShare + g.s8(o + M.cls));
  for (let i = 0; i < classes; i++) {
    const need = needed(g, c, i);
    if (need !== 0xffffffff) awardOne(g, c, (need - g.u32(o + M.xp + 4 * i) + 1) | 0);
  }
}

/** 0x20071: experience for one member, shared among the classes */
function awardOne(g: Game2, c: number, amount: number): void {
  const o = rec(c), cls = g.s8(o + M.cls), share = Math.trunc(amount / g.s8(T.hpShare + cls)) >>> 0;
  for (let i = 0; i < 3; i++) {
    const single = g.s8(T.single + 3 * cls + i);
    if (single === -1) continue;
    g.w32(o + M.xp + 4 * i, (g.u32(o + M.xp + 4 * i) + share) >>> 0);
    const need = needed(g, c, i);
    if (need !== 0xffffffff && g.u32(o + M.xp + 4 * i) > need) levelUp(g, c, i);
  }
}
