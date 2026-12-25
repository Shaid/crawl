/**
 * Wizardry 6 (Amiga) remake engine: the third implementation of tools/remake/engine.ts. A thin, UI-free layer over the harness-verified rules in `tools/wizardry6/*.ts`.
 * The party, the monster groups and every global the rules read live in one sparse byte image on the game's own A4 layout (`image.ts`: the relocated DATA hunk of the
 * user's `Bane`, SCENARIO.HDR, the maze blocks of scenario.dbs), so the rules run on it exactly as they ran in the Unicorn oracle. Combat runs through the verified round
 * (`CombatWorld.gameRound`, adopted over the engine's own memory: nothing is re-implemented); movement is `movement.ts tryMove` on the walker's level planes, followed by the
 * game's per-cell entity dispatch (`entities.ts dispatchEntities`), the scripted-spot test and the per-step world tick (`itemuse.ts stepTick`).
 * W6 is step based: a `step` consumes commands, never time; `step(st, [])` does nothing.
 *
 * Evidence grades in the notes as in docs/wizardry6/amiga/game-rules.md: harness = diffed against the retail 68k code, code = read from it, hyp = a guess, stub = the engine stands in.
 */
import { Mem, s16, type Effect } from '../combat';
import { CombatWorld, LAYOUT, type PartyPlan } from '../combat-sim';
import { W6Rng, levelsGained, levelUpAttributes, levelUpHpStamina, spellTierAfterLevel } from '../rules';
import { tryMove, rawWall, W6_NEW_GAME_START, type MoveResult } from '../movement';
import { livePlanes } from '../live-planes';
import type { CellPlanes } from '../evaluate-cell';
import { dispatchEntities, entityKind3, entityKind6, entityKind16, findEntity, markFired } from '../entities';
import {
  entityKind2, entityKind8, entityKind9, entityKind10, entityKind11, entityKind21, entityKind22, entityKind23, entityKind24,
  fountainDrink, fountainEnter,
} from '../entities2';
import { entityKind4, exploreEntry, scriptedTest, setRegion, zoneIndicator } from '../scripted';
import { encounterGroup, encounterMonster, getField } from '../randenc';
import { restParty, stepTick } from '../itemuse';
import { startEncounter, type EncounterIO } from '../encounter';
import { D as CS, SEC8_SIZE, W6PicBank, pickSlot, type W6SceneCtx, loadSlot, haveAllies, frameStep } from '../combat-screen';
import type { LootItem } from '../endcombat';
import { RD, roundEnd, roundStart, type RoundCtx, type RoundUi } from '../round-end';
import type { W6RoundText } from '../round-text';
import { VD } from '../victory';
import { giveItem } from '../divvy';
import { canAct, pickLock } from '../thief';
import { runPartyMenu, pictureBank, type PartyDeps, type PartyInfo, type PartyRun, type PartyTarget } from './party-run';
import type { PmPictures } from '../party-menu';
import { celsFromMazedata, type W6Cels } from '../msgwin';
import { loadGame, saveSize, SAVE, type LoadCtx, type LoadKind } from '../savegame';
import { W6Fonts, W6Screen, setupWindows, loadPortrait, statusTablesFrom } from '../screen';
import { emptyPcFile, partyAdd, partyRemove, pcRecord, readChargenTables, type ChargenTables } from '../chargen';
import { applyRuns, baseImage, codeHunk, dataHunk, diffRuns, freshMem, A4, L2_BASE, L2_STRIDE, L3_BASE, L3_STRIDE, LEVELS, SEC1, SEC2, SEC3, SEC4, SEC5, SEC6, SEC7 } from './image';
import { parseLevel, type W6Level } from './levels';
import { CLASS_NAMES, RACE_NAMES, STARTER_PARTY, writeCharacter, type CharTemplate } from './party';
import { EQUIP_CATEGORIES, equipFlow, readEquipTables, type EquipTables } from '../equip';
import type { Ctx } from '../planner';
import { commitMenu, runMenu, type MenuInfo, type MenuRun } from './menu';
import type { MenuWait } from '../combat-menu';
import { runNpc, talkLines, UNPORTED, type NpcInfo, type NpcRun } from './npc-run';
import { runCamp, campGate, canUse, campText, type CampInfo, type CampRun } from './camp-run';
import { runChest, CHEST_ADDR, type ChestScreenInfo, type ChestRun, type TreasureFlow } from './chest-run';
import type { ChestWait } from '../chest-screen';
import { runPuzzle, type PuzzleInfo, type PuzzleRun } from './puzzle-run';
import type { PuzzleWait } from '../puzzles';
import type { SheetWait } from '../sheet';
import { runOptions, runLevelUp, CONFIG_AT, CONFIG_LEN, type OptInfo, type OptRun, type LevelInfo, type LevelRun, type LevelDeps } from './options-run';
import { levelDue } from '../levelup';
import { readSheetClassTables, type SheetClassTables } from '../sheet-edit';
import { memberPick, type OptInput, type OptWait } from '../options-menu';
import { MenuBytes, inputMode } from './menu';
import { headlessNpcTarget, type NpcTarget } from './npc-run';
import type { CampWait } from '../camp-magic';
import { soundFile } from '../sound';
import { DELAY_STEP_MS, SceneClock, withPresentation } from '../sound-calls';
import type { NpcWait } from '../npc';
import type { Engine, FileSet, Detection, CoverageRow } from '../../remake/engine';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** the user's own files: exact sizes of the Amiga release (`Bane` is the executable, the rest the game's data files) */
export const REQUIRED: Record<string, number> = { 'Bane': 354372, 'scenario.dbs': 188980, 'scenario.hdr': 414 };

export interface W6World {
  base: Map<number, number>;
  scenario: Uint8Array;
  levels: W6Level[];
  /** the 14 class XP tables (scenario.dbs section 0: 16 big-endian longs each) */
  xp: number[][];
  /** message text by id (4000 + spell id = spell name, 5300 + trap id = trap name); absent = names fall back to ids */
  msg?: (id: number) => string | undefined;
  /** the creation tables read from the user's Bane at load (chargen.ts) */
  chargen?: ChargenTables;
  /** GRAVEYRD.EGA, the picture after a lost party (LAB_031D), when it is there: 4 planes of 0x2000 bytes */
  graveyard?: Uint8Array;
  /** the class tables of the EQUIP command's derived stats, read from the user's Bane at load (equip.ts) */
  equip?: EquipTables;
  /** the string the sheet's armour class is opened with (CODE+0x393f2, read from the user's Bane at load) */
  acOpen?: Uint8Array;
  /** the class tables of the sheet's skill pages and profession change, read from the user's Bane at load (sheet-edit.ts) */
  sheetClasses?: SheetClassTables;
  /** the roster file a new game starts from: the user's own pcfile.dbs when present, else an empty one in the game's layout */
  pcfile?: Uint8Array;
  /** the play screen's fonts and portraits (WFONT0..4.EGA, WPORT1..3.EGA) when the user's files hold them; the view draws the game's screen from them (screen.ts) */
  screenFiles?: { wfont: Uint8Array[]; wport: Uint8Array[]; mazedata?: Uint8Array; pics?: (Uint8Array | undefined)[] };
  /** the user's SOUND<NN>.SND files by the game's name (the shell's player, remake/sound.ts, reads them with scenario.dbs section 9); absent = silent */
  sounds?: Map<string, Uint8Array>;
}

export type Dir = 'forward' | 'back' | 'left' | 'right';
export type W6Cmd =
  | { kind: 'move'; dir: Dir }
  | { kind: 'turn'; by: 1 | -1 }
  /** debug: REST without the menu (LAB_0808, itemuse.ts restParty) */
  | { kind: 'camp' }
  /** the exploration options menu (LAB_0898, options-menu.ts; the command window's region 4 or Return): then takes menuKey / menuClick */
  /** `paced`: the rest screen waits for `restEnd` (the shell plays it); else a rest runs through at once */
  | { kind: 'options'; paced?: boolean }
  /** the end of a paced rest (options-run.ts RestInput) */
  | { kind: 'restEnd'; at: number }
  /** the configuration bytes A4-29902..-29897 (sound, delay, level, input mode, graphics mode) as the shell's title store kept them (the game keeps them in its scenario header) */
  | { kind: 'config'; bytes: number[] }
  /** the saved game (SAVEGAME.DBS layout, base64) as the shell's title store kept it: what the party menu's resume reads (game-rules 38) */
  | { kind: 'disk'; data: string }
  /** the player changed from keys (0) to the mouse (1) or back while no menu was open: the next menu opens in that mode */
  | { kind: 'device'; mouse: 0 | 1 }
  /** the roster file the shell kept (every character made in earlier games); taken only by a new game that has not begun */
  | { kind: 'roster'; data: string }
  /** debug: SPELL / USE (LAB_0898 cases 2 / 3) for member `who` without the menu: the cast or use (camp-magic.ts) then takes menuKey / menuClick */
  | { kind: 'cast'; who: number }
  | { kind: 'use'; who: number }
  | { kind: 'pickLock'; who: number }
  /** EQUIP (LAB_15F5) for member `who`: inventory row `slot` goes into the first category that offers it (or category `cat`); the rest is kept where the game still allows it */
  | { kind: 'equip'; who: number; slot: number; cat?: number }
  /** EQUIP for member `who` with category `slot` (0 main hand .. 7, see EQUIP_CATEGORIES) left empty and the rest kept */
  | { kind: 'unequip'; who: number; slot: number }
  /** combat orders for one member, used by the next `round` (an unordered member attacks the first living monster) */
  | { kind: 'plan'; member: number; plan: PartyPlan }
  /** the same order for every member (the shell's one-key run / hide) */
  | { kind: 'planAll'; plan: PartyPlan }
  | { kind: 'round' }
  /** the game's order menu (LAB_0C05, combat-menu.ts): a key as the game's getkey returns it (MENU_KEYS), or a click in screen pixels (320 x 200) */
  /** `round`: the fight's round the input was meant for; one that comes after that round's orders are complete is dropped (typed ahead at a menu not yet seen) */
  | { kind: 'menuKey'; key: number; polls?: number; round?: number }
  | { kind: 'menuClick'; x: number; y: number; polls?: number; round?: number }
  /** at a fountain (entity kind 25): member `who` drinks; `fountainLeave` ends the pick (the game's pick LAB_0768 returning -1) */
  | { kind: 'drink'; who: number }
  | { kind: 'fountainLeave' }
  /** in an NPC meeting (state 0x12): the member pick LAB_17D9 is not ported, this answers it (-1 = none); the menu takes menuKey / menuClick */
  /** debug / stub entry points for what the entity kinds would do */
  | { kind: 'encounter'; id?: number }
  | { kind: 'chest'; trapMask?: number; treasure?: number }
  /** debug: what entity kind 5 with operand `npc` does (state 0x12, the NPC meeting) */
  | { kind: 'meet'; npc: number }
  /** Esc at a typed line of a meeting (remake addition, the game has no such exit): ends a talk; at a question asked until it is answered the party turns back */
  | { kind: 'npcLeave' }
  /** Esc at the hand-out screen when an item that must be taken fits in nobody's pack (remake addition, the game has no way out): everything is put back, the treasure stays */
  | { kind: 'lootLeave' }
  | { kind: 'warp'; level: number; x: number; y: number; facing?: number }
  /** party formation from the roster (LAB_0410 add, LAB_0413 remove) and roster delete (LAB_125C) */
  | { kind: 'partyAdd'; slot: number }
  | { kind: 'partyRemove'; n: number }
  | { kind: 'rosterDelete'; slot: number }
  /** leave the roster screen with the formed party */
  | { kind: 'begin' };

export type W6Event = { tick: number; what: string; [k: string]: unknown };
/** 'chest': the treasure module LAB_1B3A (victory lines, chest, found items, hand-out; chest-run.ts) */
export type Mode = 'create' | 'explore' | 'combat' | 'chest' | 'fountain' | 'npc' | 'camp' | 'options' | 'levelup' | 'puzzle' | 'over';
export interface Pose { level: number; x: number; y: number; facing: number }

export interface FightInfo {
  round: number;
  scripted: boolean;
  /** monster ids of the groups as created at the start */
  ids: number[];
  /** orders given for the next round, by party slot */
  plans: (PartyPlan | null)[];
  /** the order menu of the coming round: the generator state it began from and the player's inputs so far (replayed on demand; absent in older saves = opened on the next input) */
  menu?: MenuInfo | null;
}
export interface ChestInfo {
  /** the module's replay (chest-run.ts): the generator state it began from, the player's inputs so far, the treasure record, where it was entered */
  screen: ChestScreenInfo;
  treasure: number;
  /** a treasure an entity kind 3 spot placed: the entity cursor of that spot */
  spot?: number;
}

export interface W6State {
  world: W6World;
  seed: number;
  tick: number;
  m: Mem;
  rng: W6Rng;
  mode: Mode;
  pose: Pose;
  /** where the party stood before its last step (the retreat after a successful run, hyp) */
  prev: Pose | null;
  fight: FightInfo | null;
  chest: ChestInfo | null;
  /** a fountain (entity kind 25) waiting for its member pick: the entity slot */
  fountain?: { idx: number; pick?: FountainPick } | null;
  /** an in-game puzzle in progress (entity kinds 12 / 13, puzzle-run.ts): the scan of the cell waits at its slot */
  puzzle?: PuzzleInfo | null;
  /** an NPC meeting in progress (state 0x12, npc-run.ts): the generator state it began from and the player's inputs so far */
  npc?: NpcInfo | null;
  /** SPELL / USE outside combat in progress (states 0x13 / 0x14, camp-run.ts): the generator state it began from and the player's inputs so far */
  camp?: CampInfo | null;
  /** the options menu in progress (LAB_0898, options-run.ts): the generator state it began from and the player's inputs so far */
  opts?: OptInfo | null;
  /** the level-up screens in progress (LAB_1705, options-run.ts `runLevelUp`) */
  lvl?: LevelInfo | null;
  /** the input mode the options menu and the camp picks start in (A4-18598 after the configuration; 1 = mouse, the engine's default) */
  mouse?: number;
  /** the roster file (PCFILE.DBS layout: 24-byte header, 16 x 432-byte records); its slot flags live in memory at A4-29122 as in the game */
  roster: Uint8Array;
  /** 'create' mode: the game's party menu in progress (party-run.ts) */
  pm?: PartyInfo | null;
  /** the saved game the options menu wrote last (SAVEGAME.DBS layout, base64): the game's disk file; null / absent = none */
  disk?: string | null;
  /** start options kept for `begin` */
  start?: { level?: number; x?: number; y?: number; facing?: number };
}
/** `start: 'create'` (the default) opens the roster screen with the game's character creation; `'stub'` (or a `party` of templates) starts in the dungeon with the engine's template party (party.ts) */
export interface W6NewGame { start?: 'create' | 'stub'; party?: CharTemplate[]; level?: number; x?: number; y?: number; facing?: number }

const G = (d: number): number => A4 + d;
/** the pause word A4-18604 as the game's start-up sets it (CODE+0x48c8); nothing else writes it */
const PAUSE_WORD = 16;
const ctx = (st: W6State): Ctx => ({ m: st.m, rng: st.rng, a4: A4 });
const P = (i: number): number => A4 - 17922 + i * 0x1b0;
const cstr = (m: Mem, a: number, max: number): string => { let s = ''; for (let k = 0; k < max; k++) { const c = m.u8(a + k); if (c === 0) break; s += String.fromCharCode(c); } return s; };

/** seed -> the three 16-bit words of the game's generator (`W6Rng`). The original seeds from the clock (its seed source was not traced, TODO w6-rng-seed), so any mapping is the engine's own: splitmix32. */
export function seedToRng(seed: number): [number, number, number] {
  let z = seed >>> 0;
  const next = (): number => {
    z = (z + 0x9e3779b9) >>> 0;
    let t = z; t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0; t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
    return (t ^ (t >>> 16)) >>> 0;
  };
  return [1 + (next() % 30268), 1 + (next() % 30306), 1 + (next() % 30322)];
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export const itemRecord = (w: W6World, id: number): Uint8Array => w.scenario.subarray(SEC1.off + id * SEC1.size, SEC1.off + (id + 1) * SEC1.size);
const be16 = (b: Uint8Array, o: number): number => (b[o] << 8) | b[o + 1];
export const itemRec = (w: W6World) => (id: number) => { const r = itemRecord(w, id); return { w28: be16(r, 28), b60: r[60], b69: r[69] }; };
export const lootItem = (w: W6World) => (id: number): LootItem => { const r = itemRecord(w, id); return { w20: be16(r, 20), b22: r[22], b23: r[23], w30: be16(r, 30), b59: r[59], b60: r[60], b61: r[61] }; };
const itemName = (w: W6World, id: number): string => { const r = itemRecord(w, id); let s = ''; for (let k = 0; k < 20 && r[k]; k++) s += String.fromCharCode(r[k]); return s || `#${id}`; };

/** scenario.dbs section 8: one 314-byte record per monster picture (the picture slots' layout, combat-screen.ts) */
export const SEC8 = { off: 0x290b4, size: SEC8_SIZE, count: 64 };
/** where the engine keeps the 12 scene-list entries LAB_0AB5 allocates (24 bytes each, 32 apart) */
export const SCENE_BASE = 0x4a0000;

/**
 * The monster rows shown, A4-15104: the game's 3D view redraw LAB_0554 sets it (1, or 0 when the depth-0 front-wall test at CODE+0x9244 / 0x9690
 * finds a wall). The remake reads the raw wall ahead instead (hyp: that every non-zero wall code clears it).
 */
export function frontRows(st: W6State): number {
  const L = level(st);
  return rawWall(L.planes, st.pose.x, st.pose.y, st.pose.facing) === 0 ? 1 : 0;
}

/** the combat screen's routines on the engine's memory without drawing (no pictures loaded; the generator is the game's) */
export function sceneCtxOf(st: W6State, hooks: { sound?: (n: number) => void; step?: () => void } = {}): W6SceneCtx {
  const sc = st.world.scenario;
  return {
    m: st.m, a4: A4, bank: new W6PicBank(), draw: new Uint8Array(0),
    io: {
      random: n => st.rng.random(n), redraw: () => st.m.w16(G(CS.rows), frontRows(st)), present: () => {}, sound: n => hooks.sound?.(n), wait: () => {}, step: () => hooks.step?.(),
      section8: p => (p >= 0 && p < SEC8.count ? sc.subarray(SEC8.off + p * SEC8.size, SEC8.off + (p + 1) * SEC8.size) : undefined),
      picFile: () => undefined,
    },
  };
}

/** the pictures a fight's bursts and missiles come from, [picture, slot] (loaded at the game's start, LAB_02B4); their section-8 records place them */
export const EFFECT_SLOTS = [[3, 0], [1, 1], [2, 2], [7, 3], [4, 7], [5, 8], [6, 9]] as const;
export function loadEffects(c: W6SceneCtx): void { for (const [pic, slot] of EFFECT_SLOTS) loadSlot(c, pic, slot); }

/** the loader the game's LoadRecord is: scenario section 4 (250 x 222 bytes) into the group's record slot; the picture slot pick LAB_098A (combat-screen.ts) */
function encounterIO(st: W6State): EncounterIO {
  const sc = st.world.scenario;
  return {
    loadMonster: (id, dest) => { for (let k = 0; k < SEC4.size; k++) st.m.w8(dest + k, sc[SEC4.off + id * SEC4.size + k]); },
    formation: pic => pickSlot(sceneCtxOf(st), pic) & 0xff,
    picture: () => undefined,
  };
}

/**
 * The planes the movement and the 3D view read, rebuilt from the maze block in memory (L2, scenario section 2): entity kinds 10, 21 and 23 edit it at
 * run time (walls +96 / +288, feature +504, orientation +888). The level JSON keeps the off-map fill and the region plane; each real region's cells
 * take the memory's fields at the region's origin (`live-planes.ts`; game-rules 21). Cached per state and level; an edit drops the cache. Saves carry
 * the memory, so the edits survive a reload.
 */
const PLANES = new WeakMap<W6State, Map<number, CellPlanes>>();
function planesOf(st: W6State, lv: number): CellPlanes {
  let per = PLANES.get(st);
  if (!per) { per = new Map(); PLANES.set(st, per); }
  let p = per.get(lv);
  if (p) return p;
  const L = st.world.levels[lv], src = L.planes, L2 = L2_BASE + lv * L2_STRIDE;
  p = livePlanes({ ...src, level: lv, region: src.region ?? [] }, L.origin, off => st.m.u8(L2 + off));
  per.set(lv, p);
  return p;
}
/** the 3D view's planes for the party's level, as the view renderer LAB_0554 reads them (the maze block in memory) */
export const viewPlanes = (st: W6State): CellPlanes => planesOf(st, st.pose.level);
/** run a handler that may edit the maze block; the cached walls are dropped and `map-changed` reported only when its bytes changed */
function mapEdit(st: W6State, kind: number, emit: Emit, fn: () => void): void {
  const blk = L2_BASE + st.pose.level * L2_STRIDE, n = 1346, before = new Uint8Array(n);
  for (let k = 0; k < n; k++) before[k] = st.m.u8(blk + k);
  fn();
  for (let k = 0; k < n; k++) if (st.m.u8(blk + k) !== before[k]) { PLANES.get(st)?.delete(st.pose.level); emit('map-changed', { kind }); return; }
}
/** the level with its live walls */
export const level = (st: W6State): W6Level => ({ ...st.world.levels[st.pose.level], planes: planesOf(st, st.pose.level) });
const regionAt = (L: W6Level, x: number, y: number): number => L.planes.region?.[y * L.width + x] ?? -1;

/** write the party position into the game's globals (level, region, local x/y, facing, absolute maze x/y, the level-block pointers) */
function syncPose(st: W6State): void {
  const m = st.m, L = level(st), { x, y } = st.pose;
  const region = regionAt(L, x, y), o = L.links.regionOrigin[region];
  m.w16(G(-18340), st.pose.level);
  m.w16(G(-18330), region < 0 ? 0 : region);
  m.w16(G(-18334), o ? x - o.x : 0); m.w16(G(-18332), o ? y - o.y : 0);
  m.w16(G(-18328), st.pose.facing);
  m.w16(G(-18338), L.origin.x + x); m.w16(G(-18336), L.origin.y + y);
  m.w32(G(-18462), L2_BASE + st.pose.level * L2_STRIDE);
  m.w32(G(-18458), L3_BASE + st.pose.level * L3_STRIDE);
  m.w32(G(-18306), G(-15102));
}

/** LAB_073F (CODE+0x103e8): the level load. The transient trigger table is reloaded from the persistent one, the scripted-spot bit-map is cleared and each armed spot floods its region. */
function enterLevel(st: W6State, lv: number): void {
  const m = st.m;
  st.pose.level = lv;
  syncPose(st);
  m.w16(G(-18312), 0xffff);   // LAB_0741 CODE+0x1045a (the level load's body, beside the trigger-table copy): no facing-gated entity pending
  scanFromStart(st);          // CODE+0x10482
  for (let k = 0; k < 10; k++) m.w8(G(-18290) + lv * 10 + k, m.u8(G(-30310) + lv * 10 + k));
  for (let k = 0; k < 96; k++) m.w8(G(-18018) + k, 0);
  if (lv !== 8) m.w16(G(-18136), 0);   // CODE+0x10584: the water word lives on level 8 only
  const c = ctx(st), blk = L2_BASE + lv * L2_STRIDE;
  for (let r = 0; r < 12; r++) for (let k = 0; k < 5; k++) {
    const sx = getField(c, blk + 1274, r * 5 + k, 3), sy = getField(c, blk + 1298, r * 5 + k, 3);
    if (sx + sy > 0) setRegion(c, r, sx, sy, 1);
  }
}

const doorsFromMem = (m: Mem): number[] => [0, 1, 2, 3].map(d => m.u16(G(-18146 + 2 * d)));
const setDoors = (m: Mem, d: number[]): void => d.forEach((v, k) => m.w16(G(-18146 + 2 * k), v));

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
type Emit = (what: string, extra?: Record<string, unknown>) => void;

/** the sound calls among a routine's effects: JT -32634(n) and the sample loaders (LAB_057F and its copies) become `sound` events in call order
 *  (remake/sound.ts plays them through the harness-verified player, game-rules 27) */
function soundFx(fx: readonly Effect[], emit: Emit, routine: string): void {
  for (const [name, hex] of fx) {
    if (name === 'jt-32634') emit('sound', { n: parseInt(hex.slice(0, 4), 16), routine });
    else if (name === 'LAB_057F' || name === 'LAB_0979' || name === 'LAB_1737' || name === 'LAB_1DA9') emit('sound', { sample: parseInt(hex.slice(0, 4), 16), routine: name });
  }
}

function emitFx(st: W6State, fx: Effect[], emit: Emit): void {
  soundFx(fx, emit, 'fx');
  for (const [name, hex] of fx) {
    // `routine`: which of the game's printers shows it (msgwin.ts): 'box' = the message box LAB_05B1(id, mode), 'strip' = the row-18 line LAB_078D
    if (name === 'LAB_05B1') emit('message', { id: parseInt(hex.slice(0, 4), 16), text: st.world.msg?.(parseInt(hex.slice(0, 4), 16)), routine: 'box', mode: parseInt(hex.slice(4, 8) || '0', 16) });
    else if (name === 'LAB_078D') emit('message', { id: parseInt(hex.slice(0, 4), 16), text: st.world.msg?.(parseInt(hex.slice(0, 4), 16)), routine: 'strip' });
    else if (name === 'LAB_0A1E') emit('member-died', { member: parseInt(hex.slice(0, 4), 16), name: charName(st.m, parseInt(hex.slice(0, 4), 16)) });
  }
}

/**
 * Tests and the view oracle only (no command reaches it): run the handler of map-editing slot `slot` (kinds 10, 21, 23) of the party's level as the
 * dispatcher would with its cursor on it, whatever its trigger flags say; the wiring is the scan's (`mapEdit`, the events). Game-rules 21.4.
 */
export function runMapEditSlot(st: W6State, slot: number): W6Event[] {
  const ev: W6Event[] = [], emit: Emit = (what, extra) => { ev.push({ tick: 0, what, ...extra }); };
  const kind = st.m.u8(L3_BASE + st.pose.level * L3_STRIDE + 864 + slot);
  const name = ({ 10: 'LAB_05F1', 21: 'LAB_0643', 23: 'LAB_066A' } as Record<number, string>)[kind];
  if (!name) throw new Error(`slot ${slot} is kind ${kind}, not a map edit`);
  syncPose(st);
  st.m.w16(G(-18148), slot);
  runEntity(st, emit, name, []);
  return ev;
}

function charName(m: Mem, i: number): string { return cstr(m, P(i), 10); }
const partySize = (m: Mem): number => s16(m.u16(G(-15306)));

/** the entity kinds the engine runs. Kinds 3, 4, 5, 6, 16 are harness-verified; 1 and 7 are the position / door arms of the walker's own `arrive`; the others are STUBS (an event is reported, nothing happens). */
function runEntity(st: W6State, emit: Emit, name: string, fx: Effect[], args?: string): void {
  const before = condsOf(st);
  runEntityBody(st, emit, name, fx, args);
  deaths(st, before, emit);
}
function runEntityBody(st: W6State, emit: Emit, name: string, fx: Effect[], args?: string): void {
  const c = ctx(st), m = st.m, B = L3_BASE + st.pose.level * L3_STRIDE;
  const idx = s16(m.u16(G(-18148)));
  switch (name) {
    case 'LAB_05D4': {   // kind 1: teleport. Sub-type 3 and anything above 6 do nothing; the mark mode is bits 10-11 of the entity word; the facing is never written.
      const sub = m.u16(B + 2 * idx), w = m.u16(B + 576 + 2 * idx);
      if (sub === 3 || sub > 6) return;
      markFired(c, (w >> 10) & 3);
      const dest = level(st).links.teleportDest[idx];
      if (!dest) { m.w16(G(-18610), 9); return; }
      setDoors(m, [0, 0, 0, 0]);
      emit('teleport', { to: dest.level === st.pose.level ? null : dest.level, x: dest.x, y: dest.y });
      st.pose = { level: dest.level, x: dest.x, y: dest.y, facing: st.pose.facing };
      return;
    }
    case 'LAB_05EA': {   // kind 7: per-direction door state; the mark mode is bits 5-6 of the operand byte
      const w = m.u16(B + 576 + 2 * idx);
      setDoors(m, [0, 1, 2, 3].map(d => (w >> (d * 2)) & 3));
      markFired(c, (m.u8(B + 1584 + idx) >> 5) & 3);
      return;
    }
    case 'LAB_05DA': entityKind3(c, fx); return;
    case 'LAB_062B': entityKind16(c, fx); return;
    case 'LAB_0685': entityKind6(c); return;
    // kind 4 marks itself fired before the cursor moves on (LAB_05CD at CODE+0xcfb4, bits 4-5 of its word); the port only logs that call, so it is made here
    case 'LAB_062F': markFired(c, (m.u16(B + 576 + 2 * idx) >> 4) & 3); entityKind4(c, fx); return;
    case 'LAB_05B1': fx.push(['LAB_05B1', args ?? '']); return;
    // pass 15 (game-rules §20, entities2.ts): harness-verified handlers; their presentation calls become events here
    case 'LAB_0695': entityKind24(c); return;
    case 'LAB_0664': { const f = shotFx(st); entityKind22(c, f); entityEvents(st, f, fx, emit); return; }
    case 'LAB_05F6': { const f = shotFx(st); entityKind11(c, f); entityEvents(st, f, fx, emit); return; }
    case 'LAB_066A': { const f = shotFx(st); mapEdit(st, 23, emit, () => entityKind23(c, f)); entityEvents(st, f, fx, emit); return; }
    case 'LAB_05F1': { const f = shotFx(st); mapEdit(st, 10, emit, () => entityKind10(c, f)); entityEvents(st, f, fx, emit); return; }
    case 'LAB_0643': {
      // LAB_0632 hands the region resolver an uninitialised local as its start region (any 0..11 finds the same cell); the party's region stands in
      const f = shotFx(st); mapEdit(st, 21, emit, () => entityKind21(c, f, { junk: () => s16(m.u16(G(-18330))) })); entityEvents(st, f, fx, emit); return;
    }
    case 'LAB_05E0': { const f = shotFx(st); entityKind8(c, f); entityEvents(st, f, fx, emit); return; }
    case 'LAB_061D': { const f = shotFx(st); entityKind9(c, f); entityEvents(st, f, fx, emit); return; }
    case 'LAB_05BB': {
      const f = shotFx(st);
      entityKind2(c, f);
      entityEvents(st, f, fx, emit);
      if (s16(m.u16(G(-18610))) === 8) return;
      // the handler moved / turned the party in the game's globals: the engine's pose follows (absolute maze cell -> the level's dense grid)
      const L = level(st), facing = m.u16(G(-18328)) & 3, x = s16(m.u16(G(-18338))) - L.origin.x, y = s16(m.u16(G(-18336))) - L.origin.y;
      if (x !== st.pose.x || y !== st.pose.y) emit('pushed', { x, y });
      if (facing !== st.pose.facing) emit('spun', { facing });
      st.pose = { level: st.pose.level, x, y, facing };
      return;
    }
    case 'LAB_0674': case 'LAB_068C':
      if (!st.world.msg) { emit('entity-unmodelled', { routine: name, kind: m.u8(B + 864 + idx) }); return; }   // nothing to show and nothing to compare with
      beginPuzzle(st, name === 'LAB_0674' ? 12 : 13, emit); return;
    case 'LAB_069B': if (fountainEnter(c, fx)) st.fountain = { idx }; return;
    default: emit('entity-unmodelled', { routine: name, kind: m.u8(B + 864 + idx) });
  }
}

/**
 * What the game's view showed at a point of a scan: the pose and the walls (`planes`, built when asked for). The handlers redraw the view (JT -32358) between
 * their moves, delays and boxes, so the shell plays the scan's `view`, `wait` and `message` events in order (view-factory.ts); the state is already past them.
 */
export interface ViewShot { pose: Pose; planes: () => CellPlanes }
function viewShot(st: W6State): ViewShot {
  const m = st.m, lv = s16(m.u16(G(-18340))), L = st.world.levels[lv], src = L.planes, blk = L2_BASE + lv * L2_STRIDE;
  const pose: Pose = { level: lv, x: s16(m.u16(G(-18338))) - L.origin.x, y: s16(m.u16(G(-18336))) - L.origin.y, facing: m.u16(G(-18328)) & 3 };
  const bytes = Uint8Array.from({ length: 1346 }, (_, k) => m.u8(blk + k));
  let p: CellPlanes | null = null;
  return { pose, planes: () => (p ??= livePlanes({ ...src, level: lv, region: src.region ?? [] }, L.origin, off => bytes[off] ?? m.u8(blk + off))) };
}
/** a handler's effect list that takes a picture of the view at each redraw */
type ShotFx = Effect[] & { shots: Map<Effect, ViewShot>; lost: Map<Effect, number> };
function shotFx(st: W6State): ShotFx {
  const f = [] as unknown as ShotFx;
  f.shots = new Map(); f.lost = new Map();
  let hp: number[] | null = null;   // LAB_060E reads its two texts, takes the points off, then prints the line: what a member lost is the difference
  f.push = (...es: Effect[]) => {
    for (const e of es) {
      f[f.length] = e;
      if (e[0] === 'jt-32358') f.shots.set(e, viewShot(st));
      else if (e[0] === 'jt-32676' && e[1].startsWith('146f')) hp = Array.from({ length: 6 }, (_, i) => st.m.u16(P(i) + 24));
      else if (e[0] === 'LAB_0600' && hp) { const w = parseInt(e[1].slice(0, 4), 16); f.lost.set(e, hp[w]! - st.m.u16(P(w) + 24)); hp = null; }
    }
    return f.length;
  };
  return f;
}

/** the presentation calls of the pass-15 handlers: the message box / row-18 line go through `emitFx` in their place, the message-window lines and the notice become events */
function entityEvents(st: W6State, f: ShotFx, fx: Effect[], emit: Emit): void {
  const id = (h: string): number => parseInt(h.slice(0, 4), 16), text = (n: number) => st.world.msg?.(n) ?? '';
  let ids: number[] = [];
  /** one centred line of the hazards' window (LAB_0600: the words with a space between, each in its pen) */
  const line = (n: number, parts: { text: string; pen: number }[]) => emit('message', { id: n, text: text(n), routine: 'window', parts });
  for (const e of f) {
    const [name, hex] = e;
    if (name === 'LAB_05B1' || name === 'LAB_078D') { fx.push(e); emitFx(st, fx, emit); fx.length = 0; }
    else if (name === 'jt-32358') emit('view', { shot: f.shots.get(e) });
    else if (name === 'LAB_0784') emit('wait', { units: id(hex) });
    else if (name === 'jt-32676') ids.push(id(hex));
    else if (name === 'LAB_0600' && ids.length) {
      const who = { text: charName(st.m, id(hex)), pen: 1 }, lost = f.lost.get(e);
      line(ids[0]!, lost !== undefined ? [who, { text: text(ids[0]!), pen: 5 }, { text: String(lost), pen: 5 }, { text: text(ids[1] ?? 0), pen: 5 }] : [who, { text: text(ids[0]!), pen: 6 }]);
      ids = [];
    } else if (name === 'jt-32466' && ids.length) { line(ids[0]!, [{ text: text(ids[0]!), pen: 5 }]); ids = []; }   // 0x808: everyone is spared (its pen: hyp)
    else if (name === 'LAB_1B83') line(id(hex), [{ text: text(id(hex)), pen: 5 }]);
    else if (name === 'LAB_05DF') { emit('notice', { member: id(hex), name: charName(st.m, id(hex)), format: text(0x7f8) }); emit('wait', { units: st.m.u16(G(-18604)) }); }
    else soundFx([e], emit, 'entity');
  }
}
/** members who died since `before` (their conditions then) */
const condsOf = (st: W6State): number[] => Array.from({ length: partySize(st.m) }, (_, i) => st.m.u8(P(i) + 417));
function deaths(st: W6State, before: number[], emit: Emit): void {
  before.forEach((c0, i) => { if (c0 < 3 && st.m.u8(P(i) + 417) >= 3) emit('member-died', { member: i, name: charName(st.m, i) }); });
}

/**
 * the per-cell entity scan LAB_06B6 followed by what its handlers asked for (a teleport re-scans at the destination, an encounter ends the scan). A puzzle
 * stops it at its slot (mode 'puzzle'); with `resume` it goes on behind that slot
 */
function scanCell(st: W6State, emit: Emit, resume = false): 'go' | 'stop' | 'handed' {
  const m = st.m;
  {
    let curLevel = st.pose.level;
    if (!resume) {
      syncPose(st);
      m.w16(G(-18610), 5);
    }
    const fx: Effect[] = [];
    let first: ViewShot | null = resume ? null : viewShot(st);   // what the view shows while the scan begins
    dispatchEntities(ctx(st), (name, f, args) => {
      if (first) { emit('view', { shot: first }); first = null; }
      const before = `${st.pose.level},${st.pose.x},${st.pose.y}`;
      runEntity(st, emit, name, f, args);
      emitFx(st, fx, emit); fx.length = 0;   // each slot's text in its place among the scan's moves
      if (`${st.pose.level},${st.pose.x},${st.pose.y}` !== before) {
        // a teleport: the game's scan restarts at the destination (the handler clears the continue flag, -10918)
        m.w16(G(-10918), 0);
        if (st.pose.level !== curLevel) { curLevel = st.pose.level; enterLevel(st, curLevel); } else syncPose(st);
        m.w16(G(-18148), m.u8(L3_BASE + st.pose.level * L3_STRIDE + 1728 + m.u16(G(-18330))));
      }
    }, fx, { resume, paused: () => !!st.puzzle });
    emitFx(st, fx, emit);
    if (st.puzzle) { st.mode = 'puzzle'; return 'handed'; }
    const state = s16(m.u16(G(-18610)));
    if (state === 8) { st.fountain = null; st.mode = 'over'; emit('party-wiped'); return 'handed'; }   // LAB_078E: a pusher off the map, a deadly pit
    if (st.fountain) { st.mode = 'fountain'; emit('fountain'); return 'handed'; }   // the drink prompt (in the game inside the handler, before later slots of the cell: hyp that nothing else waits there)
    if (state === 5) return 'go';
    if (state === 10 || state === 0x12) return 'stop';
    if (state === 0x15) { treasureSpot(st, emit); return 'handed'; }
    m.w16(G(-18610), 5);   // 9: the scan ended
    return 'go';
  }
}

/**
 * State 0x15 (entity kind 3, a treasure spot; game-rules §20.3): the top-level dispatcher's LAB_1B3A runs the treasure step LAB_1DA4 -> LAB_1D76,
 * which reads scenario section 7 record -15296; its byte 39 > 0 makes it a chest first (the chest screen LAB_1D5C: trap from the record, -3128 =
 * byte 39 - 1), else the roll runs at once; LAB_1D52 then clears the spot's flag. Leaving the chest skips the roll and LAB_1D52.
 */
function treasureSpot(st: W6State, emit: Emit): void {
  const m = st.m, id = s16(m.u16(G(-15296))), spot = s16(m.u16(G(-18148)));
  m.w16(G(-18610), 5);
  if (id === -1) { m.w16(G(-18148), spot + 1); toExplore(st, emit, false); return; }   // LAB_1B3A with no record: the cursor goes on
  beginTreasure(st, 'spot', emit, { spot });
}

/** LAB_0768(0x7ff, 1), the fountain's member pick, replayed over the engine's memory (options-menu.ts, harness): the picked member, -1 = done, or its wait */
export interface FountainPick { inputs: OptInput[]; mouse: number }
export function runFountainPick(st: W6State, pick: FountainPick, target?: NpcTarget): { wait: OptWait | null; who: number } {
  const msg = (id: number) => st.world.msg?.(id), t = target ?? headlessNpcTarget(msg), m = new MenuBytes(st.m);
  m.w16(G(-18598), pick.mouse);
  const keys = msg(0x7d1) ?? '';
  if (m.u8(G(-10874)) === 0) for (let k = 0; k <= keys.length; k++) m.w8(G(-10874) + k, k < keys.length ? keys.charCodeAt(k) & 0xff : 0);
  const g = memberPick({ s: t.screen, ws: t.windows, m, a4: A4, msg, random: () => 0, fx: [] }, 0x7ff, 1);
  let r = g.next();
  for (const i of pick.inputs) { if (r.done) break; inputMode(m, i); r = g.next(i); }
  return r.done ? { wait: null, who: r.value } : { wait: r.value, who: -1 };
}
function doFountainInput(st: W6State, input: OptInput, emit: Emit): void {
  const f = st.fountain!, pick = { inputs: [...(f.pick?.inputs ?? []), input], mouse: f.pick?.mouse ?? st.mouse ?? 1 };
  st.mouse = 'click' in input ? 1 : 0;
  // a party of one is never asked: LAB_0768 answers 0 at once and LAB_069B's loop would not end (engine choice: one drink a key, Esc leaves)
  if (partySize(st.m) < 2) return doFountain(st, 'key' in input && input.key !== 13 ? { kind: 'fountainLeave' } : { kind: 'drink', who: 0 }, emit);
  const r = runFountainPick(st, pick);
  if (r.wait) { f.pick = pick; return; }
  f.pick = { inputs: [], mouse: st.mouse };
  doFountain(st, r.who < 0 ? { kind: 'fountainLeave' } : { kind: 'drink', who: r.who }, emit);
}
/** at a fountain: one member drinks (LAB_069B's loop body) or the pick ends */
function doFountain(st: W6State, cmd: W6Cmd, emit: Emit): void {
  const m = st.m, c = ctx(st), f = st.fountain!;
  if (cmd.kind === 'fountainLeave') { st.fountain = null; st.mode = 'explore'; emit('fountain-left'); loopTick(st, emit); return; }
  if (cmd.kind !== 'drink') return;
  if (cmd.who < 0 || cmd.who >= partySize(m)) { emit('refused', { why: 'no such member', cmd: cmd.kind }); return; }
  syncPose(st);
  m.w16(G(-18148), f.idx);
  const before = m.u8(P(cmd.who) + 417), fx: Effect[] = [];
  fountainDrink(c, cmd.who, fx);
  soundFx(fx, emit, 'entity');
  const res = fx.find(e => e[0] === 'LAB_069A');
  const id = res ? parseInt(res[1].slice(0, 4), 16) : 0;
  emit('drink', { who: cmd.who, name: charName(m, cmd.who), result: id, text: st.world.msg?.(id) });
  if (before < 3 && m.u8(P(cmd.who) + 417) >= 3) emit('member-died', { member: cmd.who, name: charName(m, cmd.who) });
  if (!Array.from({ length: partySize(m) }, (_, i) => m.u8(P(i) + 417)).some(x => x < 3)) { st.fountain = null; st.mode = 'over'; emit('party-wiped'); }
}

// ---- the in-game puzzles (entity kinds 12 / 13, game-rules 44). What is right is never in an event, the view, a save or an error message ----------------------------
export function puzzleRun(st: W6State, info: PuzzleInfo = st.puzzle!): PuzzleRun { return runPuzzle(st.m, info, id => st.world.msg?.(id)); }
function puzzleWaitOf(st: W6State): PuzzleWait | null { try { return st.puzzle ? puzzleRun(st).wait : null; } catch { return null; } }
/** the scan reached a puzzle: it runs to its first wait (then `st.puzzle` stops the scan), or through at once when it asks nothing (the party faces another side) */
function beginPuzzle(st: W6State, kind: 12 | 13, emit: Emit): void {
  const info: PuzzleInfo = { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1, kind, then: 'step' };
  const run = puzzleRun(st, info);
  emitFx(st, run.fx, emit);
  if (run.done) { commitPuzzle(st, run); return; }
  st.puzzle = info;
  emit('puzzle', { form: kind === 12 ? 'list' : 'line' });
}
function commitPuzzle(st: W6State, run: PuzzleRun): void {
  for (const [a, v] of run.mem.over) st.m.w8(a, v);
  st.rng.s = [...run.rng.s] as [number, number, number];
}
/** one input to the puzzle; at its end the writes and the generator are committed, the scan goes on, then the rest of the step or turn */
function doPuzzle(st: W6State, input: PuzzleInfo['inputs'][number], emit: Emit): void {
  const info = st.puzzle!;
  let before = 0;
  try { before = puzzleRun(st).fx.length; } catch { before = 0; }
  info.inputs.push(input);
  let run: PuzzleRun;
  try { run = puzzleRun(st, info); } catch { info.inputs.pop(); emit('refused', { why: 'the puzzle does not take that', cmd: 'puzzle' }); return; }
  emitFx(st, run.fx.slice(before), emit);
  if (!run.done) return;
  commitPuzzle(st, run);
  st.puzzle = null;
  st.mode = 'explore';
  emit('puzzle-done');
  scanThen(st, emit, true);
}
/** the cell's scan (or the rest of it after a puzzle) and what follows it: the rest of a step, or the end of a turn's scan */
function scanThen(st: W6State, emit: Emit, resume = false): void {
  const r = scanCell(st, emit, resume);
  if (r === 'stop') scanStop(st, emit); else if (r === 'go') loopTick(st, emit);
}
/** the scan of the party's cell starts at its region's first slot (TryMove CODE+0x116a2, a turn CODE+0x140fa, the level load CODE+0x10482) */
function scanFromStart(st: W6State): void {
  const m = st.m;
  syncPose(st);
  m.w16(G(-18148), m.u8(L3_BASE + st.pose.level * L3_STRIDE + 1728 + m.u16(G(-18330))));
}
/**
 * One pass of the exploration loop LAB_08AA (CODE+0x13cc4..0x13fde, code; its parts are harnessed): the scripted-spot test, then the cell's entities when
 * the party has moved (-10896), then the clock, the members' tick, the forced camp and the wandering roll. Every command comes back here (LAB_08CD): a
 * step, a refused step, a turn, the options menu.
 */
function loopPass(st: W6State, emit: Emit): void {
  if (st.mode === 'over') return;
  syncPose(st);
  if (scriptedTest(ctx(st))) { emit('scripted-spot'); beginFight(st, emit); return; }
  if (st.m.u16(G(-10896)) === 1) scanThen(st, emit); else loopTick(st, emit);
}

/** the scan stopped the exploration loop: state 0x12 = an NPC meeting (entity kind 5, game-rules 22), else (10) a fight */
function scanStop(st: W6State, emit: Emit): void {
  if (s16(st.m.u16(G(-18610))) === 0x12) beginNpc(st, emit); else beginFight(st, emit);
}

// ---- the NPC meeting (state 0x12 -> LAB_1811, npc.ts / npc-script.ts / npc-talk.ts / npc-trade.ts / npc-scene.ts; rounds 1-5; the picture and scene are the shell's) ----------------------------------------------------
/** what the meeting reads from the user's files: messages, scenario sections 5 / 6 / 7 / 1; the scene entries at the engine's block */
export const npcDeps = (st: W6State) => ({
  msg: (id: number) => st.world.msg?.(id),
  read: (sec: number, idx: number): Uint8Array => {
    const S = sec === 5 ? SEC5 : sec === 6 ? SEC6 : sec === 7 ? SEC7 : SEC1;
    return st.world.scenario.subarray(S.off + idx * S.size, S.off + (idx + 1) * S.size);
  },
  scene: (k: number) => SCENE_BASE + 32 * k,
  /** LoadRecord(8, pic): the picture's 314-byte section-8 record; MON<NN>.PIC (the shell's view) */
  section8: (p: number): Uint8Array | undefined => (p >= 0 && p < SEC8.count ? st.world.scenario.subarray(SEC8.off + p * SEC8.size, SEC8.off + (p + 1) * SEC8.size) : undefined),
  picFile: (p: number): Uint8Array | undefined => st.world.screenFiles?.pics?.[p] ?? undefined,
});
export function npcRun(st: W6State, info: NpcInfo = st.npc!): NpcRun { return runNpc(st.m, info, npcDeps(st)); }
function npcViewOf(st: W6State): { wait: NpcWait | null; talk: string[] } {
  try { if (!st.npc) return { wait: null, talk: [] }; const r = npcRun(st); return { wait: r.wait, talk: talkLines(r) }; } catch { return { wait: null, talk: [] }; }
}
function beginNpc(st: W6State, emit: Emit): void {
  const n = s16(st.m.u16(G(-15102)));
  st.npc = { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1 };
  st.mode = 'npc';
  emit('npc', { npc: n, name: npcName(st, n) });
  doNpc(st, null, emit);
}
const npcName = (st: W6State, n: number): string => {
  const r = npcDeps(st).read(5, n);
  let t = ''; for (let k = 0; k < 16 && r[k]; k++) t += String.fromCharCode(r[k]); return t;
};
/** one input to the meeting (null: run to the first wait); at its end the writes are committed and the state it left runs */
function doNpc(st: W6State, input: NpcInfo['inputs'][number] | null, emit: Emit): void {
  const info = st.npc!;
  let before = 0, said = -1;
  if (input) { try { before = npcRun(st).fx.length; } catch { before = 0; } info.inputs.push(input); }
  let run: NpcRun;
  try { run = npcRun(st, info); } catch (e) { if (input) info.inputs.pop(); emit('refused', { why: `npc: ${(e as Error).message}`, cmd: 'npc' }); return; }
  for (const [name, args] of run.fx.slice(before)) {
    if (UNPORTED[name]) emit('npc-unported', { routine: name, action: UNPORTED[name], args });
    else if (name === 'jt-32634' || name === 'LAB_1737') soundFx([[name, args]], emit, 'npc');   // played by remake/sound.ts
    else if (NPC_TEXT.has(name)) {
      const id = parseInt(args.slice(0, 4), 16);
      const text = st.world.msg?.(id);
      // not the key string or the menu title; a line loaded twice (measured, then printed) is one line, and the look past a text's last line finds no message
      if ((name === 'jt-32676' && (id === 0x5dc || id === 0x5e6)) || id === said || (st.world.msg && text === undefined)) continue;
      said = id;
      emit('message', { id, text, routine: name });
    }
  }
  if (!run.done) return;
  const back = st.prev && (st.prev.level !== st.pose.level || st.prev.x !== st.pose.x || st.prev.y !== st.pose.y);
  if (run.turnedAway && !back) { info.inputs.pop(); emit('refused', { why: 'there is no way back from here', cmd: 'npcLeave' }); return; }   // staying would pass whoever asks
  // the shell replays the last command's meeting from the memory before the commit (its picture, pauses and the slide-out). A copy of the whole: what comes after
  // the meeting in the same command (a fight, a scan where a script put the party, the next person's record) writes on what the replay reads
  const replay = { info: { ...info, inputs: [...info.inputs] }, at: Uint32Array.from(st.m.b.keys()), bytes: Uint8Array.from(st.m.b.values()), shot: viewShot(st) };
  for (const [a, v] of run.mem.over) st.m.w8(a, v);
  st.rng.s = [...run.rng.s] as [number, number, number];
  st.npc = null;
  if (s16(st.m.u16(G(-18610))) === 10) { emit('npc-fight', { replay }); beginFight(st, emit); return; }
  emit('npc-left', { end: run.end, replay });
  if (run.turnedAway) { toExplore(st, emit, true); return; }
  npcPlace(st, emit);
  toExplore(st, emit, false);
}

/** the scripts' text: messages (LoadMessage, the talk unit's printer, the message boxes); their pictures and waits are not drawn */
const NPC_TEXT = new Set(['jt-32676', 'jt-32184', 'LAB_17B4', 'LAB_17B9', 'LAB_19A0']);
/** scripts may move or turn the party (cases 8, 36, 37) or put it at a fixed place on another level (40, 41): the pose follows the game's globals */
function npcPlace(st: W6State, emit: Emit): void {
  const m = st.m, lv = s16(m.u16(G(-18340)));
  const L = st.world.levels[lv];
  if (!L) return;
  const x = s16(m.u16(G(-18338))) - L.origin.x, y = s16(m.u16(G(-18336))) - L.origin.y, facing = m.u16(G(-18328)) & 3;
  if (x < 0 || y < 0 || x >= L.width || y >= L.height) return;
  if (lv === st.pose.level && x === st.pose.x && y === st.pose.y && facing === st.pose.facing) return;
  emit('npc-moved', { level: lv, x, y, facing });
  const old = st.pose.level;
  st.pose = { level: lv, x, y, facing };
  if (lv !== old) enterLevel(st, lv);
}
/** a fight starts for the id in -15102 (written by a trigger or a wandering roll) */
function beginFight(st: W6State, emit: Emit): void {
  const m = st.m, c = ctx(st);
  for (let g = 0; g < 7; g++) {
    m.w16(G(-15266 + 4 * g), LAYOUT.memBase >> 16); m.w16(G(-15264 + 4 * g), (LAYOUT.memBase + g * LAYOUT.memStride) & 0xffff);
    m.w16(G(-15294 + 4 * g), LAYOUT.recBase >> 16); m.w16(G(-15292 + 4 * g), (LAYOUT.recBase + g * LAYOUT.recStride) & 0xffff);
  }
  // LAB_0AB5 (CODE+0x1934a): the scene list (key 0xff = empty), picture slots 4..6 freed, the front row's jitter cleared
  for (let k = 0; k < 12; k++) { m.w32(G(CS.scene + 4 * k), SCENE_BASE + 32 * k); m.w8(SCENE_BASE + 32 * k + 20, 0xff); }
  for (let k = 0; k < 3; k++) m.w8(G(CS.slotUsed + 4 + k), 0);
  for (let k = 0; k < 5; k++) { m.w8(G(CS.jx + k), 0); m.w8(G(CS.jy + k), 0); }
  const np = partySize(m);
  m.w8(G(-15305), np);
  const scripted = s16(m.u16(G(-15100))) > 0;
  const ids: number[] = [];
  const io = encounterIO(st);
  const load = io.loadMonster;
  io.loadMonster = (id, dest) => { ids.push(id); load(id, dest); };
  startEncounter(c, io);
  // after LAB_0A31: the entry line flag -10862 and the front flag -10840 from the previous state (0x12 = the one without the line), then state 0xb
  // (LAB_0A9E: the formation and the monsters sliding in; its frames draw on the rules' generator, game-rules 46). The pictures of that are the
  // view's (remake/combat-view.ts).
  const prevState = s16(m.u16(G(-18608)));
  m.w16(G(CS.entryMsg), prevState === 0x12 ? 0 : 1); m.w16(G(CS.front), prevState === 0x12 ? 1 : 0);
  m.w16(G(CS.rows), frontRows(st));
  m.w16(G(RD.first), 1); m.w16(G(-15126), 0);
  loadEffects(sceneCtxOf(st));
  roundStart(roundCtx(st, () => {}));
  // the view's entry animation still has the line to show: the two flags stay until the first round starts
  m.w16(G(CS.entryMsg), prevState === 0x12 ? 0 : 1); m.w16(G(CS.front), prevState === 0x12 ? 1 : 0);
  m.w16(G(-18610), 0xd);
  st.fight = { round: 0, scripted, ids, plans: Array.from({ length: np }, () => null) };
  st.fight.menu = newMenu(st);
  st.mode = 'combat';
  emit('encounter', { scripted, groups: groupsView(st).map(g => ({ name: g.name, count: g.count })) });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * The EQUIP command. The game's screen (LAB_15F5) unequips everything, rebuilds the derived stats and then walks the eight categories, offering the rows each may
 * take; the player picks one or none per category. The engine answers the lists for the player: the chosen row in the first category that offers it (or `cat`),
 * otherwise what the category held before when it is still offered; item powers are not invoked (the question is answered no). Rows only move by the game's
 * reorder (equipped rows to the front in category order, the rest in their old order), so a row's identity is tracked through it.
 */
export function runEquip(st: W6State, who: number, change: { equip?: number; cat?: number; unequip?: number }): void {
  const m = st.m, p = P(who);
  const prev = Array.from({ length: 8 }, (_, k) => m.u8(p + 272 + k));
  const n = m.u8(p + 428);
  const picked: number[] = Array(8).fill(-1);          // identity (row index at the start) picked per category
  const order = (): number[] => {
    const front = picked.filter(x => x >= 0);
    return [...front, ...Array.from({ length: n }, (_, r) => r).filter(r => !front.includes(r))];
  };
  let placed = change.equip === undefined;
  equipFlow({ m, rng: st.rng, a4: A4 }, who, st.world.equip!, {
    item: id => itemRecord(st.world, id),
    read(k, count, _cur, list) {
      const ids = order(), rows = list.slice(0, count), idOf = (r: number) => ids[r];
      let pick = -1;
      if (!placed && (change.cat === undefined || change.cat === k)) pick = rows.findIndex(r => idOf(r) === change.equip);
      if (pick >= 0) placed = true;
      else if (change.unequip !== k && prev[k] !== 0xff) pick = rows.findIndex(r => idOf(r) === prev[k] && idOf(r) !== change.equip);
      if (pick >= 0) picked[k] = idOf(rows[pick]);
      return { cmd: pick >= 0 ? pick : count, mouse: true };
    },
    ask: () => 0,
  });
}

function doEquip(st: W6State, cmd: Extract<W6Cmd, { kind: 'equip' | 'unequip' }>, emit: Emit): void {
  const refuse = (why: string) => emit('refused', { why, cmd: cmd.kind });
  if (!st.world.equip) return refuse('equipment tables not loaded');
  if (cmd.who < 0 || cmd.who >= partySize(st.m)) return refuse('no such member');
  const p = P(cmd.who);
  if (cmd.kind === 'equip') {
    if (cmd.slot < 0 || cmd.slot >= st.m.u8(p + 428)) return refuse('no such item');
    if (cmd.cat !== undefined && (cmd.cat < 0 || cmd.cat > 7)) return refuse('no such category');
    runEquip(st, cmd.who, { equip: cmd.slot, cat: cmd.cat });
  } else {
    if (cmd.slot < 0 || cmd.slot > 7) return refuse('no such category');
    runEquip(st, cmd.who, { unequip: cmd.slot });
  }
  emit(cmd.kind, { who: cmd.who, equipped: equippedView(st, cmd.who).map(e => e.name) });
}

function equippedView(st: W6State, i: number): { cat: string; row: number; name: string }[] {
  const m = st.m, p = P(i), out: { cat: string; row: number; name: string }[] = [];
  for (let k = 0; k < 8; k++) { const r = m.u8(p + 272 + k); if (r !== 0xff) out.push({ cat: EQUIP_CATEGORIES[k], row: r, name: itemName(st.world, m.u16(p + 64 + 8 * r)) }); }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const groupCount = (st: W6State): number => s16(st.m.u16(G(-15140)));
const gb = (g: number): number => LAYOUT.memBase + g * LAYOUT.memStride;
const gr = (g: number): number => LAYOUT.recBase + g * LAYOUT.recStride;

export interface GroupView { name: string; count: number; living: number; hp: number[]; id: number }
function groupsView(st: W6State): GroupView[] {
  const m = st.m, out: GroupView[] = [];
  for (let g = 1; g <= groupCount(st); g++) {
    const n = m.u8(gb(g) + 413), flag = m.u8(gb(g) + 412);
    const name = cstr(m, gr(g) + (flag << 5) + (n === 1 ? 0 : 16), 16);
    const hp: number[] = [];
    for (let i = 0; i < n; i++) hp.push(m.s16(gb(g) + i * 44 + 2));
    out.push({ name, count: n, living: Array.from({ length: n }, (_, i) => i).filter(i => m.u8(gb(g) + i * 44 + 0x22) < 3 && m.s16(gb(g) + i * 44 + 2) > 0).length, hp, id: m.u8(gb(g) + 410) });
  }
  return out;
}

/** a CombatWorld over THIS state's memory and generator (nothing is copied): the verified round, hide/run, end-of-fight chain run through it */
export function adopt(st: W6State): CombatWorld {
  const m = st.m;
  const sizes = Array.from({ length: groupCount(st) }, (_, k) => m.u8(gb(k + 1) + 413));
  const w = Object.create(CombatWorld.prototype) as CombatWorld;
  Object.assign(w, {
    mem: m, rng: st.rng, partySize: partySize(m), groupSizes: sizes, log: [], evaded: [], groupIds: st.fight?.ids ?? [], io: encounterIO(st), casts: [], breaths: [], flee: [], castFx: [],
    itemRec: itemRec(st.world), actions: [],
  });
  return w;
}

function memberLabel(st: W6State, s: string): string {
  const [g, i] = s.split('.').map(Number);
  if (g === 0) return charName(st.m, i);
  const gv = groupsView(st)[g - 1];
  return gv ? `${gv.name}${gv.count > 1 ? ' ' + (i + 1) : ''}` : s;
}

function levelUps(st: W6State, emit: Emit): void {
  const m = st.m, np = partySize(m);
  for (let i = 0; i < np; i++) {
    const p = P(i);
    if (m.u8(p + 417) !== 0) continue;
    const cls = m.u8(p + 415), table = st.world.xp[cls];
    const n = levelsGained(table, m.u16(p + 36), m.u32(p + 12) | 0);
    for (let k = 0; k < n; k++) {
      const lvl = m.u16(p + 36) + 1;
      m.w16(p + 36, lvl);
      const attrs = Array.from({ length: 8 }, (_, a) => m.u8(p + 300 + a));
      const g = levelUpHpStamina(st.rng, cls, attrs[0], attrs[3], lvl, m.u8(p + 431));
      m.w16(p + 24, m.u16(p + 24) + g.hp); m.w16(p + 26, m.u16(p + 26) + g.hp);
      m.w16(p + 28, m.u16(p + 28) + g.stamina); m.w16(p + 30, m.u16(p + 30) + g.stamina);
      levelUpAttributes(st.rng, attrs);
      attrs.forEach((v, a) => m.w8(p + 300 + a, v));
      m.w8(p + 416, spellTierAfterLevel(lvl, m.u8(p + 416)));
      emit('level-up', { member: i, name: charName(m, i), level: lvl, hp: g.hp, stamina: g.stamina });
    }
  }
}

/** the fight is over (LAB_0AB0 left a state): 8 the party is lost, 0x17 it fled, 0xf it won and the treasure module LAB_1B3A follows */
function endFight(st: W6State, emit: Emit): void {
  const state = s16(st.m.u16(G(RD.state)));
  st.fight = null;
  if (state === 8) { st.mode = 'over'; emit('party-wiped'); return; }
  if (state === 0x17) { emit('fled'); toExplore(st, emit, true); return; }
  emit('victory', { xpPool: st.m.u32(G(-15300)) | 0 });
  beginTreasure(st, 'won', emit);
}

/** LAB_0AB0 / LAB_0A9E's surroundings: the engine's memory and generator, nothing drawn */
function roundCtx(st: W6State, emit: Emit, atMs = 0, scene: W6SceneCtx = sceneCtxOf(st), ui?: RoundUi): RoundCtx {
  return {
    c: ctx(st), scene, ...(ui ? { ui } : {}), fx: [], loadSample: n => emit('sound', { sample: n, routine: 'round-end', atMs }), sound: n => emit('sound', { n, routine: 'round-end', atMs }),
  };
}

// ---- the level-up screens (state 0x16, LAB_1705, game-rules 34) --------------------------------------------------------------------------------------------------------------
export function levelDeps(st: W6State): LevelDeps | null {
  const w = st.world, deps = optDeps(st);
  return deps.sheet && w.msg?.(300) ? { msg: deps.msg, sheet: deps.sheet, xp: (cls) => w.xp[cls]! } : null;
}
export function levelRun(st: W6State, info: LevelInfo = st.lvl!): LevelRun { return runLevelUp(st.m, info, levelDeps(st)!); }
function levelWaitOf(st: W6State): SheetWait | null { try { return st.lvl ? levelRun(st).wait : null; } catch { return null; } }
/** whether the level-up screens were opened (the engine stays in them); without the class tables or messages the levels are applied at once */
function beginLevelUp(st: W6State, then: LevelInfo['then'], emit: Emit): boolean {
  const m = st.m;
  const due = Array.from({ length: partySize(m) }, (_, i) => levelDue(st.world.xp[m.u8(P(i) + 415)]!, m.s16(P(i) + 36), m.u32(P(i) + 12))).some(Boolean);
  if (!due) return false;
  if (!levelDeps(st)) { levelUps(st, emit); return false; }
  syncPose(st);
  st.lvl = { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1, then };
  st.mode = 'levelup';
  emit('level-up-screen');
  doLevelUp(st, null, emit);
  return true;
}
/** one input to the level-up screens (null: run to the first wait); at their end the writes and the generator are committed */
function doLevelUp(st: W6State, input: LevelInfo['inputs'][number] | null, emit: Emit): void {
  const info = st.lvl!;
  let before = 0;
  if (input) { try { before = levelRun(st).fx.length; } catch { before = 0; } info.inputs.push(input); }
  let run: LevelRun;
  try { run = levelRun(st, info); } catch (e) { if (input) info.inputs.pop(); emit('refused', { why: `level up: ${(e as Error).message}`, cmd: 'levelup' }); return; }
  soundFx(run.fx.slice(before), emit, 'levelup');
  if (!run.done) return;
  const m = st.m;
  const was = Array.from({ length: partySize(m) }, (_, i) => ({ level: m.s16(P(i) + 36), hp: m.s16(P(i) + 26), stamina: m.s16(P(i) + 30) }));
  for (const [a, v] of run.mem.over) m.w8(a, v);
  st.rng.s = [...run.rng.s] as [number, number, number];
  st.lvl = null;
  st.mode = 'explore';
  was.forEach((w, i) => {
    const level = m.s16(P(i) + 36);
    if (level !== w.level) emit('level-up', { member: i, name: charName(m, i), level, hp: m.s16(P(i) + 26) - w.hp, stamina: m.s16(P(i) + 30) - w.stamina });
  });
  if (info.loot) { beginTreasure(st, 'handout', emit); return; }   // a save from when the level-up came before the hand-out
  toExplore(st, emit, false);
}

/** back on the map after a fight / loot: the entry half of LAB_08A7 (clears the cell's scripted region unless the party fled, state 0x17), which can itself start the scripted fight again */
function toExplore(st: W6State, emit: Emit, fled: boolean): void {
  const m = st.m;
  if (fled) {
    if (st.prev) { const p = st.prev; if (p.level !== st.pose.level) { st.pose = { ...p }; enterLevel(st, p.level); } else st.pose = { ...p }; emit('retreat', { x: st.pose.x, y: st.pose.y }); }
    m.w16(G(-18608), 0x17);
  }
  st.mode = 'explore';
  syncPose(st);
  const fx: Effect[] = [];
  const started = exploreEntry(ctx(st), fx);
  st.m.w16(G(-10896), 1);   // LAB_0764: the entry counts as a move, so the slots of the cell the scan had not reached (a guarded chest, what stands behind an NPC) follow
  if (started) { emit('scripted-spot'); beginFight(st, emit); return; }
  scanThen(st, emit);
}

export interface LootEntry { id: number; name: string; qty: number; mustTake: boolean }
export function lootList(st: W6State, m: { u16(a: number): number }): LootEntry[] {
  const n = s16(m.u16(G(-3114)));
  return Array.from({ length: Math.max(0, n) }, (_, k) => { const id = m.u16(G(-5446 + 2 * k)); return { id, name: itemName(st.world, id), qty: m.u16(G(-8674 + 2 * k)), mustTake: m.u16(G(-3100 + 2 * k)) === 1 }; });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** a new order menu for the coming round, from the generator as it stands in the player's last input mode (menu.ts `inputMode`) */
function newMenu(st: W6State): MenuInfo { return { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1 }; }
/** the order menu replayed to its current wait (headless) */
export function menuRun(st: W6State, info: MenuInfo = st.fight?.menu ?? newMenu(st)): MenuRun {
  return runMenu(st.m, info, id => st.world.msg?.(id), undefined, undefined, { item: menuItem(st) });
}
/** LoadRecord section 1 for the item pick (LAB_0BE4): the user's scenario.dbs record */
export const menuItem = (st: W6State) => (id: number): Uint8Array => itemRecord(st.world, id);
function menuWaitOf(st: W6State): MenuWait | null { try { return menuRun(st).wait; } catch { return null; } }
/** one input to the order menu; when the routine ends its orders are committed and the round runs (LAB_0C9F: LAB_0C05, then the planner and the round) */
function doMenu(st: W6State, input: { key: number } | { click: [number, number] }, emit: Emit): void {
  const f = st.fight!;
  const info = f.menu ?? (f.menu = newMenu(st));
  info.inputs.push(input);
  let run: MenuRun;
  try { run = menuRun(st, info); } catch (e) { info.inputs.pop(); emit('refused', { why: `order menu: ${(e as Error).message}`, cmd: 'menu' }); return; }
  if (!run.done) return;
  commitMenu(run, st.m, st.rng);
  f.menu = null;
  emit('orders', { round: f.round + 1 });
  doRound(st, emit, true);
}

/** what a recording of a round (remake/round-view.ts) puts around the engine's own run: the scene with real pictures, the windows and the lines */
export interface RoundPres { scene: W6SceneCtx; text: W6RoundText; ui: RoundUi; begin: () => void }

/** a copy of a fight's state from before a round: {@link doRound} on it takes the same course */
export interface RoundSnapshot { mem: Map<number, number>; rng: [number, number, number]; fight: FightInfo; ordered: boolean; resume?: boolean }
/** the state before the last round of each game, for its recording. Presentation only: never in events or saves */
const lastRound = new WeakMap<W6State, RoundSnapshot>();
export function takeRoundSnapshot(st: W6State): RoundSnapshot | undefined { const s = lastRound.get(st); lastRound.delete(st); return s; }
export function restoreRound(st: W6State, snap: RoundSnapshot): W6State {
  const m = new Mem({}, true);
  for (const [a, v] of snap.mem) m.b.set(a, v);
  const rng = new W6Rng([...snap.rng]);
  return { ...st, m, rng, fight: structuredClone(snap.fight), mode: 'combat' };
}

/** `resume`: the rest of a round after an equip order's sheet: LAB_102D again (state 0xd) from tick 100, with the plans and action slots as they stand */
export function doRound(st: W6State, emit: Emit, ordered = false, pres?: (scene: (hooks: Parameters<typeof sceneCtxOf>[1]) => W6SceneCtx) => RoundPres, resume = false): void {
  const f = st.fight!, m = st.m;
  // what the entry animation LAB_0A89 has consumed by now (the view plays it on its own layer)
  m.w16(G(CS.entryMsg), 0); m.w16(G(CS.front), 0);
  if (!pres) lastRound.set(st, { mem: new Map(m.b), rng: [...st.rng.s] as [number, number, number], fight: structuredClone(f), ordered, ...(resume ? { resume } : {}) });
  const w = adopt(st);
  w.partyPolicy = (_w, i) => f.plans[i] ?? { act: 'attack' };
  const np = partySize(m);
  // the round's sound and delay calls (game-rules 28, 45): recorded by the ports at the game's call points with the scene's clock, then sent as sound events
  // with the time of the scene step they fall on (`atMs`, sound-calls.ts SceneClock; the step length is hyp). A4-18602 is the options' delay byte A4-29901, copied as the
  // game's loader and options screen do (CODE+0x70e2, 0x12f1a)
  m.w16(G(-18602), m.u8(G(-29901)));
  let after = 0, clock: SceneClock | null = null;
  const hooks = { sound: (n: number) => { emit('sound', { n, routine: 'round-end', atMs: roundMs() }); }, step: () => { if (!clock) after++; } };
  const roundMs = (): number => ((clock ?? ran).steps + after) * DELAY_STEP_MS;
  let shown: RoundPres | undefined;
  const sceneOf = (): W6SceneCtx => shown?.scene ?? sceneCtxOf(st, hooks);
  shown = pres?.((h) => sceneCtxOf(st, h));
  const scene = sceneOf();
  loadEffects(scene);
  const ran = new SceneClock(m, A4, scene);
  ran.text = shown?.text ?? null;
  clock = ran;
  // LAB_0C9F's end, with allies: the view is put back and one frame of it runs before the round
  if (!resume && haveAllies(m, A4)) { m.w16(G(CS.phase), -2 & 0xffff); do frameStep(scene); while (s16(m.u16(G(CS.phase))) !== -3); }
  const pre = after;
  shown?.begin();   // LAB_0C9F's end: the order menu's windows give way to the round's, after the allies' frame
  withPresentation([], () => w.gameRound({ ordered, resume }), ran);
  emit('round-clock', { ms: roundMs(), delays: ran.delays.map(([a, b]) => [(a + pre) * DELAY_STEP_MS, (b + pre) * DELAY_STEP_MS]) });
  for (const x of ran.sounds) emit('sound', { n: x.n, routine: 'round', atMs: (x.step + pre) * DELAY_STEP_MS });
  const sheet = s16(m.u16(G(-18610))) === 0x11 && !!st.world.equip && !!st.world.acOpen && !!st.world.sheetClasses;   // an equip order (LAB_0FC4)
  if (!sheet) f.round++;
  for (const l of w.log) emit('attack', { actor: memberLabel(st, l.actor), target: memberLabel(st, l.target), kind: l.kind, damage: Math.max(0, l.hpBefore - l.hpAfter), killed: l.killed });
  for (const c of w.casts) emit('cast', { actor: memberLabel(st, c.actor), spell: c.spell, name: st.world.msg?.(4000 + c.spell), power: c.power, target: c.target, fizzled: c.fizzled, backfired: c.backfired });
  for (const b of w.breaths) emit('breath', { actor: memberLabel(st, b.actor), type: b.type });
  for (const x of w.flee) emit(x.act, { actor: memberLabel(st, x.actor), ok: x.ok });
  for (const a of w.actions) emit(a.act, { actor: memberLabel(st, a.actor) });
  if (sheet) {
    // the main loop (CODE+0x146e) runs LAB_1294 in state 0x11: the member's sheet; it sets the state back to 0xd (CODE+0x38930), so the driver runs next
    if (pres) return;
    f.menu = null;
    st.opts = { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1, sheet: s16(m.u16(G(-15304))) };
    st.mode = 'options';
    emit('fight-sheet', { member: st.opts.sheet });
    doOptions(st, null, emit);
    return;
  }
  f.plans = Array.from({ length: np }, () => null);
  clock = null;   // from here the steps are the holds and slides between the rounds
  // state 0xe: the round's end LAB_0AB0 (upkeep, regrouping, identification, fading), then state 0xb: the next round's start LAB_0A9E
  // (its sounds and the next sample come after the round's last delay)
  const rc = roundCtx(st, emit, roundMs(), scene, shown?.ui), names = Array.from({ length: np }, (_, i) => charName(m, i));
  const over = roundEnd(rc);
  for (const [what, hex] of rc.fx) if (what === 'LAB_0A1E') { const i = parseInt(hex, 16); emit('member-died', { member: i, name: names[i] }); }   // the index before the sort
  if (over) { if (!pres) endFight(st, emit); return; }   // a recording stops where the pictures do
  for (const a of roundStart(rc)) emit('advance', { group: a.group, name: a.name, count: a.count });
  f.menu = newMenu(st);
}

export const campDeps = (st: W6State) => ({ msg: (id: number) => st.world.msg?.(id), item: (id: number) => itemRecord(st.world, id).slice(), section8: npcDeps(st).section8 });
export function campRun(st: W6State, info: CampInfo = st.camp!): CampRun { return runCamp(st.m, info, campDeps(st)); }
function campWaitOf(st: W6State): CampWait | null { try { return st.camp ? campRun(st).wait : null; } catch { return null; } }
/** LAB_0898's SPELL / USE for member `who` (the member pick LAB_0768 is the command's): LAB_081A's gate (sound 0 when refused), USE's carried rows */
function beginMagic(st: W6State, kind: 'cast' | 'use', who: number, emit: Emit): void {
  const m = st.m;
  if (who < 0 || who >= partySize(m)) { emit('refused', { why: 'no such member', cmd: kind }); return; }
  if (!campGate(m, who)) { emit('sound', { n: 0, routine: 'LAB_081A' }); emit('refused', { why: 'cannot act', cmd: kind }); return; }
  if (kind === 'use' && !canUse(m, who)) { emit('refused', { why: 'nothing to use', cmd: kind }); return; }
  syncPose(st);
  st.camp = { rng0: [...st.rng.s] as [number, number, number], inputs: [], kind, who, mouse: st.mouse ?? 1 };
  st.mode = 'camp';
  emit(kind === 'cast' ? 'camp-cast' : 'camp-use', { who });
  doMagic(st, null, emit);
}
/** one input to SPELL / USE (null: run to the first wait); at its end the writes and the generator are committed */
function doMagic(st: W6State, input: CampInfo['inputs'][number] | null, emit: Emit): void {
  const info = st.camp!;
  let before = 0;
  if (input) { try { before = campRun(st).fx.length; } catch { before = 0; } info.inputs.push(input); }
  let run: CampRun;
  try { run = campRun(st, info); } catch (e) { if (input) info.inputs.pop(); emit('refused', { why: `camp: ${(e as Error).message}`, cmd: 'camp' }); return; }
  const fx = run.fx.slice(before);
  soundFx(fx, emit, 'camp');
  for (const [name, hex] of fx) if (name === 'LAB_1E58') emit('camp-eye', { power: parseInt(hex.slice(0, 4), 16) });   // WIZARD EYE's map opens (wizard-eye.ts)
  if (!run.done) return;
  const replay = { info: { ...info, inputs: [...info.inputs] }, undo: [...run.mem.over.keys()].map(a => [a, st.m.u8(a)] as [number, number]) };
  for (const [a, v] of run.mem.over) st.m.w8(a, v);
  st.rng.s = [...run.rng.s] as [number, number, number];
  st.camp = null;
  const { line } = campText(run.fx);
  if (line !== null) emit('message', { id: line, text: st.world.msg?.(line), routine: 'strip' });
  emit('camp-done', { kind: info.kind, who: info.who, replay });
  toExplore(st, emit, false);
}

// ---- the options menu (LAB_0898, game-rules 30) -----------------------------------------------------------------------------------------------------------------------------
export const optDeps = (st: W6State) => ({
  msg: (id: number) => st.world.msg?.(id),
  cache: levelCache,
  ...(st.world.equip && st.world.acOpen && st.world.sheetClasses ? { sheet: {
    item: (id: number) => itemRecord(st.world, id).slice(), equip: () => st.world.equip!, acOpen: st.world.acOpen, classes: () => st.world.sheetClasses!,
    wport: st.world.screenFiles?.wport,
  } } : {}),
});
export function optRun(st: W6State, info: OptInfo = st.opts!): OptRun { return runOptions(st.m, info, optDeps(st)); }
function optWaitOf(st: W6State): OptWait | SheetWait | null { try { return st.opts ? optRun(st).wait : null; } catch { return null; } }
/** the items whose routines are not ported: what the menu reports (TODO ids in docs/wizardry6/TODO.md) */
export const OPT_UNPORTED: Readonly<Record<string, { item: string; todo: string }>> = {
  'jt-32352': { item: 'drive name editor', todo: 'w6-options-line-editor' },
};
function beginOptions(st: W6State, paced: boolean, emit: Emit): void {
  syncPose(st);
  st.opts = { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1, ...(paced ? { paced } : {}) };
  st.mode = 'options';
  emit('options');
  doOptions(st, null, emit);
}
/** one input to the options menu (null: run to the first wait); at its end the writes and the generator are committed and the item's next step runs */
function doOptions(st: W6State, input: OptInfo['inputs'][number] | null, emit: Emit): void {
  const info = st.opts!;
  let before = 0;
  if (input) { try { before = optRun(st).fx.length; } catch { before = 0; } info.inputs.push(input); }
  let run: OptRun;
  try { run = optRun(st, info); } catch (e) { if (input) info.inputs.pop(); emit('refused', { why: `options: ${(e as Error).message}`, cmd: 'options' }); return; }
  const fx = run.fx.slice(before);
  soundFx(fx, emit, 'options');
  for (const [name] of fx) {
    const u = OPT_UNPORTED[name];
    if (u) emit('not-ported', { routine: name, item: u.item, todo: u.todo });
  }
  if (!run.done) return;
  mapEdit(st, 0, emit, () => { for (const [a, v] of run.mem.over) st.m.w8(a, v); });   // SEARCH can open a wall: the cached walls are dropped
  st.rng.s = [...run.rng.s] as [number, number, number];
  st.opts = null;
  if (info.sheet !== undefined) { st.mode = 'combat'; doRound(st, emit, true, undefined, true); return; }
  st.mode = 'explore';
  const m = st.m;
  const config = Array.from({ length: CONFIG_LEN }, (_, k) => m.u8(G(CONFIG_AT) + k));
  const rested = run.fx.some(([n]) => n === 'LAB_0808');
  emit('options-done', { item: run.item, config, wrote: run.fx.some(([n]) => n === 'write') });
  if (run.disk) { st.disk = toB64(run.disk); emit('saved', { data: st.disk }); }
  const state = s16(m.u16(G(-18610)));
  m.w16(G(-18610), 5);
  const who = s16(m.u16(G(-15304)));
  if (state === 0x15) { treasureSpot(st, emit); return; }   // OPEN took a treasure spot (LAB_0717): the treasure step of the arrival (section 20.3)
  if (state === 0x13 || state === 0x14) { m.w16(G(-18608), 5); startCampMagic(st, state === 0x13 ? 'cast' : 'use', who, emit); return; }
  if (state === 0x11) { emit('not-ported', { routine: 'LAB_1294', item: 'review', todo: 'w6-options-review', who }); return; }   // only without the class tables
  if (state === 7) {
    // LAB_0338 -> LAB_0457: the party is let go and the game is back at the party menu (state 4)
    emit('quit');
    partyLetGo(st);
    return;
  }
  if (rested) {
    emit('camp', { interrupted: state === 10 });
    if (state === 10) { m.w16(G(-18610), 10); emit('wandering', { id: s16(m.u16(m.u32(G(-18306)))) }); beginFight(st, emit); return; }
  }
  loopPass(st, emit);   // LAB_08CD
}
/** states 0x13 / 0x14 after the options menu: the member pick, LAB_081A and USE's carried rows were the menu's */
function startCampMagic(st: W6State, kind: 'cast' | 'use', who: number, emit: Emit): void {
  st.camp = { rng0: [...st.rng.s] as [number, number, number], inputs: [], kind, who, mouse: st.mouse ?? 1 };
  st.mode = 'camp';
  emit(kind === 'cast' ? 'camp-cast' : 'camp-use', { who });
  doMagic(st, null, emit);
}
function applyConfig(st: W6State, bytes: readonly number[]): void {
  const m = st.m;
  for (let k = 0; k < CONFIG_LEN && k < bytes.length; k++) m.w8(G(CONFIG_AT) + k, bytes[k] & 0xff);
  m.w16(G(-18602), m.u8(G(-29901)));
}

function doCamp(st: W6State, emit: Emit): void {
  const c = ctx(st), fx: Effect[] = [];
  const interrupted = restParty(c, fx) === 1;
  emit('camp', { interrupted });
  if (interrupted) startWandering(st, emit);
}
/** a wandering encounter: the pick (harness) and its start; also what stepTick does inline */
function startWandering(st: W6State, emit: Emit): void {
  const m = st.m, c = ctx(st);
  const id = encounterMonster(c, encounterGroup(c, s16(m.u16(G(-18330)))));
  m.w16(m.u32(G(-18306)), id);
  m.w16(G(-15100), 0); m.w16(G(-15128), 0); m.w16(G(-18610), 10);
  emit('wandering', { id });
  beginFight(st, emit);
}

const REL: Record<Dir, number> = { forward: 0, right: 1, back: 2, left: 3 };

function doMove(st: W6State, dir: Dir, emit: Emit): void {
  const L = level(st), m = st.m;
  const r: MoveResult = tryMove(L.planes, L.links, st.pose.x, st.pose.y, (st.pose.facing + REL[dir]) & 3, st.pose.facing, doorsFromMem(m), s16(m.u16(G(-18136))) !== 0);   // the water word, TST at CODE+0x1162a
  if (r.kind === 'death') {
    for (let i = 0; i < partySize(m); i++) { m.w8(P(i) + 417, 3); m.w16(P(i) + 24, 0); }
    st.mode = 'over';
    emit('death', { message: r.message, text: st.world.msg?.(r.message) });
    return;
  }
  if (r.kind !== 'moved') { emit(r.kind, { message: r.message, text: r.message ? st.world.msg?.(r.message) : undefined }); loopPass(st, emit); return; }
  // CODE+0x1152c: the first step onto dry ground ends the crossing
  if (m.u16(G(-18136)) === 1 && !L.planes.flagP?.[r.y * L.planes.width + r.x]) m.w16(G(-18136), 0);
  st.prev = { ...st.pose };
  st.pose = { level: st.pose.level, x: r.x, y: r.y, facing: st.pose.facing };
  setDoors(m, [0, 0, 0, 0]);
  m.w16(G(-10896), 1);   // LAB_07A3: the party moved (the scan runs kind 2 only then; the step tick clears it)
  if (r.doorOpened) emit('door-open', { from: { ...st.prev } });   // the view plays the opening (-11728 = 1, 2) at the pose before the step (game-rules 21.3)
  if (r.warped) emit('warp', { x: r.x, y: r.y });
  emit('step', { x: r.x, y: r.y });
  scanFromStart(st);
  loopPass(st, emit);
}

/** everything after a movement command: entity scan, scripted-spot test, the world tick, the zone message */
/** the pass's second half, LAB_08AE: the clock and what comes with it, then the zone line */
function loopTick(st: W6State, emit: Emit): void {
  const m = st.m, c = ctx(st);
  syncPose(st);
  const fx: Effect[] = [];
  if (!stepTick(c, fx)) {
    emitFx(st, fx, emit);
    const state = s16(m.u16(G(-18610)));
    if (state === 8) { st.mode = 'over'; emit('party-wiped'); return; }
    if (state === 10) { emit('wandering', { id: m.u16(m.u32(G(-18306))) }); beginFight(st, emit); return; }
  }
  emitFx(st, fx, emit);
  const zf: Effect[] = []; zoneIndicator(c, zf); emitFx(st, zf, emit);
  m.w16(G(-18610), 5);
}

function doPickLock(st: W6State, who: number, emit: Emit): void {
  const m = st.m, c = ctx(st), fx: Effect[] = [];
  syncPose(st);
  const face = st.pose.facing;
  const doors = doorsFromMem(m);
  if (doors[face] !== 1 && doors[face] !== 2) { emit('no-lock'); return; }
  if (canAct(c, who, fx) === 0) { soundFx(fx, emit, 'LAB_1D56'); emit('cannot-act', { who }); return; }
  const blk = L3_BASE + st.pose.level * L3_STRIDE;
  const idx = findEntity(c, m.u16(G(-18334)), m.u16(G(-18332)), m.u16(G(-18330)), m.u8(blk + 1728 + m.u16(G(-18330))));
  if (idx < 0) { emit('no-lock'); return; }
  const res = pickLock(c, who, idx, { keyAvailable: () => 1, key: () => 0x0d, timer: () => 0 }, fx);
  soundFx(fx, emit, 'pickLock');
  emit(res === 0 ? 'lock-opened' : res === 1 ? 'lock-failed' : 'lock-stuck', { who });
}

// ---- the treasure module (LAB_1B3A: victory, chest, found items, hand-out; game-rules 40, 41) ------------------------------------------------------------------------------
export const chestDeps = (st: W6State) => ({
  msg: (id: number) => st.world.msg?.(id),
  item: (id: number) => itemRecord(st.world, id).slice(),
  section8: npcDeps(st).section8,
  picFile: npcDeps(st).picFile,
});
export function chestRun(st: W6State, info: ChestScreenInfo = st.chest!.screen): ChestRun { return runChest(st.m, info, chestDeps(st)); }
/** the module from its entry `flow`, on the treasure A4-15296 (or a record given by the debug command) */
function beginTreasure(st: W6State, flow: TreasureFlow, emit: Emit, o: { spot?: number; rec?: number[] } = {}): void {
  syncPose(st);
  const id = flow === 'handout' ? -1 : s16(st.m.u16(G(-15296)));
  const rec = o.rec ?? (id < 0 ? [] : Array.from(st.world.scenario.subarray(SEC7.off + id * SEC7.size, SEC7.off + (id + 1) * SEC7.size)));
  st.chest = { screen: { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1, rec, flow }, treasure: id, ...(o.spot !== undefined ? { spot: o.spot } : {}) };
  st.mode = 'chest';
  emit('treasure', { flow, chest: (rec[39] ?? 0) > 0 });
  doChest(st, null, emit);
}
/** the debug entry: treasure record `treasure` in a chest with the traps of `mask` */
function startChest(st: W6State, mask: number, treasure: number, emit: Emit): void {
  const rec = Array.from(st.world.scenario.subarray(SEC7.off + treasure * SEC7.size, SEC7.off + (treasure + 1) * SEC7.size));
  rec[36] = mask & 0xff; rec[37] = (mask >> 8) & 0xff; rec[39] = Math.max(1, rec[39]!);
  st.m.w16(G(-15296), treasure);
  beginTreasure(st, 'chest', emit, { rec });
}
/**
 * Whether the hand-out screen of `run` cannot be left: an entry with the must-take flag that no member has room for (tried with the game's own routine on the run's
 * throwaway memory). Only where the treasure can wait: a spot (or the debug chest); a won fight's find would be lost.
 */
export function lootStuck(st: W6State, run: ChestRun): boolean {
  const flow = st.chest!.screen.flow;
  if (run.wait?.prompt !== 'loot' || (flow !== 'spot' && flow !== 'chest')) return false;
  const list = lootList(st, run.mem), item = lootItem(st.world);
  if (!list.some(l => l.mustTake)) return false;
  return list.some((l, k) => {
    if (!l.mustTake) return false;
    for (let who = 0; who < partySize(st.m); who++) {
      const t = chestRun(st);   // a fresh copy for each try: a success writes
      if (giveItem({ ...ctx(st), m: t.mem as unknown as Mem, rng: t.rng }, who, k, item) !== -1) return false;
    }
    return true;
  });
}
/**
 * The way out of a stuck hand-out (remake addition, the user's decision 2026-12-24): nothing the screen did is committed, as with a chest left unopened, so the treasure is
 * still there when the party comes back with room.
 */
function leaveStuckLoot(st: W6State, emit: Emit): void {
  const run = chestRun(st);
  if (run.wait?.prompt !== 'loot') { emit('refused', { why: 'at a chest', cmd: 'lootLeave' }); return; }
  if (!lootStuck(st, run)) { emit('refused', { why: 'choose the exit on the screen', cmd: 'lootLeave' }); return; }
  const spot = st.chest!.spot;
  st.chest = null;
  st.m.w16(G(-15296), 0xffff); st.m.w16(G(VD.state), 5);
  if (spot !== undefined) st.m.w16(G(-18148), spot + 1);   // the scan goes on behind the spot (LAB_1DA4's own step); coming back to the square starts it again
  emit('loot-put-back');
  toExplore(st, emit, false);
}
/** one input to the module (null: run to the first wait); at its end the writes and the generator are committed and the level-up screens follow (state 0x16) */
function doChest(st: W6State, input: ChestScreenInfo['inputs'][number] | null, emit: Emit): void {
  const ch = st.chest!, info = ch.screen;
  let before = 0;
  if (input) { try { before = chestRun(st).fx.length; } catch { before = 0; } info.inputs.push(input); }
  let run: ChestRun;
  try { run = chestRun(st); } catch (e) { if (input) info.inputs.pop(); emit('refused', { why: `chest: ${(e as Error).message}`, cmd: 'chest' }); return; }
  const fx = run.fx.slice(before);
  soundFx(fx, emit, 'chest');
  const arg = (hex: string, k: number) => parseInt(hex.slice(4 * k, 4 * k + 4), 16);
  for (const [name, hex] of fx) {
    if (name === 'LAB_1C0D') emit('trap', { trap: arg(hex, 0), name: st.world.msg?.(5300 + arg(hex, 0)), who: arg(hex, 1) });
    else if (name === 'chest-opened') emit('chest-opened');
    else if (name === 'LAB_1D52') emit('treasure-taken', { spot: ch.spot });
    else if (name === 'LAB_1D2D') emit('loot', { items: lootList(st, run.done ? st.m : run.mem).map(l => l.name) });
    else if (name === 'LAB_1D12') emit('taken', { who: arg(hex, 0), name: itemName(st.world, arg(hex, 1)) });
  }
  if (!run.done) return;
  const m = st.m;
  const replay = { info: { ...info, inputs: [...info.inputs] }, undo: [...run.mem.over.keys()].map(a => [a, m.u8(a)] as [number, number]) };
  for (const [a, v] of run.mem.over) m.w8(a, v);
  st.rng.s = [...run.rng.s] as [number, number, number];
  const has = (name: string) => run.fx.some(([n]) => n === name);
  emit('chest-done', { opened: has('chest-opened'), replay });
  st.chest = null;
  // LAB_1D76 with nobody in good condition: state 8; a trap that leaves nobody so ends the game too (engine reading: the game's own check comes with the next treasure or step)
  if (s16(m.u16(G(VD.state))) === 8 || (has('LAB_1C0D') && !condsOf(st).some(c => c === 0))) { st.mode = 'over'; emit('party-wiped'); return; }
  if ((info.rec[39] ?? 0) > 0 && !has('chest-opened')) emit('chest-left');
  m.w16(G(VD.state), 5);
  st.mode = 'explore';
  if (beginLevelUp(st, info.flow === 'won' || info.flow === 'handout' ? 'fight' : 'spot', emit)) return;
  toExplore(st, emit, false);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
function stepCmd(st: W6State, cmd: W6Cmd, emit: Emit): void {
  const refuse = (why: string) => emit('refused', { why, cmd: cmd.kind });
  // what the shell's title store kept, given back at any time (the game reads its own files)
  if (cmd.kind === 'config') { applyConfig(st, cmd.bytes); return; }
  if (cmd.kind === 'disk') { if (diskFile(cmd.data)) st.disk = cmd.data; else refuse('not a saved game'); return; }
  if (cmd.kind === 'device') { st.mouse = cmd.mouse; return; }
  if (cmd.kind === 'menuKey') st.mouse = 0; else if (cmd.kind === 'menuClick') st.mouse = 1;
  if (cmd.kind === 'roster') {
    const f = rosterData(cmd.data);
    if (!f) return refuse('not a roster file');
    // not over a roster in use: a game loaded from a slot, or one whose menus have been used, keeps its own
    if (st.mode !== 'create' || !st.pm || st.pm.inputs.length || partySize(st.m) || !same(rosterFile(st), (st.world.pcfile ?? emptyPcFile()))) return;
    st.roster = f;
    for (let k = 0; k < 24; k++) st.m.w8(G(-29130) + k, f[k]!);
    return;
  }
  if ((cmd.kind === 'menuKey' || cmd.kind === 'menuClick') && cmd.round !== undefined && cmd.round !== st.fight?.round) return;
  switch (st.mode) {
    case 'create': return doCreate(st, cmd, emit);
    case 'over':
      // LAB_031D waits on the graveyard picture for a key or a click, then state 2 (LAB_032B) sets the windows up again and goes to the party menu
      if (cmd.kind !== 'menuKey' && cmd.kind !== 'menuClick') return refuse('game over');
      partyLetGo(st);
      emit('graveyard-left');
      return;
    case 'combat':
      if (cmd.kind === 'plan') { if (cmd.member >= 0 && cmd.member < st.fight!.plans.length) st.fight!.plans[cmd.member] = cmd.plan; else refuse('no such member'); return; }
      if (cmd.kind === 'planAll') { st.fight!.plans = st.fight!.plans.map(() => cmd.plan); return; }
      if (cmd.kind === 'round') return doRound(st, emit);
      if (cmd.kind === 'menuKey') return doMenu(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doMenu(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      return refuse('in combat');
    case 'camp':
      if (cmd.kind === 'menuKey') return doMagic(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doMagic(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      return refuse(st.camp?.kind === 'use' ? 'using an item' : 'casting a spell');
    case 'options':
      if (cmd.kind === 'menuKey') return doOptions(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doOptions(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      if (cmd.kind === 'restEnd' && optWaitOf(st)?.kind === 'rest') return doOptions(st, { rest: cmd.at | 0 }, emit);
      return refuse('in the options menu');
    case 'levelup':
      if (cmd.kind === 'menuKey') return doLevelUp(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doLevelUp(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      return refuse('levelling up');
    case 'puzzle':
      if (cmd.kind === 'menuKey') return doPuzzle(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doPuzzle(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      return refuse('at a puzzle');
    case 'npc':
      if (cmd.kind === 'menuKey') return doNpc(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doNpc(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      if (cmd.kind === 'npcLeave') return npcViewOf(st).wait?.kind === 'line' ? doNpc(st, { leave: true }, emit) : refuse('no typed line is waiting');
      return refuse('meeting someone');
    case 'fountain':
      if (cmd.kind === 'menuKey') return doFountainInput(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doFountainInput(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      if (cmd.kind === 'drink' || cmd.kind === 'fountainLeave') return doFountain(st, cmd, emit);
      return refuse('at a fountain');
    case 'chest':
      if (cmd.kind === 'menuKey') return doChest(st, { key: cmd.key & 0xff }, emit);
      if (cmd.kind === 'menuClick') return doChest(st, { click: [cmd.x | 0, cmd.y | 0] }, emit);
      if (cmd.kind === 'lootLeave') return leaveStuckLoot(st, emit);
      return refuse('at a chest');
    default: break;
  }
  switch (cmd.kind) {
    case 'move': return doMove(st, cmd.dir, emit);
    case 'turn':
      st.pose.facing = (st.pose.facing + cmd.by) & 3; syncPose(st); emit('turn', { facing: st.pose.facing });
      // CODE+0x140d8: turning to the side a facing-gated entity asked for (-18312, kinds 3 / 13 / 25) sets the moved flag and rewinds the cursor, so the
      // main loop scans the cell again (code reading; the scan itself is the harnessed dispatcher)
      if (st.pose.facing === s16(st.m.u16(G(-18312)))) {
        st.m.w16(G(-10896), 1);
        scanFromStart(st);
      }
      loopPass(st, emit);
      return;
    case 'camp': return doCamp(st, emit);
    case 'options': return beginOptions(st, !!cmd.paced, emit);
    case 'cast': case 'use': return beginMagic(st, cmd.kind, cmd.who, emit);
    case 'pickLock': return doPickLock(st, cmd.who, emit);
    case 'equip': case 'unequip': return doEquip(st, cmd, emit);
    case 'encounter': {
      syncPose(st);
      if (cmd.id === undefined) { startWandering(st, emit); return; }
      st.m.w16(st.m.u32(G(-18306)), cmd.id);
      st.m.w16(G(-15100), 0); st.m.w16(G(-15128), 0); st.m.w16(G(-18610), 10);
      return beginFight(st, emit);
    }
    case 'chest': return startChest(st, cmd.trapMask ?? 0xfffe, cmd.treasure ?? 1, emit);
    case 'meet': {
      if (cmd.npc < 0 || cmd.npc >= 32) return refuse('no such NPC');
      syncPose(st);
      st.m.w16(G(-15102), cmd.npc); st.m.w16(G(-15100), 1); st.m.w16(G(-18610), 0x12);
      return beginNpc(st, emit);
    }
    case 'warp': {
      st.pose = { level: cmd.level, x: cmd.x, y: cmd.y, facing: cmd.facing ?? st.pose.facing }; st.prev = null;
      enterLevel(st, cmd.level); toExplore(st, emit, false); emit('warp', { level: cmd.level, x: cmd.x, y: cmd.y });
      return;
    }
    default: return refuse('not while exploring');
  }
}

export function stepState(st: W6State, cmds: W6Cmd[]): W6Event[] {
  const out: W6Event[] = [];
  for (const cmd of cmds) {
    st.tick++;
    const emit: Emit = (what, extra) => out.push({ tick: st.tick, what, ...extra });
    stepCmd(st, cmd, emit);
    st.m.wrote.clear();
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** where NEWGAME.DBS puts the party (movement.ts W6_NEW_GAME_START), on the level's dense grid */
export function newGamePose(w: W6World): Pose {
  const s = W6_NEW_GAME_START, o = w.levels[s.level].links.regionOrigin[s.region]!;
  return { level: s.level, x: o.x + s.localX, y: o.y + s.localY, facing: s.facing };
}
function newGameState(world: W6World, seed: number, opts?: W6NewGame): W6State {
  const m = freshMem(world.base);
  const rng = new W6Rng(seedToRng(seed));
  m.w16(G(-18604), PAUSE_WORD);
  const first = opts?.level === undefined ? newGamePose(world) : null, L = world.levels[opts?.level ?? first!.level];
  const ent = first ?? L.entrance;
  const pose: Pose = { level: L.id, x: opts?.x ?? ent?.x ?? 0, y: opts?.y ?? ent?.y ?? 0, facing: opts?.facing ?? ent?.facing ?? 0 };
  const roster = (world.pcfile ?? emptyPcFile()).slice();
  const st: W6State = { world, seed, tick: 0, m, rng, mode: 'explore', pose, prev: null, fight: null, chest: null, roster, start: { ...pose } };
  const start = opts?.start ?? (opts?.party ? 'stub' : 'create');
  if (start === 'create') {
    // the roster screen: the PCFILE header (record size, slot count, records' offset, slot flags) is in memory at A4-29130 as the game keeps it
    for (let k = 0; k < 24; k++) m.w8(G(-29130) + k, roster[k]);
    m.w16(G(-15306), 0);
    st.mode = 'create';
    st.pm = newPartyMenu(st);
    st.tick = 0; m.wrote.clear();
    return st;
  }
  const party = opts?.party ?? STARTER_PARTY;
  m.w16(G(-15306), party.length);
  const c = ctx(st);
  party.forEach((t, i) => writeCharacter(c, i, t, id => itemRecord(world, id), lootItem(world), world.equip));
  // formation positions 0..n-1 (engine choice; screens such as the rest screen take each member's portrait tiles from them)
  party.forEach((_, i) => m.w16(G(-15318) + 2 * i, i));
  enterDungeon(st, () => undefined);
  st.tick = 0; m.wrote.clear();
  return st;
}

/** the new-game globals and the first level, once the party is in memory */
function enterDungeon(st: W6State, emit: Emit): void {
  const m = st.m;
  m.w16(G(-3114), 0);
  m.w16(G(-18610), 5); m.w16(G(-18608), 5);
  m.w32(G(-18302), 0);
  enterLevel(st, st.pose.level);
  toExplore(st, emit, false);
}

// ---- the saved game (game-rules 38) -----------------------------------------------------------------------------------------------------------------------------------------
/** the engine keeps one block per level: the game's cache and its live copy (A4-18454 / -18462) are the same bytes here */
export const levelCache = { sec2: (l: number) => L2_BASE + l * L2_STRIDE, sec3: (l: number) => L3_BASE + l * L3_STRIDE };
const b64 = (t: string): Uint8Array => Uint8Array.from(atob(t), ch => ch.charCodeAt(0));
const toB64 = (b: Uint8Array): string => { let t = ''; for (const x of b) t += String.fromCharCode(x); return btoa(t); };

/** NEWGAME.DBS as the user's files give it: the scenario header, its level records, two empty records and an empty party block */
function newImage(w: W6World): Uint8Array {
  const out = new Uint8Array(saveSize(0));
  for (let k = 0; k < SAVE.header; k++) out[k] = w.base.get(A4 - 30310 + k) ?? 0;
  let p = SAVE.header;
  for (let l = 0; l < SAVE.records; l++) {
    if (l < LEVELS) out.set(w.scenario.subarray(SEC2.off + l * SEC2.size, SEC2.off + (l + 1) * SEC2.size), p);
    p += SEC2.size;
    if (l < LEVELS) out.set(w.scenario.subarray(SEC3.off + l * SEC3.size, SEC3.off + (l + 1) * SEC3.size), p);
    p += SEC3.size;
  }
  // the party block (PARTY_WORDS): level, absolute, local, region, facing, and the same again as the position before (A4-18324..)
  const n = W6_NEW_GAME_START, q = newGamePose(w), L = w.levels[n.level], at = [L.origin.x + q.x, L.origin.y + q.y, n.localX, n.localY, n.region, n.facing];
  [n.level, ...at, n.level, ...at].forEach((v, k) => { out[p + 2 * k] = v >> 8; out[p + 2 * k + 1] = v & 0xff; });
  return out;
}
/** LAB_039E into the engine's memory (the screen it draws is the shell's: the message line and the member boxes) */
function readGame(st: W6State, file: Uint8Array, kind: LoadKind): boolean {
  const s = new W6Screen(new W6Fonts());
  const c: LoadCtx = {
    s, ws: setupWindows(s), m: st.m, a4: A4, msg: id => st.world.msg?.(id), cache: levelCache,
    tables: statusTablesFrom(Array.from({ length: 16 }, (_, k) => st.m.u16(G(-30602) + 2 * k))),
    portrait: (id, pos) => { if (st.world.screenFiles) loadPortrait(new W6Fonts(), st.world.screenFiles.wport, id, pos); },
  };
  PLANES.delete(st);
  return loadGame(c, file, kind);
}
/** a file of the right layout: a whole number of member records after the levels and the party block */
const diskFile = (data: string | null | undefined): Uint8Array | null => {
  if (!data) return null;
  let b: Uint8Array;
  try { b = b64(data); } catch { return null; }
  const rest = b.length - saveSize(0);
  return rest >= 0 && rest % SAVE.member === 0 && rest / SAVE.member <= 6 ? b : null;
};
/** resume (LAB_03CD(1)): LAB_039E, then state 6: the level load LAB_073F for the file's level and position */
function resumeGame(st: W6State, emit: Emit): void {
  const file = diskFile(st.disk);
  if (!file || !readGame(st, file, 'resume')) { emit('message', { id: 0x8d2, text: st.world.msg?.(0x8d2), routine: 'strip' }); st.pm = newPartyMenu(st); return; }
  const m = st.m, lv = s16(m.u16(G(-18340))), L = st.world.levels[lv];
  st.pose = { level: lv, x: s16(m.u16(G(-18338))) - L.origin.x, y: s16(m.u16(G(-18336))) - L.origin.y, facing: s16(m.u16(G(-18328))) & 3 };
  st.pm = null; st.mode = 'explore'; st.prev = null; st.fight = null; st.chest = null; st.fountain = null;
  m.w16(G(-18610), 5); m.w16(G(-18608), 5);
  emit('resumed', { party: partySize(m), level: lv, x: st.pose.x, y: st.pose.y });
  enterLevel(st, lv);
  toExplore(st, emit, false);
}

// ---- the roster screen and character creation (game-rules 13) -------------------------------------------------------------------------------------------------------------
const FLAGS = -29122;
const rosterFlag = (st: W6State, slot: number): number => st.m.u8(G(FLAGS) + slot);
/** the roster file with the slot flags as memory holds them (the game writes the header back after each roster change) */
function rosterFile(st: W6State): Uint8Array {
  for (let s = 0; s < 16; s++) st.roster[8 + s] = rosterFlag(st, s);
  return st.roster;
}
/** the roster as the shell keeps it between games: nobody in a party (the game writes the flags to the file only when a character is made or deleted) */
export function rosterToKeep(st: W6State): string {
  const f = rosterFile(st).slice();
  for (let k = 8; k < 24; k++) if (f[k] === 2) f[k] = 1;
  return toB64(f);
}
const rosterData = (t: string): Uint8Array | null => {
  let b: Uint8Array;
  try { b = b64(t); } catch { return null; }
  return b.length >= 24 + 16 * 432 && b[0] === 1 && b[1] === 0xb0 && b[2] === 0 && b[3] === 16 ? b : null;
};
/**
 * The party is let go (state 7, or after the graveyard): back at the party menu, nobody in it. The members' roster entries are free to pick again, as they
 * were made: the game leaves them marked "in the party" until it is started anew and reads its roster file again (engine choice: here at once).
 */
function partyLetGo(st: W6State): void {
  const m = st.m;
  m.w16(G(-15306), 0); m.w16(G(-18610), 4);
  for (let k = 0; k < 6; k++) m.w16(G(-15330) + 2 * k, 0xffff);
  for (let k = 0; k < 16; k++) if (rosterFlag(st, k) === 2) m.w8(G(FLAGS) + k, 1);
  rosterFile(st);
  st.fight = null; st.chest = null; st.fountain = null; st.npc = null; st.camp = null; st.opts = null; st.puzzle = null; st.lvl = null; st.prev = null;
  st.mode = 'create'; st.pm = newPartyMenu(st);
}
const recName = (r: Uint8Array): string => { let n = ''; for (let k = 0; k < 8 && r[k]; k++) n += String.fromCharCode(r[k]); return n; };

// ---- the party menu (game-rules 35) ----------------------------------------------------------------------------------------------------------------------------------------
const newPartyMenu = (st: W6State, mouse = st.mouse ?? 1): PartyInfo => ({ screen: 'menu', cursor: null, rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse });
const newTraining = (st: W6State, mouse: number): PartyInfo => ({ ...newPartyMenu(st, mouse), screen: 'training' });
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const picsCache = new WeakMap<W6World, PmPictures | null>();
const celsCache = new WeakMap<Uint8Array, W6Cels>();
function menuCels(st: W6State): W6Cels | undefined {
  const d = st.world.screenFiles?.mazedata;
  if (!d) return undefined;
  let c = celsCache.get(d);
  if (!c) celsCache.set(d, c = celsFromMazedata(d));
  return c;
}
function menuPictures(st: W6State): PmPictures | null {
  let p = picsCache.get(st.world);
  if (p === undefined) { const io = npcDeps(st); picsCache.set(st.world, p = pictureBank(io.section8, io.picFile)); }
  return p;
}
export function partyDeps(st: W6State): PartyDeps {
  return {
    msg: id => st.world.msg?.(id), roster: () => st.roster, cels: menuCels(st), pics: menuPictures(st),
    wport: st.world.screenFiles?.wport, sheet: optDeps(st).sheet,
    ...(st.world.chargen ? { creation: { tables: st.world.chargen, item: (id: number) => itemRecord(st.world, id) } } : {}),
  };
}
export function partyRun(st: W6State, info: PartyInfo = st.pm!, target?: PartyTarget): PartyRun { rosterFile(st); return runPartyMenu(st.m, info, partyDeps(st), target); }
function partyWaitOf(st: W6State): PartyRun['wait'] {
  // the view carries the wait as data: the karma wait's `spin` stays with the screen that runs it (screen-view.ts)
  try { const w = partyRun(st).wait; if (!w || !('spin' in w)) return w; const { spin: _spin, ...data } = w; return data; } catch { return null; }
}

/** one input to the party menu: what is final (the menu back at its head, or left) is written to the engine state */
function doPartyMenu(st: W6State, input: PartyInfo['inputs'][number], emit: Emit): void {
  const info = st.pm!;
  let before = 0;
  try { before = partyRun(st).fx.length; } catch { before = 0; }
  info.inputs.push(input);
  let run: PartyRun;
  try { run = partyRun(st, info); } catch (e) { info.inputs.pop(); emit('refused', { why: `party menu: ${(e as Error).message}`, cmd: 'menu' }); return; }
  soundFx(run.fx.slice(before), emit, 'party menu');
  if (run.wait?.kind === 'delay') emit('refused', { why: 'name in use', cmd: 'menu', message: 0x44e });   // LAB_124F
  if (run.fx.slice(before).some(([n]) => n === 'LAB_1294')) emit('not-ported', { routine: 'LAB_1294', item: 'review', todo: 'w6-options-review' });   // only without the class tables
  if (run.at.inputs === 0 && !run.result) return;
  // commit: replay only the inputs the commit point covers, so that nothing of a later action is written
  const upto = run.result ? run : commitRun(st, info, run.at.inputs);
  const count = s16(st.m.u16(G(-15306)));
  const flags = Array.from({ length: 16 }, (_, k) => rosterFlag(st, k));
  const before2 = st.roster.slice();
  for (const [a, v] of upto.mem.over) st.m.w8(a, v);
  st.roster = upto.roster;
  rosterFile(st);
  if (info.screen === 'training') {
    for (let k = 0; k < 16; k++) {
      if (flags[k] && !rosterFlag(st, k)) emit('roster-delete', { slot: k });
      else if (!flags[k] && rosterFlag(st, k)) emit('cg-saved', { name: recName(pcRecord(st.roster, k)), slot: k });
      else if (rosterFlag(st, k) && !same(pcRecord(before2, k), pcRecord(st.roster, k))) emit('roster-edit', { slot: k, name: recName(pcRecord(st.roster, k)) });
    }
  }
  st.rng.s = [...upto.rng.s] as [number, number, number];
  const now = s16(st.m.u16(G(-15306)));
  st.mouse = run.at.mouse;
  if (now > count) emit('party-add', { name: charName(st.m, now - 1), position: s16(st.m.u16(G(-15318) + 2 * (now - 1))) });
  else if (now < count) emit('party-remove', { count: count - now });
  if (!run.result) {
    st.pm = { screen: info.screen, cursor: run.at.cursor, rng0: [...st.rng.s] as [number, number, number], inputs: info.inputs.slice(run.at.inputs), mouse: run.at.mouse };
    return;
  }
  switch (run.result.item) {
    case 'start':
      st.pm = null;
      st.mode = 'explore';
      // LAB_039E(0): the dungeon as NEWGAME.DBS has it, whatever an earlier game of this session changed; the party stays as formed
      readGame(st, newImage(st.world), 'new');
      if (st.start) st.pose = { ...(st.start as Pose) };
      emit('begin', { party: now });
      enterDungeon(st, emit);
      return;
    case 'training':
      st.pm = newTraining(st, run.at.mouse);
      emit('training');
      return;
    case 'exit':
      st.pm = newPartyMenu(st, run.at.mouse);
      emit('training-left');
      return;
    case 'create':                    // only without the user's creation tables: the screens run inside the menu otherwise
      st.pm = newTraining(st, run.at.mouse);
      emit('refused', { why: 'creation tables not loaded', cmd: 'menu' });
      return;
    case 'resume':
      resumeGame(st, emit);
      return;
    default:
      // engine choice: there is no title screen or desktop to go to; the shell's launcher does that
      st.pm = newPartyMenu(st, run.at.mouse);
      emit('menu-item-unavailable', { item: run.result.item });
  }
}
/** the run cut at a commit point: the menu's writes up to there and nothing after */
function commitRun(st: W6State, info: PartyInfo, inputs: number): PartyRun {
  if (inputs === info.inputs.length) return partyRun(st, info);
  return partyRun(st, { ...info, inputs: info.inputs.slice(0, inputs) });
}

function doCreate(st: W6State, cmd: W6Cmd, emit: Emit): void {
  const refuse = (why: string) => emit('refused', { why, cmd: cmd.kind });
  const m = st.m;
  if (cmd.kind === 'menuKey' || cmd.kind === 'menuClick') {
    if (!st.pm) return refuse('not at a menu');
    const polls = cmd.polls ? { polls: cmd.polls } : {};
    return doPartyMenu(st, cmd.kind === 'menuKey' ? { key: cmd.key, ...polls } : { click: [cmd.x, cmd.y], ...polls }, emit);
  }
  // a roster command from outside the menus (creation's, or the debug commands) drops the menu's unfinished action
  if (st.pm) st.pm = { ...st.pm, inputs: [], cursor: null };
  const count = s16(m.u16(G(-15306)));
  switch (cmd.kind) {
    case 'partyAdd': {
      if (cmd.slot < 0 || cmd.slot >= 16 || rosterFlag(st, cmd.slot) !== 1) return refuse('not in the roster');
      if (count >= 6) return refuse('party full');
      m.w16(G(-11472), cmd.slot);                                          // the picker's list entry (LAB_03F8 is UI)
      const r = partyAdd(m, A4, 0, pcRecord(st.roster, cmd.slot));
      rosterFile(st);
      emit('party-add', { name: recName(pcRecord(st.roster, cmd.slot)), slot: cmd.slot, position: r?.pos });
      return;
    }
    case 'partyRemove':
      if (cmd.n < 0 || cmd.n >= count) return refuse('no such member');
      partyRemove(m, A4, cmd.n); rosterFile(st); emit('party-remove', { n: cmd.n });
      return;
    case 'rosterDelete':
      if (cmd.slot < 0 || cmd.slot >= 16 || rosterFlag(st, cmd.slot) !== 1) return refuse('not in the roster');
      m.w8(G(FLAGS) + cmd.slot, 0); rosterFile(st); emit('roster-delete', { slot: cmd.slot });   // LAB_125C: flag 0, header written back
      return;
    case 'begin':
      if (count < 1) return refuse('no party');
      st.mode = 'explore';
      st.pm = null;
      emit('begin', { party: count });
      enterDungeon(st, emit);
      return;
    default: return refuse('at the roster');
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export interface MemberView {
  name: string; cls: string; race: string; level: number; hp: number; maxHp: number; stamina: number; maxStamina: number; xp: number; gold: number;
  /** condition byte +417: 0 healthy, 3 dead (names of the in-between values are open) */
  cond: number; sp: [number, number][]; weapon: string; items: string[]; spells: { id: number; name: string; realm: number; level: number; cost: number }[];
  /** exhaustion counter (+292/+293): the camp-by-force trigger */
  tired: boolean;
  /** rows of `items` that are carried (+428; the rest is the second list +429, which cannot be worn) */
  carried: number;
  /** the equipped rows by category (record +272..+279) */
  equipped: { cat: string; row: number; name: string }[];
  /** armour bytes +352..+359 (base, hands, whole-body bonus, five body parts; lower is better): what combat copies into the party's pseudo record */
  armour: number[];
}
export interface W6View {
  tick: number; mode: Mode; gameOver: boolean;
  pose: Pose; levelId: number; region: number; local: { x: number; y: number }; clock: number;
  ahead: { code: number; door: 'none' | 'closed' | 'locked' | 'jammed' };
  party: MemberView[];
  fight: { round: number; scripted: boolean; groups: GroupView[]; plans: (string | null)[]; menu: MenuWait | null } | null;
  /** the found items while the hand-out screen waits */
  loot: LootEntry[];
  /** the treasure module ('chest' mode): the letters guessed so far and what it waits for (the command menu, the member pick, the trap list, the spell pick; with its regions) */
  /** `stuck`: an item that must be taken fits nowhere; Esc (`lootLeave`) puts everything back */
  chest: { letters: string; wait: ChestWait | null; stuck?: boolean } | null;
  /** the roster and the party menus' wait ('create' mode only) */
  create: CreateView | null;
  /** an NPC meeting ('npc' mode): the NPC's index and name, what the meeting waits for (the option menu with its regions, the member pick, a
   *  typed line of the talk unit: 'line', or its key wait: 'more'), the talk window's rows (the user's text at run time, never stored) */
  npc: { index: number; name: string; wait: NpcWait | null; talk: string[] } | null;
  /** SPELL / USE outside combat ('camp' mode): who, which, what it waits for (the realm panel, the spell list, the power, the item list, the member pick, with their regions) */
  camp?: { kind: 'cast' | 'use'; who: number; wait: CampWait | null } | null;
  /** an in-game puzzle ('puzzle' mode): a pick from its list or a typed line; never what is right */
  puzzle?: { wait: PuzzleWait | null } | null;
  /** the options menu ('options' mode): what it waits for (the item list, the DISK list, the member pick, the configuration screen, with their regions) */
  options?: { wait: OptWait | SheetWait | null } | null;
  /** the level-up screens ('levelup' mode): what they wait for */
  levelup?: { wait: SheetWait | null } | null;
  /** the configuration bytes A4-29902..-29897 (sound, delay, level, input mode, graphics mode) */
  config?: number[];
}
export interface RosterEntry { slot: number; name: string; cls: string; race: string; level: number; inParty: boolean }
export interface CreateView {
  roster: RosterEntry[];
  /** the party menu, or the roster maintenance menu (with the creation screens it runs) */
  screen: 'menu' | 'training';
  /** what the menu, the creation screens or the sheet under the party menu's REVIEW wait for */
  wait: PartyRun['wait'];
}

const planText = (p: PartyPlan | null): string | null => (p ? (p.act === 'cast' ? `cast ${p.spell}` : p.act) : null);

function memberView(st: W6State, i: number): MemberView {
  const m = st.m, p = P(i), inFight = st.mode === 'combat';
  const D = LAYOUT.memBase + i * 44;
  const known: MemberView['spells'] = [];
  for (let s = 0; s < 82; s++) if ((m.u8(p + 392 + (s >> 3)) >> (s & 7)) & 1) {
    const row = G(-31698 + s * 6);
    known.push({ id: s, name: st.world.msg?.(4000 + s) ?? `spell ${s}`, realm: m.u8(row), level: m.u8(row + 1), cost: m.u8(row + 2) });
  }
  const items: string[] = [];
  for (let k = 0; k < m.u8(p + 428); k++) items.push(itemName(st.world, m.u16(p + 64 + 8 * k)));
  for (let k = 0; k < m.u8(p + 429); k++) items.push(itemName(st.world, m.u16(p + 64 + 8 * (k + 10))));
  const wslot = m.u8(p + 272);
  return {
    name: charName(m, i), cls: CLASS_NAMES[m.u8(p + 415)] ?? '?', race: RACE_NAMES[m.u8(p + 413)] ?? '?', level: m.u16(p + 36),
    hp: inFight ? m.s16(D + 2) : m.s16(p + 24), maxHp: m.s16(p + 26), stamina: inFight ? m.s16(D + 6) : m.s16(p + 28), maxStamina: m.s16(p + 30), xp: m.u32(p + 12), gold: m.u32(p + 20),
    cond: inFight ? m.u8(D + 0x22) : m.u8(p + 417), sp: Array.from({ length: 6 }, (_, r): [number, number] => [m.s16(p + 40 + 4 * r), m.s16(p + 42 + 4 * r)]),
    weapon: wslot !== 0xff ? itemName(st.world, m.u16(p + 64 + 8 * wslot)) : 'bare hands', items, spells: known, tired: m.u8(p + 292) > 0 || m.u8(p + 293) > 0,
    carried: m.u8(p + 428), equipped: equippedView(st, i), armour: Array.from({ length: 8 }, (_, k) => m.s8(p + 352 + k)),
  };
}

function viewOf(st: W6State): W6View {
  const m = st.m, L = level(st), np = partySize(m);
  const region = regionAt(L, st.pose.x, st.pose.y), o = L.links.regionOrigin[region];
  const dir = st.pose.facing;
  const raw = rawWall(L.planes, st.pose.x, st.pose.y, dir);   // the raw wall value ahead (features ignored), the read TryMove makes
  const door = doorsFromMem(m)[dir];
  let chest: W6View['chest'] = null, loot: LootEntry[] = [];
  if (st.chest) {
    try {
      const r = chestRun(st), n = Math.max(0, s16(r.mem.u16(G(-3134))));
      if (r.wait?.prompt === 'loot') loot = lootList(st, r.mem);
      chest = { letters: Array.from({ length: n }, (_, k) => String.fromCharCode(r.mem.u8(G(-3194) + k))).join(''), wait: r.wait, ...(loot.length && lootStuck(st, r) ? { stuck: true } : {}) };
    } catch { chest = { letters: '', wait: null }; }
  }
  return {
    tick: st.tick, mode: st.mode, gameOver: st.mode === 'over',
    pose: { ...st.pose }, levelId: st.pose.level, region, local: { x: o ? st.pose.x - o.x : 0, y: o ? st.pose.y - o.y : 0 }, clock: m.u32(G(-18302)),
    ahead: { code: raw, door: door === 1 ? 'locked' : door === 2 ? 'jammed' : raw === 3 ? 'closed' : 'none' },
    party: Array.from({ length: np }, (_, i) => memberView(st, i)),
    fight: st.fight ? { round: st.fight.round, scripted: st.fight.scripted, groups: groupsView(st), plans: st.fight.plans.map(planText), menu: menuWaitOf(st) } : null,
    loot,
    chest,
    create: st.mode === 'create' ? createView(st) : null,
    npc: st.npc ? { index: s16(m.u16(G(-15102))), name: npcName(st, s16(m.u16(G(-15102)))), ...npcViewOf(st) } : null,
    camp: st.camp ? { kind: st.camp.kind, who: st.camp.who, wait: campWaitOf(st) } : null,
    puzzle: st.puzzle ? { wait: puzzleWaitOf(st) } : null,
    options: st.opts ? { wait: optWaitOf(st) } : null,
    levelup: st.lvl ? { wait: levelWaitOf(st) } : null,
    config: Array.from({ length: CONFIG_LEN }, (_, k) => m.u8(G(CONFIG_AT) + k)),
  };
}

function createView(st: W6State): CreateView {
  const pc = rosterFile(st);
  const roster: RosterEntry[] = [];
  for (let s2 = 0; s2 < 16; s2++) {
    const f = pc[8 + s2];
    if (!f) continue;
    const r = pcRecord(pc, s2);
    roster.push({ slot: s2, name: recName(r), cls: CLASS_NAMES[r[415]] ?? '?', race: RACE_NAMES[r[413]] ?? '?', level: (r[36] << 8) | r[37], inParty: f === 2 });
  }
  return { roster, screen: st.pm?.screen ?? 'training', wait: partyWaitOf(st) };
}

// ---- save / restore -------------------------------------------------------------------------------------------------------------------------------------------------------------
function saveState(st: W6State): Uint8Array {
  const o = { v: 3, seed: st.seed, tick: st.tick, rng: st.rng.s, mode: st.mode, pose: st.pose, prev: st.prev, fight: st.fight, chest: st.chest, fountain: st.fountain ?? null, npc: st.npc ?? null, camp: st.camp ?? null, puzzle: st.puzzle ?? null, opts: st.opts ?? null, lvl: st.lvl ?? null, mouse: st.mouse ?? 1, mem: diffRuns(st.m, st.world.base),
    roster: toB64(st.roster), pm: st.pm ?? null, disk: st.disk ?? null, start: st.start };
  return new TextEncoder().encode(JSON.stringify(o));
}
function restoreState(world: W6World, bytes: Uint8Array): W6State {
  const o = JSON.parse(new TextDecoder().decode(bytes));
  if (![1, 2, 3].includes(o.v)) throw new Error('wizardry6: unknown save version');
  const m = freshMem(world.base);
  applyRuns(m, o.mem);
  const rng = new W6Rng(o.rng);
  // v1 saves (before creation) carry no roster: they start from the world's roster file
  const roster = o.roster ? b64(o.roster) : (world.pcfile ?? emptyPcFile()).slice();
  const st: W6State = { world, seed: o.seed, tick: o.tick, m, rng, mode: o.mode, pose: o.pose, prev: o.prev, fight: o.fight, chest: o.chest, fountain: o.fountain ?? null, npc: o.npc ?? null, camp: o.camp ?? null, puzzle: o.puzzle ?? null, opts: o.opts ?? null, lvl: o.lvl ?? null, mouse: o.mouse ?? 1, roster, pm: o.pm ?? null, disk: o.disk ?? null, start: o.start };
  // a save from before the chest screen: the screen from its start, on the record the engine had put at CHEST_ADDR
  if (st.chest && !st.chest.screen) st.chest.screen = { rng0: [...st.rng.s] as [number, number, number], inputs: [], mouse: st.mouse ?? 1, rec: Array.from({ length: 40 }, (_, k) => st.m.u8(CHEST_ADDR + k)), flow: 'chest' };
  if (m.u16(G(-18604)) === 0) m.w16(G(-18604), PAUSE_WORD);
  // saves from before the treasure module (v 1, 2): a chest had its own run, the found items their own mode, the level-up came before them
  if (o.v < 3) {
    if (st.chest) {
      const { treasure, spot, screen } = st.chest;
      screen.flow = spot === undefined ? 'chest' : 'spot';
      const own = treasure >= 0 ? Array.from(world.scenario.subarray(SEC7.off + treasure * SEC7.size, SEC7.off + (treasure + 1) * SEC7.size)) : new Array<number>(36).fill(0);
      screen.rec = [...own.slice(0, 36), ...screen.rec.slice(36, 40)];
      m.w16(G(-15296), treasure);
      if (spot !== undefined) m.w16(G(-18148), spot);
    }
    const found = s16(m.u16(G(-3114))) > 0;
    if ((o.mode as string) === 'loot') { st.mode = 'explore'; if (found) beginTreasure(st, 'handout', () => undefined); }
    else if (st.lvl && found) st.lvl.loot = true;
  }
  // saves made before a new game's start was read from NEWGAME.DBS's party block: the old default (after the ending's text) gives way to it
  if (st.start?.level === 12 && st.start.x === 17 && st.start.y === 15 && st.start.facing === 2) st.start = { ...newGamePose(world) };
  // saves from before the party menu (made on a text roster screen) open the menu, their party as it stands
  if (st.mode === 'create' && !st.pm) st.pm = newPartyMenu(st);
  // a save from before the creation screens may hold a creation shown as text (`create`): it is dropped, and the player is back at the roster menu
  return st;
}

// ---- world loading --------------------------------------------------------------------------------------------------------------------------------------------------------------
export interface W6Assets { levels: W6Level[]; msg?: (id: number) => string | undefined }

function buildWorld(files: FileSet, a: W6Assets | undefined): W6World {
  const get = (n: string): Uint8Array => { const b = files.read(n); if (!b) throw new Error(`wizardry6: ${n} missing`); return b; };
  if (!a || a.levels.length < LEVELS) throw new Error('wizardry6: the dungeon levels are not bound (W6Engine.withAssets; npm run w6:levels generates them)');
  const scenario = get('scenario.dbs');
  const xp = Array.from({ length: 14 }, (_, t) => Array.from({ length: 16 }, (_, l) => { const o = (t * 16 + l) * 4; return ((scenario[o] << 24) | (scenario[o + 1] << 16) | (scenario[o + 2] << 8) | scenario[o + 3]) | 0; }));
  // the monster pictures MON00..MON63.PIC first (the shell fetches each on demand and reruns the load: before any heavy work); optional (combat-screen.ts draws them)
  const pics = Array.from({ length: SEC8.count }, (_, n) => (files.read(`MON${String(n).padStart(2, '0')}.PIC`) ?? files.read(`mon${String(n).padStart(2, '0')}.pic`)));
  // the sample files SOUND00..SOUND63.SND (optional: the shell's sound player, remake/sound.ts; nothing is decoded here)
  const sounds = new Map<string, Uint8Array>();
  for (let k = 0; k < 64; k++) { const n = soundFile(k), b = files.read(n) ?? files.read(n.toLowerCase()); if (b) sounds.set(n, b); }
  const bane = get('Bane');
  // the creation tables are read from the user's Bane (strings and instruction immediates, game-rules 13.6); the roster file is the user's pcfile.dbs when it is there
  const chargen = readChargenTables(codeHunk(bane), dataHunk(bane));
  const equip = readEquipTables(codeHunk(bane));
  const acCode = codeHunk(bane).subarray(0x393f2, 0x393f6), acEnd = acCode.indexOf(0);
  const acOpen = acCode.slice(0, acEnd < 0 ? acCode.length : acEnd);
  const sheetClasses = readSheetClassTables(codeHunk(bane));
  const pc = files.read('pcfile.dbs');
  const opt = (n: string) => files.read(n) ?? files.read(n.toLowerCase());
  const wfont = [0, 1, 2, 3, 4].map(k => opt(`WFONT${k}.EGA`)), wport = [1, 2, 3].map(k => opt(`WPORT${k}.EGA`));
  // mazedata.ega: the top strip's cels (msgwin.ts topStrip); optional within the screen files
  const mazedata = opt('mazedata.ega');
  const grave = opt('GRAVEYRD.EGA');
  const screenFiles = wfont.every(Boolean) && wport.every(Boolean) ? { wfont: wfont as Uint8Array[], wport: wport as Uint8Array[], ...(mazedata ? { mazedata } : {}), ...(pics.some(Boolean) ? { pics } : {}) } : undefined;
  return { screenFiles, ...(grave?.length === 0x8000 ? { graveyard: grave } : {}), ...(sounds.size ? { sounds } : {}), base: baseImage(bane, scenario, get('scenario.hdr')), scenario, levels: a.levels, xp, msg: a.msg, chargen, equip, acOpen, sheetClasses, pcfile: pc && pc.length >= 24 + 16 * 432 ? pc.slice() : undefined };
}

export function makeEngine(assets?: W6Assets): Engine<W6World, W6State, W6Cmd, W6Event, W6View> & { withAssets(a: W6Assets): ReturnType<typeof makeEngine> } {
  return {
    id: 'wizardry6',
    /** step based: nothing happens without a command; `tickMs` is only the shell's input polling period */
    timing: { tickMs: 100, mode: 'turn' },
    detect(files: FileSet): Detection | null {
      for (const [n, size] of Object.entries(REQUIRED)) if (files.size(n) !== size) return null;
      const exe = files.read('Bane');
      if (exe && (exe[0] !== 0 || exe[1] !== 0 || exe[2] !== 3 || exe[3] !== 0xf3)) return null;
      return { engine: 'wizardry6', variant: 'amiga', title: 'Wizardry VI: Bane of the Cosmic Forge (Amiga)', evidence: Object.entries(REQUIRED).map(([n, s]) => `${n} ${s} bytes`) };
    },
    load(files: FileSet, variant: string): W6World {
      if (variant !== 'amiga') throw new Error(`wizardry6: unknown variant ${variant}`);
      return buildWorld(files, assets);
    },
    newGame: (world, seed, opts) => newGameState(world, seed, opts as W6NewGame | undefined),
    step: stepState,
    view: viewOf,
    save: saveState,
    restore: restoreState,
    coverage: () => COVERAGE,
    withAssets: a => makeEngine(a),
  };
}
export const W6Engine = makeEngine();

/** parse the walker's level files (`dungeon/levelNN.json`) */
export const parseLevels = (raws: unknown[]): W6Level[] => raws.map(parseLevel);

const plainText = (t: string): string => t.replace(/~.?/g, ' ').replace(/[^\x20-\x7e]|[\^_|]/g, ' ').replace(/\s+/g, ' ').trim();
export function describeEvent(e: W6Event): string {
  const t = (k: string) => String(e[k] ?? '');
  switch (e.what) {
    case 'step': return `steps to (${e.x},${e.y})`;
    case 'turn': return `turns ${'NESW'[e.facing as number]}`;
    case 'view': case 'wait': return '';   // the shell's playback
    case 'bump': return 'ouch';
    case 'locked': return 'the door is locked';
    case 'bounce': return 'the way is barred';
    case 'death': return `the party dies: ${e.text ?? `message ${e.message}`}`;
    case 'door-open': return 'the door opens';
    case 'teleport': return `teleported${e.to !== null && e.to !== undefined ? ` to level ${e.to}` : ''} (${e.x},${e.y})`;
    case 'warp': return 'the party is carried elsewhere';
    // the printers' control characters (msgwin.ts: `^` colour, `_` a space, `~` sound, line and page ends) are not text
    case 'message': return Array.isArray(e.parts) ? (e.parts as { text: string }[]).map(p => p.text).join(' ') : e.text ? plainText(String(e.text)) : `message ${e.id}`;
    case 'wandering': return `wandering monsters (id ${e.id})`;
    case 'advance': return `${t('name')} ${e.count === 1 ? 'moves' : 'move'} up`;
    case 'treasure': return e.chest ? 'a chest' : e.flow === 'spot' ? 'a treasure' : 'the fight is over';
    case 'chest-opened': return 'the chest is open';
    case 'chest-left': return 'the chest is left';
    case 'chest-done': return e.opened ? 'the chest is done with' : 'back to the map';
    case 'scripted-spot': return 'the party triggers a scripted fight';
    case 'orders': return `orders given for round ${e.round}`;
    case 'encounter': return `encounter: ${(e.groups as { name: string; count: number }[]).map(g => `${g.count} ${g.name}`).join(', ')}`;
    case 'attack': return `${t('actor')} attacks ${t('target')}${(e.damage as number) > 0 ? ` for ${e.damage}` : ' and misses'}${e.killed ? ' - it falls' : ''}`;
    case 'cast': return `${t('actor')} casts ${e.name ?? `spell ${e.spell}`}${e.fizzled ? ' - fizzles' : e.backfired ? ' - backfires' : ''}`;
    case 'breath': return `${t('actor')} breathes`;
    case 'hide': return `${t('actor')} ${e.ok ? 'hides' : 'fails to hide'}`;
    case 'run': return `${t('actor')} ${e.ok ? 'runs' : 'fails to run'}`;
    case 'fled': return 'the party flees';
    case 'retreat': return `the party retreats to (${e.x},${e.y})`;
    case 'victory': return `victory (xp pool ${e.xpPool})`;
    case 'level-up': return `${t('name')} reaches level ${e.level}`;
    case 'member-died': return `${t('name')} dies`;
    case 'fight-sheet': return `member ${(e.member as number) + 1} changes equipment`;
    case 'graveyard-left': return 'back at the party menu';
    case 'party-wiped': return 'the party is lost';
    case 'loot': return `treasure: ${(e.items as string[]).join(', ') || 'gold only'}`;
    case 'taken': return `${(e.who as number) + 1} takes ${t('name')}`;
    case 'camp': return e.interrupted ? 'the camp is interrupted' : 'the party camps';
    case 'notice': return `${t('name')} notices something`;
    case 'pushed': return `the party is carried to (${e.x},${e.y})`;
    case 'spun': return `the party is turned ${'NESW'[e.facing as number]}`;
    case 'map-changed': return 'something changes nearby';
    case 'fountain': return 'a fountain';
    case 'puzzle': return e.form === 'list' ? 'a puzzle: choose from the list' : 'a puzzle: type a line';
    case 'puzzle-done': return 'the puzzle is over';
    case 'drink': return `${t('name')} drinks${e.text ? `: ${e.text}` : ''}`;
    case 'fountain-left': return 'the party leaves the fountain';
    case 'npc': return `the party meets ${t('name')}`;
    case 'camp-cast': return `member ${(e.who as number) + 1} casts a spell`;
    case 'camp-use': return `member ${(e.who as number) + 1} uses an item`;
    case 'options': return 'the options menu';
    case 'options-done': return `options: item ${e.item}`;
    case 'level-up-screen': return 'level up';
    case 'not-ported': return `(${t('item')}: ${t('routine')} is not ported yet, ${t('todo')})`;
    case 'quit': return 'the game is left';
    case 'saved': return 'the game is saved';
    case 'resumed': return `the saved game is resumed: a party of ${e.party}`;
    case 'camp-done': return e.kind === 'cast' ? 'the spell is done' : 'the item is put away';
    case 'camp-eye': return `the map of the wizard eye (power ${e.power}): Return or a click closes it`;
    case 'npc-unported': return `(${e.action}: not ported yet)`;
    case 'sound': return e.sample !== undefined ? `(sample ${e.sample} loaded)` : `(sound ${e.n})`;
    case 'npc-fight': return 'the meeting turns into a fight';
    case 'npc-moved': return 'the party is moved';
    case 'npc-left': return e.end === 'script' ? 'the meeting ends' : 'the party leaves';
    case 'treasure-taken': return 'the treasure is taken';
    case 'loot-put-back': return 'the party puts everything back: make room in a pack, then step away and come back';
    case 'disarmed': return 'the trap is disarmed';
    case 'trap': return `the trap goes off: ${e.name ?? e.trap}`;
    case 'refused': return `(${e.cmd}: ${e.why})`;
    case 'cg-saved': return `${t('name')} joins the roster`;
    case 'party-add': return `${t('name')} joins the party`;
    case 'party-remove': return `member ${(e.n as number) + 1} leaves the party`;
    case 'roster-delete': return `roster slot ${e.slot} deleted`;
    case 'equip': case 'unequip': return `member ${(e.who as number) + 1} equipped: ${(e.equipped as string[]).join(', ') || 'nothing'}`;
    case 'begin': return `the party of ${e.party} enters the dungeon`;
    case 'training': return 'training: the roster menu';
    case 'training-left': return 'back to the party menu';
    case 'roster-edit': return `${t('name')} is changed`;
    case 'menu-item-unavailable': return e.item === 'quitTitle' ? 'the title pages are not shown here' : 'to leave the game use "Back to games"';
    default: return e.what;
  }
}

/** grades follow docs/wizardry6/amiga/game-rules.md "W6 rules status" (harness = diffed against the retail 68k code under Unicorn, code = read not run, hyp = a guess, stub / open = not modelled) */
const COVERAGE: CoverageRow[] = [
  { area: 'RNG', grade: 'harness', note: 'W6Rng is the game\'s three-word generator; the seed -> state mapping is the engine\'s own (the original\'s seed source is untraced, w6-rng-seed)' },
  { area: 'Movement: TryMove, doors, pits, level-1 warp', grade: 'harness', note: 'movement.ts on the walker\'s planes; the water word A4-18136 (set by an item on level 8) is wired: tested at CODE+0x1162a, cleared at 0x1152c / 0x10584' },
  { area: 'Entity kinds 1 teleport, 7 door state', grade: 'harness', note: 'parity-verified arms of the walker arrival; here run inside the verified LAB_06B6 scan' },
  { area: 'Entity kinds 3, 4, 5, 6, 16 (messages, scripted fights, key switch)', grade: 'harness', note: 'entities.ts / scripted.ts; kind 5 sets state 0x12, the NPC meeting below (game-rules 22)' },
  { area: 'Entity kinds 2, 8 (scouting), 9, 10, 11, 21-25 (pushers / spinners, pits, wall / feature changers, flag gates, gates, fountains)', grade: 'harness', note: 'entities2.ts, game-rules 20; walls the movement reads are rebuilt from the maze block in memory; the 3D view still draws the static level (w6-remake-view)' },
  { area: 'Kind 3 treasure spot (state 0x15): chest from the section-7 record, roll, the spot\'s after-step LAB_1D52', grade: 'harness', note: 'LAB_1D52 harnessed; the chain LAB_1B3A -> LAB_1DA4 -> LAB_1D76 is code reading around harnessed pieces (20.3)' },
  { area: 'Fountain member pick (LAB_0768) and the turn rescan (CODE+0x140d8)', grade: 'code', note: 'the pick is a command (drink / fountainLeave), its argument 0x7ff is read as any member (hyp); the drink prompt opens after the rest of the cell\'s slots (hyp)' },
  { area: 'Entity kinds 12 (LAB_0674, picks from a list) and 13 (LAB_068C, a typed line)', grade: 'harness', note: 'puzzles.ts, puzzle-run.ts, game-rules 44; synthetic vectors only; puzzle mode: menuKey / menuClick, replayed and saved, the scan goes on behind the slot; needs the decoded messages' },
  { area: 'Scripted-spot regions and zone indicator', grade: 'harness', note: 'game-rules 11.2; armed at level load (LAB_073F, code)' },
  { area: 'Per-step world tick: hunger, regen, poison, forced camp, wipe', grade: 'harness', note: 'stepTick; every pass of the exploration loop runs it: steps, turns, refused steps and the options menu (LAB_08CD -> LAB_08AA, code)' },
  { area: 'Wandering encounters (0.5 percent per step) and the pick', grade: 'harness', note: '10.4' },
  { area: 'Encounter start, groups, companions, identification', grade: 'harness', note: 'LAB_0A31 on the real monster records of scenario.dbs; formation cells and pictures are presentation (not modelled)' },
  { area: 'Combat round: planner, order of play, executor, attack resolver, weapon effects, status', grade: 'harness', note: 'CombatWorld.gameRound adopted over the engine\'s own memory; parity-tested' },
  { area: 'Party order menu LAB_0C05 (options, attack modes, parry, target group, member pick, backup / cancel / confirm, initiative and attack rolls)', grade: 'harness', note: 'combat-menu.ts, game-rules 18; menuKey / menuClick, replayed from the round\'s generator state' },
  { area: 'Spell and item picks in the order menu (LAB_0B92 / LAB_0BE4: realm, spell list, power, item list, then the member or group target)', grade: 'harness', note: 'combat-picks.ts, game-rules 19; the same menuKey / menuClick; the blink LAB_0AFA is display only (its frame rate hyp)' },
  { area: 'Spells in combat: cast gate, 82 spell ids, summons, breath, hide, run, use item, party swap', grade: 'harness', note: '7-9, 10.2; use item needs the item to carry a spell word' },
  { area: 'Spells out of combat (LAB_1D0D)', grade: 'code', note: 'read, not harnessed; not exposed as a command' },
  { area: 'Between rounds (LAB_0AB0 after every round: upkeep, deaths, regrouping, picture slots, identification, fading, the outcome; LAB_0A9E: formation, group advance LAB_09E9)', grade: 'harness', note: 'round-end.ts, oracle/roundend.py (game-rules 42); the engine runs it without drawing, so the frames\' random numbers are not taken' },
  { area: 'After a fight or a treasure spot (LAB_1B3A): victory line, experience split, chest, spot message, item / gold / bonus lines, hand-out screen LAB_1D2D', grade: 'harness', note: 'victory.ts, oracle/victory.py (game-rules 41)' },
  { area: 'Level-up on XP', grade: 'code', note: 'the state after the treasure module (0x16) runs LAB_1705 every time: after the chest and the hand-out (game-rules 41.1)' },
  { area: 'Camp', grade: 'harness', note: 'restParty, 2.5 percent interruption' },
  { area: 'Chest screen: menu, member pick, inspect, disarm, open, spell, trap effects, treasure', grade: 'harness', note: '12.2, 12.3, 40; the chest screen LAB_1D5C whole (menu, member pick, inspect, disarm, open, trap, spells), chest-screen.ts; placed by kind 3 treasure spots whose section-7 record has byte 39 > 0 (20.3); engine choices: pauses run in full, no idle passes at a wait' },
  { area: 'Pick a locked door', grade: 'harness', note: 'pickLock tumbler game with a scripted poll (the last round counts)' },
  { area: 'Flee: retreat after a successful run', grade: 'hyp', note: 'LAB_08E4 walks the party back along its path; the engine returns it to its previous cell' },
  { area: 'Monster morale, flee, surprise', grade: 'code', note: 'established absent by a code census (11.3)' },
  { area: 'Character creation (LAB_123C: race, gender, bonus pool, class gate, attributes, HP / stamina / capacity, skills, realms and spells, resists, items, karma), PCFILE roster save / delete', grade: 'harness', note: 'chargen.ts, whole runs under oracle/chargen.py (game-rules 13); a spell group with no candidates is skipped (the game would hang)' },
  { area: 'Character creation screens (LAB_123C: menus, attribute screen, karma roll, portrait, skill pages, spell pick, save question)', grade: 'harness', note: 'creation-screens.ts, oracle/creation.py (game-rules 37); the karma roll\'s speed on screen is the shell\'s (hyp)' },
  { area: 'Party formation from the roster (LAB_0410 add, LAB_0413 remove)', grade: 'harness', note: 'chargen.ts partyAdd / partyRemove' },
  { area: 'Roster maintenance (state 0x10, LAB_1285): create up to the creation screens, view, delete, rename, portrait', grade: 'harness', note: 'training.ts, oracle/training.py (game-rules 36); the timed pause of a refused name lasts until the next input' },
  { area: 'Party menu (LAB_043B) with its pickers, picture and door opening', grade: 'harness', note: 'party-menu.ts, oracle/partymenu.py (game-rules 35); the copy-protection question is not asked, resume reads the saved game (game-rules 38), quit is the shell\'s; frame pacing hyp' },
  { area: 'EQUIP command (LAB_15F5): derived stats (resists, attacks per round, bare hands, armour), the category lists, the hand blocks, body armour, item powers', grade: 'harness', note: 'equip.ts, whole runs under oracle/equip.py (game-rules 14); combat reads the armour from record +352..+359 (round.ts) and the party struct\'s +0x26 starts at 0 (LAB_0984); which list line the player picks is the engine\'s policy (equip / unequip commands), item powers are never invoked (the question is answered no)' },
  { area: 'Equipping a new character', grade: 'code', note: 'the game does not: creation and party add never call EQUIP (its only callers are the inspect menu and the profession change), so a created character starts unequipped; the stub party is worn through the port' },
  { area: 'NPC meeting set-up, option menu, pool, leave and fight (LAB_1811 -> LAB_1A1F: LAB_1A13, LAB_1A0D stock roll, LAB_19EB loop, LAB_17BB menu)', grade: 'harness', note: 'npc.ts, game-rules 22; npc mode: menuKey / menuClick replayed from the meeting\'s generator state; the fight goes to the NPC\'s monster (record +134) with no entry line' },
  { area: 'NPC member pick LAB_17D9, script processor LAB_1848 (45 cases with the item give / take / find helpers and the closing text LAB_1835), event triggers LAB_18A5', grade: 'harness', note: 'npc.ts memberPick, npc-script.ts, game-rules 23; scripts read section 6; the pick takes the game\'s keys and clicks; the closing text is drawn by npc-talk.ts closingScreen (harness); engine choice: a call depth guard; picture / delay / scene calls go to the shell\'s scene (pass 21)' },
  { area: 'NPC talk unit: tables LAB_1B2C, TALK LAB_1B35 (line reader LAB_1781, synonyms, word classes, answers, verbs, topic replies, rumours, printers, scroll), the script-case-6 question LAB_1B2D', grade: 'harness', note: 'npc-talk.ts, game-rules 24; npc mode line / more waits take typed characters as menuKey, replayed and saved; made-up words only in the vectors; engine choices: the key wait LAB_179C has no blinking marker' },
  { area: 'NPC TRADE (buy with the stock picker LAB_198A, sell LAB_19A9, give gold and items LAB_19B9), STEAL LAB_19D5, SPELL LAB_1975 (pick LAB_1908, 18 effects LAB_18BB), USE LAB_1972, the refusal line LAB_19A0, the timed box LAB_17B7', grade: 'harness', note: 'npc-trade.ts, npc-magic.ts, game-rules 25; npc mode: the pickers take menuKey / menuClick, the gift amount typed keys; gold, items, stock, attitude and party effects committed with the meeting; engine choice: the timed pauses end at once in the engine (the shell plays their length, game-rules 26)' },
  { area: 'NPC greeting box LAB_17B4 (line printer LAB_17A7: controls, columns, pages; end LAB_17A4), the sound choice of LAB_194A, the pause LAB_1796 (length, ended by a click or Return)', grade: 'harness', note: 'npc-scene.ts, game-rules 26; the greeting\'s key wait is a \'more\' wait (menuKey Return / a click), replayed and saved; engine choice: pauses end at once in the engine, the shell plays their length' },
  { area: 'NPC picture and scene: LAB_194A, LAB_1764 / LAB_1709 / LAB_170F / LAB_1724 / LAB_1769 / LAB_1774, the slides LAB_1776, LAB_1A1A', grade: 'harness', note: 'npc-scene.ts (oracle/npc_scene.py); run by the engine on the meeting\'s memory and generator (npc-run.ts liveScene, game-rules 28.4: whole meetings harness-equal at every wait); drawn by the shell (remake/npc-view.ts) from the user\'s MON<NN>.PIC, restored to the engine\'s generator and bytes at each call; engine choice: a player who answers at once, pauses at full length; step times: timer waits code, drawing time hyp' },
  { area: 'Sound player JT -32634 (CODE+0xc86 / LAB_0186: setting arms, slot, rate, volume, flags, abort / skip / wait), the device opening LAB_0174, the slot loader LAB_017E, the start-up table LAB_02B9 and the sample loaders LAB_057F / LAB_0979 / LAB_1737 / LAB_1DA9', grade: 'harness', note: 'sound.ts, game-rules 27; the engine reports every call as a `sound` event (NPC, entities, traps, locks, refusals), the shell plays them and the box / row-18 / door / scene sounds through remake/sound.ts from the user\'s SOUND<NN>.SND' },
  { area: 'Sound timing in the shell (the request length at the region\'s clock, waits as start delays, channel 0)', grade: 'hyp', note: 'the game blocks during a flag-bit-0 wait; the remake starts the next sound after it but does not stall the engine or view; audio.device\'s channel choice is the first free (channel 0) when no other program holds one' },
  { area: 'Combat round sounds: the attack (missile animation, sounds 14 / 6 / 7 / 2), weapon effects, the status line LAB_0E31, spell damage, the executor (sound 0) and the round driver, with their delays', grade: 'harness', note: 'sound-calls.ts, game-rules 28; equal to the game\'s call stream on 414 combat vectors (oracle/combat_sound.py); sent as sound events with atMs, queued by the shell' },
  { area: 'Combat round sound timing (a delay unit = 10 scene steps of 20 ms)', grade: 'hyp', note: 'the round scene\'s drawing time is not measured; a click or Return ends the delay under way (code)' },
  { area: 'Combat sounds and delays: every call of the round with the scene step it falls on (spell and missile animations, breath, items, hide, run, swap, summon, vanish)', grade: 'harness', note: 'game-rules 45; a step as 20 ms is hyp' },
  { area: 'Thief skills other than disarm / inspect / pick, trap-effect map triggers', grade: 'open', note: 'w6-world-rules' },
  { area: 'SNES variant', grade: 'open', note: 'not attempted: the rules are the Amiga executable\'s; the SNES data uses different level/map formats (docs/wizardry6/snes)' },
  { area: 'Character sheet (REVIEW, LAB_1294 -> LAB_14FE: drawing, command list, member and row picks, EQUIP LAB_15F5, trade LAB_1453, examine LAB_1538, bag LAB_1331, combine LAB_1479, drop, SPELL LAB_13F0, USE LAB_142C)', grade: 'harness', note: 'sheet.ts, sheet-magic.ts, whole runs under oracle/sheet.py (game-rules 32, 33); SKILL LAB_143E and EDIT LAB_14F6 (rename, portrait, profession) run (game-rules 34)' },
  { area: 'Level-up screens (state 0x16, LAB_1705: LAB_16FE / LAB_16F9 with attribute, hit point and skill-point screens, spell picks LAB_13E1)', grade: 'harness', note: 'levelup.ts, sheet-skill.ts, whole runs under oracle/sheet.py --levels (game-rules 34); levelup mode: menuKey / menuClick replayed from the start generator, saved; engine choice: opened right after the experience of a fight or treasure spot' },
  { area: 'Exploration options menu (LAB_0898: item list LAB_07D2, member pick LAB_0768, gate LAB_081A, DISK LAB_0890, configuration LAB_082B / LAB_0820, input wait LAB_0798)', grade: 'harness', note: 'options-menu.ts, options-run.ts, game-rules 30; SPELL / USE go to camp, REST runs the rest screen LAB_0808 (rest-screen.ts, game-rules 39); SEARCH LAB_06D1, OPEN LAB_071B, ORDER LAB_07EF run (game-rules 31), REVIEW runs the character sheet (game-rules 32); save LAB_0870 (savegame.ts, game-rules 38); the drive-name editor is reported, not run (no use in a browser); the configuration persists in the shell\'s title store (the game writes it to its scenario header)' },
  { area: 'SPELL / USE outside combat (LAB_1DA6 -> LAB_1F67 / LAB_1F42, KNOCK-KNOCK, key items, level keys, result line)', grade: 'harness', note: 'camp-magic.ts, camp-run.ts, game-rules 29; reached through the options menu (cast / use commands stay as debug); WIZARD EYE\'s map LAB_1E58 is wizard-eye.ts (game-rules 43)' },
];
