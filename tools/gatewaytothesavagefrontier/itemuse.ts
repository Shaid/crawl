/**
 * Gateway to the Savage Frontier (Amiga): spells out of items, 0x30A88 with
 * the scroll list 0x3C77E, and the computer's choice of one 0x162BA. The
 * casting itself is casting.ts (in a fight) or camp.ts.
 */
import { dice, type CombatEnv } from './combat.ts';
import { drop } from './items.ts';

const s8 = (v: number) => (v << 24) >> 24;

/** 0x40296: item types of class 11 .. 13 are scrolls */
export const isScroll = (types: Uint8Array, item: Uint8Array) => {
  const kind = types[item[0x2e] * 16];
  return kind > 10 && kind < 14;
};

/** the spell an item other than a scroll holds; 0: none */
export const itemSpell = (item: Uint8Array) => (item[0x40] && item[0x41] < 0x80 ? item[0x40] & 0x7f : 0);

/** whether 'Use' does anything with the item */
export const usable = (types: Uint8Array, item: Uint8Array) => isScroll(types, item) || itemSpell(item) > 0;

/**
 * 0x3C77E: what a scroll shows its holder. A cleric, or one under read magic,
 * unveils the writing (a cleric only a cleric scroll); veiled, it shows nothing.
 */
export function scrollSpells(r: Uint8Array, readMagic: boolean, types: Uint8Array, item: Uint8Array): number[] {
  const cleric = s8(r[0x10a]) > 0 || s8(r[0x112]) > s8(r[0xe6]);
  if (readMagic || (cleric && types[item[0x2e] * 16] === 12)) item[0x36] = 0;
  if (item[0x36]) return [];
  return [0x3f, 0x40, 0x41].filter((at) => item[at]).map((at) => item[at] & 0x7f);
}

/**
 * 0x3C8A8, modes 3 and 6: the list the scribe command offers, off every
 * scroll in the pack in order, a spell once for every time it is written.
 * `marked`: only those waiting to be copied (mode 6). A heading (the game
 * puts one wherever the spell level changes) is null.
 */
export function scrollList(r: Uint8Array, readMagic: boolean, types: Uint8Array, table: Uint8Array, items: readonly Uint8Array[], marked: boolean): ({ id: number; marked: boolean } | null)[] {
  const out: ({ id: number; marked: boolean } | null)[] = [];
  let level = -1;
  for (const item of items) {
    if (!isScroll(types, item)) continue;
    // looking at a scroll unveils it for those who can
    scrollSpells(r, readMagic, types, item);
    if (item[0x36]) continue;
    for (const at of [0x3f, 0x40, 0x41]) {
      const v = item[at];
      if (marked ? v <= 0x80 : !v) continue;
      const id = v & 0x7f;
      if (table[id * 16 + 1] !== level) out.push(null);
      level = table[id * 16 + 1];
      out.push({ id, marked: v > 0x7f });
    }
  }
  return out;
}

/** 0x45EFE / 0x45F52: a human's first class among the old or the present levels */
function firstClass(r: Uint8Array, base: number): number {
  if (r[0x74] !== 7) return 0x11;
  let k = 0;
  while (k < 7 && !r[base + k]) k++;
  return s8(r[base + k]) > 0 ? k : 0x11;
}

/** who can make a scroll work; a high thief mostly can */
export function readsScroll(env: Pick<CombatEnv, 'pick'>, r: Uint8Array): boolean {
  const old = firstClass(r, 0x112), now = firstClass(r, 0x10a);
  if (old === 5 || now === 5 || !old || !now || s8(r[0x10f]) > 0 || s8(r[0x10a]) > 0) return true;
  return s8(r[0x110]) > 9 && dice(env, 1, 100) <= 75;
}

/** what a use leaves of the item: the written spell is gone, or a charge */
export function spend(types: Uint8Array, items: readonly Uint8Array[], item: Uint8Array, spell: number): Uint8Array[] {
  if (isScroll(types, item)) {
    let at = 0;
    for (const k of [0x3f, 0x40, 0x41]) if ((item[k] & 0x7f) === spell) at = k;
    if (!at) return items.slice();
    item[at] = 0;
    item[0x31]--;
    return item[0x31] < 0xd2 ? drop(items, item) : items.slice();
  }
  // no charges: it never wears out
  if (!item[0x3f]) return items.slice();
  if (item[0x3a] > 1) item[0x3a]--;
  else item[0x3f]--;
  return item[0x3f] ? items.slice() : drop(items, item);
}

export interface Use {
  types: Uint8Array;
  record: Uint8Array;
  items: Uint8Array[];
  item: Uint8Array;
  /** the spell picked off a scroll; ignored for other items */
  chosen?: number;
  inFight: boolean;
  /** whether the spell is one for fights (spell table byte 11) */
  fightSpell(spell: number): boolean;
  /** cast it: true when the casting says the item was spent */
  cast(spell: number): boolean;
  /** 0x2A8D2 */
  endTurn(): void;
  pick(n: number): number;
}

export interface Used {
  spell: number;
  /** false: the writing could not be read */
  cast: boolean;
  spent: boolean;
  items: Uint8Array[];
}

/**
 * 0x30A88. In a fight a fight spell costs the turn and the item's charge even
 * when nothing came of it (called off, miscast, unread).
 */
export function useItem(u: Use): Used {
  const scroll = isScroll(u.types, u.item);
  const spell = scroll ? u.chosen ?? 0 : itemSpell(u.item);
  const out: Used = { spell, cast: false, spent: false, items: u.items };
  if (!spell) return out;
  if (!scroll || readsScroll(u, u.record)) {
    out.cast = true;
    out.spent = u.cast(spell);
  }
  if (u.inFight && u.fightSpell(spell)) {
    u.endTurn();
    out.spent = true;
  }
  if (out.spent) out.items = spend(u.types, u.items, u.item, spell);
  return out;
}

export interface Choosing {
  env: Pick<CombatEnv, 'pick'>;
  types: Uint8Array;
  items: readonly Uint8Array[];
  /** combat block +2 */
  may: boolean;
  /** how many stand on the other side */
  others: number;
  /** area word 0x4BE5 */
  noMagic: boolean;
  /** 0x161BA */
  fits(spell: number, urgency: number): boolean;
}

/** 0x162BA: the readied item a computer-run combatant uses this turn */
export function chooseItem(c: Choosing): Uint8Array | null {
  const tries = dice(c.env, 1, 7);
  if (!c.may || !c.others || c.noMagic) return null;
  for (let round = 1, urgency = 7; round <= tries; round++, urgency--) {
    for (const item of c.items) {
      if (isScroll(c.types, item) || item[0x41] >= 0x80 || !item[0x35] || !item[0x40]) continue;
      if (c.fits(item[0x40] > 0x38 ? item[0x40] - 0x17 : item[0x40], urgency)) return item;
    }
  }
  return null;
}
