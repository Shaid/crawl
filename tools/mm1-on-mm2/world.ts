/**
 * MM1 on the MM2 engine (non-canonical, rebalanced), round R1 "the world" (docs/mm1-on-mm2/design.md sections 1.1, 1.2, 7.1, 8): builds, at load and in
 * memory, the byte buffers the MM2 remake engine (tools/mm2/remake/engine.ts) loads, from the user's MM1 DOS files (MM.EXE, MAZEDATA.DTA, the 55 overlays)
 * and the user's MM2 Amiga world. Nothing built here is written anywhere; no retail byte is committed (the tables in `tables/` are integers).
 *
 * What it builds (R4 adds monsters, items, town rows, travel tables and an empty roster: content.ts, town.ts; MM2's spells and code stay MM2's own):
 * - `map`: 60 screens x 512 bytes; screen n = MM1 screen n, slots 55..59 empty. Indoors page 0 (walls) is MM1's, page 1 is MM1's flag bits (0x80 special,
 *   0x20 dark, 0x08 no rest, 0x02 anti-magic: all four mean the same to MM2) with the 0x55 wall bits set exactly on the faces MM1's step forward refuses
 *   (CODE+0x4D7E, `Step` in tools/mm1/world.ts, harness: the page-1 layer bit, or a wall code whose `getod(0x1E + kind)` is 4). Doors: a face MM1 can open
 *   (layer bit, `getod(0x1E + kind) == 1`) gets wall code 2, which is what MM2's unlock / bash open; a refused face MM1 cannot open loses code 2.
 * - overland (screens 14..33, the user's hybrid choice): page 0 holds MM2 terrain ids; every face MM1 refuses keeps its wall bit, so MM2's class check
 *   (mountain / forest / water) decides it; a refused face MM2's rule would let through, a face of a biome with no MM2 skill (lava, swamp), a face into a
 *   map-border cell and a face between two MM1 walking regions (a "gate") are **solid edges**: the remake-only hook `Mm2WorldExt.blocked` refuses them.
 * - MM1's step back refuses any face with a wall code (CODE+0x4E81); MM2 tests the wall bit only. Those faces are "back-solid" (the same hook, back steps).
 * - `attribRaw`: per screen from an MM2 record of the same kind, overwritten with MM1's per-screen bytes (design 1.1): neighbours from the overlay exits
 *   (+0x08..+0x13 through `loadmaze`'s key search, harness `screenKey`), entry square, wandering 1-in-n getod(0x1D), monster limit getod(0x22), tier
 *   ceiling / floor getod(0x21) / getod(0x2F), run chance getod(0x16), bribe getod(0x1C), door strength getod(0x2D), door trap getod(0x30), surface
 *   recall, era = present, flags +0x1A: dark getod(0x2E) bit 0 -> 0x80, the travel-spell bits.
 * - `img`: a copy of MM2's data image with the seven area-type ranges (A4-30292 / -30285 / -30299) and the five town starts (A4-0x7670 / -0x766B / -0x7666) rewritten;
 *   R5e: the training rows hallMul / hallDiv 0..4 (A4-25838 / -25828) permuted so each MM1 town trains at the MM2 row of its progression (hp-option.ts).
 * - `evf`: an `event.dat`-shaped file of 71 empty records. Special cells of MM1's standard miss path keep bit 0x80 (MM2's no-triplet path is the same:
 *   a random fight, then the bit is cleared); cells with a handler and cells of overlays with their own miss path lose it until the translator (R2/R3).
 *
 * Evidence grades: the conversions are `code` (this file); the MM1 and MM2 rules they rely on are harness (cited); biome labels are hyp (art review).
 */
import { parseOvr, tableLayout, dispatch, screenKey, OVR_CODE, type Ovr, type Layout } from '../mm1/ovr.ts';
import { parseMapSlugsFromExe, findEntry, MM1_MAP_SCREENS } from '../mm1/map.ts';
import { MM1_STARTS } from '../mm1/starts.ts';
import { Mm1Mem, image, TOWN_STARTS } from '../mm1/remake/image.ts';
import { g } from '../mm2/rules-mem.ts';
import { DATA_BASE } from '../mm2/remake/image.ts';
import { decodeAttrib } from '../mm2/attrib.ts';
import { decodeMonsters } from '../mm2/monsters.ts';
import { decodeItems } from '../mm2/items.ts';
import { buildMonstersRaw, buildItemsRaw, buildItemPage } from './content.ts';
import { BALANCE, limitCapAt, type BalanceTable } from './tables/balance.ts';
import { patchContent, type ContentInfo } from './town.ts';
import { EVENT_LOCATION_COUNT } from '../mm2/event.ts';
import type { Mm2World, Mm2WorldExt } from '../mm2/remake/engine.ts';
import { buildEvents, type EventBuild, type EventOpts } from './translate/events.ts';
import { HALL_OF_TOWN, HALL_MUL, HALL_DIV, HALL_ROWS, HP_SETTINGS, hpSettingOf, scaleHpGain } from './hp-option.ts';
import { runExt, newExtState, fillScratch, extEntryOf, mm1Record, partyAt, setCondByte, OD } from './ext.ts';
import { runGate } from './gate-run.ts';
import { startGoldOf, giveStartKit } from './start-kit.ts';
import { randRange } from '../mm2/rules.ts';
import { EXT_PAGE_OP, EXT } from './translate/emit.ts';
import { TOKEN_LEN } from './translate/emit.ts';
import type { FileSet } from '../remake/engine.ts';
import {
  OVERLAND_LANES, OVERLAND_FIRST_ENTRY, BIOME_OF_ENTRY, CLASS_OF_BIOME, CLASS_MOUNTAIN, CLASS_FOREST, CLASS_WATER, WATER_SET, OPEN_GATES, TRAVEL_BITS,
  TRAVEL_EXCEPTIONS, type Biome,
} from './tables/overland.ts';

// ---- MM1 side ------------------------------------------------------------------------------------------------------------------------------------------------------------------
export const SCREENS = 60;
/** MM1 facing masks N E S W (DS:3C3D..) and the step per direction (N = y+1, as both games store row 0 at the south) */
export const MASK = [0xc0, 0x30, 0x0c, 0x03] as const;
export const SHIFT = [6, 4, 2, 0] as const;
export const DX = [0, 1, 0, -1] as const, DY = [1, 0, -1, 0] as const;
export const OVERLAND_LO = 14, OVERLAND_HI = 33;
export const isOverland = (s: number) => s >= OVERLAND_LO && s <= OVERLAND_HI;
/** face key: screen, cell (16 y + x), direction */
export const faceKey = (s: number, cell: number, dir: number) => (s << 10) | (cell << 2) | dir;

export interface Mm1Input { exe: Uint8Array; maze: Uint8Array; ovr(name: string): Uint8Array | undefined }
export interface Mm1Screen { index: number; slug: string; page0: Uint8Array; page1: Uint8Array; ovr: Ovr; od: Uint8Array; layout: Layout | null; standardMiss: boolean }
export interface Mm1Data { slugs: string[]; screens: Mm1Screen[]; mem: Mm1Mem; exits: number[][]; /** R4: the user's MM.EXE (monster / item / town tables, read at load) */ exe: Uint8Array }

/** MM1's miss path CS:0xF4B5 is the standard one when it is `call erase` (CODE+0x4449) then `jmp encountr` (CODE+0x45FD) (game-rules 5.1: 24 overlays; 28 have
 *  their own path, which the translator handles in R3). Decoded from the 8086 encodings (E8 / E9 rel16), no code bytes stored. */
const MISS = 0xf4b5, ERASE = 0x4449, ENCOUNTR = 0x45fd;
export function isStandardMiss(o: Ovr): boolean {
  const c = o.code.subarray(MISS - OVR_CODE, MISS - OVR_CODE + 6);
  const rel = (i: number) => c[i] | (c[i + 1] << 8);
  return c[0] === 0xe8 && ((MISS + 3 + rel(1)) & 0xffff) === ERASE && c[3] === 0xe9 && ((MISS + 6 + rel(4)) & 0xffff) === ENCOUNTR;
}

/** read the user's MM1 files (nothing is kept beyond the session) */
export function readMm1(f: Mm1Input): Mm1Data {
  const slugs = parseMapSlugsFromExe(f.exe);
  const screens: Mm1Screen[] = [];
  for (let s = 0; s < MM1_MAP_SCREENS; s++) {
    const name = slugs[s].toUpperCase() + '.OVR', raw = f.ovr(name);
    if (!raw) throw new Error(`MM1: missing ${name}`);
    const ovr = parseOvr(name, raw);
    screens.push({ index: s, slug: slugs[s], page0: f.maze.subarray(s * 512, s * 512 + 256), page1: f.maze.subarray(s * 512 + 256, s * 512 + 512), ovr, od: ovr.data, layout: tableLayout(ovr), standardMiss: isStandardMiss(ovr) });
  }
  const mem = Mm1Mem.fromImage(image(f.exe));
  const exits = screens.map(sc => [0x08, 0x0b, 0x0e, 0x11].map(o => resolveExit(mem, sc.od[o], sc.od[o + 1], sc.od[o + 2]) ?? sc.index));
  return { slugs, screens, mem, exits, exe: f.exe };
}

/** `loadmaze`'s screen key search (harness `screenKey`, tools/mm1/ovr.ts) for an exit (id low, id high, section); null when the key is not in the 55-entry
 *  table at or after the section's start (the game would scan on: `pp1`'s exit id, data-structure.md) */
export function resolveExit(mem: Mm1Mem, al: number, bl: number, bp: number): number | null {
  const key = (bl << 8) | al;
  const start = mem.r16(0x173 + ((bp << 1) & 0xffff)) >> 1;
  let found = false;
  for (let i = start; i < MM1_MAP_SCREENS; i++) if (mem.r16(0x17b + 2 * i) === key) { found = true; break; }
  if (!found) return null;
  return screenKey(mem.clone(), al, bl, bp).screen;
}

/** the wall kind `bx` MM1's step and door routines compute from a face's wall bits (code 2 -> 1, code 1 -> 0, code 3 -> 2) */
const kindOf = (bits: number) => ((bits & 0x55) === 0 ? 1 : (bits & 0xaa) === 0 ? 0 : 2);
/**
 * MM1's step refusal for the face `dir` of `cell` (CODE+0x4D7E forward / 0x4E81 back, tools/mm1/world.ts `Step`, harness), as a predicate: the page-1 layer bit
 * always refuses; forward, a wall code refuses when `getod(0x1E + kind) == 4` and the pass flag DS:3C9F is clear; back, any wall code refuses.
 */
export function mm1Blocked(sc: Mm1Screen, cell: number, dir: number, back = false, passFlag = false): boolean {
  const v = sc.page0[cell], L = sc.page1[cell], m = MASK[dir];
  if (L & 0x55 & m) return true;
  if (back) return (v & m) !== 0;
  if (v & m) return !passFlag && sc.od[0x1e + kindOf(v & m)] === 4;
  return false;
}
/** a door MM1 can open (unlock CODE+0x4A6C / bash 0x4BE4, harness `Door`): layer bit set, a wall code, `getod(0x1E + kind) == 1` */
export function mm1Openable(sc: Mm1Screen, cell: number, dir: number): boolean {
  const v = sc.page0[cell], L = sc.page1[cell], m = MASK[dir];
  return (L & 0x55 & m) !== 0 && (v & m) !== 0 && sc.od[0x1e + kindOf(v & m)] === 1;
}
/** one step from (s, x, y) in `dir`: across the edge through the overlay exit (the edge loaders keep the other coordinate, game-rules 4 Movement) */
export function moveFrom(d: Mm1Data, s: number, x: number, y: number, dir: number): [number, number, number] {
  const nx = x + DX[dir], ny = y + DY[dir];
  if (nx >= 0 && nx < 16 && ny >= 0 && ny < 16) return [s, nx, ny];
  return [d.exits[s][dir], nx & 15, ny & 15];
}
/** the biome of an overland face's wall code (overlay lane ids by code 1 / 2 / 3), null for no code / an unknown lane */
export function faceBiome(sc: Mm1Screen, cell: number, dir: number): Biome | null {
  const code = (sc.page0[cell] >> SHIFT[dir]) & 3;
  if (!code) return null;
  const lane = sc.od[2 * code] | (sc.od[2 * code + 1] << 8);
  const e = OVERLAND_LANES.indexOf(lane);
  return e < 0 ? null : BIOME_OF_ENTRY[e + OVERLAND_FIRST_ENTRY] ?? null;
}

/** a step across the overland's outer edge: the exit of that side is the screen itself (MM1's 5 x 4 sector grid wraps there, data-structure.md exits) */
export function crossesBorder(d: Mm1Data, s: number, c: number, f: number): boolean {
  const x = (c & 15) + DX[f], y = (c >> 4) + DY[f];
  return isOverland(s) && (x < 0 || x > 15 || y < 0 || y > 15) && d.exits[s][f] === s;
}

/** Sorpigal's overland arrival (tools/mm1/starts.ts: screen 23 is reached from SORPIGAL at (10, 10)): [screen, x, y] */
export const START_SQUARE: readonly [number, number, number] = [23, 10, 10];

/** the global squares (screen * 256 + cell) MM1 walks to from START_SQUARE (breadth first over its own refusals; `passFlag` = DS:3C9F set) */
export function mm1Walk(d: Mm1Data, passFlag = false): number[] {
  const seen = new Uint8Array(MM1_MAP_SCREENS * 256), q: number[] = [];
  const [s0, x0, y0] = START_SQUARE;
  seen[s0 * 256 + y0 * 16 + x0] = 1; q.push(s0 * 256 + y0 * 16 + x0);
  for (let h = 0; h < q.length; h++) {
    const s = q[h] >> 8, c = q[h] & 255;
    for (let f = 0; f < 4; f++) {
      if (mm1Blocked(d.screens[s], c, f, false, passFlag)) continue;
      const [t, x, y] = moveFrom(d, s, c & 15, c >> 4, f), j = t * 256 + y * 16 + x;
      if (!seen[j]) { seen[j] = 1; q.push(j); }
    }
  }
  return q;
}

// ---- MM1 walking regions (union-find over the open steps, both games' edges) -----------------------------------------------------------------------------------------------
export function mm1Regions(d: Mm1Data): Int32Array {
  const n = MM1_MAP_SCREENS * 256, p = new Int32Array(n);
  for (let i = 0; i < n; i++) p[i] = i;
  const find = (a: number): number => { while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; };
  for (let s = 0; s < MM1_MAP_SCREENS; s++) for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
    if (mm1Blocked(d.screens[s], c, f)) continue;
    const [t, x, y] = moveFrom(d, s, c & 15, c >> 4, f);
    const a = find(s * 256 + c), b = find(t * 256 + y * 16 + x);
    if (a !== b) p[a] = b;
  }
  // canonical id = the region's lowest global cell (screen * 256 + cell): stable across builds, so tables can name a region by an integer
  const root = new Int32Array(n), low = new Int32Array(n).fill(n);
  for (let i = 0; i < n; i++) { root[i] = find(i); if (i < low[root[i]]) low[root[i]] = i; }
  for (let i = 0; i < n; i++) root[i] = low[root[i]];
  return root;
}

// ---- the build -------------------------------------------------------------------------------------------------------------------------------------------------------------------
export type Kind = 'town' | 'cave' | 'overland' | 'castle' | 'dungeon' | 'unused';
/** the seven area-type ranges written into the image copy (rules10 `areaType`): [low, high, MM2 type]; types 0 town, 1 cave, 3 overland, 2 castle, 5 dungeon.
 *  Types only choose MM2's image files and the overland flag (rules13 `loadAreaImages`), so the castle / dungeon split is an art choice (provisional) */
export const AREA_RANGES: readonly (readonly [number, number, number])[] = [[0, 4, 0], [5, 13, 1], [14, 33, 3], [34, 36, 2], [37, 44, 5], [45, 47, 1], [48, 59, 5]];
const KIND_OF_TYPE: Record<number, Kind> = { 0: 'town', 1: 'cave', 3: 'overland', 2: 'castle', 5: 'dungeon' };
/** the MM2 attrib record each kind starts from (fields this round does not set keep MM2's values: tileset, env, +0x11, +0x14/+0x15/+0x17, flags2) */
const TEMPLATE: Record<Kind, number> = { town: 0, cave: 17, overland: 5, castle: 55, dungeon: 45, unused: 17 };

export interface ScreenInfo {
  kind: Kind; exits: number[]; entry: [number, number]; set: number;
  /** faces whose wall code was changed so MM2's door rules match MM1's: to a door (2), from a door (to 1) */
  doorsMade: number; doorsUnmade: number;
  /** special cells: kept (bit 0x80, standard miss path, no handler), cleared (a handler, or the overlay's own miss path) */
  specialKept: number; specialCleared: number;
  /** R5: the squares flagged as extra wandering cells (tables/balance.ts `extra`) */
  extraCells?: number[];
}
export interface OverlandInfo {
  /** per overland face counts: refused by MM1, of them terrain (a skill opens it) and solid by reason */
  refused: number; terrain: number; byClass: Record<number, number>;
  solid: { noSkillBiome: number; mm2WouldPass: number; classMismatch: number; border: number; gate: number };
  /** gate faces (terrain faces into another MM1 land region) as [screen, cell, dir] (integers): solid unless built with `gates: 'terrain'` */
  gates: [number, number, number][];
  /** MM1 walking regions on the overland: land (two or more squares, or an MM1 arrival) and pockets */
  land: number; pockets: number;
}
export interface WorldInfo {
  screens: ScreenInfo[]; overland: OverlandInfo; regions: Int32Array; classOf: Uint8Array; terrainId: Record<number, number>; backSolid: number; solidFaces: number;
  /** pocket square -> the MM1 land regions whose terrain faces reach it (directly or through other pockets) */
  pocketReach: Map<number, number[]>;
}

export interface BuildOptions {
  /** gate faces: 'solid' (default) or 'terrain' (the report's "gates open" variant) */
  gates?: 'solid' | 'terrain';
  /** MM1's step-back rule as back-solid faces (default true) */
  backRule?: boolean;
  /** the regions that are never gated: those MM1 walks to from the start with its own wall pass (default 'pass'), or without it ('walk') */
  home?: 'pass' | 'walk';
  /** null controls for the tests */
  wrong?: 'swapNeighbour' | 'areaRange' | 'noDoorFix';
  /** R2: special-cell events translated at load ('translate', default) or R1's empty event file ('empty') */
  events?: 'translate' | 'empty';
  /** options of the event translator (null controls, the MM2 token-length check) */
  eventOpts?: EventOpts;
  /** R4: MM1's monsters / items as the world's records ('mm1', default) or MM2's own ('mm2': a null control) */
  content?: 'mm1' | 'mm2';
  /** R4: the roster a new game loads: empty (default: creation through MM2's front end, no hirelings) or MM2's roster.dat (tests that need a party) */
  roster?: 'empty' | 'mm2';
  /** R5: the calibration (tables/balance.ts): band factors on the monsters, attrib knobs, extra wandering squares. Default the committed `BALANCE`;
   *  `IDENTITY` = R4's factor 1 and MM1's attrib bytes (the fit's 'before') */
  balance?: BalanceTable;
  /** R4b: the overflow items' records 256+ through the engine's item page (default true); false = R4's world with no page (a null control: the paged items
   *  then read their sibling's record, R4's fold) */
  itemPage?: boolean;
  /** R5e (`m1m2-halls`): the towns' training rows by MM1's progression (hp-option.ts `HALL_OF_TOWN`, default 'mm1') or MM2's rows by map number ('mm2': R5d's
   *  world, a null control) */
  halls?: 'mm1' | 'mm2';
}

export interface M1m2Ext extends Mm2WorldExt {
  solid: Set<number>; backSolid: Set<number>; info: WorldInfo; loads: number[];
  /** R2: the translated events (per handler grade, per screen record and extension table), null with `events: 'empty'` */
  events: EventBuild | null;
  /** R5f: the calibration's level cap on the encounter limit (tables/balance.ts `limitCap`), read by hook H8 `encounterLimit`; null = none */
  limitCap: readonly [number, number, number] | null;
  /** log lines of extension calls that only log (untranslated handlers, gates) */
  log: { what: string; screen: number; handler: number }[];
}
export type M1m2World = Mm2World & { ext: M1m2Ext; mm1: Mm1Data; /** R4: the rewritten service / loot / travel rows (null with `content: 'mm2'`) */ content: ContentInfo | null;
  /** R5c: a new game's encounter difficulty A4-31150 (tables/balance.ts `difficulty`; MM2's start value 2 when the table has none) */ difficulty: number;
  /** R8: the gold a character made in this mode starts with (start-kit.ts: read from the user's roster.dat at load) */ startGold: number };

/** R5f: MM2's tier-base row u8[4] (indexed by the difficulty byte A4-31150; game-rules 10.1, rules2 `encounterAddGroup`) */
export const TIER_BASE = -28608;
const rd = (img: Uint8Array, off: number) => img[g(off) - DATA_BASE];
const wr = (img: Uint8Array, off: number, v: number) => { img[g(off) - DATA_BASE] = v & 0xff; };

/** the first visual id (low five bits) whose MM2 terrain class is `c`, read from the user's executable (A4-29194) */
function idOfClass(img: Uint8Array, c: number): number {
  for (let i = 0; i < 32; i++) if (rd(img, -29194 + i) === c) return i;
  throw new Error(`mm1-on-mm2: MM2 has no terrain id of class ${c}`);
}

/** the translated events depend only on the MM1 files (not on the world options): built once per MM1 data and translator options */
const EVENTS = new WeakMap<Mm1Data, Map<string, EventBuild>>();
function eventsOf(mm1: Mm1Data, eo: EventOpts = {}): EventBuild {
  let per = EVENTS.get(mm1);
  if (!per) EVENTS.set(mm1, (per = new Map()));
  const key = JSON.stringify({ wrong: eo.wrong ?? null, tok: !!eo.tokenLen, snd: !!eo.sound, gb: eo.guildBits ?? null });
  let b = per.get(key);
  if (!b || eo.tokenLen || eo.sound) { b = buildEvents(mm1, eo); per.set(key, b); }
  return b;
}

export function buildWorld(mm1: Mm1Data, mm2: Mm2World, o: BuildOptions = {}): M1m2World {
  const img = mm2.img.slice();
  const ranges = o.wrong === 'areaRange' ? AREA_RANGES.map(([lo, hi, t]) => [lo, hi, t === 3 ? 1 : t === 1 ? 3 : t] as const) : AREA_RANGES;
  ranges.forEach(([lo, hi, t], i) => { wr(img, -30292 + i, lo); wr(img, -30285 + i, hi); wr(img, -30299 + i, t); });
  const kindOf_ = (s: number): Kind => {
    if (s >= MM1_MAP_SCREENS) return 'unused';
    for (const [lo, hi, t] of AREA_RANGES) if (s >= lo && s <= hi) return KIND_OF_TYPE[t];
    return 'unused';
  };
  // the five town starts the roster screen and the inn's hand-over use (rules9 `rosterScreen`): MM1's inn exits (TOWN_STARTS, code)
  const townAt = new Map<number, (typeof TOWN_STARTS)[number]>();
  for (const t of TOWN_STARTS) { const s = resolveExit(mm1.mem, t.al, t.bl, 1); if (s !== null) townAt.set(s, t); }
  for (let s = 0; s < 5; s++) { const t = townAt.get(s); if (!t) continue; wr(img, -0x7670 + s, t.x); wr(img, -0x766b + s, t.y); wr(img, -0x7666 + s, 'NESW'.charCodeAt(t.facing)); }
  // R5e: each MM1 town trains at the MM2 hall row of its progression (hp-option.ts): hallMul / hallDiv rows 0..4 permuted from the user's own words
  if ((o.halls ?? 'mm1') === 'mm1') {
    const word = (b: Uint8Array, off: number, i: number) => { const a = g(off) - DATA_BASE + 2 * i; return (b[a] << 8) | b[a + 1]; };
    for (const [slug, row] of Object.entries(HALL_OF_TOWN)) {
      const s = mm1.slugs.indexOf(slug);
      if (s < 0 || s >= HALL_ROWS) throw new Error(`mm1-on-mm2: MM1 town ${slug} is not on screens 0..${HALL_ROWS - 1}`);
      for (const tab of [HALL_MUL, HALL_DIV]) { const v = word(mm2.img, tab, row), a = g(tab) - DATA_BASE + 2 * s; img[a] = v >> 8; img[a + 1] = v & 0xff; }
    }
  }

  // R5f: the tier-base row u8[4] at A4-28608 (game-rules 10.1) shifted by the calibration's `tierShift` (tables/balance.ts), floored at 0, from the
  // user's own entries: difficulty 2 keeps its party power (4.8) but draws from MM1's tier window (no base) instead of two tiers above it
  const shift = (o.balance ?? BALANCE).tierShift ?? 0;
  if (shift) for (let i = 0; i < 4; i++) wr(img, TIER_BASE + i, Math.max(0, Math.min(13, rd(mm2.img, TIER_BASE + i) + shift)));

  const exits = mm1.exits.map(e => [...e]);
  if (o.wrong === 'swapNeighbour') { const e = exits[OVERLAND_LO + 9]; [e[0], e[2]] = [e[2], e[0]]; }
  const d: Mm1Data = { ...mm1, exits };
  const regions = mm1Regions(d);
  const guildBits = [0, 1, 2, 3, 4].map(t => rd(mm2.img, -26281 + t));
  const events = o.events === 'empty' ? null : eventsOf(mm1, { guildBits, ...o.eventOpts });
  // the emitter's token lengths must be the user's MM2 skip table (A4-27848, words; rules7 `skip`): a translated skip counts tokens
  if (events) for (const [op, len] of Object.entries(TOKEN_LEN)) {
    const a = g(-27848) - DATA_BASE + 2 * Number(op), got = (mm2.img[a] << 8) | mm2.img[a + 1];
    if (got !== len) throw new Error(`mm1-on-mm2: MM2's token length of opcode ${op} is ${got}, the emitter assumes ${len}`);
  }

  const map = new Uint8Array(SCREENS * 512);
  const solid = new Set<number>(), backSolid = new Set<number>();
  const screens: ScreenInfo[] = [];
  const terrainId = { 0: 0, [CLASS_MOUNTAIN]: idOfClass(img, CLASS_MOUNTAIN), [CLASS_FOREST]: idOfClass(img, CLASS_FOREST), [CLASS_WATER]: idOfClass(img, CLASS_WATER) } as Record<number, number>;
  terrainId[0] = idOfClass(img, 0);

  // ---- overland cell classes (the class of the faces that refuse entry to a cell, majority; ties: mountain, forest, water) ----
  const classOf = new Uint8Array(MM1_MAP_SCREENS * 256);
  const faceClass = (s: number, c: number, f: number) => { const b = faceBiome(d.screens[s], c, f); return b ? CLASS_OF_BIOME[b] : 0; };
  {
    const votes = new Map<number, number[]>();
    for (let s = OVERLAND_LO; s <= OVERLAND_HI; s++) for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
      if (!mm1Blocked(d.screens[s], c, f)) continue;
      const fc = faceClass(s, c, f); if (!fc) continue;
      const [t, x, y] = moveFrom(d, s, c & 15, c >> 4, f);
      if (!isOverland(t)) continue;
      const k = t * 256 + y * 16 + x, v = votes.get(k) ?? [0, 0, 0, 0, 0];
      v[fc]++; votes.set(k, v);
    }
    for (const [k, v] of votes) {
      let best = 0;
      for (const c of [CLASS_MOUNTAIN, CLASS_FOREST, CLASS_WATER]) if (v[c] > (best ? v[best] : 0)) best = c;
      classOf[k] = best;
    }
  }
  const setOf = new Array<number>(SCREENS).fill(0);
  for (let s = OVERLAND_LO; s <= OVERLAND_HI; s++) {
    let water = false; for (let c = 0; c < 256; c++) if (classOf[s * 256 + c] === CLASS_WATER) water = true;
    setOf[s] = water ? WATER_SET : mm2.attribRaw[TEMPLATE.overland * 64 + 4] & 15;
  }

  // ---- overland faces: terrain or solid ----
  // candidates: refused faces of a biome with an MM2 skill whose MM2 class check (rules10 `passability`: the square ahead, then this one; class 4 only on
  // graphics set 10) is decided by that same class, and that do not cross the overland's outer edge
  const ov: OverlandInfo = { refused: 0, terrain: 0, byClass: {}, solid: { noSkillBiome: 0, mm2WouldPass: 0, classMismatch: 0, border: 0, gate: 0 }, gates: [], land: 0, pockets: 0 };
  type Face = { s: number; c: number; f: number; a: number; b: number; fc: number };
  const cand: Face[] = [];
  for (let s = OVERLAND_LO; s <= OVERLAND_HI; s++) for (let c = 0; c < 256; c++) for (let f = 0; f < 4; f++) {
    if (!mm1Blocked(d.screens[s], c, f)) continue;
    ov.refused++;
    const [t, x, y] = moveFrom(d, s, c & 15, c >> 4, f);
    const b = t * 256 + y * 16 + x, a = s * 256 + c;
    const fc = faceClass(s, c, f);
    let decide = 0;
    for (const k of [b, a]) { const cl = isOverland(k >> 8) ? classOf[k] : 0; if (cl === CLASS_MOUNTAIN || cl === CLASS_FOREST || (cl === CLASS_WATER && setOf[s] === WATER_SET)) { decide = cl; break; } }
    let why: keyof OverlandInfo['solid'] | null = null;
    if (!fc) why = 'noSkillBiome';
    else if (!decide) why = 'mm2WouldPass';
    else if (decide !== fc) why = 'classMismatch';
    else if (crossesBorder(d, s, c, f)) why = 'border';
    if (why) { ov.solid[why]++; solid.add(faceKey(s, c, f)); }
    else cand.push({ s, c, f, a, b, fc });
  }
  // gates: MM1 "land" regions are the walking regions of two or more squares or with an MM1 arrival; the other squares are "pockets" (closed terrain squares
  // MM1 never enters). A candidate face that ends on land of another region than the one it can be reached from (directly, or through pockets) is a gate,
  // unless MM1 itself walks into that land from the start (see `home`) or the user opened it (`OPEN_GATES`).
  const size = new Map<number, number>();
  for (let i = OVERLAND_LO * 256; i < (OVERLAND_HI + 1) * 256; i++) size.set(regions[i], (size.get(regions[i]) ?? 0) + 1);
  const arrivals = new Set<number>(overlandArrivals(d).map(([s, x, y]) => regions[s * 256 + y * 16 + x]));
  const isLand = (i: number) => (size.get(regions[i]) ?? 0) >= 2 || arrivals.has(regions[i]);
  for (const [r, n] of size) { if (n >= 2 || arrivals.has(r)) ov.land++; else ov.pockets++; }
  const reach = new Map<number, Set<number>>();   // pocket square -> the land regions that reach it
  const add = (pk: number, r: number) => { let st = reach.get(pk); if (!st) reach.set(pk, (st = new Set())); if (st.has(r)) return false; st.add(r); return true; };
  for (const fa of cand) if (isLand(fa.a) && !isLand(fa.b)) add(fa.b, regions[fa.a]);
  for (let changed = true; changed;) {
    changed = false;
    for (const fa of cand) if (!isLand(fa.a) && !isLand(fa.b)) for (const r of reach.get(fa.a) ?? []) if (add(fa.b, r)) changed = true;
  }
  const gateMode = o.gates ?? 'solid';
  const openGate = new Set<number>(OPEN_GATES);
  // home: the regions MM1 itself walks to from Sorpigal's exit (with its own wall pass DS:3C9F unless `home: 'walk'`); entering them skips no MM1 gate
  const home = new Set<number>();
  for (const i of mm1Walk(d, o.home !== 'walk')) home.add(regions[i]);
  for (const fa of cand) {
    let gate = false;
    if (isLand(fa.b)) {
      const to = regions[fa.b], from = isLand(fa.a) ? [regions[fa.a]] : [...(reach.get(fa.a) ?? [])];
      gate = !home.has(to) && !openGate.has(to) && from.some(r => r !== to);
    }
    if (gate && gateMode === 'solid') { ov.solid.gate++; ov.gates.push([fa.s, fa.c, fa.f]); solid.add(faceKey(fa.s, fa.c, fa.f)); continue; }
    if (gate) ov.gates.push([fa.s, fa.c, fa.f]);
    ov.terrain++; ov.byClass[fa.fc] = (ov.byClass[fa.fc] ?? 0) + 1;
  }

  // ---- pages ----
  for (let s = 0; s < MM1_MAP_SCREENS; s++) {
    const sc = d.screens[s], kind = kindOf_(s);
    const p0 = map.subarray(s * 512, s * 512 + 256), p1 = map.subarray(s * 512 + 256, s * 512 + 512);
    const info: ScreenInfo = { kind, exits: exits[s], entry: [0, 0], set: setOf[s], doorsMade: 0, doorsUnmade: 0, specialKept: 0, specialCleared: 0 };
    for (let c = 0; c < 256; c++) {
      let v = sc.page0[c], L = sc.page1[c] & 0xaa;
      for (let f = 0; f < 4; f++) {
        if (mm1Blocked(sc, c, f)) L |= MASK[f] & 0x55;
        if (o.backRule !== false && mm1Blocked(sc, c, f, true) && !mm1Blocked(sc, c, f)) backSolid.add(faceKey(s, c, f));
        if (kind === 'overland' || o.wrong === 'noDoorFix') continue;
        const code = (v >> SHIFT[f]) & 3;
        if (mm1Openable(sc, c, f) && code !== 2) { v = (v & ~MASK[f]) | (2 << SHIFT[f]); info.doorsMade++; }
        else if (code === 2 && mm1Blocked(sc, c, f) && !mm1Openable(sc, c, f)) { v = (v & ~MASK[f]) | (1 << SHIFT[f]); info.doorsUnmade++; }
      }
      if (L & 0x80) {
        const handler = sc.layout ? dispatch(sc.ovr, sc.layout, c, 0xff) : 'custom';
        if ((sc.standardMiss && handler === 'miss') || events?.cells.has(s * 256 + c)) info.specialKept++;
        else { L &= 0x7f; info.specialCleared++; }
      }
      p0[c] = kind === 'overland' ? terrainId[classOf[s * 256 + c]] : v;
      p1[c] = L;
    }
    screens.push(info);
  }
  // R4: the invented guild / skill squares beside the inns (translate/services.ts) are special cells
  for (const x of events?.services ?? []) map[x.screen * 512 + 256 + x.cell] |= 0x80;
  // R5: extra wandering squares (tables/balance.ts `extra`): no-triplet event cells, each one MM2 random fight, once
  const bal = o.balance ?? BALANCE;
  for (let s = 0; s < MM1_MAP_SCREENS; s++) {
    const k = bal.areas[s]?.extra ?? 0;
    if (!k) continue;
    const cells = wanderCells(d, map, s, classOf, new Set((events?.services ?? []).filter(x => x.screen === s).map(x => x.cell)), events?.cells);
    screens[s].extraCells = pickSpread(cells, k);
    for (const c of screens[s].extraCells!) map[s * 512 + 256 + c] |= 0x80;
  }
  for (let s = MM1_MAP_SCREENS; s < SCREENS; s++) screens.push({ kind: 'unused', exits: [s, s, s, s], entry: [8, 8], set: 0, doorsMade: 0, doorsUnmade: 0, specialKept: 0, specialCleared: 0 });

  // ---- attrib ----
  const attribRaw = new Uint8Array(SCREENS * 64);
  for (let s = 0; s < SCREENS; s++) {
    const info = screens[s], r = attribRaw.subarray(s * 64, s * 64 + 64);
    r.set(mm2.attribRaw.subarray(TEMPLATE[info.kind] * 64, TEMPLATE[info.kind] * 64 + 32));
    r[0] = s;
    r[4] = info.kind === 'overland' ? (r[4] & 0xf0) | info.set : 0;
    for (let f = 0; f < 4; f++) r[5 + f] = info.exits[f];
    r[0x0f] = mm2.attribRaw[TEMPLATE.town * 64 + 0x0f];   // the present era (every screen passes the interpreter's era gate)
    if (s < MM1_MAP_SCREENS) {
      const od = d.screens[s].od;
      info.entry = entrySquare(d, s, townAt);
      r[0x09] = od[0x1d] || 1; r[0x0a] = od[0x22]; r[0x0b] = od[0x21]; r[0x0c] = od[0x2f]; r[0x0d] = od[0x16];
      r[0x0e] = (info.entry[1] << 4) | info.entry[0];
      r[0x11] = od[0x1c]; r[0x12] = od[0x2d]; r[0x13] = Math.min(100, od[0x30]);
      const sur = resolveExit(d.mem, od[0x27], od[0x28], od[0x29]);
      const sx = od[0x2a], sy = od[0x2b];
      if (sur !== null && sx < 16 && sy < 16 && od[0x27] | od[0x28]) { r[0x16] = (sy << 4) | sx; r[0x18] = sur; } else { r[0x16] = 0; r[0x18] = 0; }
      let travel = TRAVEL_BITS; for (const [es, clr] of TRAVEL_EXCEPTIONS) if (es === s) travel &= ~clr;
      r[0x1a] = (od[0x2e] & 1 ? 0x80 : 0) | travel;
      // R5: the calibration's attrib knobs (0 = MM1's byte kept)
      const kn = bal.areas[s];
      if (kn) { if (kn.wander) r[0x09] = kn.wander; if (kn.limit) r[0x0a] = kn.limit; if (kn.ceil) r[0x0b] = kn.ceil; if (kn.floor) r[0x0c] = kn.floor; }
    } else { r[0x0e] = 0x88; r[0x16] = 0; r[0x18] = 0; r[0x1a] = TRAVEL_BITS; }
    // r[0x20..0x3f] (roof bits) stay 0
  }

  // ---- event file: the translated records (R2), or 71 empty standard records (00 00 00, string word 3, script FF, string table FF) ----
  const REC = [0, 0, 0, 3, 0, 0xff, 0xff];
  let evf: Uint8Array = new Uint8Array(EVENT_LOCATION_COUNT * 6 + EVENT_LOCATION_COUNT * REC.length);
  if (events) evf = events.evf;
  else for (let i = 0; i < EVENT_LOCATION_COUNT; i++) {
    const off = EVENT_LOCATION_COUNT * 6 + i * REC.length;
    evf[i * 6] = off >>> 24; evf[i * 6 + 1] = (off >>> 16) & 0xff; evf[i * 6 + 2] = (off >>> 8) & 0xff; evf[i * 6 + 3] = off & 0xff;
    evf[i * 6 + 4] = 0; evf[i * 6 + 5] = REC.length;
    evf.set(REC, off);
  }

  const info: WorldInfo = { screens, overland: ov, regions, classOf, terrainId, backSolid: backSolid.size, solidFaces: solid.size, pocketReach: new Map([...reach].map(([k, v]) => [k, [...v].sort((a, b) => a - b)])) };
  const startGold = startGoldOf(mm2.rosterRaw);   // R8 start kit: read from the user's roster.dat at load
  const ext: M1m2Ext = {
    solid, backSolid, info, loads: [], events, log: [],
    onScreen(screen, state) {
      this.loads.push(screen);
      if (state && screen < MM1_MAP_SCREENS) fillScratch(state, screen, d.screens[screen].od, d.screens[screen].ovr.bss);
    },
    ...(events ? {
      initState: newExtState,
      call(id, ctx) {
        if (id >= EXT_PAGE_OP - 0x80) { extEntryOf([], id, ctx.state); return; }
        const e = extEntryOf(events.ext[ctx.screen] ?? [], id, ctx.state);
        if (!e) { this.log.push({ what: 'no-entry', screen: ctx.screen, handler: id }); return; }
        if (e[0] === EXT.XGATE) {
          // a gate by reference (gate-run.ts): the player's keys go to the original handler on the user's overlay; only the match bit comes back (and
          // the overlay scratch the run wrote, the game's own state)
          const at = partyAt(ctx.mem), sc = ctx.screen, odLen = d.screens[sc].ovr.data.length + d.screens[sc].ovr.bss;
          const r = runGate(d, { screen: sc, cell: at.cell, facing: at.facing, nparty: at.nparty, od: ctx.state.subarray(OD, OD + odLen),
            record: k => mm1Record(ctx.mem, ctx.state, k), key: () => { const c = ctx.key(1) & 0xff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; },   // `wait_` upper-cases (MM1 game-rules 13)
            rand: n => randRange(ctx.mem, 1, n), escExit: true });   // R8: Esc lets the party walk away (no match)
          ctx.state.set(r.od, OD);
          setCondByte(ctx.mem, r.match ? 1 : 0);
          return;
        }
        runExt(e, { ...ctx, log: (what, dd) => { this.log.push({ what, screen: dd.screen, handler: dd.handler }); ctx.log(what, dd); } });
      },
    } : {}),
    trainHp: (gain, state) => scaleHpGain(gain, HP_SETTINGS[hpSettingOf(state)].pct),   // H7, R5e: the player's HP setting (hp-option.ts)
    limitCap: bal.limitCap ?? null,
    // H8, R5f: the encounter's monster limit capped by the party's level (tables/balance.ts `limitCap`); no cap = the map's limit
    encounterLimit(limit, level) { return this.limitCap ? Math.min(limit, limitCapAt(this.limitCap, level)) : limit; },
    afterFront: (mem, snap) => { giveStartKit(mem, snap, startGold); },   // H9, R8: the start kit (start-kit.ts)
    blocked({ screen, x, y, dir, back }) {
      const k = faceKey(screen, (y << 4) | x, dir);
      return solid.has(k) || (back && backSolid.has(k));
    },
  };
  // ---- R4 content: monsters, items, loot rows, town services, travel tables, the roster ----
  const content = o.content === 'mm2' ? null : patchContent(img, mm1, mm2);
  const monstersRaw = content ? buildMonstersRaw(mm1.exe, mm2.monstersRaw, bal) : mm2.monstersRaw;
  const itemsRaw = content ? buildItemsRaw(mm1.exe, mm2.itemsRaw) : mm2.itemsRaw;
  // R4b: the overflow items' own records 256+ through the engine's item page (H6; absent with MM2's content)
  const page = content && o.itemPage !== false ? buildItemPage(mm1.exe, mm2.itemsRaw) : null;
  const xitems = page ? { ...page, names: decodeItems(page.raw).map(r => r.name) } : undefined;
  const rosterRaw = o.roster === 'mm2' ? mm2.rosterRaw : new Uint8Array(mm2.rosterRaw.length);
  return {
    ...mm2, img, map, attribRaw, attrib: decodeAttrib(attribRaw), evf, ext, mm1: d, content, difficulty: bal.difficulty ?? 2, startGold, monstersRaw, itemsRaw, rosterRaw, ...(xitems ? { xitems } : {}),
    monsterNames: decodeMonsters(monstersRaw).map(r => r.name), itemNames: decodeItems(itemsRaw).map(r => r.name),
  };
}

/**
 * R5: the squares of screen `s` that may become extra wandering cells: MM1 walks onto them (some face open), no flag bit yet, no dispatcher entry, not a
 * service square, and off water (MM2 terrain class 4: set 10's own water wandering covers those). Sorted by cell.
 */
export function wanderCells(d: Mm1Data, map: Uint8Array, s: number, classOf: Uint8Array, services: Set<number>, evCells?: Set<number>): number[] {
  const sc = d.screens[s], out: number[] = [];
  for (let c = 0; c < 256; c++) {
    if (map[s * 512 + 256 + c] & 0x80 || sc.page1[c] & 0x80 || services.has(c) || evCells?.has(s * 256 + c)) continue;
    if (sc.layout && dispatch(sc.ovr, sc.layout, c, 0xff) !== 'miss') continue;
    if (isOverland(s) && classOf[s * 256 + c] === CLASS_WATER) continue;
    let open = false;
    for (let f = 0; f < 4 && !open; f++) if (!mm1Blocked(sc, c, f)) open = true;
    if (open) out.push(c);
  }
  return out;
}
/** `k` items of `xs` spread evenly (every len / k-th, starting half a stride in) */
export function pickSpread<T>(xs: T[], k: number): T[] {
  if (k >= xs.length) return xs.slice();
  const out: T[] = [];
  for (let i = 0; i < k; i++) out.push(xs[Math.floor(((i + 0.5) * xs.length) / k)]);
  return out;
}

/** the entry square (attrib +0x0E): a town's inn exit, else the start the harness event table gives (tools/mm1/starts.ts), else the first square with no
 *  page-1 wall bit (tools/mm1/map.ts `findEntry`, the MM1 remake's own fallback) */
function entrySquare(d: Mm1Data, s: number, towns: Map<number, { x: number; y: number }>): [number, number] {
  const t = towns.get(s); if (t) return [t.x, t.y];
  const st = MM1_STARTS[s]; if (st) return [st.x, st.y];
  return findEntry(d.screens[s].page1);
}

/** the overland squares MM1 puts the party on (the harness event table's arrivals, tools/mm1/starts.ts; Sorpigal's exit is screen 23 (10, 10)) */
export function overlandArrivals(d: Mm1Data): [number, number, number][] {
  void d;
  return Object.entries(MM1_STARTS).filter(([s]) => isOverland(Number(s))).map(([s, v]) => [Number(s), v.x, v.y]);
}

// ---- file sets -----------------------------------------------------------------------------------------------------------------------------------------------------------------
/** where the two titles' files may sit inside one file set (the shell's data root, or a combined `data/mm1-on-mm2/` with `mm1/` and `mm2/` links) */
export const MM1_PREFIXES = ['mm1/dosega/', 'mm1/'], MM2_PREFIXES = ['mm2/amiga/data/', 'mm2/'];
export const MM1_REQUIRED: Record<string, number> = { 'MM.EXE': 119264, 'MAZEDATA.DTA': MM1_MAP_SCREENS * 512 };
/** a view of `fs` under a prefix */
export function subSet(fs: FileSet, pre: string): FileSet {
  return { has: n => fs.has(pre + n), read: n => fs.read(pre + n), size: n => fs.size(pre + n) };
}
export function mm1InputOf(fs: FileSet): Mm1Input {
  const need = (n: string) => { const b = fs.read(n); if (!b) throw new Error(`mm1-on-mm2: MM1 ${n} missing`); return b; };
  return { exe: need('MM.EXE'), maze: need('MAZEDATA.DTA'), ovr: n => fs.read(n) };
}
