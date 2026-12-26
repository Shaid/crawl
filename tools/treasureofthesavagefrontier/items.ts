/**
 * Treasures of the Savage Frontier: the values a character's sheet derives from
 * class, attributes and items (routine 0x24700). The record and item layouts and
 * several helpers are Gateway's; the routine differs from Gateway's, so it is a
 * port of its own. Checked against the routine (oracle/items.py).
 */
import { armourFromDexterity, capacity, missileFromDexterity, strengthIndex, ITEM_SIZE, SLOT_COUNT } from '../gatewaytothesavagefrontier/items.ts';
import { oldClassActive } from '../gatewaytothesavagefrontier/script-mem.ts';

export { ITEM_SIZE };

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const be16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const row = (types: Uint8Array, item: Uint8Array) => types.subarray(item[0x2e] * 16, item[0x2e] * 16 + 16);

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

export interface Recalculated {
  /** the item noted in each of the 13 places */
  slots: (Uint8Array | null)[];
  /** the weight of the readied items (A4-0xF38) */
  readiedWeight: number;
}

/**
 * 0x24700: fill the derived fields of `r` from its items. `effects` are the
 * numbers of the effects the character carries. Two item types are renumbered
 * in the items themselves, as the game does.
 */
export function recalculate(r: Uint8Array, items: readonly Uint8Array[], types: Uint8Array, effects: readonly number[] = []): Recalculated {
  const slots: (Uint8Array | null)[] = new Array(SLOT_COUNT).fill(null);
  let weight = 0;
  let readied = 0;
  r[0x150] = 0;
  r[0x18a] = 0;
  for (const item of items) {
    if (item[0x2e] === 0x69) item[0x2e] = 0x0c;
    if (item[0x2e] === 0x6a) item[0x2e] = 0x12;
    r[0x150]++;
    const w = item[0x3a] ? (be16(item, 0x38) * item[0x3a]) & 0xffff : be16(item, 0x38);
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
  // dexterity, shield, other protection, cloak, the two of slot 7 and 5, armour
  const parts = [r[0x74] ? armourFromDexterity(r[0x17]) : 0, 0, 0, 0, 0, 0, 0];
  let noBonus = false;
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
    if (protection(r, item, types, parts)) noBonus = true;
  }
  if (noBonus) for (const i of [3, 4, 6]) if (s8(parts[i]) > 0) parts[i] = 0;
  r[0x18c] = weight >> 8;
  r[0x18d] = weight & 0xff;
  // encumbrance
  const over = Math.max(0, s16(weight - capacity(r)));
  const move = over > 0x400 ? 3 : over <= 0x200 ? r[0x1aa] : over <= 0x300 ? 9 : 6;
  if (move < r[0x1aa]) r[0x1aa] = move;
  if (effects.includes(0x27)) r[0x1aa] *= 2;
  if (effects.includes(0x2a)) r[0x1aa] >>= 1;
  if (effects.includes(0xce)) r[0x1aa] *= 2;
  // armour: the base value or the armour worn, whichever is better, plus the rest
  if (s8(parts[5]) < r[0x19f]) parts[5] = r[0x19f];
  r[0x19f] = parts.reduce((sum, p) => (sum + s8(p)) & 0xff, 0);
  r[0x1a0] = s8(parts[2]) + s8(parts[5]) + s8(parts[4]) + s8(parts[3]) - 2;
  // attacks of the old or the present class (+0xDD)
  if ((s8(r[0x10c]) > 0 || (s8(r[0x114]) > 0 && oldClassActive(r))) && s8(r[0x74]) > 0) {
    r[0xdd] = oldClassActive(r) * s8(r[0x114]) + s8(r[0x10c]);
  } else r[0xdd] = 1;
  if (r[0x19f] < r[0x125]) r[0x19f] = r[0x125];
  return { slots, readiedWeight: readied };
}

/** 0x23DCA: to hit, damage and dice with the weapon in the first place */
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

/** 0x23F06: armour sets the movement rate by its weight */
function armourMovement(r: Uint8Array, item: Uint8Array, types: Uint8Array): void {
  if (row(types, item)[0] !== 2) return;
  const w = be16(item, 0x38);
  r[0x1aa] = w > 399 ? 6 : w <= 150 ? r[0xe4] : 9;
  if (item[0x33] && r[0x1aa] <= 9) r[0x1aa] += 3;
}

/** 0x23F70: an item's protection; true when it rules out the other magic bonuses */
function protection(r: Uint8Array, item: Uint8Array, types: Uint8Array, parts: number[]): boolean {
  const t = row(types, item);
  const slot = t[0];
  let value = t[6];
  if (!value && (slot === 4 || slot === 7 || slot === 8)) value = 0x80;
  if (value <= 0x7f) return false;
  const base = value & 0x7f;
  const plus = item[0x33];
  if (slot === 1) parts[1] = (base + s8(plus)) & 0xff;
  else if (base === 0) {
    if (slot === 9) { if (s8(plus) > s8(parts[3])) parts[3] = plus; }
    else if (slot === 7) parts[4] = plus;
    else if (slot === 5) parts[6] = plus;
    else parts[2] = (parts[2] + plus) & 0xff;
    r[0x18b] += item[0x34];
  } else if (base + s8(plus) > s8(parts[5])) {
    parts[5] = (base + s8(plus)) & 0xff;
    return s8(plus) > 0 && slot === 2;
  }
  return false;
}
