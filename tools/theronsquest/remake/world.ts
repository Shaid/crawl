/** The seven dungeons as `npm run theronsquest:data` writes them for the remake. Browser safe. */
import type { Quest, QuestMap, Start } from '../pcecd/dungeon.ts';

export const DUNGEONS = 7;

export interface DungeonJson {
  start: Start;
  colours: number[][];
  maps: QuestMap[];
  /** The dungeon's program block, base64: the view renderer reads pieces and operands from it as data. */
  block: string;
}

export interface Dungeon {
  start: Start;
  colours: number[][];
  maps: Quest['maps'];
  block: Uint8Array;
}

export interface World {
  dungeons: Dungeon[];
}

export function parseDungeon(j: DungeonJson): Dungeon {
  const raw = atob(j.block);
  const block = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) block[i] = raw.charCodeAt(i);
  return { start: j.start, colours: j.colours, maps: j.maps, block };
}

/**
 * The four places the program lets a held thing down, as click boxes: a fixed
 * table the click handler reads at $79B4 with the block's bank 3 mapped there.
 */
export function dropZones(block: Uint8Array): [number, number, number, number][] {
  const at = 3 * 0x2000 + 0x19b4;
  return [0, 1, 2, 3].map((i) => [block[at + 4 * i]!, block[at + 4 * i + 1]!, block[at + 4 * i + 2]!, block[at + 4 * i + 3]!]);
}
