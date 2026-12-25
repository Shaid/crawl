/**
 * First-person pictures taken from the program's own drawer on the offline
 * harness. Two things are changed in the harness's copy of the dungeon first:
 * creature groups are unlinked from the object lists, since they move, and
 * every map's difficulty is set to 0, with which the program draws at full
 * light (a party with no torch sees the other maps almost black).
 */
import { BANK_SECTORS, bankLba, END_OF_LIST, parseQuest, RECORD_SIZES, type Quest, type Thing, liveQuest } from './dungeon.ts';
import type { Disc } from './disc.ts';
import { Machine } from './machine.ts';
import { BLOCK_SECTORS, blockLba } from './oracle.ts';

const ADD_TIMELINE_EVENT = 0x5d58;

/**
 * While a map is the party's, a group record's cell byte names its active group
 * record (bank and address: immediates of the fixed bank).
 */
function restoreActive(machine: Machine, block: Uint8Array, quest: Quest): void {
  const bank = machine.cpu.pages[0x68 + block[0x14ea]!]!;
  const address = (block[0x14e0]! | (block[0x14e6]! << 8)) - 0x8000;
  for (const sq of quest.maps[machine.pose.map]!.squares) {
    for (const t of sq.things) {
      if (t.type !== 4) continue;
      const at = address + 16 * (t.words[1]! >> 8);
      t.words[1] = (t.words[1]! & 0xff) | (bank[at + 3]! << 8);
      t.words[6] = (t.words[6]! & ~0x300) | ((bank[at + 2]! & 3) << 8);
    }
  }
}

const ref = (t: Thing): number => (t.cell << 14) | (t.type << 10) | t.index;

/** A copy of the dungeon block with no creature group in any chain and no map difficulty. */
export function forViews(block: Uint8Array, quest: Quest, keepGroups = false): Uint8Array {
  const out = block.slice();
  const bankA = 12 * 0x2000;
  const at = (address: number, bank = bankA) => bank + address - 0x6000;
  const put = (offset: number, v: number) => {
    out[offset] = v & 0xff;
    out[offset + 1] = v >> 8;
  };
  // Offset of the `next` word of a thing's record.
  const nextOf = (t: Thing): number => {
    const table = quest.layout.thingData[t.type]!;
    const bank = quest.layout.thingBanks[t.type]!;
    return at(table + t.index * RECORD_SIZES[t.type]!, bank * 0x2000);
  };
  // The ninth per-map array, directly before the thing counts.
  out.fill(0, at(quest.layout.counts - quest.maps.length), at(quest.layout.counts));
  let square = 0;
  for (const map of quest.maps) {
    for (const sq of map.squares) {
      if (keepGroups) break;
      let link = at(quest.layout.objectList + 2 * square++);
      let want = out[link]! | (out[link + 1]! << 8);
      for (const t of sq.things) {
        if (ref(t) !== want) continue;
        if (t.type === 4) put(link, t.next);
        else link = nextOf(t);
        want = t.next;
        if (want === END_OF_LIST) break;
      }
    }
  }
  return out;
}

export function openMachine(disc: Disc, q: number, keepGroups = false): { machine: Machine; quest: Quest } {
  const quest = parseQuest(disc.read(bankLba(q), BANK_SECTORS));
  const machine = new Machine(forViews(disc.read(blockLba(q), BLOCK_SECTORS), quest, keepGroups));
  // With creatures in place, nothing may be queued: they would walk and attack.
  if (keepGroups) machine.cpu.hooks.set(ADD_TIMELINE_EVENT, () => {});
  machine.boot();
  return { machine, quest };
}

/**
 * What the renderer needs for one dungeon, as a new game leaves it: the program
 * block with its two data banks taken from memory, the dungeon read from those,
 * and the sixteen colours of the window. With `groups`, the creature groups are
 * left in the object lists; those of the party's map get their places and facing
 * back from the active group records.
 */
export function newGameDungeon(disc: Disc, q: number, groups = false): { block: Uint8Array; quest: Quest; colours: number[][] } {
  const { machine } = openMachine(disc, q, groups);
  const block = new Uint8Array(disc.read(blockLba(q), BLOCK_SECTORS));
  const fromDisc = block.slice(12 * 0x2000, 14 * 0x2000);
  machine.dataBanks().forEach((bank, i) => block.set(bank, (12 + i) * 0x2000));
  const quest = liveQuest(fromDisc, block.subarray(12 * 0x2000, 14 * 0x2000));
  if (groups) restoreActive(machine, block, quest);
  const rgba = machine.rgba(Uint16Array.from({ length: 16 }, (_, i) => i));
  return { block, quest, colours: Array.from({ length: 16 }, (_, i) => Array.from(rgba.subarray(i * 4, i * 4 + 3))) };
}
