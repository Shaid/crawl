/**
 * Gateway to the Savage Frontier (Amiga): making a character, the party menu's
 * "create" (0x28432 with the menus 0x274B0, 0x2763C, 0x2774C, 0x27974, the
 * race and class switches 0x26856 and 0x26986, the rolls 0x27BB4, the ability
 * limits 0x26B6C and the creation run of the training hall 0x2595A). Checked
 * against the game's code on made-up tables, and by hash on the program's own
 * (oracle/creation.py). Names, the picture editor and the save question are the
 * caller's. `data` is the program's data hunk.
 */
import { levelUp, savingThrows, thiefSkills, wisdomSlots, hitDice, constitutionBonus, raceCapped, TABLES } from './training.ts';

const AT = (a4: number) => 0x7ffe - a4;
export const CREATION_TABLES = {
  colours: 0x6dba, limits: 0x6b3a, classes: 0x6aba, ageDice: 0x6a4a, ages: 0x696a, classMin: 0x690a, alignments: 0x68a4, money: 0x63ae,
} as const;

/** the record's bytes; abilities are pairs (in play, as rolled) in this order from +0x10 */
export const ABILITY = 0x10;
export const STATS = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma'] as const;
export const RACE = 0x74, CLASS = 0x75, AGE = 0x76, GENDER = 0x11a, ALIGNMENT = 0x11c, PLATINUM = 0x104;
/** the races offered, in menu order (6 is not offered) */
export const RACES = [1, 2, 3, 4, 5, 7] as const;
export const GENDERS = 2;
/** every new character's money */
export const START_PLATINUM = 35;
export const START_EXPERIENCE = 3000;

export interface NewCharacter { record: Uint8Array; effects: Uint8Array[] }
export interface Dice { dice: (count: number, sides: number) => number; random: (n: number) => number }

const s8 = (v: number) => (v << 24) >> 24;
const u8 = (data: Uint8Array, a4: number, i = 0) => data[AT(a4) + i];
const word = (data: Uint8Array, a4: number, i: number) => (u8(data, a4, i) << 8) | u8(data, a4, i + 1);
const long = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const setLong = (b: Uint8Array, at: number, v: number) => { b[at] = v >>> 24; b[at + 1] = v >>> 16; b[at + 2] = v >>> 8; b[at + 3] = v; };

/** 0x28432: the blank record */
export function blankCharacter(data: Uint8Array, random: (n: number) => number): NewCharacter {
  const r = new Uint8Array(0x1b2);
  for (let i = 0; i < 6; i++) {
    r[0x149 + i] = u8(data, CREATION_TABLES.colours, i);
    r[0x1ab + i] = u8(data, CREATION_TABLES.colours, 6 + i);
  }
  r[0x125] = 0x32;
  r[0x73] = 0x28;
  r[0x19b] = 1;
  r[0xde] = 1;
  r[0x127] = random(256);
  r[0x147] = 10;
  return { record: r, effects: [] };
}

/** the classes a race may take, in menu order */
export function classesFor(data: Uint8Array, race: number): number[] {
  const at = 14 * race;
  return Array.from({ length: u8(data, CREATION_TABLES.classes, at) }, (_, i) => u8(data, CREATION_TABLES.classes, at + 1 + i));
}

/** the alignments a class allows, in menu order */
export function alignmentsFor(data: Uint8Array, cls: number): number[] {
  const at = 12 * cls;
  return Array.from({ length: u8(data, CREATION_TABLES.alignments, at) }, (_, i) => u8(data, CREATION_TABLES.alignments, at + 2 + i));
}

/** an effect that lasts: kind, no duration, strength 255 */
function effect(c: NewCharacter, kind: number): void {
  const e = new Uint8Array(10);
  e[0] = kind;
  e[4] = 0xff;
  c.effects.push(e);
}

/** race 1..5 or 7 (0x26856: the size and what the race brings), then gender 0 or 1 */
export function chooseRace(c: NewCharacter, race: number): void {
  c.record[RACE] = race;
  const given: Record<number, [number, number[]]> = {
    1: [1, [0x61, 0x1a, 0x2f]], 2: [2, [0x6b]], 3: [1, [0x61, 0x12, 0x2f, 0x30]], 4: [2, [0x7c]], 5: [1, [0x61]],
  };
  const [size, effects] = given[race] ?? [2, []];
  c.record[0x148] = size;
  for (const kind of effects) effect(c, kind);
}

export function chooseGender(c: NewCharacter, gender: number): void {
  c.record[GENDER] = gender;
}

/** the levels (index into +0x10A) of each class, and what experience is divided by (0x26986) */
const LEVELS: [number[], number, number?][] = [
  [[0], 1], [[1], 1], [[2], 1], [[3], 1, 0x08], [[4], 1, 0x86], [[5], 1], [[6], 1], [[7], 1],
  [[0, 2], 2], [[0, 2, 5], 3], [[0, 4], 2, 0x86], [[0, 5], 2], [[0, 6], 2], [[2, 5], 2], [[2, 6], 2], [[2, 5, 6], 3], [[5, 6], 2],
];

/** the class (0x2774C and 0x26986): 3,000 experience, level 1 in each of its classes */
export function chooseClass(c: NewCharacter, data: Uint8Array, cls: number): void {
  const r = c.record;
  setLong(r, 0x128, START_EXPERIENCE);
  r[CLASS] = cls;
  r[0xe5] = 1;
  const row = LEVELS[cls];
  if (row) {
    const [levels, share, kind] = row;
    for (const at of levels) r[0x10a + at] = 1;
    if (cls === 3) r[0x196] = 1;
    if (kind !== undefined) effect(c, kind);
    if (share > 1) setLong(r, 0x128, Math.floor(long(r, 0x128) / share));
  }
  if (s8(r[0x110]) > 0) thiefSkills(r, [], data);
  r[0x12c] = 0;
  r[0x73] = 0;
  for (let k = 0; k <= 7; k++) {
    if (s8(r[0x10a + k]) <= 0) continue;
    const best = u8(data, TABLES.attack, k * 13 + s8(r[0x10a + k]));
    if (best > r[0x73]) r[0x73] = best;
    r[0x12c] += u8(data, TABLES.oldMasks, k);
  }
  savingThrows(r, [], data);
}

export function chooseAlignment(c: NewCharacter, alignment: number): void {
  c.record[ALIGNMENT] = alignment;
}

/** 0x26B6C: age, gender, race and class bound one rolled ability */
function limit(r: Uint8Array, stat: number, data: Uint8Array, random: (n: number) => number): void {
  const at = ABILITY + 1 + 2 * stat;
  const race = r[RACE];
  const age = (r[AGE] << 8) | r[AGE + 1];
  const past = (k: number) => age > word(data, CREATION_TABLES.ages, race * 12 + 2 * k);
  const add = (n: number) => { r[at] += n; };
  const limits = (i: number) => u8(data, CREATION_TABLES.limits, race * 16 + i);
  const bound = (lo: number, hi: number) => {
    if (r[at] < limits(lo)) r[at] = limits(lo);
    if (r[at] > limits(hi)) r[at] = limits(hi);
    const min = u8(data, CREATION_TABLES.classMin, r[CLASS] * 6 + stat);
    if (r[at] < min) r[at] = min;
  };
  switch (stat) {
    case 0: {
      if (r[at] && past(1)) add(1);
      if (r[at] && past(2)) add(-1);
      if (r[at] && past(3)) add(-2);
      if (r[at] && past(4)) add(-1);
      const g = r[GENDER];
      bound(g, g + 2);
      if (r[at] !== 18 || !(s8(r[0x10c]) > 0 || s8(r[0x10e]) > 0 || s8(r[0x10d]) > 0)) return;
      r[0x1c] = random(100) + 1;
      if (r[0x1c] > limits(g + 4)) r[0x1c] = limits(g + 4);
      return;
    }
    case 1:
      if (past(2)) add(1);
      if (past(4)) add(1);
      return bound(6, 7);
    case 2:
      if (!past(1)) add(-1);
      if (past(2)) add(1);
      if (past(3)) add(1);
      if (past(4)) add(1);
      return bound(8, 9);
    case 3:
      if (past(3)) add(-2);
      if (past(4)) add(-1);
      return bound(10, 11);
    case 4:
      if (past(2)) add(-1);
      if (past(3)) add(-1);
      if (past(4)) add(-1);
      return bound(12, 13);
    default:
      return bound(14, 15);
  }
}

/** what a race adds to the best of six rolls, ability by ability */
const RACE_ADJUST: Record<number, number[]> = { 1: [0, 0, 0, 0, 1, -1], 2: [0, 0, 0, 1, -1, 0], 5: [-1, 0, 0, 1, 0, 0], 6: [1, 0, 0, 0, 1, -2] };

/** the age row used by each class above the plain ones (cls - 8) */
const MULTI_AGE = [0, 0, 0, 0, 0, 5, 2, 5, 5];

/** 0x27BB4, its start: the age, rolled once however often the abilities are rolled again */
export function rollAge(c: NewCharacter, data: Uint8Array, { dice }: Dice): void {
  const r = c.record;
  const race = r[RACE], cls = r[CLASS];
  const row = race * 28 + 4 * (cls <= 7 ? cls : MULTI_AGE[cls - 8]);
  const count = u8(data, CREATION_TABLES.ageDice, row + 2), sides = u8(data, CREATION_TABLES.ageDice, row + 3);
  // a multi-class character takes the oldest age instead of rolling
  const age = word(data, CREATION_TABLES.ageDice, row) + (cls <= 7 ? dice(count, sides) & 0xff : count * sides);
  r[AGE] = age >> 8;
  r[AGE + 1] = age;
}

/**
 * 0x27EF8 on: abilities, money and hit points, and the training that experience
 * allows. A second roll starts from the record the first one left (spells and
 * the highest level stay).
 */
export function rollCharacter(c: NewCharacter, data: Uint8Array, { dice, random }: Dice): void {
  const r = c.record;
  const race = r[RACE];
  for (let k = 0; k <= 7; k++) if (s8(r[0x10a + k]) > 0) r[0x10a + k] = 1;
  r[0x1c] = 0;
  for (let stat = 0; stat < 6; stat++) {
    const at = ABILITY + 1 + 2 * stat;
    r[at] = 0;
    for (let n = 0; n < 6; n++) {
      const v = (dice(3, 6) + 1 + (RACE_ADJUST[race]?.[stat] ?? 0)) & 0xff;
      if (r[at] < v) r[at] = v;
    }
    limit(r, stat, data, random);
  }
  r[0x11d] = 2;
  r[0x11f] = 1;
  r[0x121] = 2;
  r[0x126] = 1;
  r[0xe4] = 12;
  r.fill(0, 0x12e, 0x140);
  let classes = 0;
  for (let k = 0; k <= 7; k++) {
    if (s8(r[0x10a + k]) <= 0) continue;
    if (k === 0) r[0x12e] = 1;
    if (k === 5) r[0x13a] = 1;
    // rolled and thrown away: the money is fixed below
    dice(u8(data, CREATION_TABLES.money, 2 * k), u8(data, CREATION_TABLES.money, 2 * k + 1));
    if (k === 0) {
      wisdomSlots(r);
      for (let id = 1; id <= 100; id++) if (!u8(data, TABLES.spells, 16 * id) && u8(data, TABLES.spells, 16 * id + 1) === 1) r[0x78 + id] = 1;
    } else if (k === 5) {
      for (const at of [0x83, 0x8a, 0x84, 0x8d, 0x87]) r[at] = 1;
    }
    classes++;
  }
  r[PLATINUM] = 0;
  r[PLATINUM + 1] = START_PLATINUM;
  r[0x12d] = hitDice(r, 0xff, data, dice);
  let hp = r[0x12d];
  const bonus = constitutionBonus(r, data);
  hp = bonus < 0 && hp <= -bonus + classes ? 1 : Math.trunc((hp + bonus) / classes);
  r[0x78] = hp;
  r[0x1a9] = r[0x78];
  r[0x12d] = Math.trunc(r[0x12d] / classes);
  train(c, data, dice);
}

/** 0x2595A as creation runs it: free, silent, every class that can, until none can */
function train(c: NewCharacter, data: Uint8Array, dice: Dice['dice']): void {
  const r = c.record;
  for (;;) {
    let mask = 0;
    for (let cls = 0; cls <= 7; cls++) {
      const level = s8(r[0x10a + cls]);
      if (level <= 0 || s8(u8(data, TABLES.maxLevel, cls)) <= level || raceCapped(r, cls, level)) continue;
      const need = long(data, AT(TABLES.xp) + cls * 0x82 + 4 * (level + 1)) | 0;
      if (need > 0 && need <= (long(r, 0x128) | 0)) mask |= u8(data, TABLES.masks, cls);
    }
    if (!mask) return;
    levelUp(r, [], mask, data, dice);
    // a magic-user's new level brings a set spell
    const given: Record<number, number[]> = { 2: [0x82], 3: [0x9a, 0x82], 4: [0x97], 5: [0xa7] };
    for (const at of given[s8(r[0x10f])] ?? []) r[at] = 1;
  }
}

/** the roll is taken: the abilities in play are the rolled ones */
export function keepRoll(c: NewCharacter): void {
  const r = c.record;
  for (let stat = 0; stat < 6; stat++) r[ABILITY + 2 * stat] = r[ABILITY + 2 * stat + 1];
  r[0x1d] = r[0x1c];
}
