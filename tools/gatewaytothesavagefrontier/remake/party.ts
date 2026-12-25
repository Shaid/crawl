/**
 * Characters from the user's own save files. A `.guy` file and each member of a
 * `savgam?.dat` are one record of 0x1B2 bytes, then its items (0x42 bytes each,
 * link at +0x2A, list present when record +0x152 is not 0), then its effects
 * (10 bytes each, link at +6, list present when record +0xF2 is not 0).
 * From the game's read routine (image 0x330CE) and writer (0x32B50); the
 * shipped files parse to their exact length.
 */
import { oldClassActive, RECORD_SIZE } from '../script-mem.ts';
import type { Walker } from '../rules.ts';
import type { FileSet } from '../../remake/engine.ts';

export const ITEM_SIZE = 0x42;
export const EFFECT_SIZE = 10;

export interface Character {
  record: Uint8Array;
  items: Uint8Array[];
  effects: Uint8Array[];
  /** a companion's picture in Cpic */
  picture?: number;
}

const long = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const s8 = (v: number) => (v << 24) >> 24;

export function readCharacter(data: Uint8Array, at: number): { character: Character; end: number } {
  let o = at;
  const take = (n: number) => {
    if (o + n > data.length) throw new Error('character data ends early');
    o += n;
    return data.slice(o - n, o);
  };
  const record = take(RECORD_SIZE);
  const list = (present: number, size: number, link: number) => {
    const out: Uint8Array[] = [];
    if (!present) return out;
    for (;;) {
      const item = take(size);
      out.push(item);
      if (!long(item, link)) return out;
    }
  };
  const items = list(long(record, 0x152), ITEM_SIZE, 0x2a);
  const effects = list(long(record, 0xf2), EFFECT_SIZE, 6);
  return { character: { record, items, effects }, end: o };
}

/** bytes before the member count of a saved game: area letter, the four script blocks and the pose */
const SAVE_PARTY = 1 + 0x800 + 0x800 + 0x400 + 0x1e00 + 8 + 1 + 1 + 12;

export interface SavedParty {
  members: Character[];
  /** the saved game's difficulty word (script 0x4CF4) */
  difficulty?: number;
}

export function readSavedGame(data: Uint8Array): SavedParty {
  if (data.length < SAVE_PARTY + 2) throw new Error('not a saved game: too short');
  const count = (data[SAVE_PARTY] << 8) | data[SAVE_PARTY + 1];
  if (count < 1 || count > 8) throw new Error(`not a saved game: ${count} members`);
  let at = SAVE_PARTY + 2;
  const members: Character[] = [];
  for (let i = 0; i < count; i++) {
    const { character, end } = readCharacter(data, at);
    members.push(character);
    at = end;
  }
  const word = 1 + (0x4cf4 - 0x4b00) * 2;
  return { members, difficulty: (data[word] << 8) | data[word + 1] };
}

export const nameOf = (record: Uint8Array) => {
  let s = '';
  for (let i = 0; i < 16 && record[i]; i++) s += String.fromCharCode(record[i]);
  return s;
};

/** what the door attempts read of a character (rules.ts) */
export function walkerOf(record: Uint8Array): Walker {
  return {
    strength: record[0x11],
    exceptional: record[0x1c],
    memorised: record.subarray(0x1e, 0x1e + 54),
    pick: record[0xeb],
    thief: s8(record[0x110]) > 0 || (s8(record[0x118]) > 0 && oldClassActive(record) !== 0),
    ready: record[0x19a] === 0,
  };
}

/** A party of no one's: for a data directory without a save. The values are made up. */
export function standInParty(): Character[] {
  return [1, 2, 3, 4].map((n) => {
    const record = new Uint8Array(RECORD_SIZE);
    [...`STAND-IN ${n}`].forEach((c, i) => { record[i] = c.charCodeAt(0); });
    record[0x11] = 16;
    record[0x78] = record[0x1a9] = 10;
    // up, on their feet
    record[0x19b] = 1;
    return { record, items: [], effects: [] };
  });
}

/** The party of a new game: the first saved game found, else the saved characters, else the stand-in. */
export function findParty(files: FileSet): SavedParty & { source: string } {
  for (const letter of 'ABCDEFGHIJ') {
    const name = `Save/savgam${letter}.dat`;
    const data = files.has(name) ? files.read(name) : undefined;
    if (data) return { ...readSavedGame(data), source: `saved game ${letter}` };
  }
  // the FileSet contract has no listing; the shell's sets do
  const names = (files as { names?: () => string[] }).names?.() ?? [];
  const members = names.filter((n) => /^Save\/.*\.guy$/i.test(n)).sort().slice(0, 6)
    .map((n) => readCharacter(files.read(n)!, 0).character);
  if (members.length) return { members, source: 'saved characters' };
  return { members: standInParty(), source: 'stand-in party (no save files found)' };
}
