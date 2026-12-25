/**
 * EOB1 character creation (overlay unit 6000): what a new member is rolled with, what the party carries at the start
 * and the mages' first spells. The menus that lead there are the engine's; race, class and alignment restrictions are
 * the masks the game's own menus take.
 */
import { A, type Game } from './rules.ts';
import { levelHits } from './chars.ts';
import { make } from './items.ts';

const CSIZE = 0xf3;
const chr = (ch: number) => (A.chars + CSIZE * ch) & 0xffff;
export const C = { flags: 1, name: 2, str: 0xd, hp: 0x1b, max: 0x1c, ac: 0x1d, sexRace: 0x1f, cls: 0x20, alignment: 0x21, portrait: 0x22, food: 0x23, level: 0x24, xp: 0x27 } as const;
/** tables of the data segment: far string lists of the three menus, and the class and alignment masks */
export const MENUS = { races: 0x11ad, classes: 0x11dd, alignments: 0x1240, classMask: 0x6081, alignmentMask: 0x6099, count: { races: 12, classes: 15, alignments: 9 } } as const;

const u32 = (g: Game, at: number) => g.u32(at);
/** 6000:2051: the classes a race/sex number (0..11) may take, as a bit set; paladins are not offered beside the evil */
export function classesFor(g: Game, sexRace: number, evilInParty: boolean): number {
  return (u32(g, MENUS.classMask + 4 * (sexRace >> 1)) & (evilInParty ? 0xfffffffb : 0xffffffff)) >>> 0;
}
/** 6000:2238: the alignments of a class; beside a paladin no evil one */
export function alignmentsFor(g: Game, cls: number, paladinInParty: boolean): number {
  return (u32(g, MENUS.alignmentMask + 4 * cls) & (paladinInParty ? 0xfffffe3f : 0xffffffff)) >>> 0;
}
export const evilInParty = (g: Game) => [0, 1, 2, 3].some(c => g.u8(chr(c) + C.name) && g.s8(chr(c) + C.alignment) >= 6);
export const paladinInParty = (g: Game) => [0, 1, 2, 3].some(c => g.u8(chr(c) + C.name) && g.s8(chr(c) + C.cls) === 2);

/** 6000:1177: four dice of six, the lowest left out */
function threeOfFour(g: Game): number {
  let low = 10, sum = 0;
  for (let i = 0; i < 4; i++) {
    const v = g.roll(1, 6, 0) & 0xffff;
    sum += v;
    if (v < low) low = v;
  }
  return (sum - low) & 0xff;
}

/** 6000:1bf2: roll a member whose race/sex and class bytes are set */
export function rollCharacter(g: Game, ch: number): void {
  const o = chr(ch), cls = g.s8(o + C.cls), race = g.s8(o + C.sexRace) >> 1;
  for (let i = 0; i < 3; i++) {
    g.w8(o + C.level + i, g.u8(0x5ef9 + 4 * cls + i));
    g.w32(o + C.xp + 4 * i, Math.trunc(5000 / g.u8(0x5efc + 4 * cls)) >>> 0);
  }
  // 6000:1ea9: the limits of the six abilities
  const MIN = 0xdd04, MAX = 0xdc98;
  for (let k = 0; k < 6; k++) {
    const byClass = g.s16(0x5fc5 + 12 * cls + 2 * k), byRace = g.s16(0x5f35 + 12 * race + 2 * k);
    g.w16(MIN + 2 * k, byClass > byRace ? byClass : byRace);
    g.w16(MAX + 2 * k, g.u16(0x5f7d + 12 * race + 2 * k));
    if (g.u8(0x116e + cls)) g.w16(MAX, 0x12);
  }
  const rolled: number[] = [];
  for (let k = 0; k < 6; k++) {
    let v = (threeOfFour(g) + g.u16(0x5eb1 + 12 * race + 2 * k)) & 0xffff;
    const s16 = (x: number) => (x << 16) >> 16;
    if (s16(v) < g.s16(MIN + 2 * k)) v = g.u16(MIN + 2 * k);
    if (k === 0 && v === 0x12) v |= (g.roll(1, 100, 0) << 8) & 0xffff;
    if (s16(v) > g.s16(MAX + 2 * k)) v = g.u16(MAX + 2 * k);
    rolled.push(v);
  }
  // each ability is kept twice: as it is and as it may be restored
  for (const at of [C.str, C.str + 1]) g.w8(o + at, rolled[0]! & 0xff);
  for (const at of [C.str + 2, C.str + 3]) g.w8(o + at, rolled[0]! >> 8);
  for (let k = 1; k < 6; k++) for (const at of [0x11 + 2 * (k - 1), 0x12 + 2 * (k - 1)]) g.w8(o + at, rolled[k]! & 0xff);
  g.w8(o + C.ac, g.u8(0x349e + 2 * (((rolled[3]! & 0xff) << 24) >> 24)) + 10);
  const hp = levelHits(g, cls, g.s8(o + 0x17), [g.s8(o + C.level), g.s8(o + C.level + 1), g.s8(o + C.level + 2)]);
  g.w8(o + C.max, hp);
  g.w8(o + C.hp, hp);
}

/** 6000:26c6: what the party of four sets out with */
export function startingGear(g: Game, armorClass: (ch: number) => void): void {
  const slot = (o: number, i: number) => g.u16(o + 0x77 + 2 * i);
  g.w16(chr(0) + 0x7b, make(g, 0x23));
  for (let c = 0; c < 4; c++) {
    const o = chr(c), cls = g.s8(o + C.cls);
    g.w8(o + C.flags, 1);
    g.w8(o + C.food, 100);
    g.w8(o, c);
    g.w16(o + 0x7d, make(g, 10));
    for (let k = 0; k < 4; k++) {
      const n = g.s8(0x6101 + 4 * cls + k);
      let proto = g.s16(0x60d5 + 4 * n), at = g.s16(0x60d7 + 4 * n);
      if (proto === -1) continue;
      if (at < 0) {
        at = slot(o, 0) ? 1 : 0;
        if (slot(o, at)) at = 2;
      }
      if (at !== 2 && slot(o, at)) continue;
      if (proto === 5 && g.s8(o + C.sexRace) >> 1 === 3) proto = 0x24;
      const item = make(g, proto);
      if (at === 2) while (slot(o, at)) at++;
      g.w16(o + 0x77 + 2 * at, item);
    }
    armorClass(c);
  }
}

/** 6000:280d: a mage's book starts with these spells */
export function firstSpells(g: Game): void {
  for (let c = 0; c < 4; c++) if (g.u8(0x1231 + g.s8(chr(c) + C.cls)) & 2) g.w32(chr(c) + 0x73, 0x26c);
}
/** 6000:284a: every ability and the hit points as rolled become the ones to return to */
export function settle(g: Game): void {
  for (let c = 0; c < 4; c++) {
    const o = chr(c);
    for (const k of [0xd, 0xf, 0x11, 0x13, 0x15, 0x17, 0x19, 0x1b]) g.w8(o + k + 1, g.u8(o + k));
  }
}

/** 1a72:02b3 and 03a4: the most and the least hit points a member of these levels may have, from the dice and the constitution */
export function hitLimits(g: Game, cls: number, con: number, levels: number[]): { max: number; min: number } {
  const die = [0x174b, 0x175a, 0x1769].map(t => g.s8(t + cls)), s16 = (v: number) => (v << 16) >> 16;
  let adj = g.s8(0x1778 + (((con - 1) << 24) >> 24));
  if (adj > 2 && die[0]! < 10) adj = 2;
  const total = (sum: number) => {
    let n = sum + adj * levels[0]!;
    for (const i of [1, 2]) if (levels[i] && die[i]) n += adj * levels[i]!;
    n = s16(n);
    return die[2] ? Math.trunc(n / 3) : die[1] ? Math.trunc(n / 2) : n;
  };
  return { max: total(die[0]! * levels[0]! + die[1]! * levels[1]! + die[2]! * levels[2]!), min: Math.max(1, total(levels[0]! + levels[1]! + levels[2]!)) };
}
