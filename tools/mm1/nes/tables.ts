/**
 * Data tables of the NES Might & Magic I (PRG-ROM): monsters, items, area records, mazes, class / race
 * lists and spell-menu labels. Spec: docs/mm1/nes/data-structure.md sections 4.3-4.6 and 5.
 * All readers take a parsed ROM; no bytes of the ROM are stored in this repository.
 */
import { type NesRom, PRG_BANK, makeBankReader } from './rom.ts';
import { decodeNesString } from './text.ts';

const bank = (rom: NesRom, n: number): Uint8Array => rom.prg.subarray(n * PRG_BANK, (n + 1) * PRG_BANK);

// ---------------------------------------------------------------------------------------------
// Monsters (bank 12). Name pointer table at $80D5 (196 entries), 17-byte stat records at $8A66.
// The game's loaders: $8066 copies name `$03B3` to $03B4 (16 bytes), $809C copies stat record `$03B3`
// (17 bytes, stride 16 + 1) to $03C4..$03D4; byte 16 lands in $03D4 = the picture id.
// ---------------------------------------------------------------------------------------------
export const MONSTER_BANK = 12;
export const MONSTER_NAME_TABLE = 0x80d5;
export const MONSTER_STATS = 0x8a66;
export const MONSTER_COUNT = 196; // ids 0..194 are monsters; record 195 is an all-zero sentinel
export const MONSTER_RECORD = 17;

export interface NesMonster {
  id: number;
  name: string;
  /** Group size dice (d(count) copies, like DOS +0x0F). */
  count: number;
  fleeThreshold: number;
  hp: number;
  ac: number;
  maxDamage: number;
  numberOfAttacks: number;
  speed: number;
  experience: number;
  loot: number;
  resistUndead: number;
  resistances: number;
  bonusOnTouch: number;
  specialAbility: number;
  specialThreshold: number;
  counterFlags: number;
  /** Picture id: index into the monster picture module (pictures.ts MONSTER_TABLE). */
  picture: number;
}

export function readMonsters(rom: NesRom): NesMonster[] {
  const rd = makeBankReader(rom, MONSTER_BANK, 13);
  const out: NesMonster[] = [];
  for (let i = 0; i < MONSTER_COUNT; i++) {
    const p = rd(MONSTER_NAME_TABLE + 2 * i) | (rd(MONSTER_NAME_TABLE + 2 * i + 1) << 8);
    const nameBytes: number[] = [];
    for (let k = 0; k < 20; k++) nameBytes.push(rd(p + k));
    const r: number[] = [];
    for (let k = 0; k < MONSTER_RECORD; k++) r.push(rd(MONSTER_STATS + MONSTER_RECORD * i + k));
    out.push({
      id: i,
      name: decodeNesString(nameBytes, 16),
      count: r[0], fleeThreshold: r[1], hp: r[2], ac: r[3], maxDamage: r[4], numberOfAttacks: r[5], speed: r[6],
      experience: r[7] | (r[8] << 8),
      loot: r[9], resistUndead: r[10], resistances: r[11], bonusOnTouch: r[12], specialAbility: r[13],
      specialThreshold: r[14], counterFlags: r[15], picture: r[16],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Items (bank 14). Name pointers at $8BD9 (256 entries), 11-byte records at $80E4. The loader at $8049
// takes the 1-based item id in $02A6; it fills $02BA (16 name bytes) and $02A8.. (11 record bytes).
// ---------------------------------------------------------------------------------------------
export const ITEM_BANK = 14;
export const ITEM_NAME_TABLE = 0x8bd9;
export const ITEM_STATS = 0x80e4;
export const ITEM_COUNT = 255; // ids 1..255 (record index = id - 1); the 256th name pointer is a blank filler

export interface NesItem {
  /** 1-based game item id. */
  id: number;
  name: string;
  disablements: number;
  constBonusId: number;
  constBonusValue: number;
  tempBonusId: number;
  tempBonusValue: number;
  maxCharges: number;
  /** Little-endian on the NES (the DOS table stores it big-endian). */
  cost: number;
  damage: number;
  acDamage: number;
  /** The 11th byte: charges the item starts with (equals maxCharges in every record). */
  charges: number;
}

export function readItems(rom: NesRom): NesItem[] {
  const rd = makeBankReader(rom, ITEM_BANK, 15);
  const out: NesItem[] = [];
  for (let i = 0; i < ITEM_COUNT; i++) {
    const p = rd(ITEM_NAME_TABLE + 2 * i) | (rd(ITEM_NAME_TABLE + 2 * i + 1) << 8);
    const nameBytes: number[] = [];
    for (let k = 0; k < 20; k++) nameBytes.push(rd(p + k));
    const r: number[] = [];
    for (let k = 0; k < 11; k++) r.push(rd(ITEM_STATS + 11 * i + k));
    out.push({
      id: i + 1, name: decodeNesString(nameBytes, 16),
      disablements: r[0], constBonusId: r[1], constBonusValue: r[2], tempBonusId: r[3], tempBonusValue: r[4],
      maxCharges: r[5], cost: r[6] | (r[7] << 8), damage: r[8], acDamage: r[9], charges: r[10],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Areas (bank 28): 55 records of 0x4E bytes, pointer table at $8E00. See the spec for the field map.
// ---------------------------------------------------------------------------------------------
export const AREA_COUNT = 55;
export interface NesAreaRecord {
  index: number;
  name: string;
  raw: number[];
  /** Fields that equal DOS getod() bytes (55 of 55 areas): [NES record offset] -> DOS data-segment offset. */
  getod: Record<number, number>;
  viewBackground: number;
  chrBanks: number[];
  palettes: number[][];
  /** PRG bank + 512-byte slot of the maze (record +0x4A / +0x4B). */
  mazeBank: number;
  mazeSlot: number;
  /** Event code bank (0..10) + slot (0..4) (record +0x4C / +0x4D). */
  eventBank: number;
  eventSlot: number;
}

/** NES record offset -> DOS overlay data-segment offset (getod), identical values in all 55 areas (see spec 5). */
export const AREA_GETOD_MAP: Record<number, number> = {
  0x0f: 0x14, 0x10: 0x15, 0x11: 0x16, 0x12: 0x17, 0x13: 0x18, 0x14: 0x19, 0x15: 0x1a, 0x16: 0x1b, 0x17: 0x1c,
  0x18: 0x2c, 0x19: 0x2d, 0x1a: 0x30, 0x1b: 0x31, 0x1c: 0x1e, 0x1d: 0x1f, 0x1e: 0x20, 0x1f: 0x1d, 0x20: 0x21,
  0x21: 0x2f, 0x22: 0x22, 0x25: 0x25, 0x26: 0x2a, 0x27: 0x2b,
};

export function readAreaRecords(rom: NesRom): NesAreaRecord[] {
  const rd = makeBankReader(rom, 28, 29);
  const out: NesAreaRecord[] = [];
  for (let i = 0; i < AREA_COUNT; i++) {
    const p = rd(0x8e00 + 2 * i) | (rd(0x8e01 + 2 * i) << 8);
    const raw: number[] = [];
    for (let k = 0; k < 0x4e; k++) raw.push(rd(p + k));
    const getod: Record<number, number> = {};
    for (const [n, d] of Object.entries(AREA_GETOD_MAP)) getod[d] = raw[Number(n)];
    out.push({
      index: i,
      name: decodeNesString(raw.slice(0, 14), 14),
      raw,
      getod,
      viewBackground: raw[0x28],
      chrBanks: raw.slice(0x29, 0x2d),
      palettes: [0, 1, 2, 3].map((a) => raw.slice(0x2e + 4 * a, 0x32 + 4 * a)),
      mazeBank: raw[0x4a], mazeSlot: raw[0x4b], eventBank: raw[0x4c], eventSlot: raw[0x4d],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Mazes: 55 x 512 bytes (visual page + collision page), the DOS MAZEDATA layout, in PRG banks 25..28.
// ---------------------------------------------------------------------------------------------
export const MAZE_BANK = 25;

/** The maze of an area record (visual page 256 B + collision page 256 B). */
export function readMaze(rom: NesRom, area: NesAreaRecord): Uint8Array {
  const o = area.mazeBank * PRG_BANK + area.mazeSlot * 512;
  return rom.prg.subarray(o, o + 512);
}

/**
 * NES area index -> DOS MAZEDATA screen index. Identity for 0..34 (DOS and NES maps differ in a few cells only);
 * areas 35..54 are stored in a different order. Derived by exact comparison of the maze pages (every one of the
 * 20 reordered NES mazes equals a DOS maze with at most 2 differing bytes).
 */
export const NES_AREA_TO_DOS: readonly number[] = [
  ...Array.from({ length: 35 }, (_, i) => i),
  43, 49, 35, 36, 44, 45, 46, 47, 41, 42, 37, 38, 39, 40, 50, 51, 52, 53, 54, 48,
];

// ---------------------------------------------------------------------------------------------
// Class / race / alignment / sex names (bank 19, runs of `FE <letters> FF`).
// ---------------------------------------------------------------------------------------------
/** Collect the `FE name FF` runs that start at `start` in a bank (used for the small picker lists). */
export function readNameRun(rom: NesRom, bankNo: number, start: number, count: number): string[] {
  const b = bank(rom, bankNo);
  const out: string[] = [];
  let p = start;
  while (out.length < count && p < b.length) {
    if (b[p] === 0xfe) p++;
    const s: number[] = [];
    while (b[p] !== 0xff) s.push(b[p++]);
    p++;
    out.push(decodeNesString(s, 32).trim());
  }
  return out;
}

export const CLASS_NAMES_AT = { bank: 19, offset: 0x19b0, count: 6 };
export const RACE_NAMES_AT = { bank: 19, offset: 0x177b, count: 5 };

// ---------------------------------------------------------------------------------------------
// Spell menu labels (bank 20): two pointer tables of 7 pages (spell levels 1..7), each page a list of
// lines `FE cell [FE FE cell] FF`, a page ends with an extra FF. Cells are short UI abbreviations.
// ---------------------------------------------------------------------------------------------
export const SPELL_PAGE_TABLES = { sorcerer: 0x12cf, cleric: 0x1432 };

export function readSpellPages(rom: NesRom, which: keyof typeof SPELL_PAGE_TABLES): string[][] {
  const b = bank(rom, 20);
  const t = SPELL_PAGE_TABLES[which];
  const pages: string[][] = [];
  for (let l = 0; l < 7; l++) {
    let p = (b[t + 2 * l] | (b[t + 2 * l + 1] << 8)) & 0x1fff;
    const cells: string[] = [];
    // lines end with FF; the page ends at an empty line (FF FF)
    while (p < b.length && b[p] !== 0xff) {
      let line = '';
      while (p < b.length && b[p] !== 0xff) line += decodeNesString([b[p++]]);
      p++;
      for (const c of line.split(' ')) if (c) cells.push(c);
    }
    pages.push(cells);
  }
  return pages;
}
