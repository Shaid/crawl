/**
 * Gateway to the Savage Frontier (Amiga): the character's derived values and the
 * item commands. Ports of recalculate (image 0x29300), ready (0x306BA), drop
 * (0x299EA), the carrying test (0x31106), halve (0x308BC), join (0x3094C) and
 * the item's name (0x28D70), checked against the game's own routines under
 * Unicorn (oracle/items.py, vectors/items.json.gz). Evidence and the field
 * list: docs/gatewaytothesavagefrontier/amiga/data-structure.md, section 12.
 *
 * A character is its record (0x1B2 bytes); items are 0x42-byte records in list
 * order; `types` is the item-type table (16 bytes a type, ITEMS.DAT).
 */
import { oldClassActive } from './script-mem.ts';

export const ITEM_SIZE = 0x42;
/** the 13 places equipped things are noted in (record +0x156) */
export const SLOT_COUNT = 13;

export const SLOT_NAMES = ['weapon', 'shield', 'armour', 'gauntlets', 'helm', 'belt', 'robe', 'cloak', 'boots', 'ring', 'ring', 'arrows', 'quarrels'];

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const be16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const set16 = (b: Uint8Array, o: number, v: number) => { b[o] = (v >> 8) & 0xff; b[o + 1] = v & 0xff; };

/** bytes of one item type: 0 slot, 1 hands, 6 protection, 9..11 damage, 13 classes, 14 flags */
const row = (types: Uint8Array, item: Uint8Array) => types.subarray(item[0x2e] * 16, item[0x2e] * 16 + 16);

/** strength with its exceptional part as one number: 18/01.. are 19..23, 19 is 24 */
export function strengthIndex(r: Uint8Array): number {
  const str = r[0x11];
  if (str <= 17) return str;
  if (str === 18) {
    const e = r[0x1c];
    return e === 0 ? 18 : e <= 50 ? 19 : e <= 75 ? 20 : e <= 90 ? 21 : e <= 99 ? 22 : 23;
  }
  return str + 5;
}

/** the dexterity byte to armour points */
export function armourFromDexterity(dex: number): number {
  return dex >= 1 && dex <= 3 ? -4 : dex <= 6 && dex >= 4 ? dex - 7 : dex >= 15 && dex <= 18 ? dex - 14
    : dex === 19 || dex === 20 ? 4 : dex >= 21 && dex <= 23 ? 5 : dex === 24 || dex === 25 ? 6 : 0;
}

/** the dexterity byte to hit with a missile weapon */
export function missileFromDexterity(dex: number): number {
  return dex > 25 ? 0 : dex <= 2 ? -4 : dex <= 5 ? dex - 6 : dex <= 15 ? 0 : dex <= 18 ? dex - 15 : dex <= 20 ? 3 : dex <= 23 ? 4 : 5;
}

function hitFromStrength(r: Uint8Array): number {
  const i = strengthIndex(r);
  if (!r[0x126] || i === 0) return 0;
  return i <= 3 ? -3 : i <= 5 ? -2 : i <= 7 ? -1 : i <= 16 ? 0 : i <= 19 ? 1 : i <= 22 ? 2 : i <= 25 ? 3 : i <= 27 ? 4 : i <= 30 ? i - 0x17 : 0;
}

function damageFromStrength(r: Uint8Array): number {
  const i = strengthIndex(r);
  if (!r[0x126] || i === 0) return 0;
  return i <= 2 ? -2 : i <= 5 ? -1 : i <= 15 ? 0 : i === 16 ? 1 : i <= 19 ? i - 0x10 : i <= 29 ? i - 0x11 : i === 30 ? 14 : 0;
}

/** what a character carries before moving slower */
export function capacity(r: Uint8Array): number {
  const i = strengthIndex(r);
  // a word in the game: the largest strengths wrap round
  return s16(i <= 3 ? -350 : i <= 5 ? -250 : i <= 7 ? -150 : i <= 11 ? 0 : i <= 13 ? 100 : i <= 15 ? 200 : i === 16 ? 350
    : i <= 21 ? i * 250 - 3750 : i <= 26 ? i * 1000 - 20000 : i === 27 ? 7500 : i <= 30 ? i * 3000 - 9464 : 0);
}

/** an item's weight, times its count when it has one */
const load = (item: Uint8Array) => (item[0x3a] ? (be16(item, 0x38) * item[0x3a]) & 0xffff : be16(item, 0x38));

export interface Recalculated {
  /** the item noted in each of the 13 places */
  slots: (Uint8Array | null)[];
  /** the weight of the readied items (A4-0xB18) */
  readiedWeight: number;
}

/** 0x29300: fill the derived fields of `r` from its items */
export function recalculate(r: Uint8Array, items: readonly Uint8Array[], types: Uint8Array): Recalculated {
  const slots: (Uint8Array | null)[] = new Array(SLOT_COUNT).fill(null);
  let weight = 0;
  let readied = 0;
  r[0x150] = 0;
  r[0x18a] = 0;
  for (const item of items) {
    r[0x150]++;
    const w = load(item);
    weight = (weight + w) & 0xffff;
    if (!item[0x35]) continue;
    readied = (readied + w) & 0xffff;
    const t = row(types, item);
    const slot = t[0];
    if (slot <= 8) slots[slot] = item;
    else if (slot === 9) {
      if (!slots[9]) slots[9] = item;
      else if (!slots[10]) slots[10] = item;
    }
    if (item[0x2e] === 0x49) slots[11] = item;
    if (item[0x2e] === 0x1c) slots[12] = item;
    r[0x18a] += t[1];
  }
  for (let i = 0; i < 7; i++) weight = (weight + be16(r, 0xfc + 2 * i)) & 0xffff;
  for (let i = 0; i < 2; i++) {
    r[0x1a3 + i] = r[0x11f + i];
    r[0x1a5 + i] = r[0x121 + i];
    r[0x1a7 + i] = r[0x123 + i];
  }
  /** dexterity, shield, other worn protection, magic kept at its largest, armour */
  const parts = [armourFromDexterity(r[0x17]), 0, 0, 0, 0];
  let noCloakBonus = false;
  r[0x18b] = 0;
  r[0x19f] = r[0x125];
  r[0x1aa] = r[0xe4];
  r[0x19e] = r[0x73];
  if (!slots[0]) {
    r[0x19e] += hitFromStrength(r);
    r[0x1a7] += damageFromStrength(r);
  } else weapon(r, slots, types);
  for (const item of items) {
    if (!item[0x35]) continue;
    armourMovement(r, item, types);
    if (protection(r, item, types, parts)) noCloakBonus = true;
  }
  if (noCloakBonus) parts[3] = 0;
  // (the game has a further step here behind a flag nothing sets)
  set16(r, 0x18c, weight);
  // encumbrance
  const over = Math.max(0, s16(be16(r, 0x18c) - capacity(r)));
  const move = over > 0x400 ? 3 : over <= 0x200 ? r[0x1aa] : over <= 0x300 ? 9 : 6;
  if (move < r[0x1aa]) r[0x1aa] = move;
  // armour: the base value or the armour worn, whichever is better, plus the rest
  if (s8(parts[4]) < r[0x19f]) parts[4] = r[0x19f];
  r[0x19f] = parts.reduce((sum, p) => (sum + p) & 0xff, 0);
  r[0x1a0] = s8(parts[3]) + s8(parts[4]) + s8(parts[2]) - 2;
  // attacks of the old or the present class (+0xDD)
  if (s8(r[0x10c]) > 0 || (s8(r[0x114]) > 0 && oldClassActive(r))) {
    r[0xdd] = s8(r[0x74]) > 0 ? oldClassActive(r) * s8(r[0x114]) + s8(r[0x10c]) : 1;
  } else r[0xdd] = 1;
  return { slots, readiedWeight: readied };
}

/** 0x28AAA: to hit, damage and dice with the weapon in the first place */
function weapon(r: Uint8Array, slots: (Uint8Array | null)[], types: Uint8Array): void {
  const item = slots[0]!;
  const t = row(types, item);
  const flags = t[14];
  r[0x19e] = r[0x73];
  if (flags & 2) r[0x19e] += missileFromDexterity(r[0x17]);
  r[0x1a7] = t[11];
  if (flags & 4) {
    r[0x19e] += hitFromStrength(r);
    r[0x1a7] += damageFromStrength(r);
  }
  let plus = item[0x33];
  if (flags > 0x7f && slots[12]) plus += slots[12][0x33];
  if (flags & 1 && slots[11]) plus += slots[11][0x33];
  r[0x1a7] += plus;
  const type = item[0x2e];
  if (r[0x74] === 2 && ((type >= 0x29 && type <= 0x2c) || type === 0x24 || type === 0x25)) plus++;
  r[0x19e] += s8(plus);
  r[0x1a3] = t[9];
  r[0x1a5] = t[10];
}

/** 0x28BE6: armour sets the movement rate by its weight */
function armourMovement(r: Uint8Array, item: Uint8Array, types: Uint8Array): void {
  if (row(types, item)[0] !== 2) return;
  const w = be16(item, 0x38);
  r[0x1aa] = w > 399 ? 6 : w <= 150 ? r[0xe4] : 9;
  if (item[0x33] && r[0x1aa] <= 9) r[0x1aa] += 3;
}

/** 0x28C50: an item's protection; true when it rules out the other magic bonus */
function protection(r: Uint8Array, item: Uint8Array, types: Uint8Array, parts: number[]): boolean {
  const t = row(types, item);
  if (t[6] <= 0x7f) return false;
  const base = t[6] & 0x7f;
  const slot = t[0];
  const plus = item[0x33];
  if (slot === 1) parts[1] = (base + s8(plus)) & 0xff;
  else if (base === 0) {
    if (slot === 9) { if (s8(plus) > s8(parts[3])) parts[3] = plus; } else parts[2] = (parts[2] + plus) & 0xff;
    r[0x18b] += item[0x34];
  } else {
    const value = base + s8(plus);
    if (value > s8(parts[4])) {
      parts[4] = value & 0xff;
      return s8(plus) > 0 && slot === 2;
    }
  }
  return false;
}

export type ReadyResult = 'readied' | 'unreadied' | 'cursed' | 'wrongClass' | 'inUse' | 'handsFull' | 'nothing';

/**
 * 0x306BA: ready an item, or put a readied one away. `r` must have been
 * recalculated. `fighting`: in a battle a monster fighting for the party gets
 * no "hands full" message.
 */
export function ready(r: Uint8Array, item: Uint8Array, types: Uint8Array, slots: readonly (Uint8Array | null)[], fighting = false): ReadyResult {
  if (item[0x35]) {
    if (item[0x37]) return 'cursed';
    item[0x35] = 0;
    return 'unreadied';
  }
  const t = row(types, item);
  let problem = 0;
  if (r[0x18a] + t[1] > 2) problem = 3;
  const slot = t[0];
  if (slot <= 8 ? slots[slot] : slot === 9 && slots[10]) problem = 2;
  if (item[0x2e] === 0x49 && slots[11]) problem = 2;
  if (item[0x2e] === 0x1c && slots[12]) problem = 2;
  if (!(t[13] & r[0x12c])) problem = 1;
  if (problem === 1) return 'wrongClass';
  if (problem === 2) return 'inUse';
  if (problem === 3) return fighting && r[0x19d] ? 'nothing' : 'handsFull';
  item[0x35] = 1;
  return 'readied';
}

/** true when the item has a magic effect of its own that readying switches on (not ported) */
export const hasEffect = (item: Uint8Array) => (item[0x41] & 0x80) !== 0;

/** 0x299EA: the list without the item */
export const drop = (items: readonly Uint8Array[], item: Uint8Array): Uint8Array[] => items.filter((i) => i !== item);

/** 0x31106: true when the character cannot take the item as well */
export function tooMuch(r: Uint8Array, item: Uint8Array): boolean {
  if (r[0x150] > 15) return true;
  return ((capacity(r) + 0x5dc) & 0xffff) < ((be16(r, 0x18c) + load(item)) & 0xffff);
}

/** 0x308BC: split a counted item; null: it cannot be halved */
export function halve(items: readonly Uint8Array[], item: Uint8Array): Uint8Array[] | null {
  const half = item[0x3a] >> 1;
  if (!half) return null;
  const other = item.slice();
  other[0x3a] = half;
  other[0x35] = 0;
  item[0x3a] -= half;
  const out = [...items];
  out.splice(out.indexOf(item) + 1, 0, other);
  return out;
}

const SAME = [0x2e, 0x30, 0x31, 0x32, 0x33, 0x34, 0x37, 0x38, 0x39];

/** 0x3094C: gather the other counted items like this one into it; null: none */
export function join(items: readonly Uint8Array[], item: Uint8Array): Uint8Array[] | null {
  let count = item[0x3a];
  let into = item;
  let out = [...items];
  let any = false;
  for (const other of items) {
    // the game compares bytes 0x3F..0x41 of the other item with themselves
    if (other === into || !other[0x3a] || SAME.some((o) => other[o] !== into[o]) || other[0x3f] >= 2) continue;
    any = true;
    if (count + other[0x3a] <= 0xff) {
      count = (count + other[0x3a]) & 0xff;
      out = out.filter((i) => i !== other);
    } else {
      into[0x3a] = 0xff;
      other[0x3a] -= 0xff - count;
      count = other[0x3a];
      into = other;
    }
  }
  into[0x3a] = count;
  return any ? out : null;
}

/**
 * 0x28D70: the item's name from its three word codes (byte 0x36 hides words).
 * `detected`: a party member sees magic; `words`: the game's word list.
 */
export function itemName(item: Uint8Array, words: readonly string[], detected: boolean, readyColumn: boolean): string {
  let name = readyColumn ? (item[0x35] ? ' Yes' : ' No ') : '';
  if (detected && (s8(item[0x33]) > 0 || s8(item[0x34]) > 0 || item[0x37])) name += ' *';
  if (item[0x3a]) name += ` ${item[0x3a]}`;
  let shown = 0;
  for (let i = 1; i <= 3; i++) if (item[0x2f + i] && !((item[0x36] >> (3 - i)) & 1)) shown |= 1 << (i - 1);
  for (let i = 3; i >= 1; i--) if ((shown >> (i - 1)) & 1) name += ` ${words[item[0x2f + i] - 1] ?? '?'}`;
  if (item[0x3a] > 1) name += 's';
  return name;
}

/** the numbers the character sheet shows, as the game derives them from the record */
export function sheetValues(r: Uint8Array) {
  return {
    armourClass: 60 - r[0x19f],
    thac0: 60 - r[0x19e],
    damage: { dice: r[0x1a3], sides: r[0x1a5], bonus: s8(r[0x1a7]) },
    movement: r[0x1aa],
    encumbrance: be16(r, 0x18c),
    hp: r[0x1a9],
    maxHp: r[0x78],
  };
}
