/**
 * EOB2 character creation as `START.EXE` does it: what the race and class menus offer (0x64157, 0x6432D), the roll
 * (0x63D56 with 0x63F80, 0x63252 and the hit points 1B54:01FB), the party's starting gear (0x64ABA), the spells set
 * for casters (0x64D8E) and the last copy of "current" to "to return to" (0x64DF0). The creation screens themselves
 * are not ported. Checked against the program under Unicorn (`rules_oracle/chargen.py`); tables are read from the
 * data segment. docs/eotb2/dosvga/data-structure.md "Character record".
 */
import { make } from '../eotb/items.ts';
import type { Game } from '../eotb/rules.ts';
import { CH } from './items.ts';
import { B } from './remake/rules.ts';

/** offsets in a record of 0x159 bytes; abilities and hit points are kept twice: now, and to return to */
export const C = {
  number: 0, flags: 1, name: 2, str: 0x0d, strPercent: 0x0f, int: 0x11, wis: 0x13, dex: 0x15, con: 0x17, cha: 0x19,
  hp: 0x1b, hpMax: 0x1d, ac: 0x1f, sexRace: 0x21, cls: 0x22, alignment: 0x23, food: 0x25, level: 0x26, xp: 0x29,
  clericSpells: 0x89, mageSpells: 0xd9,
} as const;

/** `classLevels`: 4 bytes a class (three levels, how many ways experience is shared); limits: six words a race or class */
const T = {
  classLevels: 0x7e7, raceAdjust: 0x79f, raceMin: 0x823, raceMax: 0x86b, classMin: 0x8b3, raceMask: 0x96f, classMask: 0x987,
  gearPointers: 0xaf2, gearList: 0xb02, strMaxed: 0x1ed7, classFlags: 0x1f9a, hpShare: 0x1ec8, classDice: 0x3262,
  dieFaces: 0x319a, dieLimit: 0x31a0, dieFixed: 0x31a6, dexArmor: 0x32e8, conBonus: 0x3319,
} as const;
/** experience a new member has, before it is shared among the classes */
export const START_XP = 69000;

export const member = (c: number) => CH.records + CH.size * c;
const inParty = (g: Game, c: number) => g.u8(member(c) + C.name) !== 0;

/** the classes (a bit each, 15) a sex and race number (0..11) may take; beside an evil member no paladin */
export function classesFor(g: Game, sexRace: number): number {
  const evil = [0, 1, 2, 3].some(c => inParty(g, c) && g.s8(member(c) + C.alignment) >= 6);
  return (g.u32(T.raceMask + 4 * (sexRace >> 1)) & (evil ? 0xfffffffb : 0xffffffff)) >>> 0;
}
/** the alignments (9) of a class; beside a paladin no evil one */
export function alignmentsFor(g: Game, cls: number): number {
  const paladin = [0, 1, 2, 3].some(c => inParty(g, c) && g.s8(member(c) + C.cls) === 2);
  return (g.u32(T.classMask + 4 * cls) & (paladin ? 0xfffffe3f : 0xffffffff)) >>> 0;
}

/** 0x63252: four dice of six, the lowest left out */
function threeOfFour(g: Game): number {
  let low = 10, sum = 0;
  for (let i = 0; i < 4; i++) {
    const v = g.roll(1, 6, 0) & 0xffff;
    sum += v;
    if (v < low) low = v;
  }
  return ((sum - low) << 24) >> 24;
}

/** 1B54:01FB: the hit points the classes in `mask` give at the member's present levels */
export function levelHits(g: Game, ch: number, mask: number): number {
  const o = member(ch), cls = g.s8(o + C.cls);
  let bonus = g.s8(T.conBonus + g.s8(o + C.con));
  if (bonus > 2 && !(g.u8(T.classFlags + cls) & 0x31)) bonus = 2;
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    if (!(mask & (1 << i))) continue;
    const die = g.u8(T.classDice + 3 * cls + i);
    sum += g.s8(o + C.level + i) > g.s8(T.dieLimit + die) ? g.s8(T.dieFixed + die) : (g.roll(1, g.u8(T.dieFaces + die), 0) << 16) >> 16;
    sum += bonus;
  }
  sum = Math.trunc(((sum << 16) >> 16) / g.u8(T.hpShare + cls));
  return Math.max(1, sum);
}

/** 0x63D56: roll member `ch`, whose sex/race and class bytes are set */
export function rollCharacter(g: Game, ch: number): void {
  const o = member(ch), cls = g.s8(o + C.cls), race = g.s8(o + C.sexRace) >> 1;
  for (let i = 0; i < 3; i++) {
    g.w8(o + C.level + i, g.u8(T.classLevels + 4 * cls + i));
    g.w32(o + C.xp + 4 * i, Math.trunc(START_XP / g.u8(T.classLevels + 4 * cls + 3)) >>> 0);
  }
  const rolled: number[] = [];
  const s16 = (v: number) => (v << 16) >> 16;
  // 0x63F80: the limits of the six abilities
  const min = [0, 1, 2, 3, 4, 5].map(k => Math.max(g.s16(T.classMin + 12 * cls + 2 * k), g.s16(T.raceMin + 12 * race + 2 * k)));
  const max = [0, 1, 2, 3, 4, 5].map(k => g.s16(T.raceMax + 12 * race + 2 * k));
  if (g.u8(T.strMaxed + cls)) max[0] = 0x12;
  for (let k = 0; k < 6; k++) {
    let v = s16(threeOfFour(g) + g.u16(T.raceAdjust + 12 * race + 2 * k));
    if (v < min[k]!) v = min[k]!;
    if (k === 0 && v === 0x12) v = s16(v | (g.roll(1, 100, 0) << 8));
    if (v > max[k]!) v = max[k]!;
    rolled.push(v);
  }
  for (const at of [C.str, C.str + 1]) g.w8(o + at, rolled[0]! & 0xff);
  for (const at of [C.strPercent, C.strPercent + 1]) g.w8(o + at, (rolled[0]! >> 8) & 0xff);
  for (let k = 1; k < 6; k++) for (const at of [C.int + 2 * (k - 1), C.int + 2 * (k - 1) + 1]) g.w8(o + at, rolled[k]! & 0xff);
  g.w8(o + C.ac, g.u8(T.dexArmor + 2 * ((rolled[3]! << 24) >> 24)) + 10);
  g.w16(o + C.hp, 0);
  for (let i = 0; i < 3; i++) for (let n = 0; n < g.s8(o + C.level + i); n++) g.w16(o + C.hp, g.u16(o + C.hp) + levelHits(g, ch, 1 << i));
  g.w16(o + C.hpMax, g.u16(o + C.hp));
}

/** 0x649F7: give a member a copy of record `proto`, identified; `value` -1 keeps its own. An empty `slot` takes it,
 * else the first empty one of 2..15 */
function give(g: Game, ch: number, proto: number, value: number, slot: number): void {
  if (proto <= 0) return;
  const item = make(g, proto), r = (B.items + 14 * item) & 0xffff;
  g.w8(r + 2, g.u8(r + 2) | 0x40);
  if (value !== -1) g.w8(r + 13, value);
  if ((g.u16(B.itemTypes + 16 * g.s8(r + 4) + 14) & 0x7f) < 4 && value !== 0) g.w8(r + 2, g.u8(r + 2) | 0x80);
  const at = (s: number) => member(ch) + CH.inventory + 2 * s;
  if (!g.u16(at(slot))) g.w16(at(slot), item);
  else for (let s = 2; s < 16; s++) if (!g.u16(at(s))) { g.w16(at(s), item); break; }
}

/** 0x64ABA: what the party of four sets out with. The classes' packages lie in far segments of the program: `far` reads
 * them (`remake/exe.ts` `farReader`). `armorClass` is 1F55:0CF7, not ported here */
export function startingGear(g: Game, far: (segment: number, offset: number) => number, armorClass: (ch: number) => void): void {
  for (let c = 0; c < 4; c++) {
    const o = member(c);
    g.w8(o + C.flags, 1);
    g.w8(o + C.food, 100);
    g.w8(o + C.number, c);
    // the class's own things: one of several packages of two
    const pointer = T.gearPointers + 4 * g.u16(T.gearList + 2 * g.s8(o + C.cls)), seg = g.u16(pointer + 2);
    let p = g.u16(pointer);
    const byte = (a: number) => far(seg, a), word = (a: number) => ((byte(a) | (byte(a + 1) << 8)) << 16) >> 16;
    const pick = g.roll(1, byte(p), -1);
    p += 2 + 12 * pick;                                          // a count word, then the packages
    for (let i = 0; i < 2 && word(p) !== -1; i++, p += 6) give(g, c, word(p), word(p + 2), word(p + 4));
    const flags = g.u8(T.classFlags + g.s8(o + C.cls)), coin = g.roll(1, 2, -1), dwarf = (g.s8(o + C.sexRace) >> 1) === 3;
    let weapon: number, plus = 0;
    if (flags & 0x31) {
      if (dwarf) { weapon = 0x16; plus = 1; } else if (coin) weapon = 0x22; else { weapon = 5; plus = 1; }
    } else if (flags & 4) { weapon = 0x1a; plus = coin ? 1 : 0; }
    else if (flags & 8) { plus = 1; weapon = dwarf ? 0x16 : 5; }
    else if (coin) { weapon = 4; plus = 1; }
    else weapon = 3;
    give(g, c, weapon, plus, 0);
    give(g, c, 10, -1, 2);
    give(g, c, 10, -1, 2);
    give(g, c, 0x18, 2, 2);
    if (flags & 2) { give(g, c, 7, -1, 1); give(g, c, 0x15, 4, 2); give(g, c, 0x15, 0xd, 2); }
    if (flags & 0x14) { give(g, c, g.s8(o + C.cls) === 2 ? 0x1b : 8, -1, 1); give(g, c, 0x14, 0x31, 1); }
    if (flags & 8) give(g, c, 6, -1, 1);
    if (c === 0) give(g, c, 0x5d, -1, 2);
    armorClass(c);
  }
}

/** 0x64D8E: the spells a caster starts with */
export function firstSpells(g: Game): void {
  for (let c = 0; c < 4; c++) {
    const o = member(c), flags = g.u8(T.classFlags + g.s8(o + C.cls));
    if (flags & 2) g.w32(o + C.mageSpells, 0x00081cb6);
    if (flags & 0x14) g.w8(o + C.clericSpells, 0x1d);
  }
}
/** 0x64DF0: abilities and hit points as rolled become the ones to return to */
export function settle(g: Game): void {
  for (let c = 0; c < 4; c++) {
    const o = member(c);
    for (const k of [C.str, C.strPercent, C.int, C.wis, C.dex, C.con, C.cha]) g.w8(o + k + 1, g.u8(o + k));
    g.w16(o + C.hpMax, g.u16(o + C.hp));
  }
}
