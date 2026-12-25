/**
 * Gateway to the Savage Frontier (Amiga): the training hall 0x2595A and the
 * level-up it runs (0x45186 with 0x44E5A, 0x453E4, 0x454FA, 0x4580C, 0x46008,
 * 0x257A6, 0x23288, 0x25868). Checked against the game's code on made-up
 * characters and made-up tables (oracle/training.py). `data` is the program's
 * data hunk; A4 = data + 0x7FFE and every table is named by its A4 offset.
 */
import { canMemorise } from './camp.ts';
import { alignmentsFor } from './creation.ts';
import { oldClassActive } from './script-mem.ts';
import { coinValues, inGold } from './treasure.ts';

const AT = (a4: number) => 0x7ffe - a4;
export const TABLES = {
  xp: 0x67be, masks: 0x5eae, hpCap: 0x5e9d, oldMasks: 0x5eb6, hpCount: 0x6d5a, hpSides: 0x6d52, conBonus: 0x67d8, maxLevel: 0x4cdc,
  attack: 0x5f1e, cleric: 0x678a, paladin: 0x6604, ranger: 0x6582, mage: 0x6500, saves: 0x639e, thief: 0x6122, thiefRace: 0x60ba,
  thiefDex: 0x607a, coins: 0x6196, spells: 0x58de, classLists: 0x6aba, classMin: 0x690a, raceLimits: 0x6b3a,
} as const;

const XP = 0x128, LEVEL = 0x10a, OLD = 0x112, KNOWN = 0x78, COINS = 0xfc;
export const TRAIN_FEE = 1000;
/** the game's class loops run 0..7; the eighth (level +0x111) has no name */
const CLASSES = 8;

const s8 = (v: number) => (v << 24) >> 24;
const u8 = (data: Uint8Array, a4: number, i = 0) => data[AT(a4) + i];
const i8 = (data: Uint8Array, a4: number, i = 0) => s8(u8(data, a4, i));
const long = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) | 0;
const setLong = (b: Uint8Array, at: number, v: number) => { b[at] = v >>> 24; b[at + 1] = v >>> 16; b[at + 2] = v >>> 8; b[at + 3] = v; };
const coin = (r: Uint8Array, k: number) => (r[COINS + 2 * k] << 8) | r[COINS + 2 * k + 1];
const setCoin = (r: Uint8Array, k: number, v: number) => { r[COINS + 2 * k] = v >>> 8; r[COINS + 2 * k + 1] = v; };

/** 0x311E2: what a character carries, in gold */
export const goldOf = (r: Uint8Array, data: Uint8Array) => inGold([0, 1, 2, 3, 4].map((k) => coin(r, k)), coinValues(data));

/**
 * 0x25868: the fee out of one character's coins, smallest first, change from
 * the largest down. The number of coins of a kind is cut to 16 bits, and the
 * gold value is rounded, so five kinds can fall short of a fee the hall
 * accepted; the game then runs on into the words after them. We stop at the
 * fifth: a deliberate change.
 */
export function payFee(r: Uint8Array, data: Uint8Array, gold = TRAIN_FEE): void {
  const values = coinValues(data);
  let owed = gold * 200;
  for (let k = 0; owed > 0 && k < 5; k++) {
    let n = (Math.floor(owed / values[k]) + 1) & 0xffff;
    if (coin(r, k) < n) n = coin(r, k);
    owed -= n * values[k];
    setCoin(r, k, coin(r, k) - n);
  }
  if (owed >= 0) return;
  let change = -owed;
  for (let k = 4; change > 0; k--) {
    const n = Math.floor(change / values[k]) & 0xffff;
    change -= n * values[k];
    setCoin(r, k, coin(r, k) + n);
  }
}

/** the race and ability limits of 0x2595A (the switch at 0x25A6A) */
export function raceCapped(r: Uint8Array, cls: number, level: number): boolean {
  const str = r[0x11], dex = r[0x13];
  switch (r[0x74]) {
    case 1:
      return cls === 2 && (level === 9 || (level === 8 && str === 17) || (level === 7 && str < 17));
    case 2:
      if (cls === 2) return level === 7 || (level === 6 && str === 17) || (level === 5 && str < 17);
      return cls === 5 && (level === 11 || (level === 9 && dex < 17) || (level === 10 && dex === 17));
    case 3:
      return cls === 2 && (level === 6 || (level === 5 && str < 18));
    case 4:
      if (cls === 0) return level === 5;
      if (cls === 2 || cls === 4) return level === 8 || (level === 7 && str === 17) || (level === 6 && str < 17);
      return cls === 5 && (level === 8 || (level === 7 && dex === 17) || (level === 6 && dex < 17));
    case 5:
      return cls === 2 && (level === 6 || (level === 5 && str === 17) || (level === 4 && str < 17));
    default: return false;
  }
}

export type Refusal = 'status' | 'class' | 'experience';
export interface Offer {
  /** why not, or null */
  refused: Refusal | null;
  /** the classes that go up (mask) */
  mask: number;
}

/**
 * May the hall (`trainer`: the classes taught, script word 0x7EA8) train this
 * character? Experience above what one level allows is cut here, as the game
 * does it, even when training is then refused or declined.
 */
export function trainingOffer(r: Uint8Array, trainer: number, data: Uint8Array): Offer {
  const no = (refused: Refusal): Offer => ({ refused, mask: 0 });
  if (r[0x19a]) return no('status');
  const xp = long(r, XP);
  const need = (cls: number, n: number) => long(data, AT(TABLES.xp) + cls * 0x82 + 4 * n);
  let present = 0, eligible = 0, cut = 0, level = 0;
  const limit = (cls: number, n: number) => {
    const d = need(cls, n);
    if (d > 0 && xp >= d && d > cut) cut = d - 1;
  };
  for (let cls = 0; cls < CLASSES; cls++) {
    if (s8(r[LEVEL + cls]) <= 0) continue;
    const mask = u8(data, TABLES.masks, cls);
    present = (present + mask) & 0xff;
    level = s8(r[LEVEL + cls]);
    const atMax = i8(data, TABLES.maxLevel, cls) <= level;
    if (atMax || raceCapped(r, cls, level)) continue;
    if (need(cls, level + 1) > xp || need(cls, level + 1) <= 0) continue;
    eligible = (eligible + mask) & 0xff;
    limit(cls, level + 2);
  }
  // one class at a time, the dearest: `level` is still that of the last class (the game's)
  let best = 0, chosen = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    if (!(eligible & u8(data, TABLES.masks, cls))) continue;
    if (need(cls, level + 1) > best) { best = need(cls, level + 1); chosen = cls; }
  }
  if (best > 0) {
    eligible = u8(data, TABLES.masks, chosen);
    limit(chosen, level + 2);
  }
  if (cut > 0) setLong(r, XP, cut);
  if (!(present & trainer & 0xff)) return no('class');
  if (!(eligible & trainer & 0xff)) return no('experience');
  return { refused: null, mask: eligible & trainer & 0xff };
}

/** 0x453E4: further cleric levels and the wisdom slots */
export function wisdomSlots(r: Uint8Array): void {
  const level = (oldClassActive(r) * s8(r[OLD]) + s8(r[LEVEL])) & 0xff;
  if (s8(level) <= 0) return;
  const wis = r[0x15];
  if (wis > 12 && r[0x12e]) r[0x12e]++;
  if (wis > 13 && r[0x12e]) r[0x12e]++;
  if (wis > 14 && r[0x12f]) r[0x12f]++;
  if (wis > 15 && r[0x12f]) r[0x12f]++;
  if (wis > 16 && r[0x130]) r[0x130]++;
  if (wis > 17 && r[0x131]) r[0x131]++;
}

/** 0x44E5A: the spells a day, and the spells a priest or druid knows by level alone */
function spellSlots(r: Uint8Array, items: readonly Uint8Array[], data: Uint8Array): void {
  r.fill(0, 0x12e, 0x140);
  const spell = (id: number) => ({ cls: u8(data, TABLES.spells, 16 * id), level: i8(data, TABLES.spells, 16 * id + 1) });
  const add = (table: number, to: number, level: number, from: number, upTo: number, base = from) => {
    for (let s = from; s <= upTo; s++) r[to + s - base] += u8(data, table, level * 6 + s);
  };
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(oldClassActive(r) && r[OLD + cls] ? r[OLD + cls] : r[LEVEL + cls]);
    if (level <= 0) continue;
    if (cls === 0) {
      r[0x12e]++;
      for (let l = 2; l <= level; l++) add(TABLES.cleric, 0x12e, l, 1, 5);
      wisdomSlots(r);
      for (let id = 1; id <= 100; id++) {
        const sp = spell(id);
        if (sp.cls === 0 && r[0x12d + sp.level] > 0 && id !== 0x24) r[KNOWN + id] = 1;
      }
    } else if (cls === 3 && level > 8) {
      for (let l = 9; l <= level; l++) add(TABLES.paladin, 0x12e, l, 1, 5);
      for (let id = 1; id <= 100; id++) {
        const sp = spell(id);
        if (sp.cls === 0 && r[0x12d + sp.level] > 0) r[KNOWN + id] = 1;
      }
    } else if (cls === 4 && level > 7) {
      for (let l = 8; l <= level; l++) {
        add(TABLES.ranger, 0x134, l, 1, 3);
        add(TABLES.ranger, 0x13a, l, 4, 5);
      }
      for (let id = 1; id <= 100; id++) if (spell(id).cls === 1) r[KNOWN + id] = 1;
    } else if (cls === 5) {
      r[0x13a]++;
      for (let l = 2; l <= level; l++) add(TABLES.mage, 0x13a, l, 1, 5);
    }
  }
  // a ring of wizardry doubles the first three magic-user levels
  for (const item of items) if (item[0x41] === 0x81 && item[0x35]) for (let s = 0; s < 3; s++) r[0x13a + s] += r[0x13a + s];
}

/** the ability of the first readied item (byte +0x41 over 0x80) that `want` takes */
const ability = (items: readonly Uint8Array[], want: number) => items.some((i) => i[0x41] > 0x80 && !!i[0x35] && (i[0x41] & 0x7f) === want);

/** 0x454FA: the five saving throws */
export function savingThrows(r: Uint8Array, items: readonly Uint8Array[], data: Uint8Array): void {
  const protect = ability(items, 6);
  const row = (cls: number, level: number, k: number) => u8(data, TABLES.saves, cls * 0x41 + level * 5 + k);
  for (let k = 0; k < 5; k++) {
    r[0xdf + k] = 0x14;
    for (let cls = 0; cls < CLASSES; cls++) {
      if (s8(r[LEVEL + cls]) <= 0) continue;
      const v = row(cls, s8(r[LEVEL + cls]), k);
      if (v < r[0xdf + k]) r[0xdf + k] = v;
    }
    // then the game reads one entry past its classes: old level 0 against +0x11A
    if (s8(r[LEVEL + CLASSES]) > s8(r[OLD + CLASSES])) {
      const v = row(CLASSES, s8(r[OLD + CLASSES]), k);
      if (v < r[0xdf + k]) r[0xdf + k] = v;
    }
    if (k) continue;
    const con = r[0x19];
    if (r[0x74] === 1 || r[0x74] === 5 || protect) r[0xdf] += con >= 4 && con <= 6 ? 1 : con >= 7 && con <= 10 ? 2 : con >= 11 && con <= 13 ? 3 : con >= 14 && con <= 17 ? 4 : con === 18 ? 5 : 0;
    r[0xdf] += con >= 19 && con <= 25 ? [1, 1, 2, 2, 3, 3, 4][con - 19] : 0;
  }
}

/** 0x4580C: the eight thief skills */
export function thiefSkills(r: Uint8Array, items: readonly Uint8Array[], data: Uint8Array): void {
  let gauntlets = false, gloves = false;
  for (const i of items) {
    if (gloves || gauntlets) break;
    if (i[0x41] > 0x80 && i[0x35]) { gloves = (i[0x41] & 0x7f) === 0xb; gauntlets = (i[0x41] & 0x7f) === 2; }
  }
  let level = s8(oldClassActive(r) * s8(r[OLD + 6]) + s8(r[LEVEL + 6]));
  if (level < 4 && gauntlets) { level = 4; gauntlets = false; }
  const kept = level;
  let extra = 0;
  for (let s = 1; s <= 8; s++) {
    if (gloves && s === 1) { extra = 5; if (level < 5) { level = 5; extra = 0; } }
    if (gloves && s === 2) { extra = 5; if (level < 7) { level = 7; extra = 0; } }
    const race = i8(data, TABLES.thiefRace, s8(r[0x74]) * 8 + s - 1);
    const base = u8(data, TABLES.thief, level * 8 + s - 1);
    if (race < 0 && extra - race > base) r[0xe9 + s] = 0;
    else {
      r[0xe9 + s] = extra + base + race;
      if (s < 6) r[0xe9 + s] += i8(data, TABLES.thiefDex, Math.max(0, r[0x17] - 9) * 5 + s - 1);
    }
    if (gauntlets) r[0xe9 + s] += 10;
    level = kept;
  }
}

/** 0x45186: what follows from the class levels */
export function levelValues(r: Uint8Array, items: readonly Uint8Array[], data: Uint8Array): void {
  const best = (cls: number, level: number) => {
    const v = u8(data, TABLES.attack, cls * 13 + level);
    if (v > r[0x73]) r[0x73] = v;
  };
  const twice = (cls: number, level: number) => {
    if (((cls === 2 || cls === 3) && level > 6) || (cls === 4 && level > 7)) r[0x11d] = 3;
  };
  r[0x73] = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[LEVEL + cls]);
    best(cls, level);
    if (s8(r[0xe5]) < level) r[0xe5] = level;
    twice(cls, level);
  }
  spellSlots(r, items, data);
  savingThrows(r, items, data);
  if (s8(r[LEVEL + 6]) > 0) thiefSkills(r, items, data);
  r[0x12c] = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    const old = s8(r[OLD + cls]);
    if (s8(r[LEVEL + cls]) > 0 || (old > 0 && old < s8(r[0xe5]))) r[0x12c] += u8(data, TABLES.oldMasks, cls);
  }
  if (!oldClassActive(r)) return;
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[OLD + cls]);
    twice(cls, level);
    best(cls, level);
  }
  if (s8(r[OLD + 2]) > 6 || s8(r[OLD + 4]) > 7 || s8(r[OLD + 3]) > 6) r[0x11d] = 3;
  if (s8(r[OLD + 6]) > 0) thiefSkills(r, items, data);
}

/** 0x257A6: two rolls of the hit die of each class that went up, the better */
export function hitDice(r: Uint8Array, mask: number, data: Uint8Array, dice: (count: number, sides: number) => number): number {
  let sum = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[LEVEL + cls]);
    if (level <= 0 || !(u8(data, TABLES.masks, cls) & mask) || level >= u8(data, TABLES.hpCap, cls)) continue;
    const count = level > 1 ? 1 : u8(data, TABLES.hpCount, cls);
    const sides = u8(data, TABLES.hpSides, cls);
    const a = dice(count, sides) & 0xff, b = dice(count, sides) & 0xff;
    sum = (sum + Math.max(a, b)) & 0xff;
  }
  return sum;
}

/** 0x23288: hit points for constitution */
export function constitutionBonus(r: Uint8Array, data: Uint8Array): number {
  let sum = 0;
  const con = r[0x19];
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[LEVEL + cls]);
    if (level <= 0 || level >= u8(data, TABLES.hpCap, cls)) continue;
    sum += u8(data, TABLES.conBonus, con);
    if (r[0x75] >= 2 && r[0x75] <= 4) sum += con >= 17 && con <= 25 ? [1, 2, 3, 3, 4, 4, 4, 5, 5][con - 17] : 0;
    if (cls === 4 && r[LEVEL + cls] === 1) sum *= 2;
    sum &= 0xff;
  }
  return s8(sum);
}

/**
 * The training itself, once agreed and paid (0x25FEC on): the classes in
 * `mask` go up. `learn` is true when the game then asks for a new spell.
 */
export function levelUp(r: Uint8Array, items: readonly Uint8Array[], mask: number, data: Uint8Array, dice: (count: number, sides: number) => number): { learn: boolean } {
  const mage = s8(r[LEVEL + 5]);
  let classes = 0;
  r[0x12c] = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    if (s8(r[LEVEL + cls]) <= 0) continue;
    classes++;
    if (!(u8(data, TABLES.masks, cls) & mask)) continue;
    r[LEVEL + cls]++;
    if (r[0xe7]) {
      r[0xe8] -= Math.trunc(r[0xe8] / r[0xe7]);
      r[0xe7]--;
    }
  }
  levelValues(r, items, data);
  const learn = s8(r[LEVEL + 5]) > mage || s8(r[LEVEL + 4]) > 8;
  if (s8(r[0xe5]) <= s8(r[0xe6])) return { learn };
  const roll = hitDice(r, mask, data, dice);
  const rolled = Math.trunc(roll / classes) || 1;
  r[0x12d] += rolled;
  const gain = Math.max(1, Math.trunc((((roll + constitutionBonus(r, data)) << 16) >> 16) / classes));
  const hurt = (r[KNOWN] - r[0x1a9]) & 0xff;
  r[KNOWN] += gain;
  r[0x1a9] = r[KNOWN] - hurt;
  return { learn };
}

/** 0x3C8A8, list 4: the spells that may be learnt after training; `known[id]` is byte +0x78+id */
export function learnable(r: Uint8Array, data: Uint8Array): number[] {
  const spells = data.subarray(AT(TABLES.spells), AT(TABLES.spells) + 16 * 101);
  const out: number[] = [];
  for (let id = 1; id <= 100; id++) {
    const cls = spells[16 * id], level = s8(spells[16 * id + 1]);
    if (r[0x12e + 6 * s8(cls) + level - 1] > 0 && canMemorise(r, id, spells) && !r[KNOWN + id]) out.push(id);
  }
  return out;
}

export const learn = (r: Uint8Array, id: number) => { r[KNOWN + id] = 1; };

/** 0x45FA6 / 0x45F52: a human's first present class, and its level */
const nowClass = (r: Uint8Array) => {
  let k = 0;
  while (k < 7 && !r[LEVEL + k]) k++;
  return k;
};

/**
 * 0x45A2C: whether a human may take up `cls`: another one of the race's, the
 * old class's chief attributes 15 or better, the new one's 17 or better, and
 * an alignment the new one allows.
 */
export function mayBecome(r: Uint8Array, cls: number, at: number, data: Uint8Array): boolean {
  const now = nowClass(r);
  // the game compares the class at this place of the list, not the one asked about
  if (now === u8(data, TABLES.classLists, r[0x74] * 14 + 1 + at)) return false;
  const meets = (of: number, floor: number) => [0, 1, 2, 3, 4, 5].every((k) => u8(data, TABLES.classMin, of * 6 + k) < 9 || r[0x10 + 2 * k] > floor);
  return meets(now, 14) && meets(cls, 16) && alignmentsFor(data, cls).includes(r[0x11c]);
}

/** 0x45B8E: the classes the 'change class' command lists for a member (empty: none) */
export function classChoices(r: Uint8Array, data: Uint8Array): number[] {
  const row = r[0x74] * 14, out: number[] = [];
  for (let at = 0; at < u8(data, TABLES.classLists, row); at++) {
    const cls = u8(data, TABLES.classLists, row + 1 + at);
    if (mayBecome(r, cls, at, data)) out.push(cls);
  }
  return out;
}

/**
 * 0x45B8E once a class is picked: the old levels are put by, the new class
 * starts at 1 with no experience, and what may not be used any more is put away.
 */
export function changeClass(r: Uint8Array, items: readonly Uint8Array[], cls: number, data: Uint8Array, types: Uint8Array): void {
  setLong(r, XP, 0);
  r[0x11d] = 2;
  const old = nowClass(r);
  r[OLD + old] = r[LEVEL + old];
  r[0xe6] = r[0xe5];
  r[0xe5] = 1;
  r[LEVEL + old] = 0;
  r[LEVEL + cls] = 1;
  r.fill(0, 0x12e, 0x140);
  if (cls === 0) r[0x12e] = 1;
  if (cls === 5) for (const at of [0x13a, 0x83, 0x84, 0x8a, 0x8d]) r[at] = 1;
  r[0x75] = cls;
  r.fill(0, 0x1e, 0x72);
  levelValues(r, items, data);
  // worked out again whatever the class (0x454FA, 0x4580C)
  thiefSkills(r, items, data);
  for (const item of items) if (!(types[item[0x2e] * 16 + 0xd] & r[0x12c]) && !item[0x37]) item[0x35] = 0;
}

/** 0x2368C: the experience a class (by number) starts with, none for others */
const startXp = (cls: number) => (cls < 8 ? 3000 : cls === 9 || cls === 15 ? 1000 : cls < 17 ? 1500 : -1);

/** only one who has not yet gained anything may be modified */
export const mayModify = (r: Uint8Array): boolean => startXp(r[0x75]) === long(r, XP);

/** 0x22FD2: constitution's hit points a level for a class */
function conMod(r: Uint8Array, cls: number): number {
  const con = r[0x19];
  if (con === 3) return -2;
  if (con < 7) return -1;
  if (con < 15) return 0;
  if (con < 17) return con - 14;
  return cls >= 2 && cls <= 4 ? con - 14 : 2;
}

/** 0x2336A: the fewest hit points the editor allows */
function leastHp(r: Uint8Array, data: Uint8Array): number {
  let levels = 0, count = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[LEVEL + cls]);
    if (level <= 0) continue;
    levels = (levels + level + (cls === 4 || cls === 7 ? 1 : 0)) & 0xff;
    count++;
  }
  const bonus = constitutionBonus(r, data);
  if (bonus < 0 && -bonus + count >= levels) return 1;
  return count ? Math.trunc((levels + bonus) / count) & 0xff : 0;
}

/** 0x23424: the most hit points */
function mostHp(r: Uint8Array, data: Uint8Array): number {
  // by class: what is added to the constitution figure, and a level more for two of them
  const DIE = [8, 8, 10, 10, 8, 4, 6, 4], EXTRA = [0, 0, 0, 0, 1, 0, 0, 1];
  // past the last hit die the figure is set, not added
  const PAST = [(n: number) => 2 * n + 0x48, () => 0x70, (n: number) => 3 * n + 0x5a, (n: number) => 3 * n + 0x5a,
    (n: number) => 2 * n + 0x58, (n: number) => n + 0x2c, (n: number) => 2 * n + 0x3c, () => 0x48];
  let sum = 0, count = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[LEVEL + cls]);
    if (level <= 0) continue;
    const cap = u8(data, TABLES.hpCap, cls);
    count++;
    sum = (level < cap ? sum + (conMod(r, cls) + DIE[cls]) * (level + EXTRA[cls]) : PAST[cls](level - cap + 1)) & 0xff;
  }
  return count ? Math.trunc(sum / count) & 0xff : 0;
}

export interface Modifying {
  /** 0..5 the six abilities, 6 hit points (the name field is the caller's) */
  field: number;
  /** abilities, exceptional strength and hit points as they were */
  before: { abilities: number[]; exceptional: number; hp: number };
}

export const beginModify = (r: Uint8Array): Modifying => ({
  field: 0,
  before: { abilities: [0, 1, 2, 3, 4, 5].map((k) => r[0x11 + 2 * k]), exceptional: r[0x1c], hp: r[KNOWN] },
});

/** 'Add' and 'Sub' on the field the cursor is on */
export function modifyStep(r: Uint8Array, field: number, up: boolean, data: Uint8Array): void {
  if (field === 6) {
    r[KNOWN] += up ? 1 : -1;
    const limit = up ? mostHp(r, data) : leastHp(r, data);
    if (up ? r[KNOWN] > limit : limit > r[KNOWN]) r[KNOWN] = limit;
    r[0x1a9] = r[KNOWN];
    return;
  }
  const at = 0x11 + 2 * field;
  const row = TABLES.raceLimits, race = r[0x74] * 16, sex = r[0x11a];
  r[at] += up ? 1 : -1;
  if (field === 0) {
    if (up) {
      const most = u8(data, row, race + 2 + sex);
      if (r[at] > most) {
        // past 18 a warrior gains exceptional strength instead
        if (r[at] > 18 && [2, 3, 4].some((c) => s8(r[LEVEL + c]) > 0) && u8(data, row, race + 4 + sex) > r[0x1c]) r[0x1c]++;
        r[at] = most;
      }
    } else if (r[0x1c]) {
      r[0x1c]--;
      r[at]++;
    } else r[at] = Math.max(r[at], u8(data, row, race + sex));
  } else {
    const bound = u8(data, row, race + 4 + 2 * field + (up ? 1 : 0));
    r[at] = up ? Math.min(r[at], bound) : Math.max(r[at], bound);
  }
  if (!up) r[at] = Math.max(r[at], u8(data, TABLES.classMin, r[0x75] * 6 + field));
  if (field === 2 && r[0x12e]) r[0x12e] = 1;
  if (field === 4) {
    const limit = up ? leastHp(r, data) : mostHp(r, data);
    if (up ? limit > r[KNOWN] : limit < r[KNOWN]) r[KNOWN] = limit;
    r[0x1a9] = r[KNOWN];
  }
}

/** 'Keep' */
export function keepModified(r: Uint8Array, data: Uint8Array): void {
  // 0x453E4 with its argument set: the cleric's slots from the start
  const cleric = (oldClassActive(r) * s8(r[OLD]) + s8(r[LEVEL])) & 0xff;
  if (s8(cleric) > 0) {
    r.fill(0, 0x12f, 0x133);
    r[0x12e] = 1;
    for (let level = 2; level <= cleric; level++) {
      for (let k = 1; k <= 5; k++) r[0x12e + k - 1] += u8(data, TABLES.cleric, level * 6 + k);
    }
    wisdomSlots(r);
  }
  r[0xf8] = 1;
  let bonus = 0, count = 0;
  for (let cls = 0; cls < CLASSES; cls++) {
    const level = s8(r[LEVEL + cls]);
    if (level <= 0) continue;
    const cap = u8(data, TABLES.hpCap, cls);
    const times = level >= cap ? cap - 1 : level + (cls === 4 ? 1 : 0);
    bonus = (bonus + conMod(r, cls) * times) & 0xff;
    count++;
  }
  r[0x12d] = r[KNOWN] - (count ? Math.trunc(bonus / count) : 0);
  for (let k = 0; k < 6; k++) r[0x10 + 2 * k] = r[0x11 + 2 * k];
  r[0x1d] = r[0x1c];
}

/** 'Exit': everything back */
export function dropModified(r: Uint8Array, m: Modifying): void {
  m.before.abilities.forEach((v, k) => { r[0x11 + 2 * k] = v; });
  r[0x1c] = m.before.exceptional;
  r[KNOWN] = m.before.hp;
  r[0x1a9] = m.before.hp;
}
