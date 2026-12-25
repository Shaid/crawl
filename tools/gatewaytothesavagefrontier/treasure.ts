/**
 * Money and treasure of the script commands, the treasure screen, the vault
 * and the shop: our port of the routines of data-structure 20, checked against
 * them in the harness (oracle/money.py). Item tables are read from the user's
 * executable at run time.
 */

import { capacity, tooMuch } from './items.ts';

/** what lies in front of the party: seven coin amounts and the items */
export interface Pile { coins: number[]; items: Uint8Array[] }
export const emptyPile = (): Pile => ({ coins: [0, 0, 0, 0, 0, 0, 0], items: [] });

/** what a script had laid out joins the loot of the fight that follows, behind the monsters' things, or is lost when it is not won (code, 0x39AF0 and 0x3A194); gives the pile as it is left */
export function joinLoot(result: { coins: number[]; treasure: Uint8Array[]; lost: boolean; fled: boolean }, pile: Pile): Pile {
  if (!result.lost && !result.fled) {
    pile.coins.forEach((c, i) => { result.coins[i] += c; });
    result.treasure.push(...pile.items);
  }
  return emptyPile();
}

/** `count` dice of `sides`, summed */
export type Dice = (count: number, sides: number) => number;

/** the item property records at A4-0x5DCE, as offsets into the data hunk */
export const PROPERTIES = 0x7ffe - 0x5dce;

const COINS = 0xfc;
const WEIGHT = 0x18c;
/** members whose byte +0xF7 says they belong to the party, not guests */
const belongs = (r: Uint8Array) => r[0xf7] === 0 || r[0xf7] === 0xb3;
const get = (r: Uint8Array, at: number) => (r[at] << 8) | r[at + 1];
const set = (r: Uint8Array, at: number, v: number) => { r[at] = (v >> 8) & 0xff; r[at + 1] = v & 0xff; };
const add = (r: Uint8Array, at: number, v: number) => set(r, at, get(r, at) + v);
const s32 = (v: number) => v | 0;

/** 0x3635C: how much of `amount` still fits, or null when all of it does */
function room(r: Uint8Array, amount: number): number | null {
  const limit = (capacity(r) + 0x5dc) & 0xffff;
  return limit >= ((get(r, WEIGHT) + amount) & 0xffff) ? null : (limit - get(r, WEIGHT)) & 0xffff;
}

/** give a member coins of one kind, weight and all */
function hand(r: Uint8Array, kind: number, amount: number): void {
  add(r, COINS + 2 * kind, amount);
  add(r, WEIGHT, amount);
}

/** 0x36798: the party's money goes into the pile */
export function pool(records: readonly Uint8Array[], coins: number[]): void {
  for (const r of records) {
    if (!belongs(r)) continue;
    for (let k = 0; k < 7; k++) {
      const n = get(r, COINS + 2 * k);
      coins[k] = s32(coins[k] + n);
      add(r, WEIGHT, -n);
      set(r, COINS + 2 * k, 0);
    }
  }
}

/** 0x36866: the pile is shared among those who can carry it; what nobody can carry stays */
export function share(records: readonly Uint8Array[], coins: number[]): void {
  const n = records.filter(belongs).length & 0xff;
  const each = coins.map((c) => (c > 0 && n ? Math.floor(c / n) & 0xffff : 0));
  const left = coins.map((c) => (c > 0 && n ? (c % n) & 0xffff : 0));
  for (const r of records) {
    if (r[0xf7] >= 0x80) continue;
    for (let k = 6; k >= 0; k--) {
      const over = room(r, each[k]);
      if (over === null) {
        hand(r, k, each[k]);
        if (left[k] > 0 && room(r, 1) === null) {
          hand(r, k, 1);
          left[k] = (left[k] - 1) & 0xffff;
        }
      } else {
        hand(r, k, over);
        left[k] = (left[k] + each[k] - over) & 0xffff;
      }
    }
  }
  for (let k = 6; k >= 0; k--) {
    if (!left[k]) continue;
    for (const r of records) {
      const free = (((capacity(r) + 0x5dc) & 0xffff) - get(r, WEIGHT)) & 0xffff;
      if (!free) continue;
      const take = left[k] > free ? free : left[k];
      hand(r, k, take);
      left[k] -= take;
    }
  }
  for (let k = 0; k < 7; k++) coins[k] = left[k];
}

/** 0x36C86: take coins of one kind from the pile; false when they are too heavy */
export function takeCoins(r: Uint8Array, coins: number[], kind: number, amount: number): boolean {
  if (room(r, amount) !== null) return false;
  let n = amount & 0xffff;
  if (n > coins[kind]) n = coins[kind] & 0xffff;
  coins[kind] = s32(coins[kind] - n);
  hand(r, kind, n);
  return true;
}

/** 0x36C02: drop coins; in a shop, at a treasure or in a vault they go to the pile */
export function dropCoins(r: Uint8Array, coins: number[] | null, kind: number, amount: number): void {
  set(r, COINS + 2 * kind, get(r, COINS + 2 * kind) - amount);
  add(r, WEIGHT, -amount);
  if (coins) coins[kind] = s32(coins[kind] + (amount & 0xffff));
}

/** 0x3AA60: guests take their part of a treasure before the party sees it */
export function guestsCut(records: readonly Uint8Array[], coins: number[]): boolean {
  let guests = 0, shares = 0;
  for (const r of records) {
    if (r[0xf7] > 0x7f && !r[0x19a]) {
      guests = (guests + (r[0xf8] & 7)) & 0xff;
      shares = (shares + (r[0xf8] & 7)) & 0xff;
    } else shares = (shares + 1) & 0xff;
  }
  if (!guests) return false;
  let took = false;
  for (let k = 0; k < 7; k++) {
    if (coins[k] <= 0) continue;
    // the game keeps only the low byte of each part
    const part = (Math.floor(coins[k] / shares) & 0xffff) & 0xff;
    coins[k] = s32(coins[k] - guests * part);
    took = true;
  }
  return took;
}

/** 0x3B25C: a member takes a copy of an item; false when too laden */
export function takeItem(r: Uint8Array, items: Uint8Array[], item: Uint8Array, recalc: () => void): boolean {
  if (tooMuch(r, item)) return false;
  items.push(item.slice());
  recalc();
  return true;
}

/** the shop's price of an item: its value by the shop's factor word */
export function price(item: Uint8Array, factor: number): number {
  const v = get(item, 0x3c);
  switch (factor) {
    case 1: return v >> 4;
    case 2: return v >> 3;
    case 4: return v >> 2;
    case 8: return v >> 1;
    case 0x20: return v * 2;
    case 0x40: return v * 4;
    case 0x80: return v * 8;
    default: return v;
  }
}

/** the worth of each coin kind at A4-0x6196, from the data hunk */
export function coinValues(data: Uint8Array): number[] {
  const at = 0x7ffe - 0x6196;
  return Array.from({ length: 5 }, (_, k) =>
    ((data[at + 4 * k] << 24) | (data[at + 4 * k + 1] << 16) | (data[at + 4 * k + 2] << 8) | data[at + 4 * k + 3]) | 0);
}

/** 0x311E2 / 0x36396: five coin amounts in gold pieces, rounded as the game does */
export function inGold(amounts: readonly number[], values: readonly number[]): number {
  let sum = 0;
  for (let k = 0; k < 5; k++) sum = (sum + Math.imul(values[k], amounts[k])) | 0;
  return Math.floor(((sum + 100) >>> 0) / values[3]) | 0;
}

export const money = (r: Uint8Array, values: readonly number[]) =>
  inGold(Array.from({ length: 5 }, (_, k) => get(r, COINS + 2 * k)), values);

/**
 * Paying a price in gold (0x3B346, 0x42D6E): the character's own money, else
 * the pile's; the money left is turned into the two largest coins. `deliver`
 * runs first and may refuse. 'poor': neither has enough.
 */
export function pay(
  r: Uint8Array, cost: number, coins: number[], values: readonly number[], deliver: () => boolean = () => true,
): 'paid' | 'refused' | 'poor' {
  const own = money(r, values);
  if (cost <= own) {
    if (!deliver()) return 'refused';
    const change = own - cost;
    for (let k = 0; k < 5; k++) set(r, COINS + 2 * k, 0);
    set(r, COINS + 8, Math.floor(change / 5));
    set(r, COINS + 6, change % 5);
    return 'paid';
  }
  const held = inGold(coins, values);
  if (cost <= held) {
    if (!deliver()) return 'refused';
    const change = held - cost;
    for (let k = 0; k < 5; k++) coins[k] = 0;
    coins[4] = Math.floor(change / 5);
    coins[3] = change % 5;
    return 'paid';
  }
  return 'poor';
}

/** 0x3B346: buy one item */
export function buy(
  r: Uint8Array, items: Uint8Array[], item: Uint8Array, factor: number, coins: number[], values: readonly number[], recalc: () => void,
): 'bought' | 'laden' | 'poor' {
  const paid = pay(r, price(item, factor), coins, values, () => takeItem(r, items, item, recalc));
  return paid === 'paid' ? 'bought' : paid === 'refused' ? 'laden' : 'poor';
}

/** 0x370B4: a new item's plus */
const plus = (dice: Dice) => (dice(1, 20) >= 15 ? 2 : 1);

/** value in gold by type, per plus */
function worth(type: number): number {
  switch (type) {
    case 0x1c: case 0x49: return 150;
    case 0x35: case 0x36: case 0x4d: return 3000;
    case 0x37: case 0x38: return 3500;
    case 0x39: return 4000;
    case 0x3a: return 5000;
    case 0x3b: return 2500;
    default: return 2000;
  }
}

/** weight by type; [weight, count] */
const WEIGHTS: [number, number[]][] = [
  [75, [1, 0x0d, 0x0e, 0x23]], [50, [2, 0x14, 0x1d, 0x1f, 0x20, 0x21, 0x27, 0x2a, 0x2c, 0x2e, 0x3b]],
  [125, [3, 0x18, 0x28]], [100, [4, 0x0f, 0x17, 0x22, 0x2b, 0x2d, 0x33]], [150, [5, 0x0c, 0x11, 0x13, 0x32]],
  [15, [6]], [30, [7]], [10, [8, 0x4d]], [25, [9]], [60, [0x0a, 0x1a, 0x24]], [80, [0x0b, 0x10, 0x19, 0x1b, 0x29, 0x2f]],
  [175, [0x12]], [20, [0x15]], [40, [0x16, 0x1e]], [35, [0x25]], [250, [0x26, 0x35]], [200, [0x34]],
  [400, [0x36, 0x38]], [300, [0x37]], [350, [0x39]], [450, [0x3a]], [1, [0x5d]],
];
/** types that are made from a property record, and those left blank */
const BLANK = [0, 0x3c, 0x40, 0x41, 0x42, 0x44, 0x45, 0x46, 0x48, 0x4a, 0x4b, 0x4c, 0x50, 0x51, 0x52, 0x53, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x5b];

/** 0x3711A: a random magic item of one type (the 0x42-byte record, without its name) */
export function makeItem(type: number, dice: Dice, data: Uint8Array): Uint8Array {
  const it = new Uint8Array(0x42);
  it[0x36] = 6;
  it[0x2e] = type;
  /** property record to copy from */
  let record = 0;
  if (type === 0x3d || type === 0x3e) scroll(it, type, dice);
  else if (type === 0x3f || type === 0x43) record = 0x29;
  else if (type === 0x4e || type === 0x4f) record = 0x21;
  else if (type === 0x54 || type === 0x5c) record = 9;
  else if (type === 0x47) { const n = dice(1, 8); record = n >= 1 && n <= 5 ? 0x11 : n >= 6 && n <= 8 ? 1 : 0; }
  else if (type < 0x5e && !BLANK.includes(type)) record = gear(it, type, dice);
  if (record) {
    const at = (i: number) => PROPERTIES + 2 * (record + i);
    for (let i = 0; i < 3; i++) it[0x30 + i] = data[at(i) + 1];
    it[0x33] = 1;
    it[0x34] = 1;
    set(it, 0x38, get(data, at(3)));
    set(it, 0x3c, get(data, at(4)));
    for (let i = 1; i <= 3; i++) it[0x3e + i] = data[at(i + 4) + 1];
  }
  return it;
}

/** arms, armour and the like: name words, plus, weight and value; returns a property record to copy over them, or 0 */
function gear(it: Uint8Array, type: number, dice: Dice): number {
  it[0x33] = plus(dice);
  const word = (0xa1 + it[0x33]) & 0xff;
  // one in five of this type is made from a property record instead
  let record = 0;
  if (type === 0x15) {
    if (dice(1, 5) === 5) record = 0x31;
    it[0x32] = 0x15;
    it[0x31] = word;
  } else if (type === 0x1c) { it[0x32] = 0x1c; it[0x31] = word; }
  else if (type >= 0x32 && type <= 0x3a) {
    it[0x32] = type;
    it[0x31] = type <= 0x33 ? 0x31 : type === 0x34 ? 0x32 : 0x30;
    it[0x30] = word;
    it[0x36] = 4;
  } else if (type === 0x49) { it[0x32] = 0x3d; it[0x31] = word; }
  else if (type === 0x4d) {
    it[0x32] = 0x4f;
    it[0x31] = 0xa7;
    it[0x33] = it[0x33] * 2 + 2;
    if (it[0x33] === 4) it[0x30] = 0xdd;
    else if (it[0x33] === 6) it[0x30] = 0xde;
  } else if (type === 0x5d) { it[0x32] = 0x42; it[0x31] = 0xe0; it[0x30] = word; }
  else { it[0x32] = type; it[0x31] = word; }
  finish(it, type);
  return record;
}

function finish(it: Uint8Array, type: number): void {
  const w = WEIGHTS.find(([, types]) => types.includes(type))?.[0];
  set(it, 0x38, w ?? 40);
  it[0x3a] = w === undefined ? 10 : type === 9 ? 5 : 0;
  set(it, 0x3c, (it[0x33] * worth(type)) & 0xffff);
}

/** the two kinds of scroll: one to three spells */
function scroll(it: Uint8Array, type: number, dice: Dice): void {
  const count = dice(1, 3);
  it[0x32] = type === 0x3d ? 0xd1 : 0xd0;
  it[0x31] = (count - 0x2f) & 0xff;
  it[0x33] = 1;
  set(it, 0x38, 25);
  let value = 0, spell = 0;
  for (let i = 1; i <= count; i++) {
    const level = dice(1, 5);
    // [sides, added] by spell level, for the two casting classes
    const [sides, base] = (type === 0x3d
      ? [[13, 8], [7, 0x1c], [11, 0x2c], [9, 0x50], [4, 0x5a]]
      : [[8, 0], [7, 0x15], [8, 0x24], [5, 0x41], [6, 0x46]])[level - 1];
    spell = (dice(1, sides) + base) & 0xff;
    it[0x3e + i] = spell;
    value = (value + level * 300) & 0xffff;
  }
  set(it, 0x3c, value);
}

/** the type a script's random treasure item gets */
export function randomType(dice: Dice): number {
  const d = dice(1, 100);
  if (d <= 0x3c) {
    const e = dice(1, 100);
    if (e <= 0x2f || (e >= 0x32 && e <= 0x3b)) return e === 0x2d ? 0x3b : e;
    if (e >= 0x3c && e <= 0x5a) return [0x24, 0x24, 0x24, 0x24, 0x23, 0x23, 0x23, 0x22, 0x25, 0x26][dice(1, 10) - 1];
    if (e >= 0x5b && e <= 0x5e) return 0x49;
    if (e >= 0x5f && e <= 0x61) return 0x5d;
    return e >= 0x62 && e <= 0x64 ? 0x4d : 0x3b;
  }
  if (d <= 0x55) return 0x3d;
  if (d <= 0x5c) return 0x3e;
  if (d <= 0x62) { const e = dice(1, 15); return e <= 9 ? 0x47 : e === 10 ? 0x54 : 0x4f; }
  return 0x3b;
}

/**
 * Script command 0x27: set the pile's coins and add items — a stored item
 * block, or so many random ones. Each new item goes to the front.
 */
export function scriptTreasure(
  pile: Pile, coins: readonly number[], set_: number, dice: Dice, data: Uint8Array, block: (id: number) => readonly Uint8Array[],
): void {
  for (let k = 0; k < 7; k++) pile.coins[k] = coins[k] & 0xffff;
  const n = set_ & 0xff;
  if (n === 0xff) return;
  if (n < 0x80) {
    for (const item of block(n)) pile.items.unshift(item.slice());
    return;
  }
  for (let i = 0; i < n - 0x80; i++) pile.items.unshift(makeItem(randomType(dice), dice, data));
}

// ---- appraising and selling ----

export type Stone = 'gem' | 'jewel';
/** where a member counts gems and jewellery */
export const STONES: Record<Stone, number> = { gem: 0x106, jewel: 0x108 };
export const stonesOf = (r: Uint8Array, kind: Stone) => get(r, STONES[kind]);

/** 0x37926: take one stone and say what it is worth; `dice(1, n)` */
export function appraise(r: Uint8Array, kind: Stone, dice: Dice): number {
  set(r, STONES[kind], get(r, STONES[kind]) - 1);
  const d = dice(1, 100);
  if (kind === 'gem') return d <= 25 ? 10 : d <= 50 ? 50 : d <= 70 ? 100 : d <= 90 ? 500 : d <= 99 ? 1000 : 5000;
  const [sides, base] = d <= 10 ? [900, 100] : d <= 20 ? [1000, 200] : d <= 40 ? [1500, 300] : d <= 50 ? [2500, 500]
    : d <= 70 ? [5000, 1000] : d <= 90 ? [6000, 2000] : [10000, 2000];
  return (dice(1, sides) - 1 + base) & 0xffff;
}

/** a member keeps an appraised stone as a thing only with room for it */
export const canKeep = (r: Uint8Array) => room(r, 1) === null && r[0x150] < 16;

export function keepStone(items: Uint8Array[], kind: Stone, value: number): void {
  const it = new Uint8Array(0x42);
  it[0x32] = kind === 'gem' ? 0x65 : 0xd6;
  it[0x2e] = 0x46;
  set(it, 0x3c, value);
  set(it, 0x38, 1);
  items.push(it);
}

/** 0x36474: a stone sold pays in the largest coin; what cannot be carried goes to the pile */
export function sellStone(r: Uint8Array, value: number, coins: number[]): void {
  const n = Math.floor(value / 5);
  const over = room(r, n);
  hand(r, 4, over === null ? n : over);
  if (over !== null) coins[4] = s32(coins[4] + n - over);
}

/** 0x30D1E: what a shop offers for an item */
export function offer(item: Uint8Array): number {
  const half = get(item, 0x3c) >> 1;
  return item[0x3a] > 1 ? Math.floor(((item[0x3a] * half) & 0xffff) / 20) : half;
}

/** the offer is taken: the two largest coins, what cannot be carried to the pile (the game leaves the weight to recalculation) */
export function sellItem(r: Uint8Array, items: Uint8Array[], item: Uint8Array, coins: number[]): number {
  const price_ = offer(item);
  items.splice(items.indexOf(item), 1);
  const large = Math.floor(price_ / 5);
  const rest = price_ % 5;
  const over = room(r, large + rest);
  const carried = over === null || over > large ? large : over;
  add(r, COINS + 8, carried);
  if (over !== null && over <= large) coins[4] = s32(coins[4] + large - over);
  add(r, COINS + 6, rest);
  return price_;
}

/** what the shop asks for telling what a thing is */
export const IDENTIFY_FEE = 200;

/**
 * 0x30F0A, after a yes: the fee from the character, else from the pile (and it
 * is taken whether or not there is anything to tell), then every hidden word of
 * the name is shown (item byte 0x36).
 */
export function identify(r: Uint8Array, item: Uint8Array, coins: number[], values: readonly number[]): 'identified' | 'nothing' | 'poor' {
  if (pay(r, IDENTIFY_FEE, coins, values) !== 'paid') return 'poor';
  if (!item[0x36]) return 'nothing';
  item[0x36] = 0;
  return 'identified';
}
