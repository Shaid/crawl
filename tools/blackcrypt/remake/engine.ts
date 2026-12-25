/**
 * Black Crypt (Amiga) remake engine: the first implementation of tools/remake/engine.ts. A thin, UI-free layer over the harness-verified rules in `../bc-sim.ts` (one merged world
 * on the game's own A4 layout). It adds only what the sim lacks: map loading from the user's `bcdfs`, a new-game party and kit, map changes through stairs, a seed -> RNG mapping,
 * JSON save / restore, and a view model. No rule logic lives here.
 */
import { mapFrame, mapTiles, type MapFrame } from '../rules-picker';
import { PICKER_COVERAGE } from './picker-screen';
import { BcSim, type Cmd, type BcConfig } from '../bc-sim';
import { startingParty } from '../combat-sim';
import type { RuleTables, WeaponBase } from '../rules';
import type { AiScripts } from '../rules-monster';
import { OBJ, CELL, activationScan } from '../rules-spell9';
import { parseBcdfs, entrancePose, isMonster, serializeMap, lastRowOf, type BcMap } from './bcdfs';
import { packMap, unpackMap, bcdfsSlots } from '../rules-mapstore';
import { loadMapInto } from './world-load';
import type { Engine, FileSet, Detection, CoverageRow } from '../../remake/engine';
import { CLASS_TEMPLATES, CLASS_FIRST_PAGE, defaultParty, checkDraft, portraitIndex, type CharDraft } from './chargen';

export type { CharDraft };

export type { Cmd as BcCmd };
export type BcEvent = { tick: number; what: string; [k: string]: unknown };
export interface BcRulesData { tables: RuleTables; weaponBase: WeaponBase; scripts: AiScripts; spells?: BcConfig['spells']; plaqueText?: BcConfig['plaqueText']; plateMatch?: BcConfig['plateMatch']; /** the sound tables (rules-tables.json `sound`): with them the `sfx` / `msfx` events carry channel requests */ sound?: BcConfig['sound']; /** rules-tables.json `monsterFx` (Estoroth's roar key) */ monsterFx?: BcConfig['monsterFx'] }
export interface BcWorld { rules: BcRulesData; maps: BcMap[]; /** 20 starting-kit records (4 characters x 5), when bcdfp was supplied */ kit: Uint8Array[] | null; /** where a new party stands, read from the user's bcdfp (`parseStart`); absent = `entrancePose` of map 1 */ start?: { x: number; y: number; facing: number } | null;
  /** the 13 per-map images of the user's bcdfs (what a fresh TempDungeons holds); absent (synthetic worlds) = `serializeMap` of `maps` */ slots?: Uint8Array[] }

const CH = (k: number) => 0x1758 + 0xa8 * k;
const BCDFS_SIZE = 171005, KIT_OFFSET = 0x585e;   // object ids 1..20 of bcdfp's initial A4 image: id k = A4' - 0x7E20 + 20 k, A4' = data hunk + 0x7FFE (game-rules 18.3)
/** S_1 offset of the page FORCEHAMMER sends to the BCMain port (message 10, +0x7E46: 11 NUL-ended lines, the menu screen's text page) before the save offer and the epilogue */
export const VICTORY_TEXT = 0x1d3b0;
export const TICK_MS = 160;   // SetIdlePeriod(10): 8 vblanks PAL (game-rules 10.1)
const CLASS_NAMES = ['FIGHTER', 'CLERIC', 'MAGIC USER', 'DRUID'];

/**
 * The new game's start square (code, game-rules 18.5): after bcdfp's `LAB_0047` has written the dungeon files it stores the party's x and y words (`MOVE.W #n,-30236(A4)` / `-30234(A4)`)
 * and clears the facing word (`CLR.W -30258(A4)`); `LAB_0029` packs them into CHARACTERS where the game's loader (S_1 +0x1A18A..+0x1A1B6) reads A4+0x1742 / +0x1740 / +0x1744. Null when the
 * instructions are not found exactly once.
 */
export function parseStart(bcdfp: Uint8Array): { x: number; y: number; facing: number } | null {
  const P = [0x39, 0x7c, -1, -1, 0x89, 0xe4, 0x39, 0x7c, -1, -1, 0x89, 0xe6, 0x42, 0x6c, 0x89, 0xce];
  const hits: number[] = [];
  for (let i = 0; i + P.length <= bcdfp.length; i += 2) if (P.every((v, k) => v < 0 || bcdfp[i + k] === v)) hits.push(i);
  if (hits.length !== 1) return null;
  const w = (o: number) => (bcdfp[hits[0] + o] << 8) | bcdfp[hits[0] + o + 1], x = w(2), y = w(8);
  return x < 64 && y < 64 ? { x, y, facing: 0 } : null;
}

/** seed -> the game's 6-byte RNG state (the original seeds from the clock; any deterministic mapping will do) */
export function seedToRng(seed: number): string {
  let z = (seed >>> 0) + 0x9e3779b9; let out = '';
  for (let i = 0; i < 6; i++) { z = Math.imul(z ^ (z >>> 15), 0x85ebca6b) >>> 0; z = (z + 0x6d2b79f5) >>> 0; out += ((z >>> 8) & 0xff).toString(16).padStart(2, '0'); }
  return out;
}

export class BcState {
  sim!: BcSim;
  map = 1;
  seed: number;
  names = CLASS_NAMES.slice();
  /** absolute portrait index (0..35, bcdfo) per character */
  portraits = [0, 9, 18, 27];
  world: BcWorld;
  /** TempDungeons: the image each map was packed into when the party last left it (game-rules 23); null = never left, the original image is read */
  dungeon: (Uint8Array | null)[];
  constructor(world: BcWorld, seed: number) { this.world = world; this.seed = seed; this.dungeon = world.maps.map(() => null); }
}

function makeSim(world: BcWorld, seed: number): BcSim {
  return new BcSim({ tables: world.rules.tables, weaponBase: world.rules.weaponBase, scripts: world.rules.scripts, spells: world.rules.spells, plaqueText: world.rules.plaqueText, plateMatch: world.rules.plateMatch, sound: world.rules.sound, monsterFx: world.rules.monsterFx, seed: seedToRng(seed) }, 0);
}

/** the new-game party (docs 1.3) plus the 20-record starting kit when available. Hyp: kit item ids 1..20 in the table's order, 5 per character, in pack row 0 */
function newParty(sim: BcSim, world: BcWorld, drafts: CharDraft[]) {
  for (let k = 0; k < 4; k++) sim.a.setW(0x1e74 + 2 * k, k);   // the formation starts as the class order (code: bcdfp LAB_0024)
  sim.a.setW(0x1a14, 1);   // the spell book's character starts as the Cleric (code: bcdfp LAB_0024, -30238(A4) = 1)
  startingParty(world.rules.tables).forEach((c, k) => {
    const d = drafts[k], t = world.rules.tables;
    const [str, int, wis, dex, con] = d.stats;
    // armour = T1[DEX] + 6 + 2 (game-rules 8.8); the name is also written at rec+2 so a save carries it (code, 12 characters + NUL)
    sim.setChar(k, { ...c, str, int, wis, dex, con, ac: t.statBonusT1[dex] + 6 + 2 });
    const o = CH(k); for (let i = 0; i < 13; i++) sim.a.setB(o + 2 + i, i < d.name.length ? d.name.charCodeAt(i) : 0);
    // class-dependent bytes +0x46 = first book page, copied to +0x47, +0x48 = 1 (code; meaning hyp)
    sim.a.setB(o + 0x46, CLASS_FIRST_PAGE[k]); sim.a.setB(o + 0x47, CLASS_FIRST_PAGE[k]); sim.a.setB(o + 0x48, 1);
  });
  // only page 0 of each of the three books starts owned (game-rules A.1, code): pages 0, 5, 10
  if (sim.book) sim.book.owned = sim.book.pageHead.map((_h, p) => (CLASS_FIRST_PAGE.includes(p as 0 | 5 | 10) ? 1 : 0));
  if (!world.kit) return;
  // the new-game init (bcdfp +0x816..+0x98A, code): object ids 5i+1..5i+5 are character i's kit; id 5i+1 (chest armour, class 0x1B) goes to word +0x2C, 5i+2 (legs, 0x1C) to +0x24,
  // 5i+3 (the container, its child 5i+4 is already linked by the record) to the first container word +0x3A, 5i+5 (the weapon) to the hand word +0x1A; the carried weight is the sum of the
  // five records' word +8 (a long at +0xA4); +2 armour (both bytes +0x62 / +0x63) for the worn pieces (already part of `ac` above)
  world.kit.forEach((rec, i) => { for (let b = 0; b < 20; b++) sim.a.setB(OBJ(i + 1) + b, rec[b]); });
  for (let k = 0; k < 4; k++) {
    const o = CH(k), id = (n: number) => 5 * k + n;
    sim.a.setW(o + 0x2c, id(1)); sim.a.setW(o + 0x24, id(2)); sim.a.setW(o + 0x3a, id(3)); sim.a.setW(o + 0x1a, id(5));
    let wsum = 0; for (let n = 1; n <= 5; n++) wsum += sim.a.w(OBJ(id(n)) + 8);
    sim.a.setW(o + 0xa4, wsum >>> 16); sim.a.setW(o + 0xa6, wsum & 0xffff);
  }
}
const kitReserved = (world: BcWorld) => new Set(world.kit ? Array.from({ length: 20 }, (_, i) => i + 1) : []);

function enterMap(st: BcState, map: number, reserved: Set<number>) {
  const m = st.world.maps[map - 1]; if (!m) throw new Error(`no map ${map}`);
  loadMapInto(st.sim, m, reserved);
  st.sim.a.setB(0x1f12, lastRowOf(m));   // the last row byte the loader +0x18852 sets (the pack walks rows 0..it)
  st.map = map;
}

/** the image a map is read back from: the stored one, else the original (the user's bcdfs slot, or the synthetic map serialised) */
function mapImage(st: BcState, map: number): Uint8Array {
  return st.dungeon[map - 1] ?? st.world.slots?.[map - 1] ?? serializeMap(st.world.maps[map - 1]);
}
/**
 * The map switch of the stairs / teleporter follow-up `+0x16C62(map)` -> `+0x1A578(old, map)` (game-rules 23), run from inside the move by the sim's `mapLoader` hook: the current map
 * is packed with flag 1 (its records freed, its monster / 0x22 / 0x28 / 0x29 / type-5 events cancelled; every other queued event, the characters and what they carry stay) and stored
 * as that map's TempDungeons image; A4+0x1E5C = the new map; the new map's image is unpacked (ids from the free list, timers shifted by the time away). Then the code's own resets:
 * A4+0x1A1E cleared for maps 1-12 (+0x1A67E), +0x1A710: A4+0x1E60 / 0x1E80 / 0x1E82 cleared, screen mode A4+0x174A = 1. The ramp A4+0x1E62 is the sim's (`levelRamps`).
 */
function switchMap(st: BcState, map: number) {
  const sim = st.sim, a = sim.a;
  if (map < 1 || map > st.world.maps.length) { sim.note('map-change-ignored', { map }); return; }
  st.dungeon[st.map - 1] = packMap(a, true);
  a.setW(0x1e5c, map); st.map = map;
  unpackMap(a, mapImage(st, map));
  if (map <= 12) a.setW(0x1a1e, 0);
  for (const o of [0x1e60, 0x1e80, 0x1e82]) a.setW(o, 0);
  a.setW(0x174a, 1);
  sim.monsterIds = [];
  for (let i = 0; i < 4096; i++) for (let id = a.w(CELL(i & 63, i >> 6) + 2) & 0xfff, g = 0; id && g < 700; id = a.w(OBJ(id) + 0x12), g++) if (a.w(OBJ(id)) & 0x8000) sim.monsterIds.push(id);
  sim.note('map-loaded', { map });
}
const attach = (st: BcState) => { st.sim.mapLoader = m => switchMap(st, m); return st; };

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export interface BcView {
  tick: number; map: number; pose: { map: number; x: number; y: number; facing: number };
  party: { name: string; portrait: number; /** the book page open (+0x47) */ page: number; cls: number; level: number; xp: number; hp: number; maxHp: number; food: number; water: number; energy: number; alive: boolean; spells: number[]; hands: [number, number]; pack: number[];
    /** armour class, signed byte +0x62 (the panel's AC:) */ ac: number;
    /** the five memorised-spell bytes +0x49.. in line order, 0xFF = empty line (`spells` drops the empties) */ slots: number[];
    /** busy-hand bits +0x5F (bit 1 = hand box 0, bit 0 = hand box 1; the panel greys a busy hand) */ busy: number;
    /** item gfx number (record word 0, low byte) of `hands` / `pack`, 0 = empty: the panel's icon key */ handGfx: [number, number]; packGfx: number[];
    /** status-icon mask +0xFD40: bit i (0-5) = byte +0x82 + i non-zero, bit 1 also for +0x69, bit 6 = +0x8F */ status: number;
    /** inventory screen: the equipment page shown (+0x45, 0..2; `pack` is 3 pages of 6 words) and the open container (+0x44, 0xFF = none) */ invPage: number; openBox: number;
    /** the five container words +0x3A.. (bag boxes 0-3 and the chest box) and their gfx */ boxes: number[]; boxGfx: number[];
    /** the open container's capacity (record +0x10) and contents (chain +0x0C / +0x12, cell = byte +6), +0x11FDC */ boxCap: number; boxItems: { id: number; gfx: number; cell: number }[];
    /** the hp word +0x4E unsigned (the strip redraw tests it for zero only: a negative hp is drawn alive) */ hpWord: number;
    /** the hurt display (game-rules 25): count byte +0x60 (DamageCharacter adds 1, event 0x16 five ticks later takes 1), kind byte +0x61 (the face record shown), damage word +0x5C */ hurt: number; hurtKind: number; hurtDmg: number;
    /** the hit words +0x58 / +0x5A (hand box 0 / 1): the damage of the last hit, shown with the splat until the hit-ready event 0x15 clears it */ hits: [number, number];
    /** the five current stat bytes +0x64..+0x68 and their maxima +0x6E..+0x72, in the record's order (the game's character sheet +0x154C2 prints them): strength, wisdom,
     *  intelligence, constitution, dexterity (game-rules 1.1) */ stats: number[]; statsMax: number[];
    /** carried weight, the long +0xA4 */ weight: number;
    /** the disease and poison bytes +0x97 / +0x9A (0 = none; the sheet's status words) */ disease: number; poison: number }[];
  /** the compass word A4+0x1E28 (non-zero: the panel shows the facing letter instead of the skull, +0x148F6) */
  compass: boolean;
  /** what is on the square ahead */
  ahead: { x: number; y: number; wall: boolean; monsters: { id: number; gfx: number; hp: number }[]; structures: { id: number; type: number; state: number }[]; items: { id: number; gfx: number }[] };
  light: number; /** Wizard Sight, A4+0x1E2A (the F5 overview's gate) */ wizSight: number; resting: boolean; /** A4+0x1746 itself (2 = the whole party asleep: PlaySfx requests nothing) */ rest: number; /** A4+0x1A1A, the input dispatcher's busy word (game-rules 20.6: the glyph the renderer draws at view slot (1, 0), `+0x2348`; that writer is renderer code, not in the sim: the shell view rewrites it each frame, rules-rune.ts renderBusy, game-rules 27) */ busy: number; gameOver: boolean;
  /** A4+0x1E88 = 3: FORCEHAMMER has ended the game; the shell plays the epilogue (`ending.ts`, game-rules 24) after the game's victory page (S_1 `victoryText`, 11 lines) */
  won: boolean; victoryText: number; cursor: number; /** item gfx number (record word 0, low byte) of the cursor item, 0 when empty: the item icon is the mouse pointer */ cursorGfx: number;
  /** the party hold counter A4+0x1756 (> 0 = held: the sim drops commands; the input dispatcher's whitelist reads it, game-rules 17.5) */
  held: number;
  /** the party formation A4+0x1E74: character in each name-bar position (front-left, front-right, back-right, back-left as the game numbers its bars) */
  order: number[];
  /** the modal dialog code A4+0x1A26 (1 = a plaque text is up; the input dispatcher routes every press to the dialog's close, game-rules 17) */
  modal: number;
  /** the open plaque dialog: text index, line count, S_1 offset of its first line (the text itself is read from the user's files by the shell) */
  plaque: { index: number; count: number; off: number } | null;
  /** the typed-answer plate whose line is up (+0x15F4C): its text, whether it can be left, the player's line so far */
  plate: { index: number; count: number; off: number; leave: boolean; typed: string } | null;
  /** the scroll menu that is up (screen mode 10, the reader +0x10BCE in its loop): the reading character, the scroll (object id, gfx), its line ids (the S_2 name table A4-0x7DAA index) and level word +0x10 */
  reader: { char: number; item: number; gfx: number; lines: number[]; level: number } | null;
  /** the character picker (+0x10852) or the map pick (+0x3B94) that is up: what asked (routine, spell / scroll line / item effect), the per-position state bytes A4+0x1A07.. and
   *  face words A4+0x1A0C.., and for the map the overview's frame and tiles (rules-picker.ts) */
  picker: { kind: 'char' | 'map'; routine: number; spell?: number; line?: number; effect?: number; states: number[]; faces: number[]; /** A4+0x1A06 */ keyMode: number; frame?: MapFrame; tiles?: { col: number; row: number; tile: number }[] } | null;
  /** the message area, newest last: S_1 offset of the text (`+0x1F3A8`), colour 1 / 2, the speaking character's index when its name comes first */
  messages: { tick: number; off: number; colour: number; ch?: number }[];
  /** the spell book: null when the engine was loaded without the book tables */
  book: { pages: { page: number; owned: boolean; spells: { id: number; level: number; timer: number }[] }[] } | null;
  /** the squares in sight, depth 0 (own square) to 3 and lateral -1 (left) .. 1 (right) of the facing, in the walker's `project()` convention, each with its live contents */
  scene: BcSceneCell[];
}
/** one square of the live scene: structures carry the open bit of the door word (+0x0E bit 0) */
export interface BcSceneCell {
  depth: number; lateral: number; x: number; y: number;
  monsters: { id: number; gfx: number; hp: number }[];
  structures: { id: number; type: number; state: number; open: boolean }[];
  items: { id: number; gfx: number }[];
}
/** a live object of a square as its 20-byte on-disk record (the walker's entity record is built from these bytes) */
export interface BcEntity { id: number; monster: boolean; raw: number[] }
export const SCENE_DEPTH = 3;

const DIRS: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/** states made by `newGame` (not restored from a save): the shell view starts these at BlackCrypt's start-up (the intro and the main menu, game-rules 31) */
export const freshStates = new WeakSet<object>();
export const isFresh = (st: unknown) => !!st && typeof st === 'object' && freshStates.has(st);

/** the overview opened before any square of the area was recorded (Wizard Sight cast, no step yet): the frame is inside out and the draw loops of +0x3CE4 (`mapTiles`, ported
 *  as they are, unsigned 16-bit bounds) run 65,473 x 65,473 times, which froze the page; nothing recorded is drawn as nothing */
const noFrame = (f: MapFrame) => f.x0 > f.x1 || f.y0 > f.y1;

export const BcEngine = {
  id: 'blackcrypt',
  timing: { tickMs: TICK_MS },

  detect(files: FileSet): Detection | null {
    const need = ['bcdfs', 'bcdfp', 'bcdft'];
    if (!need.every(n => files.has(n))) return null;
    const ev = [`bcdfs ${files.size('bcdfs')} B`];
    if (files.size('bcdfs') !== BCDFS_SIZE) return null;
    const b = files.read('bcdfs')!;
    const off = (i: number) => ((b[4 * i] << 24) | (b[4 * i + 1] << 16) | (b[4 * i + 2] << 8) | b[4 * i + 3]) >>> 0;
    if (off(0) !== 0) return null;   // 13 ascending map offsets, the first is 0
    for (let i = 1; i < 13; i++) if (off(i) <= off(i - 1) || off(i) >= b.length) return null;
    return { engine: 'blackcrypt', variant: 'amiga', title: 'Black Crypt (Amiga)', evidence: [...ev, 'bcdfp', 'bcdft'] };
  },

  /** `rules` come from the shell / tests (the committed vectors or `rules-tables.json`): the engine itself reads only the maps and the starting kit from the user's files */
  load(files: FileSet, _variant: string, rules?: BcRulesData): BcWorld {
    if (!rules) throw new Error('BcEngine.load needs the rules data (use BcEngine.withRules)');
    const bcdfs = files.read('bcdfs'); if (!bcdfs) throw new Error('bcdfs missing');
    const maps = parseBcdfs(bcdfs), slots = bcdfsSlots(bcdfs);
    const p = files.read('bcdfp');
    let kit: Uint8Array[] | null = null;
    if (p && p.length >= KIT_OFFSET + 400) { kit = Array.from({ length: 20 }, (_, i) => p.slice(KIT_OFFSET + 20 * i, KIT_OFFSET + 20 * i + 20)); if (kit.some(r => r[0] !== 0)) kit = null; }
    return { rules, maps, kit, slots, start: p ? parseStart(p) : null };
  },
  /** the contract's `load(files, variant)` with the rules bound */
  withRules(rules: BcRulesData) { return { ...BcEngine, load: (f: FileSet, v: string) => BcEngine.load(f, v, rules) }; },

  /** `party`: the four created characters in class order (Fighter, Cleric, Magic User, Druid); default = the class templates. An invalid draft throws with every reason. */
  newGame(world: BcWorld, seed: number, opts: { map?: number; pose?: { x: number; y: number; facing: number }; party?: CharDraft[] } = {}): BcState {
    const st = new BcState(world, seed);
    st.sim = makeSim(world, seed);
    const map = opts.map ?? 1;
    const drafts = opts.party ?? defaultParty();
    if (drafts.length !== 4) throw new Error(`a party is four characters, got ${drafts.length}`);
    const problems = drafts.flatMap((d, k) => checkDraft(k, d).map(m => `${CLASS_TEMPLATES[k].name}: ${m}`));
    if (problems.length) throw new Error(`invalid party: ${problems.join('; ')}`);
    st.names = drafts.map(d => d.name); st.portraits = drafts.map((d, k) => portraitIndex(k, d));
    newParty(st.sim, world, drafts);
    enterMap(st, map, kitReserved(world));
    st.sim.a.setW(0x1e5c, map);
    attach(st);
    const p = opts.pose ?? (map === 1 ? world.start : null) ?? entrancePose(world.maps[map - 1]);   // another first map (tests, debug) has no start of its own
    st.sim.party(p.x, p.y, p.facing);
    activationScan(st.sim.a, st.sim.rng, st.sim.tick);
    freshStates.add(st);
    return st;
  },

  step(st: BcState, cmds: Cmd[] = []): BcEvent[] {
    const sim = st.sim;
    sim.step1(cmds);
    return sim.log.splice(0) as BcEvent[];   // a map change ran inside the step (sim.mapLoader -> switchMap) and logged 'map-loaded'
  },

  view(st: BcState): BcView {
    const a = st.sim.a, x = a.w(0x1742), y = a.w(0x1740), f = a.w(0x1744);
    const [dx, dy] = DIRS[f], ax = x + dx, ay = y + dy;
    const wall = (((a.w(CELL(x, y)) << 16 | a.w(CELL(x, y) + 2)) >>> 0) & (0x1000 << f)) !== 0;
    const ahead: BcView['ahead'] = { x: ax, y: ay, wall, monsters: [], structures: [], items: [] };
    if (ax >= 0 && ay >= 0 && ax < 64 && ay < 64) for (const id of st.sim.chain(ax, ay)) {
      const g = a.w(OBJ(id)), t = a.b(OBJ(id) + 5);
      if (g & 0x8000) ahead.monsters.push({ id, gfx: g, hp: a.sw(OBJ(id) + 8) });
      else if (t >= 0x10 && t !== 0x15) ahead.structures.push({ id, type: t, state: a.w(OBJ(id) + 0xe) });
      else ahead.items.push({ id, gfx: g });
    }
    const gfxOf = (id: number) => (id ? a.w(OBJ(id)) & 0xff : 0);
    const boxOf = (box: number) => {
      const boxItems: { id: number; gfx: number; cell: number }[] = [];
      if (box) for (let id = a.w(OBJ(box) + 0xc), g = 0; id && g < 32; id = a.w(OBJ(id) + 0x12), g++) boxItems.push({ id, gfx: gfxOf(id), cell: a.b(OBJ(id) + 6) });
      return { boxCap: box ? a.w(OBJ(box) + 0x10) : 0, boxItems };
    };
    const party = [0, 1, 2, 3].map(k => {
      const o = CH(k);
      return { name: st.names[k], portrait: st.portraits[k], page: a.b(o + 0x47), cls: a.w(o), level: a.b(o + 0x5e), xp: ((a.w(o + 0xa0) << 16) | a.w(o + 0xa2)) >>> 0, hp: a.sw(o + 0x4e), maxHp: a.sw(o + 0x50), food: a.sw(o + 0x52), water: a.sw(o + 0x54), energy: a.sw(o + 0x56),
        alive: a.sw(o + 0x4e) > 0, spells: [0, 1, 2, 3, 4].map(i => a.b(o + 0x49 + i)).filter(v => v !== 0xff), hands: [a.w(o + 0x1c), a.w(o + 0x1a)] as [number, number], pack: Array.from({ length: 18 }, (_, i) => a.w(o + 0x16 + 2 * i)),
        ac: (a.b(o + 0x62) << 24) >> 24, slots: [0, 1, 2, 3, 4].map(i => a.b(o + 0x49 + i)), busy: a.b(o + 0x5f),
        handGfx: [gfxOf(a.w(o + 0x1c)), gfxOf(a.w(o + 0x1a))] as [number, number], packGfx: Array.from({ length: 18 }, (_, i) => gfxOf(a.w(o + 0x16 + 2 * i))),
        status: [0, 1, 2, 3, 4, 5].reduce((m, i) => m | (a.b(o + 0x82 + i) ? 1 << i : 0), 0) | (a.b(o + 0x69) ? 2 : 0) | (a.b(o + 0x8f) ? 0x40 : 0),
        invPage: a.b(o + 0x45), openBox: a.b(o + 0x44), boxes: [0, 1, 2, 3, 4].map(i => a.w(o + 0x3a + 2 * i)), boxGfx: [0, 1, 2, 3, 4].map(i => gfxOf(a.w(o + 0x3a + 2 * i))),
        ...boxOf(a.b(o + 0x44) < 5 ? a.w(o + 0x3a + 2 * a.b(o + 0x44)) : 0),
        hpWord: a.w(o + 0x4e), hurt: a.b(o + 0x60), hurtKind: a.b(o + 0x61), hurtDmg: a.w(o + 0x5c), hits: [a.w(o + 0x58), a.w(o + 0x5a)] as [number, number],
        stats: [0, 1, 2, 3, 4].map(i => a.b(o + 0x64 + i)), statsMax: [0, 1, 2, 3, 4].map(i => a.b(o + 0x6e + i)), weight: ((a.w(o + 0xa4) << 16) | a.w(o + 0xa6)) >>> 0, disease: a.b(o + 0x97), poison: a.b(o + 0x9a) };
    });
    const scene: BcSceneCell[] = [];
    const [rx, ry] = DIRS[(f + 1) & 3];
    for (let depth = 0; depth <= SCENE_DEPTH; depth++) for (const lateral of [-1, 0, 1]) {
      const cx = x + dx * depth + rx * lateral, cy = y + dy * depth + ry * lateral;
      const cell: BcSceneCell = { depth, lateral, x: cx, y: cy, monsters: [], structures: [], items: [] };
      for (const e of BcEngine.entitiesAt(st, cx, cy)) {
        const g = (e.raw[0] << 8) | e.raw[1], t = e.raw[5];
        if (e.monster) cell.monsters.push({ id: e.id, gfx: g, hp: a.sw(OBJ(e.id) + 8) });
        else if (t >= 0x10 && t !== 0x15) cell.structures.push({ id: e.id, type: t, state: (e.raw[0xe] << 8) | e.raw[0xf], open: (e.raw[0xf] & 1) !== 0 });
        else cell.items.push({ id: e.id, gfx: g });
      }
      scene.push(cell);
    }
    const bk = st.sim.book;
    const book = bk ? { pages: bk.pageHead.map((head, page) => { const spells: { id: number; level: number; timer: number }[] = []; for (let id = head, g = 0; id !== 0xff && g < 8; id = bk.next[id], g++) spells.push({ id, level: bk.level[id], timer: bk.timers[id] }); return { page, owned: !!bk.owned[page], spells }; }) } : null;
    return { tick: st.sim.tick, map: st.map, pose: { map: st.map, x, y, facing: f }, party, ahead, wizSight: a.w(0x1e2a), light: a.w(0x1754), held: a.w(0x1756), order: [0, 1, 2, 3].map(k => a.w(0x1e74 + 2 * k)), modal: a.b(0x1a26), plaque: st.sim.plaque ? { ...st.sim.plaque } : null, plate: st.sim.plate ? { index: st.sim.plate.index, count: st.sim.plate.count, off: st.sim.plate.off, leave: st.sim.plate.leave, typed: st.sim.plate.typed } : null, picker: st.sim.picker ? { kind: st.sim.picker.kind, routine: st.sim.picker.routine, spell: st.sim.picker.spell, line: st.sim.picker.line, effect: st.sim.picker.effect,
      states: [0, 1, 2, 3].map(k => a.b(0x1a07 + k)), faces: [0, 1, 2, 3].map(k => a.w(0x1a0c + 2 * k)), keyMode: a.b(0x1a06),
      ...(st.sim.picker.kind === 'map' ? (() => { const frame = mapFrame(a); return { frame, tiles: noFrame(frame) ? [] : mapTiles(a, frame) }; })() : {}) } : null, reader: st.sim.reader ? { char: st.sim.reader.ch, item: st.sim.reader.item, gfx: gfxOf(st.sim.reader.item), lines: st.sim.reader.lines.slice(), level: st.sim.reader.level } : null, messages: st.sim.messages.map(m => ({ ...m })), compass: a.w(0x1e28) !== 0, resting: a.w(0x1746) !== 0, rest: a.w(0x1746), busy: a.w(0x1a1a), gameOver: st.sim.gameOver, won: st.sim.won, victoryText: VICTORY_TEXT, cursorGfx: a.w(0x1a22) ? gfxOf(a.w(0x1a22)) : 0, cursor: a.w(0x1a22), book, scene };
  },

  /**
   * Turn character `ch`'s open page (+0x47) to `page`: only an owned page, and only inside the character's own book (pages 0-4 / 5-9 / 10-14). Not harness-verified (the book UI
   * click paths are code-read only, game-rules A.1); returns whether the page was opened.
   */
  openPage(st: BcState, ch: number, page: number): boolean {
    const bk = st.sim.book; if (!bk || page < 0 || page >= bk.pageHead.length || !bk.owned[page]) return false;
    if (Math.floor(page / 5) !== Math.floor(CLASS_FIRST_PAGE[ch] / 5)) return false;
    st.sim.a.setB(CH(ch) + 0x47, page); return true;
  },
  /**
   * A page item read in the book (+0x0F3A0, code): the page's owned flag is set. **Stub:** which character may read it (item word +0xE), the page-chain order and whether the item is consumed
   * are not modelled; the caller decides. Returns false when there is no book or the page is already owned.
   */
  learnPage(st: BcState, page: number): boolean {
    const bk = st.sim.book; if (!bk || page < 0 || page >= bk.owned.length || bk.owned[page]) return false;
    bk.owned[page] = 1; return true;
  },

  /** every object on a square (monsters, structures, floor items) as raw records, chain order; empty off the map */
  entitiesAt(st: BcState, x: number, y: number): BcEntity[] {
    if (x < 0 || y < 0 || x >= 64 || y >= 64) return [];
    const a = st.sim.a;
    return st.sim.chain(x, y).map(id => ({ id, monster: (a.w(OBJ(id)) & 0x8000) !== 0, raw: Array.from({ length: 20 }, (_, i) => a.b(OBJ(id) + i)) }));
  },

  over: (st: BcState) => !!st.sim.gameOver,

  save(st: BcState): Uint8Array {
    const keys = [...st.sim.a.m.keys()].sort((p, q) => p - q);
    const rng = (st.sim.rng as unknown as { s: number[] }).s;
    const doc = { v: 1, engine: 'blackcrypt', seed: st.seed, map: st.map, names: st.names, portraits: st.portraits, gameOver: st.sim.gameOver, won: st.sim.won, monsterIds: st.sim.monsterIds, nextFixed: (st.sim as unknown as { nextFixed: number }).nextFixed,
      rng, book: st.sim.book, reader: st.sim.reader, picker: st.sim.picker, plate: st.sim.plate ? { ...st.sim.plate, typed: '' } : null, a4: { k: keys, b: keys.map(k => st.sim.a.m.get(k)!) },
      /** TempDungeons: the maps left behind (base64 images, null = untouched); saves before 2026-12 have none and read every map back as the original */
      dungeon: st.dungeon.map(img => (img ? b64(img) : null)) };
    return new TextEncoder().encode(JSON.stringify(doc));
  },
  restore(world: BcWorld, bytes: Uint8Array): BcState {
    const d = JSON.parse(new TextDecoder().decode(bytes));
    if (d.engine !== 'blackcrypt' || d.v !== 1) throw new Error('not a Black Crypt save');
    const st = new BcState(world, d.seed);
    st.sim = makeSim(world, d.seed); st.map = d.map; st.names = d.names; st.portraits = d.portraits ?? [0, 9, 18, 27];
    st.sim.a.m = new Map<number, number>(d.a4.k.map((k: number, i: number) => [k, d.a4.b[i]]));
    (st.sim.rng as unknown as { s: number[] }).s = d.rng;
    if (Array.isArray(d.dungeon)) d.dungeon.forEach((img: string | null, i: number) => { if (i < st.dungeon.length) st.dungeon[i] = img ? unb64(img) : null; });
    attach(st);
    st.sim.gameOver = d.gameOver; st.sim.won = d.won ?? false;
    // a game saved while its menu was up comes back playing: the game function clears A4+0x1E88 after every load (+0xD44A / +0xD4BC, game-rules 28); A4+0x1EB0 (a load
    // failed) is not saved and is cleared when the game function starts (+0xD430): a load from the game menu keeps the old value (the view writes it back)
    if (st.sim.a.w(0x1e88) === 1) st.sim.a.setW(0x1e88, 0);
    if (st.sim.a.w(0x1eb0)) st.sim.a.setW(0x1eb0, 0);
    st.sim.monsterIds = d.monsterIds; (st.sim as unknown as { nextFixed: number }).nextFixed = d.nextFixed; st.sim.book = d.book; st.sim.reader = d.reader ?? null; st.sim.picker = d.picker ?? null; st.sim.plate = d.plate ?? null; st.sim.textTable();
    return st;
  },

  coverage(): CoverageRow[] {
    return [
      { area: 'melee, weapons, swing timing', grade: 'harness' }, { area: 'monster behaviour VM, pursuit, ranged, activation, generators', grade: 'harness' },
      { area: 'death, loot, XP, level-up, DamageCharacter', grade: 'harness' }, { area: 'event queue, expiries', grade: 'harness' }, { area: 'party spells (9 + RAISE DEAD, TELEPORT), rays, 20 simple spells', grade: 'harness' },
      { area: 'doors, enter test, traps, plates, glyphs, pits, keys, item use, boss items', grade: 'harness', note: 'executor, glyph, pit, keys, shell are harnessed (pass 8)' },
      { area: 'the ending: FORCEHAMMER -> A4+0x1E88 = 3, the epilogue overlay bcdfu (ending.ts)', grade: 'harness', note: 'hand-over messages code; the warning page and save menu on BlackCrypt\'s menu screen harness, the save into the shell slots code (game-rules 26); the music harness (game-rules 30); the main menu after the epilogue code' },
      { area: 'vitals, hunger, weight, light counter', grade: 'harness' }, { area: 'map load from bcdfs', grade: 'code', note: 'records verbatim; runtime ids are sequential (hyp)' },
      { area: 'stairs / map change: the TempDungeons per-map store (pack +0x1900E, unpack +0x18852)', grade: 'harness', note: 'rules-mapstore.ts (game-rules 23): a map left is packed and read back as left (auto-map, doors, monsters, items, levers, timers frozen); the UI parts of +0x16C62 (banner, delay, redraw) are not modelled' },
      { area: 'starting kit and party', grade: 'hyp', note: 'bcdfp 0x585C records, ids 1-20' }, { area: 'rest, LIGHT', grade: 'code' },
      { area: 'spell book memorise / recharge', grade: 'harness', note: 'memoriseClick / rechargeTick; needs rules.spells (BcEngine.withRules); initial owned pages 0 / 5 / 10 code, page items (learnPage) stub' },
      { area: 'relative steps (strafe left / right)', grade: 'code', note: 'MoveParty +0x16CC4(rel): dir = (facing + rel) & 3, read from the disassembly; forward / back paths harness, the two side steps share them' },
      { area: 'wall switch click (0x6D)', grade: 'code', note: 'AdjustVitals(active, -2, -1, -1) + TriggerActionsAt(party square, 0x1D), read at +0xDD1C..+0xDD48' },
      { area: 'input: region lists, hit test, dispatcher, keyboard map, held-party whitelist (17.5)', grade: 'harness', note: 'rules-input.ts (game-rules 17); ui.ts maps it to commands' },
      { area: 'input: per-frame view hotspots from the drawn pieces', grade: 'hyp', note: 'drawn rect of the walker piece, door / lock at depth 1, alcove / plaque at depth 0 lateral 0 (17.3 index mapping hyp)' },
      { area: 'input: key gate timer unit', grade: 'hyp', note: '10 units of timer 1 = one 160 ms tick; type-ahead 9 (harness); no held-key repeat for the game keys' },
      { area: 'floor quadrant pick-up / drop (+0x11ADA), alcove put / take (+0x11BE6), the cursor item and its AdjustVitals costs', grade: 'harness', note: 'rules-floor.ts, 1,000 vectors incl. weight-plate and alcove triggers (game-rules 18.1); the cursor-class-0x2C event and the pit destination included' },
      { area: 'plaque, fountain / panel clicks, typed-answer plates', grade: 'harness', note: 'game-rules 19, 38; the question out of the manual is not asked (remake choice)' },
      { area: 'adventure-screen panel: art and positions', grade: 'code', note: 'panel.ts: S_1 draw tables / descriptors (scripts/extract_adventure_ui.py) and the S_2 region records the draw code reads; text offsets, HP bar, colours, mode-1 gradient read from the code' },
      { area: 'adventure-screen panel: portraits from bcdfo, skull without compass, static palette for non-strip sprites', grade: 'hyp' },
      { area: 'combat feedback: hurt face and number (+0x60 / +0x61 / +0x5C), hand-box hit splat, tombstone, gem slide, flight', grade: 'harness', note: 'rules-feedback.ts, feedback-view.ts (game-rules 25); frames per vertical blank hyp (bc-remake-feedback-timing)' },
      { area: 'inventory screen (mode 2): background, frames, crest, face / tab / page art, silhouettes, equipment pages, containers, cells, stipple, vitals bars', grade: 'code', note: 'panel-screens.ts from S_1 +0x14DAC / +0x23F5C / +0x15102 / +0x240F4 tables and the mode-2 region records' },
      { area: 'inventory: armour box position, tab-face stencil, per-type icon variants; spell book row text, ink and level column', grade: 'hyp', note: 'panel-screens.ts SCREEN_COVERAGE' },
      { area: 'inventory screen clicks: equipment and hand boxes (page search, two-wide bracers), container boxes, the 16 cells, the mouth (food, drink), page flip, tabs', grade: 'harness', note: 'rules-inventory.ts against the real +0xF0D6 (game-rules 18.2; 4,000 vectors incl. null controls)' },
      { area: 'equipment effects when an item is worn / removed (+0x18088), spell-page learning (+0xF3A0), plaque / face clicks', grade: 'open', note: 'the sim notes equip-effect-open / learn-page-open' },
      { area: 'cursor item drawn as the mouse pointer (the item icon, 24x24)', grade: 'hyp', note: 'drawn centred on the pointer in the shell view; the original pointer hotspot is not traced' },
      { area: 'spell-book screen: next character, next page, page strip, character tabs (+0xF548)', grade: 'harness', note: 'rules-book.ts against the real handler (game-rules 18.3); a row click memorises (memoriseClick, harness)' },
      { area: 'new-game start square, facing and formation: bcdfp LAB_004E / LAB_0024, packed by LAB_0029', grade: 'code', note: 'read from the user\'s bcdfp; game-rules 18.5' },
      { area: 'new-game starting kit: objects 1..20 at bcdfp+0x585E, chest / legs / container / weapon placement, weight', grade: 'code', note: 'bcdfp +0x816 read, game-rules 18.4; the other hand starts empty' },
      { area: 'sound player: PlaySfx, positional volume, monster sample tables, the vblank Paula driver', grade: 'harness', note: 'rules-sound.ts, 1,600 vectors with every custom-chip write (game-rules 20); monster step / attack calls harness through the move vectors' },
      { area: 'sound call sites (doors, switches, executor, bumps, damage, deaths, keys, pits, tablet box)', grade: 'code', note: 'game-rules 20.4' },
      { area: 'sound call sites: spell handlers, item use, Estoroth items, the weapon-box click (melee / wall swing)', grade: 'harness', note: 'game-rules 20.6: CastSpell, +0x12FEA and +0x13768 with PlaySfx hooked (3,480 vectors); typed-answer plate open (not in the sim); flight sfx 11 and the scroll routines: game-rules 21' },
      { area: 'weapon box: bow, throw (no projectile object: resolved at the click), zap, scroll reader, the click\'s cooldown tail (also at a wall)', grade: 'harness', note: 'rules-missile.ts, 5,400 vectors (game-rules 21); the flight animation and the hit number: game-rules 25' },
      { area: 'scroll menu screen (mode 10): the reader\'s loop, its regions (S_2 A4-0x71AC), parchment / rollers / line names / heading / level line, forced shut by A4+0x1E9E', grade: 'code', note: 'remake/scroll-menu.ts, game-rules 21.7; the click is split in two (clickPreview, then scrollReturn after the pick: harness pieces); the unroll timing is open; the line routines\' pickers: next rows' },
      ...PICKER_COVERAGE,
      { area: 'start-up: bcdfq intro, BlackCrypt main menu, configuration menu, bcdfp character creation screen', grade: 'harness', note: 'intro.ts, game-menu.ts, config-menu.ts, creation.ts (game-rules 31, 32); disk checks and write failures not modelled' },
      { area: 'character creation rules (newGame party)', grade: 'code', note: 'names, stats (min..20, pool 25), portraits; templates game-rules 1.3' },
    ];
  },
};

const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/**
 * The game the save-slot menu after FORCEHAMMER saves (game-rules 26, code): FORCEHAMMER sends the menu (message 7, menu 3) and saves (+0x18D00(0), +0x1957A(0)) before it
 * sets A4+0x1E88 = 3 (+0x7EC0), so the saved game is the world as FORCEHAMMER left it: Estoroth gone, stage A4+0x1A1E = 5 (a saved scalar), 0x1E88 = 0 (not saved; the game
 * function clears it on load, +0xD44A). The sim stops at FORCEHAMMER's return (the rest of that tick is skipped), so its image is that state with 0x1E88 = 3: this copy clears
 * it and `won`. Loading it plays on; FORCEHAMMER needs stage 4 (+0x7C48), so the ending cannot start again from it.
 */
export function endingSaveState(st: BcState): BcState {
  const c = BcEngine.restore(st.world, BcEngine.save(st));
  c.sim.a.setW(0x1e88, 0); c.sim.won = false;
  return c;
}

/** an item's record as a front end reads it (view only; not part of `view()`, which runs every frame): word 0 low byte, the name reference +2, "who can use" +4 low nibble
 *  (bit = class word, `+0x12B8C`), class +5, byte +7 (charges, or the class a container takes), weight +8, and +0x10 (portions of food, cells of a container) */
export interface BcItemInfo { id: number; gfx: number; nameRef: number; usable: number; cls: number; b7: number; weight: number; w10: number }
export function bcItemInfo(st: BcState, id: number): BcItemInfo | null {
  if (!id) return null;
  const a = st.sim.a, o = OBJ(id);
  return { id, gfx: a.w(o) & 0xff, nameRef: a.w(o + 2), usable: a.b(o + 4) & 15, cls: a.b(o + 5), b7: a.b(o + 7), weight: a.w(o + 8), w10: a.w(o + 0x10) };
}
/** the auto-map as recorded in the cells now (view only; scans the map, so call it only while a map is drawn): the squares of the party's area with their tile, from the
 *  same routine the overview uses (`mapTiles`), in map coordinates. Nothing recorded gives [] without running it (its loops do not end on an empty frame) */
export interface BcMapInfo { map: number; area: number; tiles: { x: number; y: number; tile: number }[]; party: { x: number; y: number; facing: number } }
export function bcMap(st: BcState): BcMapInfo {
  const a = st.sim.a, f = mapFrame(a), party = { x: a.w(0x1742), y: a.w(0x1740), facing: a.w(0x1744) & 3 };
  const tiles = noFrame(f) ? [] : mapTiles(a, f).slice(0, -1).map(t => ({ x: t.col - f.ox + f.x0, y: f.oy - t.row + f.y0, tile: t.tile }));   // the last entry is the party's arrow
  return { map: st.map, area: f.area >>> 16, tiles, party };
}

/** one event as a log line; `names` = the party's names by character (BcState.names, the creation screen's), else the class names of the default party */
export function describeEvent(e: BcEvent, names: readonly string[] = CLASS_NAMES): string {
  const n = (k: string) => String(e[k] ?? '');
  const who = (fallback = 'char') => { const k = e.ch as number; return (names[k] ?? '').trim() || CLASS_NAMES[k] || fallback; };
  switch (e.what) {
    case 'swing': return `${who()} swings: ${e.hit ? `hits for ${n('dmg')}` : 'misses'}`;
    case 'shot': case 'throw': return `${who()} ${e.what === 'shot' ? 'shoots' : 'throws'}: ${e.hit ? `hits monster #${n('P')} for ${n('dmg')}` : e.stuck ? 'the arrow sticks' : `lands at (${n('x')}, ${n('y')})`}`;
    case 'picker-open': return `${e.kind === 'map' ? 'map pick' : 'character picker'} opens (routine +0x${(e.routine as number).toString(16)})`;
    case 'picker-answer': return e.kind === 'map' ? `map pick: ${e.map ? `(${(e.map as number) >> 8}, ${(e.map as number) & 0xff})` : 'cancelled'}` : `picked: ${e.pick === 4 ? 'cancelled' : `position ${e.pick}`}`;
    case 'scroll-open': return `${who()} unrolls a scroll (${(e.lines as number[]).length} line(s))`;
    case 'scroll-close': return `scroll menu closed${e.forced ? ' (forced: A4+0x1E9E)' : ''}${e.tail ? `, cooldown ${n('cooldown')}` : ''}`;
    case 'scroll': return `${who()} reads a scroll: ${e.line === null || e.line === undefined ? 'nothing chosen' : `line ${n('line')}${e.cleared ? ' (used)' : ''}`}`;
    case 'monster-hit': return `monster #${n('P')} hits ${who()} for ${n('dmg')}`;
    case 'monster-dead': return `monster #${n('P')} dies`;
    case 'blocked': return `blocked (${n('why')})`;
    case 'door open': return 'the door opens';
    case 'trap': return 'a trap is sprung';
    case 'pickup': return `${who()} picks up item ${n('item')}`;
    case 'cast': return `${who()} casts spell ${n('spell')}`;
    case 'death': return `${who()} dies`;
    case 'game-over': return 'the party has fallen';
    case 'levelup': return `${who()} reaches level ${n('level')}`;
    case 'map-loaded': return `map ${n('map')}`;
    case 'sfx': case 'msfx': return '';   // the sound notes are for the audio layer (sound.ts), not the event log
    default: return e.what;
  }
}
void isMonster;
/** compile-time check that the engine satisfies the shell contract */
export const _contract: Engine<BcWorld, BcState, Cmd, BcEvent, BcView> = BcEngine;
