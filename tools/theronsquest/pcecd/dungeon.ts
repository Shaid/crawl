/**
 * Theron's Quest (PC Engine CD) dungeon reader.
 *
 * Each of the seven dungeons is stored as the game's in-memory form: two 8 KiB
 * banks, both seen by the CPU at $6000-$7FFF, little-endian. The addresses
 * differ per dungeon (they are compiled into each dungeon's copy of the
 * program), so everything here is located from the data's own structure.
 * Spec and evidence: docs/theronsquest/pcecd/data-structure.md.
 */

export const QUEST_COUNT = 7;
/** Sector (in data track 2) of dungeon `q`'s bank A; bank B follows it. */
export const bankLba = (q: number): number => 83 + 128 * q;
export const BANK_SECTORS = 8;
const BANK = 0x2000;
const BASE = 0x6000;

/** Bytes per record of the 16 thing types (also stored as a table in bank A). */
export const RECORD_SIZES = [4, 6, 4, 8, 16, 4, 4, 4, 4, 8, 4, 0, 0, 0, 8, 4] as const;

export const THING_NAMES = [
  'door', 'teleporter', 'text', 'sensor', 'group', 'weapon', 'armour', 'scroll',
  'potion', 'chest', 'junk', 'unused11', 'unused12', 'unused13', 'projectile', 'explosion',
] as const;

export const SQUARE_NAMES = ['wall', 'floor', 'pit', 'stairs', 'door', 'teleporter', 'trickwall', 'empty'] as const;

export const END_OF_LIST = 0xfffe;
export const FREE_RECORD = 0xffff;

export interface Thing {
  /** 0..15, see THING_NAMES. */
  type: number;
  index: number;
  /** Position bits of the reference that pointed here. */
  cell: number;
  /** Word 0 of the record: the next reference in this chain. */
  next: number;
  /** The record after its `next` word, as little-endian words. */
  words: number[];
}

export interface QuestMap {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  level: number;
  /** Random floor / wall ornament counts and the map difficulty, as in Dungeon Master 1. */
  floorRandomCount: number;
  wallRandomCount: number;
  difficulty: number;
  /** Creature type numbers that live on this map. */
  creatureTypes: number[];
  /** Two per-map values for each of the two door types a door record selects. */
  doorTypes: [number, number];
  doorOrnamentSet: [number, number];
  /** Raw square bytes, `columns[x][y]`: type<<5 | hasObject<<4 | attributes. */
  columns: number[][];
  /** Object chains of the squares that have one. */
  squares: { x: number; y: number; things: Thing[] }[];
}

export interface Quest {
  counts: number[];
  maps: QuestMap[];
  /** CPU addresses found, for documentation and tests. */
  layout: {
    counts: number;
    columnTable: number;
    mapPointers: number;
    objectList: number;
    thingData: number[];
    /** Block bank of each thing array. */
    thingBanks: number[];
  };
  /** Closure of the object lists. */
  closure: {
    listed: number;
    reached: number;
    unreachedFree: number;
    unreachedOther: number;
    duplicates: number;
    badRefs: number;
  };
}

const word = (b: Uint8Array, address: number): number => b[address - BASE]! | (b[address - BASE + 1]! << 8);

function indexOf(hay: Uint8Array, needle: ArrayLike<number>, from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

interface Header {
  counts: number;
  n: number;
  mapCount: number;
  columnStarts: number[];
  columnTable: number;
  columns: number;
  recordTable: number;
}

/** The thing-count block: ends with 60 projectiles and 50 explosions in every dungeon. */
function findHeader(a: Uint8Array): Header {
  const recordTable = indexOf(a, RECORD_SIZES);
  if (recordTable < 0) throw new Error('record size table not found');
  const rs = recordTable + BASE;
  const found: Header[] = [];
  for (let i = indexOf(a, [60, 0, 50, 0]); i >= 0; i = indexOf(a, [60, 0, 50, 0], i + 1)) {
    const counts = i - 28 + BASE;
    if (counts < BASE) continue;
    for (let mapCount = 1; mapCount <= 16; mapCount++) {
      const starts = Array.from({ length: mapCount }, (_, m) => word(a, counts + 32 + 4 * mapCount + 2 * m));
      const table = counts + 32 + 6 * mapCount;
      if (starts[0] !== 0 || starts.some((s, m) => m > 0 && (s <= starts[m - 1]! || s & 1))) continue;
      if (table >= rs || (rs - table) & 1 || word(a, table) !== 0) continue;
      const columns = (rs - table) / 2;
      if (columns <= starts[mapCount - 1]! / 2) continue;
      let monotonic = true;
      for (let c = 1; c < columns; c++) if (word(a, table + 2 * c) < word(a, table + 2 * c - 2)) monotonic = false;
      if (!monotonic) continue;
      found.push({ counts, n: 16, mapCount, columnStarts: starts.map((s) => s / 2), columnTable: table, columns, recordTable: rs });
    }
  }
  if (found.length !== 1) throw new Error(`expected one header, found ${found.length}`);
  return found[0]!;
}

/** `mapCount` pointers to each map's column-pointer array, which follows them. */
function findMapPointers(a: Uint8Array, h: Header): number {
  const found: number[] = [];
  for (let at = BASE; at < BASE + BANK - 2 * (h.mapCount + h.columns); at++) {
    // The map data follows the column pointers directly.
    let ok = word(a, at) === at + 2 * h.mapCount && word(a, at + 2 * h.mapCount) === at + 2 * (h.mapCount + h.columns);
    for (let m = 1; ok && m < h.mapCount; m++) {
      ok = word(a, at + 2 * m) === at + 2 * h.mapCount + 2 * h.columnStarts[m]!;
    }
    if (ok) found.push(at);
  }
  if (found.length !== 1) throw new Error(`expected one map pointer array, found ${found.length}`);
  return found[0]!;
}

/** As the program's memory holds a dungeon now, for a dungeon located in `banks`. */
export function liveQuest(banks: Uint8Array, now: Uint8Array): Quest {
  return parseQuest(banks, now);
}

/**
 * The dungeon in the two data banks. Its parts are located in `banks`; the
 * squares, the object list and the records are read from `now`.
 */
export function parseQuest(banks: Uint8Array, now: Uint8Array = banks): Quest {
  const liveA = now.subarray(0, BANK);
  const liveB = now.subarray(BANK, 2 * BANK);
  const a = banks.subarray(0, BANK);
  const h = findHeader(a);
  const counts = Array.from({ length: 16 }, (_, t) => word(a, h.counts + 2 * t));
  const mapPointers = findMapPointers(a, h);
  const columnPointers = Array.from({ length: h.columns }, (_, c) => word(a, mapPointers + 2 * h.mapCount + 2 * c));
  const widths = h.columnStarts.map((s, m) => (h.columnStarts[m + 1] ?? h.columns) - s);

  // Per-map byte arrays: widths, heights, offset X, offset Y, level.
  const at = indexOf(a, widths);
  if (at < 0) throw new Error('map dimension arrays not found');
  const per = (k: number): number[] => Array.from(a.subarray(at + k * h.mapCount, at + (k + 1) * h.mapCount));
  const heights = per(1);
  const offsetX = per(2);
  const offsetY = per(3);
  const levels = per(4);
  const floorRandom = per(5);
  const wallRandom = per(6);
  const creatureCounts = per(7);
  const difficulty = per(8);
  if (at + BASE + 9 * h.mapCount !== h.counts) throw new Error('the thing counts do not follow the nine per-map arrays');

  // Pointers to each map's creature type list; the lists follow the pointers.
  const listPointers: number[] = [];
  for (let p = mapPointers - 2; p >= BASE; p--) {
    let next = p + 2 * h.mapCount;
    let ok = true;
    for (let m = 0; ok && m < h.mapCount; m++) {
      ok = word(a, p + 2 * m) === next;
      next += creatureCounts[m]!;
    }
    if (ok && next === mapPointers) listPointers.push(p);
  }
  if (listPointers.length !== 1) throw new Error(`expected one creature list pointer array, found ${listPointers.length}`);
  const pair = (address: number, m: number): [number, number] => [a[address - BASE + 2 * m]!, a[address - BASE + 2 * m + 1]!];

  // Column pointers give the heights a second time.
  for (let m = 0; m < h.mapCount; m++) {
    const end = h.columnStarts[m]! + widths[m]!;
    for (let c = h.columnStarts[m]!; c + 1 < h.columns && c < end; c++) {
      if (columnPointers[c + 1]! - columnPointers[c]! !== heights[m]) {
        throw new Error(`map ${m}: column pointers disagree with height ${heights[m]}`);
      }
    }
  }

  const maps: QuestMap[] = widths.map((width, m) => ({
    width,
    height: heights[m]!,
    offsetX: offsetX[m]!,
    offsetY: offsetY[m]!,
    level: levels[m]!,
    floorRandomCount: floorRandom[m]!,
    wallRandomCount: wallRandom[m]!,
    difficulty: difficulty[m]!,
    creatureTypes: Array.from({ length: creatureCounts[m]! }, (_, i) => a[word(a, listPointers[0]! + 2 * m) - BASE + i]!),
    doorOrnamentSet: pair(h.counts + 32, m),
    doorTypes: pair(h.counts + 32 + 2 * h.mapCount, m),
    columns: Array.from({ length: width }, (_, x) => {
      const p = columnPointers[h.columnStarts[m]! + x]! - BASE;
      return Array.from(liveA.subarray(p, p + heights[m]!));
    }),
    squares: [],
  }));

  // Column table = number of object squares before each column.
  const occupied: { m: number; x: number; y: number; type: number }[] = [];
  let column = 0;
  maps.forEach((map, m) => {
    map.columns.forEach((cells, x) => {
      if (word(liveA, h.columnTable + 2 * column++) !== occupied.length) {
        throw new Error(`column table disagrees at map ${m} column ${x}`);
      }
      cells.forEach((v, y) => {
        if (v & 0x10) occupied.push({ m, x, y, type: v >> 5 });
      });
    });
  });

  function discSquares(): { type: number }[] {
    const out: { type: number }[] = [];
    maps.forEach((map, m) => {
      for (let x = 0; x < map.width; x++) {
        const p = columnPointers[h.columnStarts[m]! + x]! - BASE;
        for (const v of a.subarray(p, p + map.height)) if (v & 0x10) out.push({ type: v >> 5 });
      }
    });
    return out;
  }

  // 16 thing-array pointers, low bytes then high bytes, after the record sizes.
  const lo = h.recordTable + 16 - BASE;
  const thingData = Array.from({ length: 16 }, (_, t) => a[lo + t]! | (a[lo + 16 + t]! << 8));
  // A third table of 16 bytes gives each array's bank: 12 is bank A, 13 is bank B.
  const bankNumbers = Array.from({ length: 16 }, (_, t) => a[lo + 32 + t]!);
  if (bankNumbers.some((n, t) => counts[t]! > 0 && n !== 12 && n !== 13)) throw new Error(`thing banks ${bankNumbers}`);
  const bankOf = (t: number): Uint8Array => (bankNumbers[t] === 12 ? liveA : liveB);
  const validRef = (v: number): boolean => (v & 0x3ff) < counts[(v >> 10) & 15]!;

  // Object list: the only place where every door and teleporter square's
  // first reference has the matching thing type.
  const onDisc = now === banks ? occupied : discSquares();
  const lists: number[] = [];
  for (let start = BASE; start + 2 * onDisc.length <= BASE + BANK; start++) {
    let ok = true;
    for (let i = 0; ok && i < onDisc.length; i++) {
      const v = word(a, start + 2 * i);
      const sq = onDisc[i]!.type;
      const t = (v >> 10) & 15;
      ok = validRef(v) && (sq !== 4 || t === 0) && (sq !== 5 || t === 1);
    }
    if (ok) lists.push(start);
  }
  if (lists.length !== 1) throw new Error(`expected one object list, found ${lists.length}`);
  const objectList = lists[0]!;

  const seen = new Set<number>();
  let duplicates = 0;
  let badRefs = 0;
  const chain = (first: number, into: Thing[]): void => {
    for (let v = first; v !== END_OF_LIST && v !== FREE_RECORD; ) {
      if (!validRef(v)) {
        badRefs++;
        return;
      }
      const type = (v >> 10) & 15;
      const index = v & 0x3ff;
      const key = (type << 10) | index;
      if (seen.has(key)) {
        duplicates++;
        return;
      }
      seen.add(key);
      const rec = thingData[type]! + index * RECORD_SIZES[type]!;
      const bank = bankOf(type);
      const words = Array.from({ length: RECORD_SIZES[type]! / 2 - 1 }, (_, i) => word(bank, rec + 2 + 2 * i));
      const next = word(bank, rec);
      into.push({ type, index, cell: v >> 14, next, words });
      // Creature groups and chests hold a second chain of possessions.
      if (type === 4 || type === 9) chain(words[0]!, into);
      v = next;
    }
  };
  occupied.forEach((sq, i) => {
    const things: Thing[] = [];
    chain(word(liveA, objectList + 2 * i), things);
    maps[sq.m]!.squares.push({ x: sq.x, y: sq.y, things });
  });

  let unreachedFree = 0;
  let unreachedOther = 0;
  for (let t = 0; t < 11; t++) {
    for (let i = 0; i < counts[t]!; i++) {
      if (seen.has((t << 10) | i)) continue;
      if (word(bankOf(t), thingData[t]! + i * RECORD_SIZES[t]!) === FREE_RECORD) unreachedFree++;
      else unreachedOther++;
    }
  }

  return {
    counts,
    maps,
    layout: { counts: h.counts, columnTable: h.columnTable, mapPointers, objectList, thingData, thingBanks: bankNumbers },
    closure: { listed: occupied.length, reached: seen.size, unreachedFree, unreachedOther, duplicates, badRefs },
  };
}

export interface Start {
  map: number;
  x: number;
  y: number;
  /** 0 north, 1 east, 2 south, 3 west. */
  direction: number;
}

/**
 * The party's position in a new game: constants in the program's start-up code
 * (`LDA #map / STA $3E`, direction `$3F`, `$40` x, `$41` y). `program` is the
 * first bank of a dungeon block.
 */
export function startPosition(program: Uint8Array): Start {
  const shape = [0xa9, -1, 0x85, 0x3e, 0xa9, -1, 0x85, 0x3f, 0xa2, -1, 0x86, 0x40, 0xa0, -1, 0x84, 0x41];
  const found: Start[] = [];
  for (let i = 0; i + shape.length <= program.length; i++) {
    if (shape.every((v, j) => v < 0 || program[i + j] === v)) {
      found.push({ map: program[i + 1]!, direction: program[i + 5]!, x: program[i + 9]!, y: program[i + 13]! });
    }
  }
  if (found.length !== 1) throw new Error(`expected one start position, found ${found.length}`);
  return found[0]!;
}

export interface Destination {
  map: number;
  x: number;
  y: number;
}

/** Destination of a teleporter record (same bit fields as Dungeon Master 1). */
export function teleporterTarget(t: Thing): Destination {
  return { map: t.words[1]! >> 8, x: t.words[0]! & 31, y: (t.words[0]! >> 5) & 31 };
}

/** How many teleporter squares lead to an in-bounds, non-wall square. */
export function teleporterCheck(q: Quest, swapXY = false): { good: number; total: number } {
  let good = 0;
  let total = 0;
  for (const map of q.maps) {
    for (const sq of map.squares) {
      if (map.columns[sq.x]![sq.y]! >> 5 !== 5) continue;
      const t = sq.things.find((x) => x.type === 1);
      if (!t) continue;
      total++;
      const d = teleporterTarget(t);
      const v = q.maps[d.map]?.columns[swapXY ? d.y : d.x]?.[swapXY ? d.x : d.y];
      if (v !== undefined && v >> 5 !== 0) good++;
    }
  }
  return { good, total };
}

/**
 * How many pits have a non-wall square under them one level down, using the
 * per-map offsets (or, as a control, ignoring them).
 */
export function pitCheck(q: Quest, useOffsets = true): { good: number; total: number } {
  let good = 0;
  let total = 0;
  for (const map of q.maps) {
    const below = q.maps.filter((o) => o.level === map.level + 1);
    map.columns.forEach((cells, x) => {
      cells.forEach((v, y) => {
        if (v >> 5 !== 2 || below.length === 0) return;
        total++;
        const hit = below.some((o) => {
          const bx = x + (useOffsets ? map.offsetX - o.offsetX : 0);
          const by = y + (useOffsets ? map.offsetY - o.offsetY : 0);
          const w = o.columns[bx]?.[by];
          return w !== undefined && w >> 5 !== 0;
        });
        if (hit) good++;
      });
    });
  }
  return { good, total };
}
