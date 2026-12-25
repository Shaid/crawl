/**
 * Gateway to the Savage Frontier (Amiga): a companion joining (script command
 * 0x36: 0x2E27C with 0x3372E, 0x334E6 and 0x34076), a member leaving (command
 * 0x3E: 0x2E60A with 0x2B2FA) and engine routine 0x80F (0x36260). Checked
 * against the game's code on made-up parties (oracle/companion.py).
 */
import { monsterEffects, monsterItems, monsterRecord } from './monsters.ts';

export interface Companion {
  record: Uint8Array;
  items: Uint8Array[];
  effects: Uint8Array[];
  /** the monster's picture in Cpic, for a member that joined */
  picture?: number;
}

/** the party size word 0x7F3E above which nobody more is taken on */
export const MOST = 7;
const SLOT = 0x147, NUMBER = 0x127, MORALE = 0xf7;

/** what is stored of a monster: the .cha record, items and effects */
export interface Stored { cha: Uint8Array; itm?: Uint8Array; spc?: Uint8Array }

/** the lowest icon slot 0..8 none of the others uses */
function freeSlot(members: readonly Companion[]): number {
  const used = new Set(members.map((c) => c.record[SLOT]));
  let slot = 0;
  while (slot < 8 && used.has(slot)) slot++;
  return slot;
}

/**
 * Script command 0x36, `id` and `morale` its operands. Returns the current
 * member after it. With a full party nobody joins, but the game still writes
 * the new companion's morale byte into the current member: so do we.
 * `levels` is 0x45186 and `recalc` 0x29300, run as the game runs them.
 */
export function join(
  members: Companion[], current: number, id: number, morale: number, stored: Stored | undefined,
  levels: (c: Companion) => void, recalc: (c: Companion) => void,
): number {
  if (members.length <= MOST && stored) {
    const c: Companion = { record: monsterRecord(stored.cha), items: monsterItems(stored.itm), effects: monsterEffects(stored.spc), picture: id };
    c.record[NUMBER] = id;
    c.record[SLOT] = freeSlot(members);
    if (c.record[MORALE] > 0x7f) levels(c);
    members.push(c);
    current = members.length - 1;
  }
  const c = members[current];
  c.record[MORALE] = (morale >> 1) | 0x80;
  recalc(c);
  return current;
}

/** script command 0x3E: the current member goes, with all it carries */
export function leave(members: Companion[], current: number): number {
  members.splice(current, 1);
  return Math.max(0, current - 1);
}

/**
 * Engine routine 0x80F: the current member's small coins become the next kind
 * up, four steps (`data` is the program's data hunk; the rates at A4-0x5DDA).
 */
export function changeUp(r: Uint8Array, data: Uint8Array): void {
  const word = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
  const set = (at: number, v: number) => { r[at] = v >>> 8; r[at + 1] = v; };
  for (let k = 0; k <= 3; k++) {
    const rate = word(data, 0x7ffe - 0x5dda + 2 * k);
    while (rate && word(r, 0xfc + 2 * k) >= rate) {
      set(0xfc + 2 * k, word(r, 0xfc + 2 * k) - rate);
      set(0x18c, word(r, 0x18c) - rate);
      set(0xfe + 2 * k, word(r, 0xfe + 2 * k) + 1);
      set(0x18c, word(r, 0x18c) + 1);
    }
  }
}
