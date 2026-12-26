/**
 * Treasures of the Savage Frontier: a monster out of MonCha / MonItm / MonSpc.
 * The stored layouts, the record converter (0x2EF28) and the effect copy are
 * Gateway's; the item converter (0x2F52A) carries no name over, and the loading
 * command 0x0B (0x27FA6) adds two steps of its own. Checked against the game's
 * routines (oracle/monsters.py).
 */
import { monsterEffect, monsterItem as named, monsterRecord, scale, STORED_EFFECT, STORED_ITEM, STORED_RECORD } from '../gatewaytothesavagefrontier/monsters.ts';

export { monsterEffect, monsterRecord, STORED_RECORD };

export function monsterItem(stored: Uint8Array): Uint8Array {
  return named(stored).fill(0, 0, 0x29);
}

export interface Monster {
  record: Uint8Array;
  items: Uint8Array[];
  effects: Uint8Array[];
  picture: number;
}

export interface MonsterFiles {
  cha(id: number): Uint8Array | undefined;
  itm(id: number): Uint8Array | undefined;
  spc(id: number): Uint8Array | undefined;
}

export interface Loaded {
  list: Monster[];
  /** the pictures loaded; a monster's +0x147 is its picture's place, counted from 9 */
  pictures: number[];
}

/** the other side holds at most this many */
export const MOST_MONSTERS = 63;

const split = (b: Uint8Array | undefined, size: number) => (b ? Array.from({ length: Math.floor(b.length / size) }, (_, i) => b.subarray(i * size, (i + 1) * size)) : []);
const copy = (m: Monster): Monster => ({ ...m, record: m.record.slice(), items: m.items.map((i) => i.slice()), effects: m.effects.map((e) => e.slice()) });

/**
 * Command 0x0B: `count` monsters of kind `id` onto the other side. `state` is
 * script word 0x44: not 0, the monsters come in already out of action.
 */
export function addMonsters(loaded: Loaded, files: MonsterFiles, id: number, count: number, picture: number, difficulty: number, state: number): void {
  const stored = files.cha(id);
  if (!stored || loaded.list.length >= MOST_MONSTERS) return;
  let place = loaded.pictures.indexOf(picture);
  if (place < 0) {
    // no room for another picture: the command does nothing
    if (loaded.pictures.length + 9 > 12) return;
    place = loaded.pictures.push(picture) - 1;
  }
  const record = monsterRecord(stored);
  scale(record, difficulty);
  if ((record[0xde] & 0x7f) > 4) record[0xde] = (record[0xde] & 0x80) + 4;
  const base: Monster = {
    record, picture,
    items: split(files.itm(id), STORED_ITEM).map(monsterItem),
    effects: split(files.spc(id), STORED_EFFECT).map(monsterEffect),
  };
  record[0x147] = place + 9;
  if (state) {
    record[0x19a] = state > 9 ? 0x13 : state + 10;
    record[0x19b] = 0;
  }
  // every copy after the first gets its items and effects in reverse order
  for (let i = 0; i < Math.max(1, count) && loaded.list.length < MOST_MONSTERS; i++) {
    const c = copy(base);
    if (i) { c.items.reverse(); c.effects.reverse(); }
    loaded.list.push(c);
  }
}
