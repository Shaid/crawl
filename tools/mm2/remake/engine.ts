/**
 * Might & Magic II (Amiga) remake engine: the second implementation of tools/remake/engine.ts. A thin, UI-free layer over the harness-verified rules in
 * `tools/mm2/rules*.ts`. The party, roster, monsters and every global live in one memory image on the game's own A4 layout (`image.ts`), so the rules run on it
 * exactly as they ran in the Unicorn oracle. The engine adds only what the rules do not model: loading the user's files, the map pages and movement (the walker's
 * `stepParty`), the glue that turns a command into a sequence of verified rules (the "action routines" the harness stubbed), a seed -> RNG mapping, JSON save /
 * restore and a view model. MM2 is turn based: a `step` consumes commands, never time; a `step` with no commands does nothing.
 *
 * Evidence grades used in the notes: harness = the routine is diffed against the retail 68k code; code = read from the code, not run; hyp = a guess marked as such.
 */
import { FlatMem, dataImage, MON_BASE, EVF_BASE, GLOBE_BASE, RES_BASE, RES_LEN, ATT_BASE, OS_BASE, OS_LEN, XIT_BASE } from './image';
import { g, itemRecAt, itemRecOf, type ItemPage } from '../rules-mem';
import { charPtr, spellSpCost, spellGemGate, spellSpGate, xpAward, SPELL_COST_SLOT, SPELL_GEMS_SLOT } from '../rules';
import { pickTargetMelee, pickTargetRanged, monsterTurn, resolvePartyHit, damageMonster, monsterDies, treasure } from '../rules3';
import { monsterMelee } from '../rules';
import { applyHit, retreat, gameOverStart, gameOverEnd as rulesGameOverEnd, monsterVerbLeaf, VERB_LEAVES, type VerbLeaf } from '../rules16';
import { encounter, type PromptScript } from '../rules2';
import { castSpell, castCombat, castNonCombat, monsterSpellVerb, partyEffect, callForHelp, equipCommand, NC_SPELLS, CB_SPELLS, type CastIo } from '../rules4';
import { loadTable, rosterToggle, unlockDoor, bashDoor, shopPrice, buyItem, chargeCast, castNonCombat2, NC_SPELLS2 } from '../rules5';
import { monsterAdvance, monsterHitOne, monsterSpray, monsterCondAll, monsterCondOne, payPool, sellItem, hallLoop } from '../rules6';
import { areaType, terrainSet, faceMasks, viewCells, dispatch, stepForward, stepBack, passability, tick, commandEnd, loopHead, cleanup, restCommand, restTail, searchCommand,
  MlStop, type MlIo, type MlCalls } from '../rules10';
import { partyAble } from '../rules7';
import { startBattle, battleRound } from './round';
import { decodeAttrib, type AttribRecord } from '../attrib';
import { decodeMonsters } from '../monsters';
import { decodeItems } from '../items';
import { setFacing } from '../../walker-mm/maze3d';
import { cellEvents, loadRecord, resumeAfterBattle, BattleSuspend, ServiceBattle, type BattleTag, type EventIo } from '../rules7';
import { runService2, serviceAfterBattle, SERVICE2_OF_SELECTOR, type Service2Name, type SvcIo2 } from '../rules12';
import { runServicePort } from './service-run.ts';
import { runPort, runView, exeText, PORTED, type PortRun } from './explore-run';
import { typedNumber, typedRead, type TypedNumber } from '../numline';
import { gameOverLine, hazardLine, blockedLine, restLine, searchLine } from './lines';
import { withSounds } from '../sound-calls';
import { type GfxOp } from '../gfx-pages';
import { runService, spellLevelOf, SERVICE_ENTRY, type ServiceName, type SvcIo } from '../rules8';
import { unpackGlobe, GLOBE_LEN, noText, type MenuItem, type FeText } from '../rules9';
import { characterSheet, optionsScreen } from '../rules15';
import { commandMenu, nullBcTty, monsterList, partyLines, type Bc, type BcTty, type BcAllowed } from '../rules11';
import { playFront, menuPick, playPens, fixPlayPens, type FeScreen, type FeWait } from './front';
import { mapLoader, controlRoom, type CtlSecret, type CtlEnd, type GotoIo } from '../rules13';
import { codeHunk } from '../../mm-classic/mm2/exe';
import type { Engine, FileSet, Detection, CoverageRow } from '../../remake/engine';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export const REQUIRED: Record<string, number> = { 'mm2': 181524, 'map.dat': 30720, 'attrib.dat': 3840, 'monsters.dat': 6656, 'items.dat': 5120, 'spells.dat': 256, 'roster.dat': 8320 };
/** read when present, not part of detection (an older save's fingerprint stays valid): event.dat drives the event scripts */
export const OPTIONAL = ['event.dat', 'globe.32', 'str.dat'];
const ROSTER = -10814, CH = 130;
const CLASS_NAMES = ['Knight', 'Paladin', 'Archer', 'Cleric', 'Sorcerer', 'Robber', 'Ninja', 'Barbarian'];

export interface Mm2World {
  img: Uint8Array;
  map: Uint8Array;
  attribRaw: Uint8Array;
  attrib: AttribRecord[];
  monstersRaw: Uint8Array;
  itemsRaw: Uint8Array;
  spellsRaw: Uint8Array;
  rosterRaw: Uint8Array;
  monsterNames: string[];
  itemNames: string[];
  /** the user's event.dat (empty when absent: event cells are then only reported) */
  evf: Uint8Array;
  /** the user's globe.32 (the title menu's text pages and the viewer's prompts; empty when absent) */
  globe?: Uint8Array;
  /** the control room's two constant words, read from the user's executable at load (never stored, never shown) */
  secret?: CtlSecret;
  /** the user's str.dat (the text blocks CODE+0x9666 loads: the control room's lines); empty when absent */
  strdat?: Uint8Array;
  /** the user's executable (its routines run on the 68000 interpreter for the services' screens, game-rules 24) */
  exe?: Uint8Array;
  /** optional remake-only hooks of a world built from another title's content (docs/mm1-on-mm2/design.md 7.2); absent = MM2 exactly as harnessed */
  ext?: Mm2WorldExt;
  /** H6, optional remake-only item page (docs/mm1-on-mm2/design.md 8 "items past 256"): records 256 + k (items.dat layout, 20 bytes each, gold word little
   *  endian as on disk) selected by the (id, instance flags) pair `keys[k]` = id | flags << 8 wherever the game reads an item's record (rules-mem `ItemPage`,
   *  cpu.ts `ITEM_SITES`); absent = MM2 exactly as harnessed */
  xitems?: Mm2ItemPage;
}
export interface Mm2ItemPage { raw: Uint8Array; keys: readonly number[]; names?: string[] }
/** the record bytes of item (id, flags) in `world` (the page's record when the pair is paged, else items.dat's; disk layout) */
export function itemRecord(world: Mm2World, id: number, flags = 0): Uint8Array {
  const k = world.xitems ? world.xitems.keys.indexOf((id & 0xff) | ((flags & 0xff) << 8)) : -1;
  return k >= 0 && id ? world.xitems!.raw.subarray(k * 20, k * 20 + 20) : world.itemsRaw.subarray(id * 20, id * 20 + 20);
}
/** the name of item (id, flags) (the page's name when the pair is paged) */
export function itemName(world: Mm2World, id: number, flags = 0): string {
  const k = world.xitems && id ? world.xitems.keys.indexOf((id & 0xff) | ((flags & 0xff) << 8)) : -1;
  return k >= 0 ? world.xitems!.names?.[k] ?? world.itemNames[id] : world.itemNames[id];
}
/** the item page on the interpreter's memory: the records at XIT_BASE (gold word swapped as the overlay's loader swaps items.dat's, rules5 `loadTable`) */
function wireItemPage(m: FlatMem, p: Mm2ItemPage) {
  const x = Uint8Array.from(p.raw);
  for (let o = 0; o + 20 <= x.length; o += 20) { const t = x[o + 18]; x[o + 18] = x[o + 19]; x[o + 19] = t; }
  const at = new Map<number, number>(p.keys.map((key, k) => [key, XIT_BASE + 20 * k]));
  const page: ItemPage = { rec: (id, flags) => (id ? at.get(id | (flags << 8)) : undefined) };
  m.xit = x; m.xitem = page;
}

/**
 * Remake-only world hooks (docs/mm1-on-mm2/design.md 7.2, approved 2026-12-05). Every hook is optional and additive: without `ext` the engine runs as before.
 * - H4 `onScreen`: called after every run of the map loader CODE+0x1B2A (rules13 `mapLoader`) with the screen it loaded.
 * - `blocked` (the solid edge): asked before a step with the face the party would cross; true = the step is refused as well. It can only add a refusal: a
 *   step MM2's passability CODE+0x9424 (rules10, harness) refuses stays refused with MM2's own message, and the rules are not changed.
 */
export interface Mm2WorldExt {
  /** H4; `state` = the game's extension state (H2) when the world has one */
  onScreen?(screen: number, state?: Uint8Array): void;
  /** H1: an event script's `0D x` with x >= 0x80 (MM2's own scripts use sound ids 0, 1 and 9) runs extension entry x - 0x80 here instead of a sound */
  call?(id: number, ctx: Mm2ExtCtx): void;
  /** H2: the extension state of a new game (opaque bytes, saved and restored with the game, rolled back with the event snapshot) */
  initState?(): Uint8Array;
  /** `dir` = the direction of motion (0 N, 1 E, 2 S, 3 W), the face of square (x, y) on `screen` the step crosses; `back` = a step back */
  blocked?(q: { screen: number; x: number; y: number; dir: number; back: boolean }): boolean;
  /** H7 (R5e, docs/mm1-on-mm2/design.md 8 R5e note): after a Hall of Training's `train` (CODE+0x20232, rules.ts, harness) raised a member a level, `gain`
   *  = the HP it added (the same delta on +0x5E, +0x60, +0x74); returns the HP to keep, and the engine moves the three fields by the difference.
   *  Absent = MM2's gain unchanged */
  trainHp?(gain: number, state?: Uint8Array): number;
  /** H8 (R5f, docs/mm1-on-mm2/design.md 8 R5f note): while MM2's generator (rules2 `encounter` -> CODE+0x1213E, harness) fills a random encounter, the
   *  map's monster limit A4-22032 (`limit`, read only by the budget CODE+0x12072) is lowered to the value returned (never raised, at least 1) and restored
   *  after; `level` = the highest member's working level +0x71 (the byte the party power CODE+0x11E58 halves). Absent = MM2's limit unchanged */
  encounterLimit?(limit: number, level: number, state?: Uint8Array): number;
  /** H9 (R8, docs/mm1-on-mm2/design.md 8 R8 note): after every replay of a front-end screen (front.ts `playFront` on `mem`, from the screen's start
   *  `snap`) and before its host calls are acted on (the roster save among them), so a change made here is part of the replay's result, of the roster save
   *  and of the next screen's start. Absent = MM2's front end unchanged */
  afterFront?(mem: FlatMem, snap: FlatMem): void;
}

/** H8: run `fn` (a generator run on `m` or a clone taken inside it) with the world's encounter limit in place of the map's, then put the map's back */
function withEncounterLimit<T>(st: Mm2State, m: FlatMem, fn: () => T): T {
  const ext = st.world.ext;
  if (!ext?.encounterLimit) return fn();
  const lim = m.r8(A(-22032));
  let top = 0;
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) top = Math.max(top, m.r8(charPtr(m, i) + 0x71));
  m.w8(A(-22032), Math.max(1, Math.min(lim, ext.encounterLimit(lim, top, st.ext ?? undefined) | 0)));
  try { return fn(); } finally { m.w8(A(-22032), lim); }
}

/** H7: the party's level byte (+0x20) and HP base (+0x60) per member, before a training key */
type TrainSeen = [number, number][];
function trainSeen(m: FlatMem): TrainSeen {
  const out: TrainSeen = [];
  for (let k = 0; k < s16(m.r16(A(PSIZE))); k++) { const ch = charPtr(m, k); out.push([m.r8(ch + 0x20), m.r16(ch + 0x60)]); }
  return out;
}
/** H7: a member whose level byte moved since `seen` was trained: hand its HP gain to the world's hook and apply the difference to +0x5E / +0x60 / +0x74 */
function trainAdjust(st: Mm2State, seen: TrainSeen): void {
  const hook = st.world.ext?.trainHp, m = st.mem;
  if (!hook) return;
  seen.forEach(([lv, hp], k) => {
    const ch = charPtr(m, k);
    if (m.r8(ch + 0x20) === lv) return;
    const gain = (m.r16(ch + 0x60) - hp) & 0xffff, d = hook.call(st.world.ext, gain, st.ext ?? undefined) - gain;
    if (d) for (const f of [0x5e, 0x60, 0x74]) m.w16(ch + f, (m.r16(ch + f) + d) & 0xffff);
  });
}

/** what an extension call (H1) may use: the interpreter's memory, the extension state, the screen, a key (throws the engine's wait: the script is replayed
 * from its snapshot with the answers so far, the state rolled back with it), the interpreter's map transition, a log line */
export interface Mm2ExtCtx {
  mem: FlatMem; state: Uint8Array; screen: number;
  key(which: number): number;
  goto(screen: number, x: number, y: number): void;
  log(what: string, d: Record<string, number>): void;
}

export type Order =
  | { kind: 'attack'; target?: number }
  | { kind: 'shoot'; target?: number }
  | { kind: 'cast'; spell: number; target?: number }
  | { kind: 'run' }
  | { kind: 'wait' };

export type Mm2Cmd =
  | { kind: 'move'; dir: 'forward' | 'back' }
  | { kind: 'turn'; by: 1 | -1 }
  | { kind: 'rest' }
  | { kind: 'unlock'; char?: number }
  | { kind: 'bash' }
  | { kind: 'equip'; char: number; slot: number }
  | { kind: 'cast'; char: number; spell: number; target?: number }
  | { kind: 'encounter' }
  | { kind: 'prompt'; choice: 'attack' | 'hide' | 'run' | 'bribe'; bribe?: { what: 'food' | 'gold' | 'gems'; amount: number } }
  /** one key to the encounter prompt CODE+0x12C6E as the game reads it (A / B / H / R; the bribe's 1-3 and Esc; the amount's digits, Backspace, Enter, Esc; game-rules 28) */
  | { kind: 'promptKey'; key: number }
  | { kind: 'round'; orders?: (Order | null)[] }
  /** a key for the party command menu CODE+0x119C2 (battle; game-rules 21): the member's order (A B C D E F P Q R S U V, Ctrl-A = 0x01), then its prompts (a target letter, a spell level and number, an item, a place, Esc) */
  | { kind: 'battleKey'; key: number | string }
  /** legacy saves only: items a version-1 game rolled into its own loot list (the game leaves them in the found buffer, taken by Search) */
  | { kind: 'takeLoot'; char: number }
  /** S: search the square (the found gold, gems and items: the chest screen, game-rules 20.5) */
  | { kind: 'search' }
  /** a key for the chest screen waiting (1 open, 2 disarm, 3 detect, 4 leave; a member digit or Esc at the picker; any key after the hand-over) */
  | { kind: 'chestKey'; key: number }
  | { kind: 'shopBuy'; char: number; item: number; plus?: number }
  | { kind: 'shopSell'; char: number; slot: number }
  | { kind: 'train'; char: number }
  | { kind: 'warp'; screen: number; x?: number; y?: number; facing?: number }
  /** an answer to the event script waiting for a key (Y / N, Space 0x20, a member digit, ESC 0x1B) or a typed line */
  | { kind: 'answer'; key: number }
  | { kind: 'answerLine'; text: string }
  /** debug: run the events of the party's cell now (as after a step) */
  | { kind: 'trigger' }
  /** a key for the open town service (a character such as 'A', 'Y', '1', or a key code; Esc = 0x1B) */
  | { kind: 'svcKey'; key: number | string }
  /** debug: open a town service directly, without its event cell (the game reaches them only through opcode 0x0E) */
  | { kind: 'visit'; service: ServiceName | Service2Name; arg?: number }
  /** the title's menu (front end): one of the six items of the menu strip */
  | { kind: 'menu'; item: MenuItem }
  /** a key for the front-end screen waiting (roster screen, creation, viewer, a text page) */
  | { kind: 'feKey'; key: number | string }
  /** the control room (game-rules 22): a key, or `polls` polls of the input port with no key (the timed prompt's clock runs 75 units a poll) */
  | { kind: 'ctlKey'; key: number | string }
  | { kind: 'ctlWait'; polls?: number }
  /** debug: open the control room directly, as after a won fight of service 253 (the game reaches it only through event opcode 0x0E selector 253) */
  | { kind: 'controlRoom' }
  /** an explore command the main loop's dispatch hands to a routine of the game (game-rules 24.3): C controls, D dismiss, E exchange, M, Q quick reference, a member digit (the
   * character sheet); run on the 68000 interpreter */
  | { kind: 'command'; key: number | string }
  /** a key for the explore command waiting ('command' mode) */
  | { kind: 'cmdKey'; key: number | string };

export type Mm2Event = { tick: number; what: string; [k: string]: unknown };
export type Mode = 'explore' | 'prompt' | 'battle' | 'over' | 'event' | 'service' | 'front' | 'chest' | 'control' | 'command';

export interface Prompt { surprise: number; monsters: { id: number; name: string }[]; count: number;
  /** the keys the prompt CODE+0x12C6E took so far (game-rules 28; none in a save from before: the prompt starts again) */
  keys?: number[];
  /** what the prompt waits for: the A / B / H / R menu, the bribe's 1 food / 2 gold / 3 gems (Esc back), or the typed amount (the digits held, its maxlen) */
  ask?: 'menu' | 'bribe' | 'amount';
  amount?: { text: string; max: number } | null }

export interface Mm2State {
  world: Mm2World;
  seed: number;
  tick: number;
  mem: FlatMem;
  /** the 60 screens, 512 bytes each (page 0 visual, page 1 collision); doors opened in play are written back here */
  maps: Uint8Array;
  facing: number;
  mode: Mode;
  prompt: Prompt | null;
  round: number;
  /** version-1 saves only: treasure the old engine rolled out of the found buffer (now it stays there until Search) */
  loot: { id: number; uses: number; flags: number }[];
  /** the chest screen waiting for a key ('chest' mode): the memory before the search, the keys so far, what it shows */
  chest?: ChestWait | null;
  /** what the main loop does once the fight it started is over (the rest's tail and the loop head after an ambush; the events after a wandering fight) */
  cont?: { step: 'rest' | 'tail'; key: number } | null;
  /** the screen whose pages are loaded (the position bytes are the truth; a rule that moves the party is followed by `followScreen`) */
  screen: number;
  /** where the party stepped from on its last step (the `retreat` destination [hyp]) */
  from: { screen: number; x: number; y: number } | null;
  /** an event script waiting for input: the memory before the cell's events ran, the answers given so far, what it needs, how many display items were emitted */
  ev: EvWait | null;
  /** an event script stopped at its battle (`rules7 BattleSuspend`): resumed when the fight ends */
  evBattle: BattleTag | null;
  /** the last lines of event text (the message area) */
  evText: string[];
  /** the town service waiting for a key ('service' mode): which one, the screen it shows, the message waiting for a key */
  svc: SvcWait | null;
  /** the message stream (last 16 described events) */
  msgLog: { tick: number; text: string }[];
  /** the front-end screen open ('front' mode): the title, a text page, the viewer, creation, the roster screen (game-rules 19) */
  fe?: FeWait | null;
  /** battle: a round under way, waiting in the party command menu CODE+0x119C2 for a key (game-rules 21): the memory at the round's start and the keys so far */
  bk?: BattleWait | null;
  /** battle: who the menu asks next and what it allows (from the round replayed to its first key wait; null = the round needs no key) */
  bwait?: BattleAsk | null;
  /** the control room CODE+0x14EA4 waiting for a key ('control' mode, game-rules 22): the memory before it, the keys and idle polls so far, the interpreter's tag to resume */
  ctl?: CtlWait | null;
  /** the screen palette's source (game-rules 26.4, code): every image load (CODE+0x23322) reads the file's 32 colours into A4-1264, and the map loader's end
   * (CODE+0x1CC8) and an encounter's picture load (CODE+0x23ACA) put A4-1264 on the screen (LoadRGB4 CODE+0x23ED2). `file`: the `.32` the loader loaded last;
   * `anm`: the `NN.anm` an encounter loaded since (colours 0-17 from it, 18-31 kept from the screen); null = nothing recorded (an old save) */
  scrPal?: { file: string | null; anm: number | null } | null;
  /** the water hazard's message waiting for a key (game-rules 20.2): the memory before the loop head and the command key it ran after */
  hz?: { snap: FlatMem; k: number } | null;
  /** an explore command's routine waiting for a key ('command' mode, game-rules 24.3): replayed on the 68000 interpreter from the memory after the dispatch with the keys so far */
  xc?: CmdWait | null;
  /** the main loop's message on the message line (a blocked step CODE+0x5918, the water hazard CODE+0x54F2, search, rest): the routine's drawing (port `lines.ts`, R7 / R8), shown while A4-31205
   * (the status line's redraw flag those routines set) is set (game-rules 24.4) */
  line?: GfxOp[] | null;
  /** the 48 roster records as the last roster save wrote them (memory form; null = the user's roster.dat as loaded): what the game-over routine reads back */
  disk?: Uint8Array | null;
  /** H2 (remake-only, docs/mm1-on-mm2/design.md 7.2): the world's extension state, when the world has one (`Mm2WorldExt.initState`) */
  ext?: Uint8Array | null;
}
export interface CmdWait { name: string; entry: number; args: number[]; key: number; snap: FlatMem; keys: number[]; shown: number; gfx: GfxOp[] | null;
  /** the routine's clip blits (M's auto-map tiles, game-rules 25.5) */
  blits?: ViewBlit[] }
/** the routine's working memory at its key wait, with where it waits (not saved: a restored wait rebuilds it by a view-only replay, `cmdWaitOf`); the remaster's
 * sheet reads the party from it (`view().command.party`), the typed-number reader's line from `line` (`view().command.amount`, game-rules 27) */
interface CmdAt { n: number; work: FlatMem; at?: number; line?: { keys: number[]; max: number };
  /** where the routine waits: a ported routine's named wait (`ctx`), or on the interpreter the calls above the key reader's (`up`, innermost first) */
  ctx?: string; up?: number[] }
/** the key wait of the routine waiting in 'command' mode (view only; null when none): the remaster's sheet reads it (`sheet-wait.ts`) */
export function commandWait(st: Mm2State): { at?: number; up?: number[]; ctx?: string } | null {
  const c = st.mode === 'command' ? st.xc : null;
  if (!c) return null;
  const w = cmdWaitOf(st, c);
  return w ? { at: w.at, up: w.up, ctx: w.ctx } : null;
}
const cmdWork = new WeakMap<CmdWait, CmdAt>();
/** the game-over window as the routine draws it, per memory (the 'over' mode changes nothing until Enter) */
const overPics = new WeakMap<FlatMem, GfxOp[] | null>();
/** CODE+0x14106 up to its key wait, the picture half (port `lines.ts` `gameOverLine`, R6; the state half is `partyLost`, game-rules 29.3) */
function gameOverPicture(st: Mm2State): GfxOp[] | null {
  if (!st.world.exe) return null;
  if (overPics.has(st.mem)) return overPics.get(st.mem)!;
  const ops = gameOverLine(st.mem, st.world.exe);
  overPics.set(st.mem, ops);
  return ops;
}
/** the routines the main loop's dispatch CODE+0x1482 calls for C, D, E, M and Q / a member digit (rules10 `dispatch`'s host calls; harness rules17 exp*) */
const EXPLORE_CMD: Record<string, number> = { controls: 0x13cce, dismiss: 0x141f4, exchange: 0x20f58, mkey: 0x0223a, view: 0x0907a };
export interface CtlWait { snap: FlatMem; keys: number[]; shown: number; tag: BattleTag; phase: string }
export interface BattleWait { snap: FlatMem; keys: number[]; shown: number }
export interface BattleAsk { member: number; ctx: string; allowed: BcAllowed }
export interface EvWait { snap: FlatMem; answers: (number | number[])[]; need: 'key' | 'line'; which: number; shown: number; visit?: ServiceName | Service2Name; visitArg?: number;
  /** H2: the extension state when the event started (restored before each replay) */
  extSnap?: Uint8Array }
export interface ChestWait { snap: FlatMem; keys: number[]; shown: number; screen: string; data: Record<string, unknown>; head: number | null }
export interface SvcWait { name: ServiceName | Service2Name; screen: string; data: Record<string, unknown>; msg: number | null; lastKey: number; visit: boolean;
  /** the service's own screen (game-rules 24): the routine run on the 68000 interpreter from its entry with the same answers, its drawing as an operation list the view
   * replays over the explore screen; `gfxOk` = the interpreter stopped at the same wait as the ported routine (keys consumed and the kind of wait) */
  gfx?: GfxOp[] | null; gfxOk?: boolean;
  /** the named wait of the service's port (services.ts) the picture stopped at */
  wait?: string }

const A = g;
const SCREEN = -31218, PX = -31217, PY = -31216, OUTDOOR = -31202, MODE = -31154, MCOUNT = -30654, SLOTTYPE = -4574, HP = -1338, STATUS = -1305;
const PSIZE = -31066, PSLOTS = -31082;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;

/** seed -> the game's 32-bit LCG state `A4-24802` (the original seeds it with `srand(clock)`, a 16-bit value: a seed below 65536 is exactly `srand(seed)`; any larger one is a state the game could not reach) */
export function seedToRng(seed: number): number { return seed >>> 0; }

const b64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string): Uint8Array => { const t = atob(s); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; };

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
function loadMem(world: Mm2World, res?: Uint8Array): FlatMem {
  const m = FlatMem.fresh(world.img, world.evf);
  wireResident(m, world, res);
  // the overlay's table loaders (rules5 `loadTable`, harness 14.1): items (byte-swapping the gold word), spells, monsters into their allocation
  loadTable(m, 'items', Array.from(world.itemsRaw));
  loadTable(m, 'spells', Array.from(world.spellsRaw));
  loadTable(m, 'monsters', Array.from(world.monstersRaw), MON_BASE);
  if (world.xitems) wireItemPage(m, world.xitems);   // H6 (optional, remake-only)
  if (world.evf.length) m.w32(A(-4360), EVF_BASE);   // the event file is resident (CODE+0x92F2 copies records from it)
  if (world.globe?.length) {   // the start-up's globe.32 load and unpack (OVL+0x7C2..0x9A2, harness `feglobe`): the strings stay at GLOBE_BASE
    m.glb = new Uint8Array(GLOBE_LEN); m.glb.set(world.globe.subarray(0, GLOBE_LEN));
    m.w32(A(-31290), GLOBE_BASE); unpackGlobe(m);
  }
  return m;
}

let OS_STUB = new Uint8Array(0);
/** the resident map and attrib.dat the map loader reads (A4-4364, A4-31222; game-rules 22.2) */
function wireResident(m: FlatMem, world: Mm2World, res?: Uint8Array) {
  m.att = world.attribRaw; m.w32(A(-31222), ATT_BASE);
  if (!OS_STUB.length) { OS_STUB = new Uint8Array(OS_LEN); const v = new DataView(OS_STUB.buffer); v.setUint32(48, OS_BASE + 0x100); v.setUint32(0x104, OS_BASE + 0x200); }
  m.os = OS_STUB; m.w32(A(-1268), OS_BASE);
  if (res) { m.res = res; m.w32(A(-4364), RES_BASE); }
}
/** the live map buffer: the 60 screens (doors opened stay open) padded to the page cache's reach (a neighbour byte 0xFF reads page 0xFE00) */
function mapBuffer(maps: Uint8Array): Uint8Array { const b = new Uint8Array(RES_LEN); b.set(maps.subarray(0, Math.min(maps.length, RES_LEN))); return b; }

/** the roster file into the 48 resident records: word and long fields are little endian on disk and byte-swapped on load (roster.ts, asm 0x3290) */
function loadRoster(m: FlatMem, raw: Uint8Array) {
  const base = A(ROSTER);
  for (let k = 0; k < 48; k++) {
    const o = k * CH;
    for (let i = 0; i < CH; i++) m.w8(base + o + i, raw[o + i]);
    for (const f of [0x58, 0x5a, 0x5c, 0x5e, 0x60, 0x74, 0x76]) m.w16(base + o + f, raw[o + f] | (raw[o + f + 1] << 8));
    for (const f of [0x62, 0x66]) m.w32(base + o + f, (raw[o + f] | (raw[o + f + 1] << 8) | (raw[o + f + 2] << 16) | (raw[o + f + 3] << 24)) >>> 0);
  }
}

/** the 48 resident roster records (memory form) */
function rosterBytes(m: FlatMem): Uint8Array { const b = new Uint8Array(48 * CH), base = A(ROSTER); for (let i = 0; i < b.length; i++) b[i] = m.r8(base + i); return b; }
/** CODE+0x3290 (code): the roster read back from disk; the remake's disk is the copy its last roster save kept (`Mm2State.disk`), else the user's roster.dat */
function readBackRoster(st: Mm2State) {
  if (!st.disk) { loadRoster(st.mem, st.world.rosterRaw); return; }
  const base = A(ROSTER); for (let i = 0; i < st.disk.length; i++) st.mem.w8(base + i, st.disk[i]);
}
/** the events that are the game writing roster.dat (the inn, the front end, the win) */
const ROSTER_SAVES = new Set(['roster-saved', 'service-save', 'front-save']);

/**
 * The party cannot act: the loop head's party-dead call CODE+0x5376 -> the game-over routine CODE+0x14106 (harness `gameover`, game-rules 29.3; rules16
 * `gameOverStart` / `gameOverEnd`): the death counter A4-31090 + 1, a window with the ten lines of A4-28000 (the view draws the routine's own picture,
 * `gameOverGfx`), sound 7, then a wait for Enter (the engine's 'over' mode; the game reads and drops any other key; `answer` 0x0D ends it in `gameOverEnd`)
 */
function partyLost(st: Mm2State, emit: Emit) {
  if (st.mode === 'over') return;
  emit('party-wiped', {});
  withSounds(id => emit('sound', { id }), () => gameOverStart(st.mem));
  st.mode = 'over';
}
/**
 * `retreat` CODE+0x11646 (harness `retreat`, game-rules 29.1; the fuzz audit's `mm2-fuzz-fled-party`): the party on the attrib entry square A4-22028, the found buffer
 * cleared, A4-31086 + 1, A4-20302 = 1, and unless A4-1315 every member with a condition of 0x10 or more dead (0x81). The prompt's Run and a fight a member ran from
 * (A4-24140, the round driver's end, 10.3) both end here. Always the port `rules16` `retreat` (equal to the routine on every vector, `__tests__/rules20.test.ts`; the
 * interpreter is a test oracle only: docs/remake-runtime-interpreter-inventory.md R3, retired 2026-12-08).
 */
function retreatParty(st: Mm2State) {
  retreat(st.mem);
  syncCell(st);
}
/** CODE+0x14106's end after Enter (harness `gameover`): the home town A4-31148 into the screen byte, the roster read back CODE+0x3290, the inn's hand-over CODE+0x1A1F8 */
function gameOverEnd(st: Mm2State, emit: Emit) {
  rulesGameOverEnd(st.mem);
  readBackRoster(st);
  st.bk = null; st.bwait = null; st.prompt = null; st.cont = null; st.chest = null; st.hz = null; st.ev = null; st.evBattle = null; st.svc = null;
  emit('roster-read', {});
  st.mode = 'explore'; openFront(st, 'inn', emit);
}

const alive = (m: FlatMem, slot: number) => m.r8(charPtr(m, slot) + 38) < 0x80;

/** write the live pages (A4-21946 / A4-21690) back into `maps` (a door the rules opened persists for this game) */
function flushPages(st: Mm2State) {
  const m = st.mem, sc = m.r8(A(SCREEN)), o = sc * 512;
  for (let i = 0; i < 256; i++) { st.maps[o + i] = m.r8(A(-21946) + i); st.maps[o + 256 + i] = m.r8(A(-21690) + i); }
}
/** make `screen` the current one: the game's map loader CODE+0x1B2A (rules13 `mapLoader`, harness `mlgoto`, game-rules 22.2) on the live memory: area type,
 * overland flag, the area's images (handles only: the view draws from the user's files), the attrib record, the graphics set, the event record, the page cache from
 * the live map, the position (x = 0xFF: the attrib entry square), the view cells and dark view; the facing is the engine's (the loader keeps it) */
function enterScreen(st: Mm2State, screen: number, x: number, y: number, facing: number) {
  const m = st.mem;
  // a screen change redraws the whole screen (the map loader's caller, play audit 2026-12-04): the text window's old lines go; text printed after the change stays
  if (screen !== st.screen) st.evText = [];
  st.facing = facing & 3;
  m.w8(A(FACE), LETTERS[st.facing]); faceMasks(m);
  mapLoader(m, gotoIo(st), screen, x, y);
  st.screen = m.r8(A(SCREEN));
  syncCell(st);
  st.world.ext?.onScreen?.(st.screen, st.ext ?? undefined);   // hook H4 (optional, remake-only)
}
/** the map loader's host calls: a file load answers a handle that names the file (its CODE offset), the event record is rules7 `loadRecord` (harness); the screen
 * drawing is the view's */
function gotoIo(st: Mm2State): GotoIo { return gotoIoOn(st, st.mem); }
function gotoIoOn(st: Mm2State, m: FlatMem): GotoIo {
  return { call: (name, args) => {
    if (name === 'load') {
      // CODE+0x23322 reads the file's palette into A4-1264 (0x2340A); the loader's end loads it into the screen (0x1CC8): the last file wins (game-rules 26.4)
      const h = 0x3c0000 + args[0], file = handleName(st, h);
      if (file) st.scrPal = { file, anm: null };
      return h;
    }
    if (name === 'evrec' && st.world.evf.length) loadRecord(m);
    return 0;
  } };
}
const FACE = -31153, LETTERS = [0x4e, 0x45, 0x53, 0x57];   // st.facing 0..3 = N E S W (N is +y)
/** version-1 saves: what the map loader sets besides the pages and the attrib record (the old engine's stand-in, kept for loading those saves) */
function screenBytes(st: Mm2State) {
  const m = st.mem, sc = st.screen, t = areaType(m, sc);
  m.w8(A(-31203), t); m.w8(A(OUTDOOR), t === 3 || t === 4 || t === 6 ? 1 : 0);
  m.w8(A(-30304), terrainSet(m, sc));
  for (const [nb, dst] of [[-22037, -21434], [-22035, -21178], [-22036, -20922], [-22034, -20666]]) {
    const n = m.r8(A(nb));
    for (let i = 0; i < 256; i++) m.w8(A(dst) + i, n < 60 ? st.maps[n * 512 + i] : 0);
  }
  m.w8(A(-31206), sc);
}
/** the facing letter A4-31153, its masks (CODE+0x5636) and the view cells with the party's collision byte (CODE+0x19D6), all harness-ported (rules10) */
function syncCell(st: Mm2State) {
  const m = st.mem;
  m.w8(A(FACE), LETTERS[st.facing & 3]);
  faceMasks(m); viewCells(m);
}
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export function newGameState(world: Mm2World, seed: number, o: Mm2NewGame = {}): Mm2State {
  const res = mapBuffer(world.map);
  const mem = loadMem(world, res);
  const st: Mm2State = { world, seed, tick: 0, mem, maps: res.subarray(0, world.map.length), facing: 0, mode: 'explore', prompt: null, round: 0, loot: [], chest: null, cont: null, screen: 0, from: null, ev: null, evBattle: null, evText: [], svc: null, msgLog: [] };
  const m = mem;
  if (world.ext?.initState) st.ext = world.ext.initState();   // hook H2 (optional, remake-only)
  m.w32(A(-24802), seedToRng(seed));
  loadRoster(m, world.rosterRaw);
  for (let k = 0; k < 8; k++) m.w16(A(PSLOTS) + 2 * k, 0xffff);
  m.w16(A(PSIZE), 0);
  m.w8(A(-31150), o.difficulty ?? 2);   // A4-31150: the encounter difficulty the options screen steps 0..3 (harness, game-rules 23.4); the start value 2 (unchanged power) is hyp
  const party = o.party ?? (o.front ? [] : [0, 1, 2, 3, 4, 5]);
  party.forEach((idx, n) => { m.w8(A(-24162), n); m.w8(A(-24161), 0); rosterToggle(m, idx); });
  const at = world.attrib[o.screen ?? 0];
  const ent = at.entryCoord;
  m.w8(A(SCREEN), 0xff); m.w8(A(-31206), 0xff);   // hyp: nothing loaded yet (the start-up's own first load is not traced), so the first map load reads everything
  enterScreen(st, o.screen ?? 0, o.x ?? (ent & 15), o.y ?? (ent >> 4), o.facing ?? 0);
  // each character wields the first thing in the pack (the starters carry their weapon there): the real equip command (harness 13.6)
  if (o.equipAll !== false && !o.front) for (let s = 0; s < s16(m.r16(A(PSIZE))); s++) equipCommand(m, charPtr(m, s), { keys: [], picks: [0x41], kills: [] });
  if (o.front) openFront(st, 'title', () => {});
  else playPens(m);   // the pen bytes the front end leaves for play (OVL+0xF02): without them the pop-ups draw in the DATA hunk's front-end pens, black in play
  return st;
}
/** `front`: start at the title (the front end: menu, roster viewer, creation, then the roster screen picks the party and the town); otherwise the party `party` (default the
 * roster's first six) starts on `screen` */
export interface Mm2NewGame { party?: number[]; screen?: number; x?: number; y?: number; facing?: number; difficulty?: number; equipAll?: boolean; front?: boolean }

// ---- the front end (game-rules 19, front.ts) ------------------------------------------------------------------------------------------------------------------------------------
function openFront(st: Mm2State, screen: FeScreen, emit: Emit) {
  st.mode = 'front';
  st.fe = { screen, snap: st.mem.clone(), keys: [], shown: 0 };
  emit('front-open', { screen });
  if (screen !== 'title') runFront(st, emit);
}
function runFront(st: Mm2State, emit: Emit) {
  const w = st.fe!;
  st.mem.setFrom(w.snap);
  const r = playFront(w, st.mem);
  st.world.ext?.afterFront?.(st.mem, w.snap);   // H9 (optional, remake-only)
  for (const [name, args] of r.calls.slice(w.shown)) emit(`front-${name}`, { screen: w.screen, args });   // host calls so far (the replay repeats the earlier ones)
  w.shown = Math.max(w.shown, r.calls.length);
  if (r.kind === 'need') { emit('front-input', { screen: w.screen }); return; }
  const m = st.mem;
  if (r.kind === 'quit') { openFront(st, 'title', emit); return; }   // the game quits to the Workbench (CODE+0x5360); the remake goes back to its title
  if (w.screen === 'roster' || w.screen === 'inn') {
    // into play: the town the roster screen chose (A4-31148) at the position and facing the town tables gave (CODE+0x826's exit), or the inn's map load
    const go = r.calls.find(c => c[0] === 'goto')?.[1];
    const town = go ? go[0] : m.r8(A(-31148)), x = go ? go[1] : m.r8(A(PX)), y = go ? go[2] : m.r8(A(PY));
    const facing = Math.max(0, 'NESW'.indexOf(String.fromCharCode(m.r8(A(-31153)))));
    st.fe = null; st.mode = 'explore';
    m.w8(A(SCREEN), st.screen); flushPages(st);
    enterScreen(st, town, x, y, facing);
    emit('front-play', { screen: town, x, y, party: partyN(m) });
    return;
  }
  openFront(st, 'title', emit);
}
function frontCmd(st: Mm2State, cmd: Mm2Cmd, emit: Emit) {
  const w = st.fe!;
  if (cmd.kind === 'menu') {
    if (w.screen !== 'title') { emit('refused', { cmd: 'menu', why: w.screen }); return; }
    const to = menuPick(st.mem, cmd.item);
    emit('front-menu', { item: cmd.item });
    openFront(st, to === 'town' ? 'roster' : to, emit);
  } else if (cmd.kind === 'feKey') {
    if (w.screen === 'title') { emit('refused', { cmd: 'feKey', why: 'title' }); return; }
    const k = typeof cmd.key === 'string' ? cmd.key.charCodeAt(0) & 0xff : cmd.key & 0xffff;
    w.keys.push(k);
    runFront(st, emit);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
type Emit = (what: string, d?: Record<string, unknown>) => void;
const partyN = (m: FlatMem) => s16(m.r16(A(PSIZE)));

interface Mon { slot: number; id: number; hp: number; status: number }
function monsters(m: FlatMem): Mon[] {
  const n = Math.min(m.r8(A(MCOUNT)), 10), out: Mon[] = [];
  for (let i = 0; i < n; i++) out.push({ slot: i, id: m.r8(A(SLOTTYPE) + i), hp: m.r16(A(HP) + 2 * i), status: m.r8(A(STATUS) + i) });
  return out;
}

/** the `damage_monster` outcome as the spell engine's scripted "kills" list: every consumer calls `shift()` once per hit, and the answer comes from the real rule (harness 11.4) */
const killOracle = (m: FlatMem): number[] => ({ shift: () => { damageMonster(m); return m.r16(A(-3852)) === 0xffff ? 1 : 0; } }) as unknown as number[];


// ---- party actions: the party command menu CODE+0x119C2 (rules11, harness, game-rules 21) ---------------------------------------------------------------------------------------
class NeedBattleKey extends Error { ctx: string; constructor(ctx: string) { super('battle key'); this.ctx = ctx; } }
/** the keys an order of the old `round` command gives the menu (the remake's shortcut): attack = A (target A) or F and the letter, shoot = S and the letter,
 * cast = C, the level and the number of the spell in the caster's book, run = R, wait = B; an order the member may not give falls back to the other weapon,
 * then to B. After the order's keys the menu gets Esc / B alternately (Esc leaves a sub-prompt, B blocks), so a turn always ends. */
function orderKeys(m: FlatMem, idx: number, o: Order | null): number[] {
  const melee = m.r8(A(-24118)) !== 0, shoot = m.r8(A(-24117)) !== 0, cast = m.r8(A(-24116)) !== 0;
  const ord: Order = o ?? { kind: 'attack', target: 0 };
  const letter = (t: number | undefined) => 0x41 + Math.max(0, t ?? 0);
  const hit = (ranged: boolean, t: number | undefined): number[] => {
    if (!ranged && melee) return (t ?? 0) === 0 ? [0x41] : [0x46, letter(t)];
    if (ranged && shoot) return [0x53, letter(t)];
    if (melee) return [0x41];
    if (shoot) return [0x53, letter(t)];
    return [0x42];
  };
  switch (ord.kind) {
    case 'wait': return [0x42];
    case 'run': return [0x52];
    case 'attack': return hit(false, ord.target);
    case 'shoot': return hit(true, ord.target);
    case 'cast': {
      if (!cast) return [0x42];
      const ch = charPtr(m, idx), n = ord.spell % 48;
      for (let lv = 0; lv < Math.min(m.r8(ch + 114), 9); lv++) {
        const base = m.r8(A(-29662) + lv), cnt = m.r8(A(-29653) + lv);
        if (n >= base && n < base + cnt) return [0x43, 0x31 + lv, 0x31 + n - base];
      }
      return [0x42];
    }
  }
}

interface RoundRun { m: FlatMem; done: boolean; over: boolean; ask: BattleAsk | null; used: number }

/**
 * How the `round` shortcut feeds orders (m1m2-order-target, fixed 2026-12-06). Orders are given per party place at the round's start; the menu asks by
 * place as the round goes, and a monster verb (rules16 `v141B`, harness 29.4) or a runner's compaction (rules2 `characterFlee`) can move characters between
 * places mid-round. So an order goes to the character (roster index in the party table A4-31082) that held its place when the order was given (the party as
 * the player sees it at the `round` command: the round replayed up to its key wait), and a member
 * target digit names that character too (only at a member pick, `memberPickProbe`; a character no longer in the party is answered Esc). A target letter past
 * the group prompt's range (rules4 `pickGroup` CODE+0xD43C: A..min(A4-30654, 10); the list closes up toward A as monsters die, so a letter fixed at the
 * round's start can fall off its end) is answered with the prompt's last letter. Any prompt of a spell is answered at most ORDER_ASKS times from the order;
 * after that the answer is Esc, which the game's own prompts take as a cancel (A4-31064 stays 0: rules11 `castPicked` charges nothing and the menu asks the
 * member again, where the shortcut's Esc / B ends the turn). The player's own keys (`battleKey`, and keys given before a `round`) are never touched: all of
 * this applies only to the answers the shortcut makes up.
 */
const ORDER_ASKS = 4;
/** test only: `legacy` feeds orders as before the fix (by place, the target re-sent forever) with a bounded loop that throws `OrderLoop` instead of hanging;
 * `fired` counts the times the fixed feed answered differently from the old one (a remap, a retarget or an Esc) */
export const orderFeedTest = { legacy: false, cap: 10000, fired: 0 };
export class OrderLoop extends Error { constructor() { super('order target re-sent past the cap (the pre-fix hang)'); } }
const partyIds = (m: FlatMem): number[] => Array.from({ length: Math.max(0, partyN(m)) }, (_, i) => m.r16(A(-31082) + 2 * i));
/**
 * Does the spell about to run ask for a party member (rules4 `pickMember` CODE+0xD2EA / `pickMemberNc` CODE+0xCC18)? Run on a copy with the party size word
 * A4-31066 set to 7 and every prompt answered Esc: a member pick shows itself as a pick of 1..7, a range no other prompt of a spell has (rules4 / rules5:
 * 1-2, 1-4, 1-5, 1-9, 13, A-f). Sounds and kills of the copy go nowhere.
 */
function memberPickProbe(m: FlatMem, name: string, sp: number): boolean {
  const c = m.clone();
  c.w16(A(-31066), 7); c.w8(A(-16140), 1);
  const esc = { get length() { return 1; }, shift: () => 0x1b } as unknown as number[];
  const io: CastIo & { ikeys: number[] } = { keys: esc, picks: esc, kills: killOracle(c), ikeys: [] };
  let calls: [string, number[]][] = [];
  try {
    withSounds(() => {}, () => {
      if (name === 'castCB' && CB_SPELLS.includes(sp)) calls = castCombat(c, sp, io) as [string, number[]][];
      else if (name === 'castNC' && NC_SPELLS.includes(sp)) calls = castNonCombat(c, sp, io) as [string, number[]][];
      else if (name === 'castNC' && NC_SPELLS2.includes(sp)) calls = castNonCombat2(c, sp, io) as [string, number[]][];
    });
  } catch { return false; }
  return calls.some(([n, a]) => n === 'pick' && a[0] === 0x31 && a[1] === 0x37);
}
/**
 * One battle round from `snap` (round.ts `battleRound`: the round's bookkeeping, then actors in initiative order), the party's turns through the game's own
 * command menu (rules11 `commandMenu`) fed with `keys`; with `auto` the members' keys run out into their orders (`orderKeys`). Stops at the first key the
 * script does not have (`ask`). The host calls of the menu: the hit application (rules3 `resolvePartyHit`), the spell handlers through the dispatchers
 * (rules4 / rules5, their target prompts reading the same keys; with `auto` the order's target), the character sheet, the options screen and the item message
 * (events; the remake has no such screen in battle), the pop-up's save-under (the text layer's).
 */
function playRound(st: Mm2State, snap: FlatMem, keys: number[], emit: Emit, t: BcTty = nullBcTty(), s: FeText = noText, auto: (Order | null)[] | null = null,
  ids0: number[] = []): RoundRun {
  const m = snap.clone();
  const r: RoundRun = { m, done: false, over: false, ask: null, used: 0 };
  const sub: Mm2State = { ...st, mem: m };
  let queue: number[] = [], fb = 0, turn = -1, turnNo = 0, fed = -1;
  const legacy = orderFeedTest.legacy;
  // `ids0`: the party table when the orders were given (`battleStep`): orders and member target digits belong to these characters, whatever place they hold when asked
  const placeOf = (id: number) => { for (let i = 0; i < partyN(m); i++) if (m.r16(A(-31082) + 2 * i) === id) return i; return -1; };
  const orderAt = (me: number): Order | null => {
    if (!auto) return null;
    if (legacy) return auto[me] ?? null;
    const p = ids0.indexOf(m.r16(A(-31082) + 2 * me));
    if (p !== me) orderFeedTest.fired++;
    return auto[p >= 0 ? p : me] ?? null;
  };
  const next = (ctx: string): number => {
    if (r.used < keys.length) return keys[r.used++];
    if (!auto) throw new NeedBattleKey(ctx);
    const me = m.r8(A(-1269));
    // a new order queue at each member's turn (before the fix: at each change of place, so a place asked twice in a row got no order the second time)
    if (legacy ? turn !== me : fed !== turnNo) { turn = me; fed = turnNo; queue = orderKeys(m, me, orderAt(me)); fb = 0; }
    return queue.length ? queue.shift()! : [0x1b, 0x42][fb++ % 2];
  };
  const B: Bc = {
    m, t, s,
    io: {
      key: next,
      poll: () => (r.used < keys.length && keys[r.used] === 0x1b ? keys[r.used++] : 0),
      call: (name, args) => {
        const me = m.r8(A(-1269));
        switch (name) {
          case 'resolve': {
            const before = monsters(m), ranged = m.r8(A(-24114)) === 1, target = m.r8(A(-1309));
            resolvePartyHit(m);
            const after = monsters(m);
            emit(ranged ? 'shoot' : 'swing', { char: me, target, hits: args[1], damage: args[0], crit: args[2], killed: before.length > after.length });
            if (before.length > after.length) emit('monster-dead', { slot: target });
            return 0;
          }
          case 'castCB': case 'castNC': {
            const sp = args[0], hpBefore = monsters(m);
            const o = orderAt(me), tg = o && 'target' in o ? o.target ?? 0 : 0;
            let asked = 0, pick: number | null = null;
            const pull = (k: 'k' | 'p'): number => {
              if (!auto || r.used < keys.length) return next('cast');
              if (legacy) { if (++asked > orderFeedTest.cap) throw new OrderLoop(); return k === 'k' ? 0x41 + tg : 0x31 + tg; }
              if (++asked > ORDER_ASKS) { orderFeedTest.fired++; return 0x1b; }
              if (k === 'k') {
                // the group prompt's range A..min(A4-30654, 10) (rules4 pickGroup); a letter past it goes to the last letter
                const lim = Math.min(m.r8(A(MCOUNT)), 10);
                if (lim > 0 && tg >= lim) { orderFeedTest.fired++; return 0x40 + lim; }
                return 0x41 + tg;
              }
              // a member digit: the character at place `tg` at the round's start, if the spell asks for a member (else the digit as given)
              if (pick === null) {
                const id = ids0[tg], at = id === undefined ? -1 : placeOf(id);
                pick = at === tg || id === undefined || !memberPickProbe(m, name, sp) ? 0x31 + tg : at >= 0 ? 0x31 + at : 0x1b;
                if (pick !== 0x31 + tg) orderFeedTest.fired++;
              }
              return pick;
            };
            const io: CastIo & { ikeys: number[] } = { keys: { get length() { return 1; }, shift: () => pull('k') } as unknown as number[],
              picks: { get length() { return 1; }, shift: () => pull('p') } as unknown as number[], kills: killOracle(m), ikeys: [] };
            // the 'cast on everything' confirm CODE+0xD390 asks Y / N when A4-16140 is 0 (not modelled, rules4 `confirmAll`): the remake confirms (hyp), as the cast command does
            const c0 = m.r8(A(-16140));
            m.w8(A(-16140), 1);
            m.killHook = () => monsterDies(m);
            let ran = true;
            try {
              if (name === 'castCB' && CB_SPELLS.includes(sp)) castCombat(m, sp, io);
              else if (name === 'castNC' && NC_SPELLS.includes(sp)) castNonCombat(m, sp, io);
              else if (name === 'castNC' && NC_SPELLS2.includes(sp)) castNonCombat2(m, sp, io);
              else { ran = false; m.w8(A(-31064), 0); emit('cast-unmodelled', { char: me, spell: sp }); }
            } finally { m.killHook = null; m.w8(A(-16140), c0); }
            const ok = m.r8(A(-31064));
            if (ran) {
              const after = monsters(m);
              emit(ok ? 'cast' : 'cast-fizzled', { char: me, spell: sp, killed: hpBefore.length - after.length });
              for (let k = 0; k < hpBefore.length - after.length; k++) emit('monster-dead', { by: 'spell' });
            }
            return ok;
          }
          // the character sheet CODE+0x907A and the options screen CODE+0x13CCE run whole (rules15, harness 23.4) on the round's keys ('sheet' / 'book' / 'options'
          // prompts); in battle the sheet's 'goto' / 'reenter' / 'panel1' calls do not occur (the screen and position do not change)
          case 'view': emit('battle-screen', { screen: name, char: me, key: args[0] }); characterSheet(B, args[0]); return 0;
          case 'options': emit('battle-screen', { screen: name, char: me }); optionsScreen(B); emit('options', { sounds: m.r8(A(-31152)), step: m.r8(A(-31151)), difficulty: m.r8(A(-31150)), delay: m.r8(A(-31149)) }); return 0;
          case 'imsg': emit('item-msg', { char: me, n: args[0] }); return 0;
          default: return 0;   // save / restore: the pop-up's save-under (the text layer's own)
        }
      },
    },
  };
  emit('round', { n: st.round + 1 });
  try {
    // the ported rules' calls of the sound player CODE+0x6FB8 (sound-calls.ts; checked against the game's code on the interpreter, rules18.test.ts, game-rules 25.3)
    r.over = withSounds(id => emit('sound', { id }), () => battleRound(m, {
      party: i => {
        turnNo++;
        const was = partyN(m), cond = m.r8(charPtr(m, i) + 38);
        const end = commandMenu(B);
        if (end === 'skip') emit('skip', { char: i, cond });
        else if (end === 'block') emit('wait', { char: i });
        else if (end === 'run') emit(partyN(m) < was ? 'char-fled' : 'flee-failed', { char: i });
        else if (end === 'exchange') emit('exchange', { char: i });
      },
      monster: i => monsterAct(sub, i, emit),
    }));
    r.done = true;
  } catch (e) {
    if (!(e instanceof NeedBattleKey)) throw e;
    r.ask = { member: m.r8(A(-1269)), ctx: e.ctx, allowed: { melee: m.r8(A(-24118)) !== 0, shoot: m.r8(A(-24117)) !== 0, cast: m.r8(A(-24116)) !== 0 } };
  }
  return r;
}
/** replay the round waiting for keys (or a new one) and emit what is new; `auto` finishes it with orders */
function battleStep(st: Mm2State, emit: Emit, auto: (Order | null)[] | null) {
  const w: BattleWait = st.bk ?? { snap: st.mem.clone(), keys: [], shown: 0 };
  const buf: [string, Record<string, unknown> | undefined][] = [];
  // the orders name places as the party stands now (the memory the player sees: the round replayed up to its key wait); they go to these characters
  const r = playRound(st, w.snap, w.keys, (what, d) => buf.push([what, d]), nullBcTty(), noText, auto, auto ? partyIds(st.mem) : []);
  for (const [what, d] of buf.slice(w.shown)) emit(what, d);
  st.mem.win.set(r.m.win);
  if (!r.done) { st.bk = { ...w, shown: buf.length }; st.bwait = r.ask; return; }
  st.bk = null; st.round++;
  if (r.over) { st.bwait = null; endBattle(st, emit); return; }
  openRound(st, emit);
}
/**
 * A new round: when the menu will ask someone, the round is played up to that first question now (the monsters faster than the member act, their blows are
 * shown and the party lines change before the menu waits, as in the game, whose round loop reads no key before it); its keys then replay from the same start.
 * A round in which nobody is asked waits for `round` (Space) as before.
 */
function openRound(st: Mm2State, emit: Emit) {
  st.bk = null;
  if (st.mode !== 'battle' || !peekRound(st)) { st.bwait = null; return; }
  battleStep(st, emit, null);
}
/** who the menu asks first in the next round (the round played on a copy, nothing emitted) */
function peekRound(st: Mm2State): BattleAsk | null {
  if (st.mode !== 'battle') return null;
  return playRound(st, st.mem, [], () => {}).ask;
}
/** the battle screen as the game draws it now: the round replayed onto `t` (the menu's prompt, pop-ups and the party lines it redraws), for the original-mode view */
export function battlePicture(st: Mm2State, t: BcTty, s: FeText): BattleAsk | null {
  if (st.mode !== 'battle') return null;
  // the monster list and the party lines as the round starts (the game's own routines, harness; that the battle screen shows them there at the round's start is hyp:
  // the battle screen's setup in CODE+0x12A22 is not harnessed), drawn from a copy so the replay below reads the same memory as the engine's
  const L = (st.bk?.snap ?? st.mem).clone();
  const B0: Bc = { m: L, t, s, io: { key: () => 0x1b, poll: () => 0, call: () => 0 } };
  monsterList(B0); partyLines(B0);
  return playRound(st, st.bk?.snap ?? st.mem, st.bk?.keys ?? [], () => {}, t, s).ask;
}

/** cast spell `spell` (0..95) by party member `idx`: the real gates (SP, gems, combat / location), the real cast command and handler, the real charge (harness 13, 14.5) */
function castParty(st: Mm2State, idx: number, spell: number, target: number, emit: Emit): boolean {
  const m = st.mem, ch = charPtr(m, idx), rec = A(-11006) + 2 * spell;
  if (!spellKnown(m, ch, spell)) { emit('cast-refused', { char: idx, spell, why: 'unknown' }); return false; }
  if (m.r8(ch + 38) & 0x02) { emit('cast-refused', { char: idx, spell, why: 'silenced' }); return false; }   // condition bit 1 = silenced (effect table, game-rules 11.3); that the cast command refuses a silenced caster is hyp (the check lives in the UI)
  spellSpCost(m, ch, rec);
  const gem = spellGemGate(m, ch, rec); if (!gem.ok) { emit('cast-refused', { char: idx, spell, why: 'gems' }); return false; }
  const sp = spellSpGate(m, ch); if (!sp.ok) { emit('cast-refused', { char: idx, spell, why: 'sp' }); return false; }
  m.w8(A(-31064), 0);
  const hpBefore = monsters(m);
  const calls = castSpell(m, ch, spell + 1);
  const disp = calls.find(c => c[0] === 'dispCB' || c[0] === 'dispNC');
  if (!disp) { m.w16(A(SPELL_COST_SLOT), 0); m.w16(A(SPELL_GEMS_SLOT), 0); emit('cast-refused', { char: idx, spell, why: calls.map(c => c[0] + c[1].join(':')).join(',') || 'gate' }); return false; }
  const io: CastIo & { ikeys: number[] } = { keys: [0x41 + target], picks: [0x31 + target, 0x31 + target], kills: killOracle(m), ikeys: [] };
  // `castSpell` is the cast command with the dispatcher call stubbed (it reports `dispCB` / `dispNC`) and already undid its setup afterwards, so the handler runs between the two halves:
  // A4-16140 = 1 (confirms auto-accept) and A4-31209 = 1 while it runs; afterwards A4-16140 = A4-31064 (did the spell happen), A4-31209 = 0 (rules4 `castSpell`, harness 13.1)
  m.w8(A(-16140), 1); m.w8(A(-31209), 1);
  m.killHook = () => monsterDies(m);
  let ran = false;
  try { ran = withSounds(id => emit('sound', { id }), (): boolean => {
    // in a fight the cast command's own routing decides (anywhere spells -> the non-combat handlers, the rest -> the combat ones); outside a fight the party menu goes to the
    // non-combat dispatcher itself (game-rules 14.7, code), so a spell that only has a non-combat handler runs there
    const nc = disp[0] === 'dispNC' || (m.r8(A(MODE)) !== 2 && (NC_SPELLS.includes(spell) || NC_SPELLS2.includes(spell)));
    if (!nc) {
      if (!CB_SPELLS.includes(spell)) { emit('cast-unmodelled', { char: idx, spell }); m.w16(A(SPELL_COST_SLOT), 0); m.w16(A(SPELL_GEMS_SLOT), 0); return false; }
      castCombat(m, spell, io);
    } else if (NC_SPELLS.includes(spell)) castNonCombat(m, spell, io);
    else if (NC_SPELLS2.includes(spell)) castNonCombat2(m, spell, io);
    else { emit('cast-unmodelled', { char: idx, spell }); m.w16(A(SPELL_COST_SLOT), 0); m.w16(A(SPELL_GEMS_SLOT), 0); return false; }
    return true;
  }); } finally { m.killHook = null; m.w8(A(-16140), m.r8(A(-31064))); m.w8(A(-31209), 0); }
  if (!ran) return false;
  const ok = m.r8(A(-31064)) !== 0;
  if (ok) chargeCast(m); else { m.w16(A(SPELL_COST_SLOT), 0); m.w16(A(SPELL_GEMS_SLOT), 0); }
  const after = monsters(m);
  emit(ok ? 'cast' : 'cast-fizzled', { char: idx, spell, killed: hpBefore.length - after.length });
  for (let k = 0; k < hpBefore.length - after.length; k++) emit('monster-dead', { by: 'spell' });
  return ok;
}

/** the spell book is 6 bytes (+0x51..+0x56) of the character's own school: bit (n & 7) of byte (n >> 3) for spell n of 0..47 (harness 5.3 `learn_spell_level`; Sorcerer 0..47, Cleric 48..95) */
function spellKnown(m: FlatMem, ch: number, spell: number): boolean {
  const n = spell % 48;
  return (m.r8(ch + 0x51 + (n >> 3)) >> (n & 7)) & 1 ? true : false;
}
export function knownSpells(m: FlatMem, slot: number): number[] {
  const ch = charPtr(m, slot), cls = m.r8(ch + 15), out: number[] = [];
  if (cls !== 3 && cls !== 4 && cls !== 1 && cls !== 2) return out;
  const base = cls === 3 || cls === 1 ? 48 : 0;   // Cleric / Paladin learn from the clerical table, Sorcerer / Archer from the sorcerous one (harness 5.3)
  for (let n = 0; n < 48; n++) if (spellKnown(m, ch, n)) out.push(base + n);
  return out;
}

// ---- monster actions (CODE+0x1064C and its leaves) ---------------------------------------------------------------------------------------------------------------------------------------
function monsterAct(st: Mm2State, idx: number, emit: Emit) {
  const m = st.mem;
  const calls = monsterTurn(m);
  const who = idx;
  for (const [name, args] of calls) {
    switch (name) {
      case 'pickMelee': pickTargetMelee(m); break;
      case 'pickRanged': pickTargetRanged(m); break;
      case 'attack': {
        const target = m.r8(A(-1272)), hpBefore = m.r16(charPtr(m, target) + 94), condBefore = m.r8(charPtr(m, target) + 38);
        const r = monsterMelee(m);
        const [dmg, hits] = r.calls[0][1];
        // CODE+0xFF42 (rules16 applyHit, harness `mhit`, game-rules 29.2): the verb's rand(1, 8) for a melee attack only, then with damage (not hits) > 0:
        // A4-1270 cleared, the protection halvings A4-31130 / A4-31131, damage_char with the routine's own save flags (none) and the special attack
        applyHit(m);
        const ch = charPtr(m, target);
        emit('monster-attack', { mon: who, target, hits, damage: dmg, hp: m.r16(ch + 94), lost: Math.max(0, hpBefore - m.r16(ch + 94)), down: m.r8(ch + 38) !== condBefore });
        break;
      }
      case 'advance': {
        for (const [n2] of monsterAdvance(m)) if (n2 === 'help') { const c0 = m.r8(A(MCOUNT)); callForHelp(m); if (m.r8(A(MCOUNT)) > c0) emit('reinforcements', { count: m.r8(A(MCOUNT)) }); }
        emit('monster-advance', { mon: who });
        break;
      }
      case 'spell': {
        const verb = m.r8(A(-4540));
        // by record, not slot: verb 14 swaps party slots (game-rules 29.4)
        const ptrs = Array.from({ length: partyN(m) }, (_, i) => charPtr(m, i)), hp0 = ptrs.map(p => m.r16(p + 94)), mon0 = monsters(m).length;
        for (const [leaf, la] of monsterSpellVerb(m, verb)) {
          if (leaf === 'spray1') monsterSpray(m);
          else if (leaf === 'sprayAll') monsterHitOne(m);
          else if (leaf === 'cond') monsterCondAll(m, la[0]);
          else if (leaf === 'cond2') monsterCondOne(m, la[0]);
          // verbs 9, 11-14, 29 (rules16 monsterVerbLeaf, harness `mverb`, game-rules 29.4): self-destruct, drain SP / spell level, gold, juggle the party
          else if ((VERB_LEAVES as readonly string[]).includes(leaf)) monsterVerbLeaf(m, leaf as VerbLeaf);
          else emit('monster-effect-unmodelled', { verb, leaf });
        }
        emit('monster-spell', { mon: who, verb, lost: hp0.map((h, i) => Math.max(0, h - m.r16(ptrs[i] + 94))) });
        if (monsters(m).length < mon0) emit('monster-dead', { by: 'self' });   // verbs 9 and 29: the caster dies by its own spell
        break;
      }
      // CODE+0x1042C (harness `mspecial`, game-rules 29.5): a message, sound 9 and a timed wait; it changes nothing (the monster's group spell fails)
      case 'special': emit('sound', { id: 9 }); emit('monster-special', { mon: who }); break;
      case 'partyEffect': {
        m.killHook = () => monsterDies(m);
        try { partyEffect(m, [args[0], args[1], args[2]], killOracle(m)); } finally { m.killHook = null; }
        break;
      }
      default: break;   // 'show': UI highlight
    }
  }
}

// ---- battle -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
function enterBattle(st: Mm2State, emit: Emit) {
  const m = st.mem;
  startBattle(m);
  st.mode = 'battle'; st.round = 0; st.prompt = null; st.bk = null;
  emit('battle-start', { monsters: monsters(m).map(x => ({ id: x.id, name: st.world.monsterNames[x.id], hp: x.hp })), queued: Math.max(0, m.r8(A(MCOUNT)) - 10), melee: m.r8(A(-1316)), surprise: m.r8(A(-31083)) });
  openRound(st, emit);
}

function endBattle(st: Mm2State, emit: Emit) {
  const m = st.mem;
  const victory = m.r8(A(MCOUNT)) === 0;
  const fled = m.r8(A(-24140)) !== 0 || m.r8(A(-1315)) !== 0;
  const anyLive = Array.from({ length: partyN(m) }, (_, i) => alive(m, i)).some(Boolean);
  m.w8(A(MODE), 0);
  if (victory && anyLive) {
    const pool = m.r32(A(-28614));
    const r = withSounds(id => emit('sound', { id }), () => xpAward(m));   // sound 3 (CODE+0x125F8, 25.3)
    emit('xp', { share: m.r32(A(-28614)), pool });
    // the gold and gems the monsters dropped (killReward, harness 4.6) and the rolled items (treasure, harness) stay in the found buffer: the battle's end
    // marks it a chest (A4-31052 = 0, in xpAward) and the party takes it with Search (the chest screen and hand-over, rules10, harness 20.5); a step empties it
    if (r.treasure) treasure(m);
    const gold = m.r32(A(-16144)), gems = m.r16(A(-16146)), items = [0, 1, 2].map(i => m.r8(A(-16156) + i)).filter(Boolean);
    if (gold || gems || items.length) emit('treasure', { gold, gems, items: items.map(id => st.world.itemNames[id]) });
    st.mode = 'explore';
    emit('victory', {});
  } else if (fled && !victory) {
    // the round driver's end with a runner or A4-1315 (rules2 `battleRound`, harness 10.3): `retreat` CODE+0x11646 (harness 29.1); with nobody able left the loop
    // head's party-dead test ends the game (below, harness 20). Browser audit 2026-12-05: this ran only while someone in the party lived, so a fight that ended
    // with every member run or the rest dead skipped the retreat's writes (A4-31086 + 1, A4-20302, the found buffer, the entry square) before the game over
    clearMonsters(m); retreatParty(st); st.mode = 'explore'; emit('battle-fled', {});
    if (!partyAble(m)) partyLost(st, emit);
  } else partyLost(st, emit);
  if (victory) clearMonsters(m);
  afterEventBattle(st, emit);
}
function clearMonsters(m: FlatMem) { m.w8(A(MCOUNT), 0); for (let i = 0; i < 11; i++) m.w8(A(SLOTTYPE) + i, 0); }

/** the remake's `round` command: the round (the one waiting for keys, or a new one) played to its end, the menu fed the orders' keys */
function runRound(st: Mm2State, orders: (Order | null)[], emit: Emit) { battleStep(st, emit, orders); }
/** a key for the party command menu waiting (game-rules 21): the round is replayed from its start with the keys so far */
function battleKey(st: Mm2State, key: number, emit: Emit) {
  st.bk = st.bk ?? { snap: st.mem.clone(), keys: [], shown: 0 };
  st.bk.keys.push(key & 0xffff);
  battleStep(st, emit, null);
}

// ---- event.dat scripts (the interpreter is rules7.ts, harness-verified; this is the main loop around it and the host calls) ---------------------------------------------------
class NeedInput extends Error {
  need: 'key' | 'line'; which: number;
  constructor(need: 'key' | 'line', which: number) { super('event input'); this.need = need; this.which = which; }
}
/**
 * A typed number's answer (service 126's x / y, game-rules 28): the raw keys the player typed, read by the game's own reader CODE+0x3EE0 (maxlen 2 at its call
 * CODE+0xD576), marked by a leading -1. An answer without the marker is a typed line of an older save (or the debug `answerLine` command): its digits as a
 * decimal number, as before.
 */
const RAW_LINE = -1, TELE_MAXLEN = 2;
const rawLine = (a: number | number[] | undefined): a is number[] => Array.isArray(a) && a[0] === RAW_LINE;
/** a raw typed number the reader has not ended yet (the model, game-rules 27.1: harness-equal to the routine on every `numline` vector) */
const openLine = (a: number | number[] | undefined) => rawLine(a) && !typedNumber(a.slice(1), TELE_MAXLEN).done;
/** the answers as the service's picture run takes them: raw typed numbers as their keys for the real reader (`numReal`), or, when an older line is among them,
 * every line as its value (the reader stubbed) */
function pictureAnswers(rest: (number | number[])[]): { answers: (number | number[])[]; real: boolean } {
  if (!rest.some(a => Array.isArray(a) && !rawLine(a))) return { answers: rest.flatMap(a => (rawLine(a) ? a.slice(1) : [a])), real: true };
  const out: (number | number[])[] = [];
  for (const a of rest) {
    if (!rawLine(a)) { out.push(a); continue; }
    const t = typedNumber(a.slice(1), TELE_MAXLEN);
    if (!t.done) break;
    out.push(Array.from(String(t.value), c => c.charCodeAt(0)));
  }
  return { answers: out, real: false };
}
/** the services opcode 0x0E reaches: role by the routine's own screen text, read not quoted [hyp for the ones not ported]; inn, training, temple, guild and shop run (rules8, harness) */
export const SERVICE_ROLE: Record<string, string> = {
  svc1: 'inn', svc2: 'training', svc3: 'tavern', svc4: 'temple', svc5: 'guild', svc6: 'shop', svc7: 'skills', svc8: 'arena', svc100: 'special',
  svc126: 'trap', svc127: 'trap', svc128: 'trap', svc129: 'trap', svc201: 'rest', svc202: 'rest', svc203: 'vendor', svc204: 'vendor', svc205: 'vendor',
  svc206: 'vendor', svc207: 'vendor', svc226: 'joke', svc253: 'control', svc253a: 'control', svc253b: 'control',
};
/** the opcode 0x0E host calls whose routine is ported (rules8, game-rules 17) */
const SVC_PORTED: Record<string, ServiceName> = { svc1: 'inn', svc2: 'training', svc4: 'temple', svc5: 'guild', svc6: 'shop' };
/** the opcode 0x0E selector of a service host call ('svc129' carries 0..2), for the services of game-rules 21.7 (rules12, harness) */
function service2Of(name: string, args: number[]): { name: Service2Name; arg?: number } | null {
  if (!/^svc\d+$/.test(name)) return null;
  const sel = Number(name.slice(3)) + (name === 'svc129' ? args[0] ?? 0 : 0);
  return SERVICE2_OF_SELECTOR[sel] ?? null;
}
/** the screens a service reports through its `ui` hook (the latest one is the view's service screen) */
const SVC_SCREENS = new Set(['training', 'temple', 'temple-hireling', 'guild', 'shop', 'shop-list', 'examine']);
const evString = (b: number[]) => b.map(c => (c === 0x0a ? '\n' : c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : ' ')).join('');

/**
 * What a service message means, from the branch of the routine that shows it (rules8; the game's own words are the user's text, not quoted):
 * `n` is the message number the routine passes, `last` the key that started the action.
 */
export function serviceMessage(name: ServiceName, n: number, last: number, mode?: number): string {
  if (n === 12) return 'not enough gold';
  if (n === 8) return 'not while that member has a condition';
  if (name === 'temple' || name === 'guild') {
    if (n === 0x10) return 'healed';
    if (n === 0x14) return 'alignment restored';
    if (n === 0x18) return 'that spell cannot be learned by this member';
    if (n === 0) return 'the donation is blessed: the party is protected';
    if (n === 4) return name === 'temple' && last === 0x43 ? 'thank you for the donation' : 'spell learned';
  }
  if (name === 'shop') {
    if (n === 0) return mode === 5 ? 'sold' : 'bought';
    if (n === 2) return 'the pack is full';
    if (n === 4) return 'not enough gold';
    if (n === 6) return 'nothing there';
  }
  return `message ${n}`;
}

/** the main loop's `while (cell byte A4-21974 has bit 7 and A4-31058) { A4-31058 = 0; CODE+0x175E2 }` (CODE+0x1258, code) */
function eventLoop(st: Mm2State, emit: Emit) {
  const m = st.mem;
  if (!st.world.evf.length) return;
  for (let guard = 0; guard < 32 && st.mode === 'explore'; guard++) {
    if (!(m.r8(A(-21974)) & 0x80) || m.r8(A(-31058)) === 0) return;
    m.w8(A(-31058), 0);
    if (!vmRun(st, m.clone(), [], 0, emit)) return;
  }
}

/**
 * Run the cell's events (or, `visit`, one town service on its own) on the live memory. Keys and the typed line are answered from `answers`; when they
 * run out the engine waits ('event' mode, or 'service' when the routine waiting is a town service): the live memory keeps the state the routine reached
 * (so the view shows the gold already paid), and the next answer replays the call from `snap` (the state before it) with one more answer, which
 * reproduces every draw and write (the interpreter and the services are deterministic in memory + answers). A town service (opcode 0x0E, rules8) runs
 * inside the interpreter at its call, as in the game. A battle stops the routine (`BattleSuspend`) on the live memory; the engine's fight runs, then
 * `afterEventBattle` applies what the routine does after its battle call. Returns true when the routine finished.
 */
function vmRun(st: Mm2State, snap: FlatMem, answers: (number | number[])[], shown: number, emit: Emit, visit?: ServiceName | Service2Name, visitArg = 0): boolean {
  const m = st.mem;
  let ai = 0;
  const extSnap = st.ext ? st.ext.slice() : undefined;   // H2: the extension state at the event's start
  const out: [string, Record<string, unknown>][] = [];
  let go: { screen: number; x: number; y: number } | null = null;
  let svc: SvcWait | null = null;
  /** where the open service started: the memory at its entry and the first answer it reads (its picture is replayed from there, game-rules 24) */
  let ent: { snap: FlatMem; ai0: number; name: string; arg: number } | null = null;
  const nextKey = (which: number): number => { if (ai < answers.length && typeof answers[ai] === 'number') return answers[ai++] as number; throw new NeedInput('key', which); };
  const openService = (name: ServiceName, alone: boolean) => {
    const w: SvcWait = { name, screen: 'door', data: {}, msg: null, lastKey: 0, visit: alone };
    svc = w;
    ent = { snap: m.clone(), ai0: ai, name, arg: 0 };
    out.push(['service-open', { service: name }]);
    let seen = name === 'training' && st.world.ext?.trainHp ? trainSeen(m) : null;   // H7 (optional, remake-only)
    const sio: SvcIo = {
      calls: [],
      key: () => { if (seen) { trainAdjust(st, seen); seen = trainSeen(m); } const k = nextKey(9); w.msg = null; w.lastKey = k >= 0x61 && k <= 0x7a ? k - 32 : k; return k; },
      ui: (what, d) => {
        if (what === 'msg') { w.msg = d.n as number; out.push(['service-msg', { service: name, n: d.n, text: serviceMessage(name, d.n as number, w.lastKey, w.data.mode as number | undefined) }]); }
        else if (what === 'blessed') out.push(['service-blessed', { service: name }]);
        else if (SVC_SCREENS.has(what)) { w.screen = what; w.data = d; }
      },
    };
    runService(m, name, sio);
    for (const [c] of sio.calls!) out.push([`service-${c}`, { service: name }]);   // the inn's roster save and roster screen (host calls; the roster screen is the front end's)
    out.push(['service-close', { service: name, entered: w.screen !== 'door' || name === 'inn' && m.r8(A(-31057)) !== 0 }]);
    svc = null;
  };
  /** a service of game-rules 21.7 (rules12) at its 0x0E call: keys and typed numbers from the answers, its fight played by the engine (`ServiceBattle`: the
   * interpreter stops, the fight runs, then `afterEventBattle` runs the service's rest and the interpreter's) */
  const openService2 = (name: Service2Name, arg: number, call: string) => {
    const w: SvcWait = { name, screen: name, data: {}, msg: null, lastKey: 0, visit: false };
    svc = w;
    ent = { snap: m.clone(), ai0: ai, name, arg: name === 'item' || name === 'quest' ? arg : 0 };
    out.push(['service-open', { service: name }]);
    const sio: SvcIo2 = {
      calls: [],
      key: () => { const k = nextKey(9); w.msg = null; w.lastKey = k >= 0x61 && k <= 0x7a ? k - 32 : k; return k; },
      num: () => {
        const a = answers[ai];
        if (rawLine(a)) {
          // the reader CODE+0x3EE0 (port `numline.ts`, equal on every `numline` vector; game-rules 28) over the keys typed; not ended yet: the service waits at the line with them
          const r = typedRead(TELE_MAXLEN, a.slice(1));
          if (!r.done) throw new NeedInput('line', 0);
          ai++; return r.value;
        }
        if (ai < answers.length && Array.isArray(a)) { ai++; const v = parseInt(String.fromCharCode(...a).trim(), 10); return Number.isFinite(v) ? v & 0xffff : 0; }
        throw new NeedInput('line', 0);
      },
      battle: () => { throw new ServiceBattle(); },
      ui: (what, d) => {
        if (what === 'msg') { w.msg = d.n as number; out.push(['service-msg', { service: name, n: d.n, text: `message ${d.n}` }]); }
        else { w.screen = what; w.data = d; out.push(['service-ui', { service: name, ui: what, ...d }]); }
      },
      onCall: (n2, a2) => {
        if (n2 === 'goto') io.onCall!('goto', a2);
        else if (n2 === 'control') out.push(['service-control', { service: name }]);
      },
    };
    void call;
    runService2(m, name, sio, {}, arg);
    out.push(['service-close', { service: name, entered: true }]);
    svc = null;
  };
  const io: EventIo = {
    calls: [],
    key: which => nextKey(which),
    line: () => { if (ai < answers.length && Array.isArray(answers[ai])) { const l = answers[ai++] as number[]; return l.length ? l : [0x20]; } throw new NeedInput('line', 0); },
    battle: () => null,
    abort253: () => 1,   // service 253 (a control room) is not modelled: the plain abort
    ui: (_w, op, bytes) => out.push(['event-text', { op, text: evString(bytes) }]),
    onCall: (name, args) => {
      if (name === 'goto') {
        go = { screen: args[0], x: args[1], y: args[2] };
        if (args[0] < 60) { m.w8(A(SCREEN), args[0]); m.w16(A(-31060), 0xffff); }   // what the map loader CODE+0x1B2A does to the event state before the routine goes on
        out.push(['event-goto', { screen: args[0], x: args[1], y: args[2] }]);
      } else if (name === 'sound' && args[0] >= 0x80 && st.world.ext?.call && st.ext) {
        // hook H1 (remake-only): an extension call of a translated script
        st.world.ext.call(args[0] - 0x80, { mem: m, state: st.ext, screen: m.r8(A(SCREEN)), key: which => nextKey(which),
          goto: (s2, x, y) => io.onCall!('goto', [s2, x, y]), log: (what, d) => out.push(['event-ext', { what, ...d }]) });
      } else if (name === 'sound') out.push(['event-sound', { kind: name, id: args[0] }]);
      // opcode 0x1D's host call is CODE+0x6798, a timed wait (correction, game-rules 23.1; the harness stub keeps its old name 'tune'): max(1, n / 2) + 1
      // Delay(1) ticks, cut short by a key (code)
      else if (name === 'tune') out.push(['event-wait', { ticks: Math.max(1, Math.trunc((args[0] << 16 >> 16) / 2)) + 1 }]);
      else if (name === 'signpic') out.push(['event-sign', { pic: args[0] }]);
      else if (name.startsWith('svc')) {
        const s2 = service2Of(name, args);
        out.push(['event-service', { svc: name, role: SERVICE_ROLE[name] ?? 'service', arg: args[0], ported: !!SVC_PORTED[name] || !!s2 }]);
        if (SVC_PORTED[name]) openService(SVC_PORTED[name], false);
        else if (s2) openService2(s2.name, s2.arg ?? 0, name);
      }
    },
  };
  const flush = () => {
    for (const [what, d] of out.slice(shown)) {
      if (what === 'event-text') { st.evText.push(d.text as string); if (st.evText.length > 8) st.evText.shift(); }
      emit(what, d);
    }
  };
  const finishGoto = () => {
    if (!go) return;
    const g2 = go as { screen: number; x: number; y: number };
    m.w8(A(SCREEN), st.screen);
    if (g2.screen < 60) { flushPages(st); enterScreen(st, g2.screen, g2.x, g2.y, st.facing); }
    m.w8(A(-31058), 1);
  };
  try {
    if (visit && visit in SERVICE_ENTRY) openService(visit as ServiceName, true); else if (visit) openService2(visit as Service2Name, visitArg, 'visit'); else cellEvents(m, io);
  } catch (e) {
    if (e instanceof NeedInput) {
      flush();
      const w = svc as SvcWait | null;
      const en = ent as { snap: FlatMem; ai0: number; name: string; arg: number } | null;
      if (w && en && st.world.exe) {
        // the service's screen: its TypeScript port (services.ts, inventory M4) from the service's entry with the answers so far, on a copy of the memory
        const pa = pictureAnswers(answers.slice(en.ai0)), r = runServicePort(st.world.exe, en.snap.clone(), en.name, en.arg, pa.answers, st.world.strdat, pa.real);
        w.gfx = r.ops; w.wait = r.ctx; w.gfxOk = r.stop === (pa.real && e.need === 'line' ? 'key' : e.need) && r.used === pa.answers.length;
      }
      st.ev = { snap, answers, need: e.need, which: e.which, shown: Math.max(shown, out.length), ...(visit ? { visit, visitArg } : {}), ...(extSnap ? { extSnap } : {}) };
      st.svc = w ? { ...w, data: { ...w.data } } : null;
      st.mode = w ? 'service' : 'event';
      emit(w ? 'service-input' : 'event-input', { need: e.need, ...(w ? { service: w.name, screen: w.screen, msg: w.msg } : {}) });
      return false;
    }
    if (e instanceof ServiceBattle && visit) {
      // a visited service (debug, no interpreter) reached its fight: as below, tagged so that only the service's rest runs after it (pos -1)
      const sel = Object.entries(SERVICE2_OF_SELECTOR).find(([, v]) => v.name === visit && (v.arg ?? 0) === visitArg)?.[0] ?? '0';
      e = new BattleSuspend({ site: 'service', deferred: false, pos: -1, svc: `svc${sel}` });
    }
    if (e instanceof BattleSuspend) {
      flush();
      st.ev = null; st.svc = null; st.mode = 'explore';
      finishGoto();
      st.evBattle = e.tag;
      startEncounter(st, emit, true);
      return false;
    }
    throw e;
  }
  flush();
  st.ev = null; st.svc = null; st.mode = 'explore';
  finishGoto();
  syncCell(st);
  // the inn's sign-in hands over to the roster screen (CODE+0x1A1F8, harness `feinn`): the front end's roster screen, then the map load of the chosen town
  if (out.some(([w]) => w === 'service-roster')) { openFront(st, 'inn', emit); return false; }
  return true;
}

function answerEvent(st: Mm2State, a: number | number[], emit: Emit) {
  const ev = st.ev!;
  let answers = [...ev.answers, a];
  if (ev.need === 'line' && typeof a === 'number') {
    // a key at a typed line: a service's typed number takes it as a raw key of the game's reader (game-rules 28); an event script's text line takes only a
    // whole line (`answerLine`): a lone key there is refused (before, it was kept as an answer the line could never take: the script waited for good)
    if (!st.svc) { emit('refused', { cmd: 'answer', why: 'a typed line' }); return; }
    const last = ev.answers[ev.answers.length - 1];
    answers = openLine(last) ? [...ev.answers.slice(0, -1), [...(last as number[]), a & 0xffff]] : [...ev.answers, [RAW_LINE, a & 0xffff]];
  }
  st.mem.setFrom(ev.snap);
  if (ev.extSnap && st.ext) st.ext.set(ev.extSnap);   // H2: the extension state rolls back with the memory
  if (vmRun(st, ev.snap, answers, ev.shown, emit, ev.visit, ev.visitArg ?? 0) && !ev.visit) mainTail(st, emit);
}

/** a fight an event script started has ended (won, fled, avoided, lost): the rest of the cell-events routine, then the main loop's re-run */
function afterEventBattle(st: Mm2State, emit: Emit) {
  const tag = st.evBattle;
  if (!tag) { runCont(st, emit); return; }
  st.evBattle = null;
  const m = st.mem;
  if (tag.site === 'service') {
    // the service's own rest after its fight (rules12, harness), then what the interpreter does after the call; its 'press a key' waits are answered (remake)
    const s2 = service2Of(tag.svc ?? '', []);
    let room = false;
    if (s2) serviceAfterBattle(m, s2.name, { calls: [], key: () => 0x20, ui: (what, d) => emit('service-ui', { service: s2.name, ui: what, ...d }),
      onCall: n2 => { if (n2 === 'control') { emit('service-control', { service: s2.name }); room = true; } } });
    if (room && st.world.secret) { openControl(st, tag, emit); return; }   // the control room (rules13, harness): the interpreter's tail runs when it ends
  }
  if (!(tag.site === 'service' && tag.pos < 0)) resumeAfterBattle(m, tag, { victory: m.r8(A(-30653)), w20302: m.r16(A(-20302)) });   // the real encounter rule wrote both
  syncCell(st);
  if (st.mode === 'explore') mainTail(st, emit);
}

// ---- the control room (rules13 `controlRoom`, harness `ctlroom`, game-rules 22.1) ---------------------------------------------------------------------------------------------------
/** the two constant words the room compares with, from the user's executable (CODE+0x15512, 10 bytes and its NUL; CODE+0x14932, 8 bytes): kept in memory only */
function ctlSecret(exe: Uint8Array): CtlSecret | undefined {
  try { const c = codeHunk(exe); return { word: c.slice(0x15512, 0x1551d), answer: c.slice(0x14932, 0x1493a) }; } catch { return undefined; }
}
/** CODE+0x9666(n) / 0x976E (code): str.dat block n into the buffer A4-3794 (the file's bytes from the offset table A4-29160, then 0x924 bytes decoded: + 0x1C, 0x1D -> 0)
 * and the next strings of it; service 253 fills the guardians' and the control room's text tables with block 3 before its fight (CODE+0x1493C) */
function textBlock(m: FlatMem, strdat: Uint8Array | undefined, n: number) {
  const buf = A(-3794), off = m.r16(A(-29160) + 2 * n), len = (m.r16(A(-29160) + 2 * n + 2) - off) & 0xffff;
  if (strdat) for (let i = 0; i < Math.min(len, 0x924); i++) m.w8(buf + i, strdat[off + i] ?? 0);
  for (let i = 0; i < 0x924; i++) { let b = (m.r8(buf + i) + 0x1c) & 0xff; if (b === 0x1d) b = 0; m.w8(buf + i, b); }
  m.w16(A(-29162), 0);
}
function nextText(m: FlatMem): number {
  const p = A(-3794) + s16(m.r16(A(-29162)));
  for (;;) { const i = s16(m.r16(A(-29162))); m.w16(A(-29162), i + 1); if (i >= 0x923 || m.r8(A(-3794) + i) === 0) break; }
  return p;
}
const CTL_TABLES: [number, number][] = [[-24102, 4], [-24086, 4], [-24070, 14], [-24014, 4], [-23998, 11], [-23954, 10]];
class NeedCtl extends Error { constructor() { super('control room input'); } }
function openControl(st: Mm2State, tag: BattleTag, emit: Emit) {
  const m = st.mem;
  if (st.world.strdat?.length) { textBlock(m, st.world.strdat, 3); for (const [d, n] of CTL_TABLES) for (let i = 0; i < n; i++) m.w32(A(d) + 4 * i, nextText(m)); }
  st.ctl = { snap: m.clone(), keys: [], shown: 0, tag, phase: 'word' };
  st.mode = 'control';
  emit('control-open', {});
  runControl(st, emit);
}
interface CtlRun { end: CtlEnd | null; phase: string; calls: [string, number[]][] }
/** the room replayed from its snapshot with the keys so far (`t` / `s`: a text screen and the executable's strings for the view's picture) */
function playControl(st: Mm2State, m: FlatMem, t: BcTty = nullBcTty(), s: FeText = noText): CtlRun {
  const w = st.ctl!;
  m.setFrom(w.snap);
  const keys = [...w.keys], calls: [string, number[]][] = [];
  let blits = 0;
  const run: CtlRun = { end: null, phase: 'word', calls };
  const io = {
    key: () => { while (keys.length && keys[0] < 0) keys.shift(); if (!keys.length) { run.phase = 'word'; throw new NeedCtl(); } return keys.shift()!; },
    poll: () => {
      if (keys.length && keys[0] < 0) { keys[0]++; if (keys[0] === 0) keys.shift(); return 0; }
      if (!keys.length) { run.phase = blits > 1 ? 'closing' : 'timed'; throw new NeedCtl(); }
      return keys.shift()!;
    },
    call: (name: string, args: number[]) => {
      calls.push([name, args]);
      if (name === 'blit') blits++;
      if (name === 'cleanup') cleanup(m);   // the end-of-script cleanup CODE+0x171AC (rules10, harness)
      return name === 'load' ? 0x3c0000 + args[0] : 0;
    },
  };
  try { run.end = controlRoom({ m, t, s, io, secret: st.world.secret! }); } catch (e) { if (!(e instanceof NeedCtl)) throw e; }
  return run;
}
function runControl(st: Mm2State, emit: Emit) {
  const w = st.ctl!, m = st.mem;
  const r = playControl(st, m);
  for (const [name, args] of r.calls.slice(w.shown)) if (name === 'save') emit('roster-saved', {}); else if (name === 'blit' && args[0] > 0) emit('control-frame', { clip: args[0] });
  w.shown = Math.max(w.shown, r.calls.length);
  if (!r.end) { w.phase = r.phase; emit('control-input', { phase: r.phase, time: m.r32(A(-31050)) }); return; }
  const tag = w.tag;
  st.ctl = null;
  emit(r.end === 'won' ? 'game-won' : r.end === 'timeout' ? 'control-timeout' : 'control-wrong', {});
  // the interpreter after the service (CODE+0x161B6, rules7 `resumeAfterBattle`): 2 -> the home town and the inn's hand-over; 3 -> the game-over routine
  resumeAfterBattle(m, tag, { victory: m.r8(A(-30653)), w20302: m.r16(A(-20302)) });
  const ab = m.r8(A(-31210));
  if (ab === 2) { st.mode = 'explore'; openFront(st, 'inn', emit); return; }
  if (ab === 3) {
    // CODE+0x5376 -> CODE+0x14106 (code): the death counter, the message, sound 7 and the wait for Enter ('over' mode), then the home town, the roster read back, the inn
    st.mode = 'explore'; partyLost(st, emit); return;
  }
  st.mode = 'explore';
  syncCell(st);
  mainTail(st, emit);
}
function controlCmd(st: Mm2State, cmd: Extract<Mm2Cmd, { kind: 'ctlKey' | 'ctlWait' }>, emit: Emit) {
  const w = st.ctl!;
  if (cmd.kind === 'ctlKey') w.keys.push(typeof cmd.key === 'string' ? cmd.key.charCodeAt(0) & 0xff : cmd.key & 0xffff);
  else {
    if (w.phase === 'word') { emit('refused', { cmd: 'ctlWait', why: 'the room waits for a typed word' }); return; }
    const n = Math.max(1, Math.min(20000, cmd.polls ?? 13));
    if (w.keys.length && w.keys[w.keys.length - 1] < 0) w.keys[w.keys.length - 1] -= n; else w.keys.push(-n);
  }
  runControl(st, emit);
}
/** the control room's picture for the view: the room replayed onto `t` with the executable's strings (game-rules 22.1) */
export function controlPicture(st: Mm2State, t: BcTty, s: FeText): { phase: string; time: number; blits: [number, number, number][] } | null {
  if (!st.ctl) return null;
  const c = st.mem.clone();
  const r = playControl(st, c, t, s);
  return { phase: r.phase, time: c.r32(A(-31050)), blits: r.calls.filter(x => x[0] === 'blit').map(x => [x[1][0], x[1][1], x[1][2]] as [number, number, number]) };
}

// ---- encounters -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
function prepEncounter(m: FlatMem) { clearMonsters(m); m.w8(A(-31083), 0); m.w8(A(-4564), 0); }

function startEncounter(st: Mm2State, emit: Emit, keep = false) {
  emit('sound', { id: 2 });   // CODE+0x51C2, the fight's entry: its message, then sound 2 (code, game-rules 25.3)
  const m = st.mem; if (!keep) prepEncounter(m);   // keep: an event script set the monsters (fixed: A4-31083 = 0x80) or left them empty (random)
  // preview on a copy: monster list and the surprise roll do not depend on the answer, so the prompt can show them before the choice is made and the real run replays the same draws
  const c = withEncounterLimit(st, m, () => { const c = m.clone(); encounter(c, { keys: [0x41, 0x41], nums: [], pays: [] }); return c; });   // H8
  const ids = Array.from({ length: Math.min(c.r8(A(MCOUNT)), 10) }, (_, i) => c.r8(A(SLOTTYPE) + i));
  st.prompt = { surprise: c.r8(A(-31083)), monsters: ids.map(id => ({ id, name: st.world.monsterNames[id] })), count: c.r8(A(MCOUNT)) };
  st.mode = 'prompt';
  // CODE+0x12C6E -> 0x316E: the group's picture (the record byte & 0x7F, CODE+0x4ED2) is loaded and its colours 0-17 go on the screen with 18-31 kept
  // (CODE+0x23A92 .. 0x23ACA, game-rules 26.4); the load is skipped when an event script shows the same picture (A4-21960, not modelled)
  if (ids.length) st.scrPal = { file: st.scrPal?.file ?? null, anm: st.world.monstersRaw[ids[0] * 26 + 0x15] & 0x7f };
  emit('encounter', { surprise: st.prompt.surprise, monsters: st.prompt.monsters.map(x => x.name), count: st.prompt.count });
  if (st.prompt.surprise === 3) answerPrompt(st, { kind: 'prompt', choice: 'attack' }, emit);   // the monsters surprised the party: no prompt (10.2)
}

/** the encounter prompt CODE+0x12C6E (rules2 `encounter`, harness) waits for a key or the bribe's typed amount: what it asks */
class PromptWait extends Error { ask: 'menu' | 'bribe' | 'amount'; amount: { text: string; max: number } | null; constructor(ask: PromptWait['ask'], amount: PromptWait['amount'] = null) { super(ask); this.ask = ask; this.amount = amount; } }
/** the prompt's answers: the keys so far, and the typed amount read by the reader CODE+0x3EE0 (port `numline.ts`, R2) (game-rules 28: maxlen 4 at CODE+0x13000) from the same keys */
function promptRead(keys: number[]): NonNullable<PromptScript['read']> {
  let i = 0;
  return {
    key: sub => { if (i < keys.length) return keys[i++]; throw new PromptWait(sub ? 'bribe' : 'menu'); },
    num: maxlen => {
      const r = typedRead(maxlen, keys.slice(i));
      if (!r.done) throw new PromptWait('amount', { text: r.text, max: r.max });
      i += r.used; return r.value;
    },
  };
}
/** a 'prompt' command as the keys the game reads for it: A / H / R, or B, the bribe's 1-3, the amount's digits and Enter */
function promptCmdKeys(cmd: Extract<Mm2Cmd, { kind: 'prompt' }>): number[] {
  if (cmd.choice !== 'bribe') return [{ attack: 0x41, hide: 0x48, run: 0x52 }[cmd.choice]];
  const b = cmd.bribe ?? { what: 'gold', amount: 0 };
  return [0x42, { food: 0x31, gold: 0x32, gems: 0x33 }[b.what], ...Array.from(String(Math.max(0, Math.trunc(b.amount))), c => c.charCodeAt(0)), 0x0d];
}
function answerPrompt(st: Mm2State, cmd: Extract<Mm2Cmd, { kind: 'prompt' }>, emit: Emit) { promptKeys(st, promptCmdKeys(cmd), emit, cmd.choice); }
/**
 * The prompt replayed from its start with every key given so far (game-rules 28, code; the routine is harness): a run that asks for more waits in the 'prompt' mode
 * (`Prompt.ask`: the A / B / H / R menu, the bribe's 1-3 / Esc, or the amount with the digits held); a run that ends is played on the live memory. The bribe's
 * amount is the typed-number reader CODE+0x3EE0 (port `numline.ts`, equal to the routine at every key) over the same keys, so Esc or an amount of 0 goes back to the menu as in the game (the loop
 * at CODE+0x1301C), and only a bribe the routine reaches pays (the payment found on a copy first, as before).
 */
function promptKeys(st: Mm2State, add: number[], emit: Emit, choice = 'key') {
  const m = st.mem, pr = st.prompt!;
  pr.keys = [...(pr.keys ?? []), ...add.map(k => k & 0xffff)];
  const keys = [...(pr.surprise !== 0 && pr.surprise !== 3 ? [0x20] : []), ...pr.keys];
  let probe: ReturnType<typeof encounter>;
  try { probe = withEncounterLimit(st, m, () => { const c = m.clone(); return encounter(c, { keys: [], nums: [], pays: [1], read: promptRead(keys) }); }); }   // H8
  catch (e) {
    if (!(e instanceof PromptWait)) throw e;
    pr.ask = e.ask; pr.amount = e.amount;
    emit('prompt-input', { ask: e.ask });
    return;
  }
  const pay = probe.calls.find(c => c[0] === 'payFood' || c[0] === 'payGold' || c[0] === 'payGems');
  const sc: PromptScript = { keys: [], nums: [], pays: pay ? [payPool(m, ({ payFood: 'food', payGold: 'gold', payGems: 'gems' } as const)[pay[0] as 'payFood'], pay[1][0])] : [], read: promptRead(keys) };
  const r = withEncounterLimit(st, m, () => encounter(m, sc));   // H8
  const last = r.calls.filter(c => c[0] === 'key').pop()?.[1][0] ?? 0;
  if (choice === 'key') choice = ({ 0x41: 'attack', 0x48: 'hide', 0x52: 'run' } as Record<number, string>)[last & 0xdf] ?? (pay ? 'bribe' : 'key');
  st.prompt = null;
  if (r.calls.some(c => c[0] === 'battle')) { emit('fight', { choice }); enterBattle(st, emit); return; }
  if (r.calls.some(c => c[0] === 'retreat')) {
    clearMonsters(m);
    retreatParty(st);
    st.mode = 'explore'; emit('retreated', {}); afterEventBattle(st, emit); return;
  }
  clearMonsters(m); st.mode = 'explore';
  emit(m.r8(A(-30653)) ? 'avoided' : 'encounter-ended', { choice });
  afterEventBattle(st, emit);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// ---- the main loop and the world round (rules10, game-rules 20) ------------------------------------------------------------------------------------------------------------------
/** the host side of the main loop's calls: the map loader, the fight the loop starts, a hazard's message */
function mlIo(st: Mm2State, emit: Emit, keys: number[] = [], replay = false): MlIo & { battle: boolean } {
  let keyed = false;   // a replay (the hazard's key) does not sound again what it sounded before the key
  const io: MlIo & { battle: boolean } = {
    calls: [] as MlCalls, battle: false,
    key: () => { if (keys.length) { keyed = true; return keys.shift()!; } throw new MlStop(); },
    onCall: (name, args) => {
      if (name === 'goto') gotoScreen(st, args[0], args[1], args[2]);
      else if (name === 'battle') io.battle = true;
      else if (name === 'gameover') partyLost(st, emit);
      else if (name === 'sound' && !(replay && !keyed)) emit('sound', { id: args[0] });   // CODE+0x6FB8 (rules14, harness 23.2): the view plays it
    },
    ui: what => { if (what === 'hazard') emit('swept', {}); },   // the message, then the key wait (worldRound)
  };
  return io;
}
/** the map loader CODE+0x1B2A as the main loop calls it (code): screen, position (0xFF = the attrib entry square) */
function gotoScreen(st: Mm2State, sc: number, x: number, y: number) {
  if (sc >= 60) return;
  const e = st.world.attrib[sc].entryCoord;
  st.mem.w8(A(SCREEN), st.screen); flushPages(st);
  enterScreen(st, sc, x === 0xff ? e & 15 : x, y === 0xff ? e >> 4 : y, st.facing);
}
/** LAB_010F's start of a command: the flags cleared, the script's redraw cleanup; false when nobody can act (the loop reads no key) */
function mlBegin(st: Mm2State): boolean {
  const m = st.mem;
  m.w8(A(-31210), 0); m.w16(A(-20302), 0);
  if (!partyAble(m)) return false;
  m.w8(A(-31204), 0);
  if (m.r8(A(-31056))) cleanup(m);
  return true;
}
/** the loop head after a command `k` (rules10 `loopHead`, harness): the wandering roll (attrib +0x09; void after a move or a won fight), the water
 * monsters, the overland water hazard; a fight runs in the engine's prompt / battle modes and the events come after it */
function worldRound(st: Mm2State, emit: Emit, k: number, keys: number[] = [], replay = false) {
  if (st.mode !== 'explore') return;
  // the water hazard's message (CODE+0x54F2 with the string at CODE+0x121C) waits for a key (CODE+0x22586, game-rules 20.2): without one the loop head stops there,
  // the engine waits in the 'event' mode (`hz`) and the key replays the loop head from the memory before it (same draws)
  const m = st.mem, io = mlIo(st, emit, keys, replay), snap = m.clone();
  let r: ReturnType<typeof loopHead>;
  try { r = loopHead(m, io, { key: k, quit: false }, { hostTail: true }); }
  catch (e) {
    if (!(e instanceof MlStop)) throw e;
    st.hz = { snap, k }; st.mode = 'event'; emit('event-input', { need: 'key', hazard: true });
    // the hazard's message: CODE+0x54F2 with the string at CODE+0x121C (rules10 `loopHead`, harness), port `lines.ts` (R7)
    if (st.world.exe) st.line = hazardLine(m, st.world.exe);
    return;
  }
  if (st.mode !== 'explore') return;
  if (r === 'battle') { st.cont = { step: 'tail', key: k }; emit('wandering', { water: m.r8(A(SLOTTYPE)) >= 0xe1 }); startEncounter(st, emit, true); return; }
  if (r === 'tail') mainTail(st, emit);
}
/** LAB_010D..LAB_010F (code; rules10 `loopTail`, harness): the square's events while re-armed, then a found item marked 0xFE (the temple's gift) is handed over */
/** the key the hazard's message waited for: the loop head again from its memory with the key (the party is put on the attrib entry square, game-rules 20.2) */
function hazardKey(st: Mm2State, key: number, emit: Emit) {
  const h = st.hz!; st.hz = null;
  if ((key & 0xffff) === 0) key = 0x20;   // CODE+0x1230 waits for a non-zero key
  st.mem.setFrom(h.snap); st.mode = 'explore';
  worldRound(st, emit, h.k, [key & 0xffff], true);
}
function mainTail(st: Mm2State, emit: Emit) {
  const m = st.mem;
  eventLoop(st, emit);
  if (st.mode === 'explore' && m.r8(A(-31052)) === 0xfe) { m.w8(A(-31052), 0xff); runChest(st, emit, m.clone(), [], 0, null); }
}
/** the main loop's continuation once a fight it started is over */
function runCont(st: Mm2State, emit: Emit) {
  const c = st.cont; st.cont = null;
  if (!c || st.mode !== 'explore') return;
  if (c.step === 'rest') { restTail(st.mem); commandEnd(st.mem); worldRound(st, emit, c.key); }
  else mainTail(st, emit);
}

/** the world's optional solid-edge hook (`Mm2WorldExt.blocked`, remake-only): a forward step MM2's own passability CODE+0x9424 already refuses keeps MM2's refusal */
function solidEdge(st: Mm2State, k: number, x: number, y: number): boolean {
  const hook = st.world.ext?.blocked;
  if (!hook) return false;
  const back = k === 0xf3;
  if (!hook({ screen: st.screen, x, y, dir: back ? (st.facing + 2) & 3 : st.facing & 3, back })) return false;
  return back || passability(st.mem) === 0xffff;
}
/** a step the solid edge refuses: forward as LAB_0380 CODE+0x5918 with message 1 (the wall's: A4-31205 = 1, sound 1), back with no message, as a refused step back */
function solidRefusal(m: FlatMem, io: MlIo, k: number): number {
  if (k === 0xf2) { m.w8(A(-31205), 1); io.calls.push(['sound', [1]]); io.onCall?.('sound', [1]); }
  return 1;
}
function movement(st: Mm2State, cmd: Extract<Mm2Cmd, { kind: 'move' | 'turn' }>, emit: Emit) {
  const m = st.mem;
  syncCell(st);
  if (!mlBegin(st)) { emit('cannot-act', {}); return; }
  const k = cmd.kind === 'turn' ? (cmd.by > 0 ? 0xf1 : 0xf0) : cmd.dir === 'forward' ? 0xf2 : 0xf3;
  const io = mlIo(st, emit);
  const from = { screen: st.screen, x: m.r8(A(PX)), y: m.r8(A(PY)), snap: m.clone() };
  if (cmd.kind === 'turn') {
    dispatch(m, io, { key: k, quit: false }, k);   // the turn (CODE+0x5838) re-arms the square's events
    st.facing = Math.max(0, LETTERS.indexOf(m.r8(A(FACE))));
    emit('turn', { facing: st.facing });
  } else {
    const r = solidEdge(st, k, from.x, from.y) ? solidRefusal(m, io, k) : k === 0xf2 ? stepForward(m, io) : stepBack(m, io);
    tick(m, 1);   // the step handler's tick, blocked or not (advance_time, harness 13.7)
    if (r === 0xffff) {
      st.from = { screen: from.screen, x: from.x, y: from.y }; st.evText = [];
      emit('step', { screen: st.screen, x: m.r8(A(PX)), y: m.r8(A(PY)) });
      if (m.r8(A(-21974)) & 0x80 && !st.world.evf.length) emit('event-cell', { screen: st.screen, x: m.r8(A(PX)), y: m.r8(A(PY)) });   // no event.dat: reported only
    } else {
      emit('blocked', { x: from.x, y: from.y, facing: st.facing, why: r });
      if (k === 0xf2) lineMessage(st, r, from.snap);   // a blocked step back shows no message (20.3)
    }
  }
  commandEnd(m);
  worldRound(st, emit, k);
}

/** the blocked step's message: LAB_0380 CODE+0x5918(r) (rules10 `blocked`, harness) drawn from the memory before the step (port `lines.ts` `blockedLine`, R8) */
function lineMessage(st: Mm2State, r: number, before: FlatMem) {
  st.line = st.world.exe ? blockedLine(before, st.world.exe, r) : null;
}

/** R: the rest command CODE+0x19E20 (rules10 `restCommand`, harness), answered Y: the hirelings' pay, the ambush, the rest, advance_time(0x55), the era return */
function restCmd(st: Mm2State, emit: Emit) {
  const m = st.mem;
  syncCell(st);
  if (!mlBegin(st)) { emit('cannot-act', {}); return; }
  const io = mlIo(st, emit, [0x59]), before = m.clone();
  const r = restCommand(m, io);
  // its message line (refused on a no-rest square, unpaid hirelings, rested: CODE+0x54F2 and the text CODE+0x19D3C prints) drawn by the game's routine run whole on a copy
  // of the memory before it with the same answer (game-rules 25.2); an ambush goes on to the fight
  if (r !== 'ambush' && r !== 'no' && st.world.exe) st.line = restLine(before, st.world.exe, r);   // port `lines.ts` (R8)
  emit('rest', { result: r, interrupted: r === 'ambush', food: Array.from({ length: partyN(m) }, (_, i) => m.r8(charPtr(m, i) + 37)) });
  if (r === 'ambush') { st.cont = { step: 'rest', key: 0x52 }; startEncounter(st, emit, true); return; }
  restTail(m); commandEnd(m);
  worldRound(st, emit, 0x52);
}

/** C, D, E, M, Q, a member digit: the dispatch (rules10, harness) and then the command's own routine on the 68000 interpreter (game-rules 24.3) */
function exploreCmd(st: Mm2State, k: number, emit: Emit) {
  syncCell(st);
  if (!mlBegin(st)) { emit('cannot-act', {}); return; }
  let name: string | null = null, args: number[] = [];
  const io = mlIo(st, emit), on = io.onCall;
  io.onCall = (n, a) => { if (n in EXPLORE_CMD) { name = n; args = [...(a ?? [])]; } else on?.(n, a); };
  dispatch(st.mem, io, { key: k, quit: false }, k);
  if (name === null) { commandEnd(st.mem); worldRound(st, emit, k); return; }
  if (!st.world.exe) { emit('refused', { cmd: name, why: 'the executable is not loaded' }); commandEnd(st.mem); return; }
  st.xc = { name, entry: EXPLORE_CMD[name], args, key: k, snap: st.mem.clone(), keys: [], shown: 0, gfx: null };
  runCmd(st, emit);
}
/** the command's routine from the memory after the dispatch with the keys so far: a key wait keeps the 'command' mode (its picture for the view), the end commits the memory */
/** the command's routine run from its snapshot with the keys so far, on a copy of the memory (the map loader applied inside the run, game-rules 25.1; `st` may be a
 * view-only copy). The typed-number reader CODE+0x3EE0 runs as the game's code (game-rules 27): its keys are the routine's keys (digits, Backspace, Esc, Enter) */
function replayCmd(st: Mm2State, c: CmdWait, res?: Uint8Array) {
  const work = c.snap.clone();
  if (res) work.res = res;
  // the routines' host calls applied inside the run (game-rules 25.1): the map loader CODE+0x1B2A (the sheet's cast, CODE+0x907A / 0x6E08, after a spell changed the
  // screen) is the engine's own port on the routine's memory; the roster save CODE+0x339C keeps the roster as it is at the call (the remake's disk)
  let loaded = st.screen, moved = false, saved: Uint8Array | null = null;
  const onCall = (n: string, a: number[]) => {
    if (n === 'goto') { if (cmdGoto(st, work, loaded, a[0], a[1], a[2])) { loaded = work.r8(A(SCREEN)); moved = true; } }
    else if (n === 'rsave') saved = rosterBytes(work);
  };
  // every explore routine is a port (explore.ts, sheet.ts, ncspells.ts, automap.ts: inventory M3 / M5; R1 retired): no interpreter at run time
  if (!(c.name in PORTED)) throw new Error(`mm2: explore routine ${c.name} has no port`);
  const r: PortRun & { waitAt?: number; waitUp?: number[] } = runPort(st.world.exe!, work, c.name, c.args, c.keys, onCall);
  return { r, work, loaded, moved, saved: saved as Uint8Array | null };
}
/** the routine's memory and wait now (view only): kept from the last run, or after a restore rebuilt by a replay on a copy of the state (its maps and palette record
 * are copies: nothing of the engine's state changes) */
function cmdWaitOf(st: Mm2State, c: CmdWait): CmdAt | null {
  const hit = cmdWork.get(c);
  if (hit && hit.n === c.keys.length) return hit;
  if (!st.world.exe) return null;
  const res = c.snap.res.slice();   // the resident maps the loader may write: a copy (FlatMem.clone shares them)
  const { r, work } = replayCmd({ ...st, maps: res.subarray(0, st.maps.length), scrPal: st.scrPal ? { ...st.scrPal } : st.scrPal } as Mm2State, c, res);
  if (r.stop !== 'key') return null;
  const at: CmdAt = { n: c.keys.length, work, at: r.waitAt, line: r.line, up: r.waitUp, ctx: r.ctx };
  cmdWork.set(c, at);
  return at;
}
function runCmd(st: Mm2State, emit: Emit) {
  const c = st.xc!;
  const { r, work, loaded, moved, saved } = replayCmd(st, c);
  for (const [n, a] of r.calls.slice(c.shown)) if (n === 'sound') emit('sound', { id: a[0] });
  c.shown = Math.max(c.shown, r.calls.length);
  if (r.stop === 'key') {
    c.gfx = r.ops; c.blits = blitFiles(st, r.blits ?? []); cmdWork.set(c, { n: c.keys.length, work, at: r.waitAt, line: r.line, up: r.waitUp, ctx: r.ctx }); st.mode = 'command';
    emit('command-input', { command: c.name, ...(r.line ? { amount: true } : {}) }); return;
  }
  st.xc = null; st.mode = 'explore';
  // an interpreter error, or a fight (no explore routine reaches CODE+0x51C2: closed call-graph census, game-rules 25.1), leaves the memory as before the command
  if (r.stop !== 'done') { emit('command-error', { command: c.name, why: r.error ?? r.stop }); commandEnd(st.mem); return; }
  st.mem.win.set(work.win);
  if (moved) {   // the screen the loader made current inside the routine is the engine's now
    if (st.screen !== loaded) st.evText = [];
    st.screen = loaded; st.facing = Math.max(0, LETTERS.indexOf(st.mem.r8(A(FACE)))); syncCell(st);
    emit('command-goto', { screen: st.screen, x: st.mem.r8(A(PX)), y: st.mem.r8(A(PY)) });
  }
  if (saved) { st.disk = saved; emit('command-rsave', {}); }
  emit('command', { command: c.name, keys: c.keys.length, calls: r.calls.map(x => x[0]) });
  commandEnd(st.mem);
  worldRound(st, emit, c.key);
}
/** the map loader called by an explore routine (code): the live pages of the screen loaded so far go back to the live map first (the loader reads the neighbours'
 * pages from it; the routine has already set A4-31218 to 0xFF, so the engine's record names the screen), then rules13 `mapLoader` (harness 22.2) on the routine's memory */
function cmdGoto(st: Mm2State, m: FlatMem, from: number, sc: number, x: number, y: number): boolean {
  if (sc >= 60) return false;
  if (from < 60) { const o = from * 512; for (let i = 0; i < 256; i++) { st.maps[o + i] = m.r8(A(-21946) + i); st.maps[o + 256 + i] = m.r8(A(-21690) + i); } }
  mapLoader(m, gotoIoOn(st, m), sc, x, y);
  st.world.ext?.onScreen?.(m.r8(A(SCREEN)), st.ext ?? undefined);   // hook H4 (optional, remake-only)
  return true;
}
/** a picture handle as the engine's loader makes it (0x3C0000 + the file name's CODE offset, `gotoIo`) to the file name in the user's executable */
function handleName(st: Mm2State, h: number): string | null {
  if (!st.world.exe || h < 0x3c0000 || h >= 0x3c0000 + 0x40000) return null;
  const b = exeText(st.world.exe).code(0x100000 + h - 0x3c0000); let s = '';
  if (!b) return null;
  for (let i = 0; i < b.length && s.length < 16; i++) s += String.fromCharCode(b[i]);
  return /^[a-z0-9]+\.32$/i.test(s) ? s.toLowerCase() : null;
}
function blitFiles(st: Mm2State, b: [number, number, number, number][]): ViewBlit[] {
  const out: ViewBlit[] = [];
  for (const [h, clip, x, y] of b) { const file = handleName(st, h); if (file) out.push({ file, clip, x, y }); }
  return out;
}

/** a clip of one of the user's `.32` pictures as the game blits it (CODE+0x2367C): pixel-window coordinates (the routine adds 8 to y for the screen) */
export interface ViewBlit { file: string; clip: number; x: number; y: number }
/** the 3D view as the game draws it now (game-rules 25.4): the view redraw CODE+0x53A0 (the dark view, the indoor composer CODE+0x2ECE, the overland one
 * CODE+0x18870, the night sky CODE+0x687C) as the port `viewdraw.ts` (inventory M5, R5 retired; equal to the routine on every square of the user's maps,
 * rules23 `viewsweep`) over a copy of the memory; its clip blits, and the dark view's drawing (cell picture, page 1) */
export interface View3d { blits: ViewBlit[]; ops: GfxOp[]; dark: boolean;
  /** the night sky's stars (WritePixel at screen (x, y) in the screen palette's `pen`; the sky rectangle is filled in pen 0 before them) */
  stars?: { x: number; y: number; pen: number }[] }
const view3dCache = new WeakMap<Mm2State, { key: string; v: View3d | null }>();
export function viewPicture(st: Mm2State): View3d | null {
  if (!st.world.exe) return null;
  const m = st.mem, key = `${st.tick}|${st.mode}|${st.screen}|${m.r8(A(PX))}|${m.r8(A(PY))}|${m.r8(A(FACE))}`;
  const c = view3dCache.get(st); if (c && c.key === key) return c.v;
  const work = m.clone();
  // the start-up loads sky.32 (the name pointer A4-30774) into A4-31234 (OVL+0x660..0x66A, code); the engine's handles name the file
  if (work.r32(A(-31234)) === 0) work.w32(A(-31234), (0x3c0000 + work.r32(A(-30774)) - 0x100000) >>> 0);
  const r = runView(st.world.exe, work);
  const v: View3d = { blits: blitFiles(st, r.blits), ops: r.ops, dark: work.r8(A(-31201)) !== 0, ...(r.stars.length ? { stars: r.stars } : {}) };
  view3dCache.set(st, { key, v });
  return v;
}
/** view only, for the remaster's non-canonical 'dim darkness' option (docs/mm-classic-ui-design.md): the view the redraw would draw on this square with light
 * (the light counter A4-31147 set to 1 on a copy of the memory; the redraw reads it only for the dark test), or null when the square is not dark. The state is
 * never touched */
const litCache = new WeakMap<Mm2State, { key: string; v: View3d | null }>();
export function viewPictureLit(st: Mm2State): View3d | null {
  const d = viewPicture(st);
  if (!d?.dark) return null;
  const m = st.mem, key = `${st.tick}|${st.mode}|${st.screen}|${m.r8(A(PX))}|${m.r8(A(PY))}|${m.r8(A(FACE))}`;
  const c = litCache.get(st); if (c && c.key === key) return c.v;
  const work = m.clone();
  if (work.r32(A(-31234)) === 0) work.w32(A(-31234), (0x3c0000 + work.r32(A(-30774)) - 0x100000) >>> 0);
  work.w8(A(-31147), 1);
  const r = runView(st.world.exe!, work);
  const v: View3d = { blits: blitFiles(st, r.blits), ops: r.ops, dark: work.r8(A(-31201)) !== 0, ...(r.stars.length ? { stars: r.stars } : {}) };
  litCache.set(st, { key, v });
  return v;
}

/** S: search CODE+0x4800 and the chest screen CODE+0x1B19C (rules10, harness). The keys are replayed from the snapshot, as the event scripts are */
function searchCmd(st: Mm2State, emit: Emit) {
  syncCell(st);
  if (!mlBegin(st)) { emit('cannot-act', {}); return; }
  runChest(st, emit, st.mem.clone(), [], 0, 0x53);
}
function runChest(st: Mm2State, emit: Emit, snap: FlatMem, keys: number[], shown: number, head: number | null) {
  const m = st.mem, out: [string, Record<string, unknown>][] = [];
  let ki = 0, screen = 'none', data: Record<string, unknown> = {};
  const io: MlIo = {
    calls: [],
    key: () => { if (ki < keys.length) return keys[ki++]; throw new MlStop(); },
    onCall: (name, args) => out.push([name === 'pic' ? 'chest-picture' : name === 'sound' ? 'sound' : `chest-${name}`, { id: args[0] }]),
    ui: (what, d) => { screen = what; data = { ...data, ...d }; if (what === 'chest-detect') out.push(['chest-detect', d]); },
  };
  const gold0 = m.r32(A(-16144)), gems0 = m.r16(A(-16146)), items0 = [0, 1, 2].map(i => m.r8(A(-16156) + i));
  const flush = () => { for (const [w, d] of out.slice(shown)) emit(w, d); };
  let found: boolean;
  try { found = searchCommand(m, io); } catch (e) {
    if (!(e instanceof MlStop)) throw e;
    flush();
    st.chest = { snap, keys, shown: Math.max(shown, out.length), screen, data, head };
    st.mode = 'chest';
    emit('chest-input', { screen });
    return;
  }
  flush();
  st.chest = null; st.mode = 'explore';
  if (!found) { emit('search-nothing', {}); st.line = st.world.exe ? searchLine(snap, st.world.exe) : null; }   // CODE+0x4800 draws its own text (port `lines.ts`, R8), A4-31205 = 1 (game-rules 25.2)
  else {
    const left = [0, 1, 2].map(i => m.r8(A(-16156) + i));
    emit('search', { gold: gold0 - m.r32(A(-16144)), gems: gems0 - m.r16(A(-16146)), items: items0.filter((id, i) => id && !left[i]).map(id => st.world.itemNames[id]) });
  }
  if (!Array.from({ length: partyN(m) }, (_, i) => alive(m, i)).some(Boolean)) { partyLost(st, emit); return; }
  if (head !== null) { commandEnd(m); worldRound(st, emit, head); }
}
/** what the chest screen shows: the picture, the trap level, the detect result, and the game's own text pointers (into the code hunk: the original-mode
 * screen reads them from the user's executable) */
function chestInfo(c: ChestWait): { picture?: number; trapLevel?: number; magic?: boolean; trapped?: boolean; textPtr?: number; optionPtrs?: number[] } {
  const d = c.data;
  return { ...(typeof d.pic === 'number' ? { picture: d.pic } : {}), ...(typeof d.level === 'number' ? { trapLevel: d.level } : {}),
    ...(typeof d.text === 'number' ? { textPtr: d.text } : {}), ...(Array.isArray(d.options) ? { optionPtrs: [...d.options as number[]] } : {}),
    ...(typeof d.magic === 'boolean' ? { magic: d.magic, trapped: d.trapped as boolean } : {}) };
}
function chestKey(st: Mm2State, k: number, emit: Emit) {
  const c = st.chest!;
  st.mem.setFrom(c.snap);
  runChest(st, emit, c.snap, [...c.keys, k & 0xffff], c.shown, c.head);
}

function doorCmd(st: Mm2State, kind: 'unlock' | 'bash', char: number | undefined, emit: Emit) {
  const m = st.mem; syncCell(st);
  const cell = A(-21690) + (m.r8(A(PY)) << 4) + m.r8(A(PX)), was = m.r8(cell);
  const calls = kind === 'unlock' ? unlockDoor(m, { pickfx: 1, member: char ?? 0 }) : bashDoor(m, { pickfx: 1 });
  const opened = m.r8(cell) !== was;
  const trap = calls.some(c => c[0] === 'F1A90E');
  if (trap) { /* the trap's damage half (rules5 trapEffect): the effect id the UI picker would choose is not modelled; it is applied as effect 1 */ }
  flushPages(st); syncCell(st);
  emit(opened ? 'door-open' : 'door-holds', { by: kind, trap });
}

function trainCmd(st: Mm2State, char: number, emit: Emit) {
  const m = st.mem, ch = charPtr(m, char), lv = m.r8(ch + 0x20), gold = m.r32(ch + 0x66), hp = m.r16(ch + 0x60);
  if (m.r8(A(SCREEN)) >= 10) { emit('train-refused', { why: 'no hall here' }); return; }   // hyp: the halls are the town screens (hall tables are indexed by the screen, 14.x)
  const seen = st.world.ext?.trainHp ? trainSeen(m) : null;
  hallLoop(m, char, [0x54]);
  if (seen) trainAdjust(st, seen);   // H7 (optional, remake-only)
  const lv2 = m.r8(ch + 0x20);
  emit(lv2 > lv ? 'trained' : 'train-refused', { char, level: lv2, gold: gold - m.r32(ch + 0x66), hp: m.r16(ch + 0x60) - hp });
}

function shopBuyCmd(st: Mm2State, cmd: Extract<Mm2Cmd, { kind: 'shopBuy' }>, emit: Emit) {
  const m = st.mem, ch = charPtr(m, cmd.char);
  // a one-line shop: the stock arrays the price and buy routines read (harness 14.5); mode 0 = a plain shop [hyp for the numeric mode: only 5 (selling) and 6 (flat list) are special]
  m.w32(A(-23102), ch); m.w16(A(-23248), 0);
  m.w8(A(-23052), cmd.item); m.w8(A(-23064), 0); m.w8(A(-23070), (cmd.plus ?? 0) & 0x3f);
  m.w32(A(-23046), itemRecOf(m, cmd.item, (cmd.plus ?? 0) & 0x3f));   // MM2: A4-16126 + 20 * id (the remake-only item page: rules-mem)
  const price = shopPrice(m, 0);
  m.w32(A(-23094), price);
  const gold = m.r32(ch + 0x66);
  const msgs = buyItem(m, 0);
  emit(msgs[0] === 0 ? 'bought' : 'buy-refused', { char: cmd.char, item: cmd.item, name: st.world.itemNames[cmd.item], price, msg: msgs[0], gold: m.r32(ch + 0x66), before: gold });
}
function shopSellCmd(st: Mm2State, cmd: Extract<Mm2Cmd, { kind: 'shopSell' }>, emit: Emit) {
  const m = st.mem, ch = charPtr(m, cmd.char);
  m.w32(A(-23102), ch); m.w16(A(-23248), 5);
  for (let s = 0; s < 6; s++) { m.w8(A(-23052) + s, m.r8(ch + 0x3a + s)); m.w8(A(-23070) + s, m.r8(ch + 0x46 + s) & 0x3f); m.w32(A(-23046) + 4 * s, itemRecAt(m, m.r8(ch + 0x3a + s), ch + 0x46 + s)); m.w32(A(-23094) + 4 * s, shopPrice(m, s)); }
  const gold = m.r32(ch + 0x66), msgs = sellItem(m, cmd.slot);
  emit(msgs[0] === 0 ? 'sold' : 'sell-refused', { char: cmd.char, slot: cmd.slot, msg: msgs[0], gained: m.r32(ch + 0x66) - gold });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
const EXPLORE_CMDS = new Set<Mm2Cmd['kind']>(['move', 'turn', 'rest', 'unlock', 'bash', 'equip', 'cast', 'encounter', 'search', 'command', 'visit', 'trigger', 'takeLoot', 'shopBuy', 'shopSell', 'train', 'controlRoom', 'warp']);
export function stepState(st: Mm2State, cmds: Mm2Cmd[]): Mm2Event[] {
  const events: Mm2Event[] = [];
  for (const cmd of cmds) {
    st.tick++;
    const emit: Emit = (what, d = {}) => {
      const e = { tick: st.tick, what, ...d };
      events.push(e);
      if (ROSTER_SAVES.has(what)) st.disk = rosterBytes(st.mem);   // the game writes roster.dat here: the copy the game-over routine reads back
      const t = describeEvent(e);
      if (t && what !== 'event-input' && what !== 'service-input' && what !== 'chest-input' && what !== 'command-input' && what !== 'sound') { st.msgLog.push({ tick: st.tick, text: t }); if (st.msgLog.length > 16) st.msgLog.shift(); }
    };
    const m = st.mem;
    if (st.mode === 'over') {
      // the game-over window waits for Enter (CODE+0x428A with 0x0D); nothing else is read
      if (cmd.kind === 'answer' && (cmd.key & 0xff) === 0x0d) gameOverEnd(st, emit); else emit('refused', { cmd: cmd.kind, why: 'game over' });
      continue;
    }
    const needs = (modes: Mode[]) => { if (modes.includes(st.mode)) return true; emit('refused', { cmd: cmd.kind, why: st.mode }); return false; };
    // the main loop's head tests the party before it reads a key (LAB_00FB, rules10 `loopHead`, harness 20): nobody able -> the game-over routine. The engine
    // can come back to 'explore' without passing the head (a fight's end, an event's), so the test runs here before an explore command (fuzz audit
    // `mm2-fuzz-fled-party`: a debug encounter with nobody able ran the monsters' target pick CODE+0x103BA, which never ends without a target)
    if (st.mode === 'explore' && partyN(m) > 0 && !partyAble(m) && EXPLORE_CMDS.has(cmd.kind)) { partyLost(st, emit); emit('refused', { cmd: cmd.kind, why: 'game over' }); continue; }
    switch (cmd.kind) {
      case 'move': case 'turn': if (needs(['explore'])) movement(st, cmd, emit); break;
      case 'rest': if (needs(['explore'])) restCmd(st, emit); break;
      case 'unlock': case 'bash': if (needs(['explore'])) doorCmd(st, cmd.kind, cmd.kind === 'unlock' ? cmd.char : undefined, emit); break;
      case 'equip': if (needs(['explore'])) { const calls = equipCommand(m, charPtr(m, cmd.char), { keys: [], picks: [0x41 + cmd.slot], kills: [] }); emit('equip', { char: cmd.char, msg: calls.filter(c => c[0] === 'msg').map(c => c[1][0]) }); } break;
      case 'cast': if (needs(['explore', 'battle'])) {
        // debug in battle (the game casts through the menu's C, `battleKey`): only between rounds, outside the turn order
        if (st.bk?.keys.length) { emit('refused', { cmd: 'cast', why: 'a round is under way' }); break; }
        if (st.bk) { m.win.set(st.bk.snap.win); st.bk = null; }   // the round opened up to its first question (openRound) is taken back: the cast comes before it
        m.w8(A(MODE), st.mode === 'battle' ? 2 : 0); castParty(st, cmd.char, cmd.spell, cmd.target ?? 0, emit);
        if (st.mode === 'explore') followScreen(st); else openRound(st, emit);
      } break;
      case 'encounter': if (needs(['explore'])) startEncounter(st, emit); break;
      case 'prompt': if (needs(['prompt'])) answerPrompt(st, cmd, emit); break;
      case 'promptKey': if (needs(['prompt'])) promptKeys(st, [cmd.key], emit); break;
      case 'round': if (st.mode === 'event' && st.hz) hazardKey(st, 0x20, emit); else if (st.mode === 'event') answerEvent(st, 0x20, emit); else if (needs(['battle'])) runRound(st, cmd.orders ?? [], emit); break;
      case 'battleKey': if (needs(['battle'])) battleKey(st, typeof cmd.key === 'string' ? cmd.key.charCodeAt(0) & 0xff : cmd.key & 0xffff, emit); break;
      case 'answer': if (st.mode === 'chest') chestKey(st, cmd.key, emit); else if (st.mode === 'event' && st.hz) hazardKey(st, cmd.key, emit); else if (needs(['event', 'service'])) answerEvent(st, cmd.key, emit); break;
      case 'search': if (needs(['explore'])) searchCmd(st, emit); break;
      case 'command': if (needs(['explore'])) exploreCmd(st, (typeof cmd.key === 'string' ? cmd.key.toUpperCase().charCodeAt(0) : cmd.key) & 0xff, emit); break;
      case 'cmdKey': if (needs(['command'])) { st.xc!.keys.push(typeof cmd.key === 'string' ? cmd.key.charCodeAt(0) & 0xff : cmd.key & 0xffff); runCmd(st, emit); } break;
      case 'chestKey': if (needs(['chest'])) chestKey(st, cmd.key, emit); break;
      case 'svcKey': if (needs(['service'])) answerEvent(st, typeof cmd.key === 'string' ? cmd.key.charCodeAt(0) & 0xff : cmd.key & 0xffff, emit); break;
      case 'visit': if (needs(['explore'])) vmRun(st, m.clone(), [], 0, emit, cmd.service); break;
      case 'trigger': if (needs(['explore'])) { syncCell(st); m.w8(A(-31058), 1); eventLoop(st, emit); } break;
      case 'answerLine': if (st.mode === 'event' && st.hz) hazardKey(st, 0x20, emit); else if (needs(['event', 'service'])) answerEvent(st, Array.from(cmd.text.slice(0, 10), c => c.charCodeAt(0) & 0xff), emit); break;
      case 'takeLoot': if (needs(['explore'])) takeLoot(st, cmd.char, emit); break;
      // debug: one-item shop and a direct training call (the real flows are the 'svcKey' commands of the services above)
      case 'shopBuy': if (needs(['explore'])) shopBuyCmd(st, cmd, emit); break;
      case 'shopSell': if (needs(['explore'])) shopSellCmd(st, cmd, emit); break;
      case 'train': if (needs(['explore'])) trainCmd(st, cmd.char, emit); break;
      case 'menu': case 'feKey': if (needs(['front'])) frontCmd(st, cmd, emit); break;
      case 'ctlKey': case 'ctlWait': if (needs(['control'])) controlCmd(st, cmd, emit); break;
      case 'controlRoom': if (needs(['explore'])) { if (st.world.secret) openControl(st, { site: 'service', deferred: false, pos: -1, svc: 'svc253' }, emit); else emit('refused', { cmd: 'controlRoom', why: 'no executable' }); } break;
      case 'warp': if (needs(['explore'])) { flushPages(st); enterScreen(st, cmd.screen, cmd.x ?? (st.world.attrib[cmd.screen].entryCoord & 15), cmd.y ?? (st.world.attrib[cmd.screen].entryCoord >> 4), cmd.facing ?? 0); emit('warp', { screen: cmd.screen }); } break;
    }
  }
  return events;
}
/** a spell may have moved the party (Teleport, Town Portal, Surface ...): the position bytes are the truth, reload the pages when the screen changed */
function followScreen(st: Mm2State) {
  const m = st.mem, sc = m.r8(A(SCREEN));
  if (sc < 60 && sc !== st.screen) { const x = m.r8(A(PX)), y = m.r8(A(PY)); m.w8(A(SCREEN), st.screen); flushPages(st); enterScreen(st, sc, x, y, st.facing); }
  else syncCell(st);
}

function takeLoot(st: Mm2State, char: number, emit: Emit) {
  const m = st.mem, ch = charPtr(m, char);
  const taken: number[] = [];
  for (const l of [...st.loot]) {
    let k = 0; while (k < 6 && m.r8(ch + 0x3a + k) !== 0) k++;
    if (k === 6) break;
    m.w8(ch + 0x3a + k, l.id); m.w8(ch + 0x40 + k, l.uses); m.w8(ch + 0x46 + k, l.flags);   // hyp: the hand-over (UI) puts the rolled charge byte in the flag slot, the use count in the charge slot
    taken.push(l.id); st.loot.splice(st.loot.indexOf(l), 1);
  }
  emit('loot-taken', { char, items: taken.map(id => st.world.itemNames[id]) });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** an item as the view shows it: id, charges and flag byte (plus count = flags & 0x3F; 0xFF = cursed, equip rules 13.6) */
export interface Mm2Item { id: number; name: string; charges: number; flags: number; plus: number; cursed: boolean; /** the slot (0-5) in the member's six (equipped 1-6, backpack A-F) */ slot?: number }
export interface Mm2Member {
  slot: number; roster: number; hireling: boolean;
  name: string; cls: string; clsId: number; race: number; sex: number; align: number; alignBase: number; age: number; town: number;
  level: number; xp: number; hp: number; maxHp: number; baseHp: number; sp: number; maxSp: number; spellLevel: number; thievery: number;
  /** might, intellect, personality, endurance, speed, accuracy, luck: the working value (+0x6B.. / +0x73) and the base (+0x10.. / +0x27) */
  stats: { cur: number[]; base: number[] };
  gems: number; gold: number; food: number; ac: number;
  cond: number; conds: string[]; alive: boolean; able: boolean;
  spells: number[];
  /** +0x72: the highest level the spell picker CODE+0x79C6 takes as its level key (1..this) */
  spellCap: number;
  equipped: string[]; pack: string[]; equippedItems: Mm2Item[]; packItems: Mm2Item[];
}
/** a key the open service accepts now, and what it does there */
export interface Mm2SvcKey { key: string; label: string }
export interface Mm2ServiceView {
  name: ServiceName | Service2Name; screen: string; visit: boolean;
  /** what the routine waits for: a key, or a typed number (the teleport square's x and y, service 126) */
  need: 'key' | 'line';
  /** at a typed number: the digits the game's reader CODE+0x3EE0 holds and its maxlen (game-rules 28) */
  line?: { text: string; max: number };
  /** the routine's own report for its screen (rules12 `ui`: the member, prices, the item handed out, ...) */
  data: Record<string, unknown>;
  /** the member the screen acts for (party slot) */
  member: number | null;
  /** a message the routine shows and waits on (any key goes on) */
  message: { n: number; text: string } | null;
  training?: { eligible: boolean; cost: number | null; need: number; level: number; xp: number };
  temple?: { heal: number; align: number; donate: number; spells: { spell: number; level: number; cost: number }[] } | { hireling: true };
  guild?: { isMember: boolean; spells: { spell: number; level: number; cost: number }[] };
  shop?: { mode: number | null; list: string | null; stock: (Mm2Item & { price: number })[] };
  keys: Mm2SvcKey[];
  /** the service's own screen as drawn by its routine (game-rules 24): replay over the explore screen (`cpu.ts` GfxPages.replay); null without the executable */
  gfx: GfxOp[] | null;
}
export interface Mm2View {
  tick: number; mode: Mode;
  pose: { screen: number; x: number; y: number; facing: number };
  outdoor: boolean;
  /** the wall field in front of the party in the current screen: page-0 code (0 open, 1 wall, 2 door, 3 torch wall) and whether it is blocked (page 1) */
  ahead: { code: number; blocked: boolean; locked: boolean };
  clock: { day: number; year: number; sub: number };
  party: Mm2Member[];
  prompt: Prompt | null;
  battle: { round: number; melee: number; queued: number; monsters: { slot: number; id: number; name: string; hp: number; status: number }[];
    /** the party command menu: the member it asks, the prompt (menu, target, level, spell, item, place, protection, cast) and the orders the member may give; keys given this round */
    menu: BattleAsk | null; keys: number;
    /** the keys the round's menu has taken so far (the replay's script, oldest first; view only: the remaster finds the level key of a spell pick in it) */
    keyLog?: number[] } | null;
  /** the spell picker's level table (CODE+0x79C6): per level 1..9 the first spell (A4-29662) and the count (A4-29653) of each school's 48 */
  spellTable?: { base: number; count: number }[];
  /** the auto-map of the current screen (view only): `seen` = per row y (0 = south) the squares the view redraw marked in A4-20300 (bit x set = the game's bit word
   * A4-30190[x] is set in the row's word), `cells` = the screen's visual page A4-21946 (y * 16 + x: W bits 0-1, S 2-3, E 4-5, N 6-7; 0 open, 1 wall, 2 door, 3 torch) */
  automap?: { screen: number; seen: number[]; cells: number[] };
  loot: { id: number; name: string }[];
  /** an explore command waiting for a key (game-rules 24.3): its routine's picture (replay over the explore screen) */
  command?: { name: string; keys: number; gfx: GfxOp[] | null; /** its clip blits (M: the auto-map tiles of the area's picture, 25.5) */ blits: ViewBlit[];
    /** the routine waits in the typed-number reader CODE+0x3EE0 (game-rules 27): the digits it holds, its maxlen (the game echoes them itself in `gfx`) */
    amount?: TypedNumber & { max: number };
    /** the party in the routine's working memory at the wait (what its screen shows; committed when the routine ends) */ party?: Mm2Member[] } | null;
  /** the main loop's message line as the game draws it (a blocked step, the water hazard; game-rules 24.4), while the status line waits to be redrawn */
  line?: GfxOp[] | null;
  /** the found buffer (A4-16144 gold, -16146 gems, -16156 items): what Search would hand over here; a step empties it */
  found: { gold: number; gems: number; items: { id: number; name: string }[] };
  /** the chest screen waiting: 'chest' (1 open, 2 disarm, 3 detect, 4 leave), 'chest-pick' (a member digit, Esc), 'chest-open' (any key after the hand-over);
   * the trap level and the detect result when known */
  chest: { screen: string; picture?: number; trapLevel?: number; magic?: boolean; trapped?: boolean; textPtr?: number; optionPtrs?: number[] } | null;
  gameOver: boolean;
  /** the game-over routine's own picture (CODE+0x14106 up to its wait for Enter, port `lines.ts` (R6), harness `gameover`, game-rules 29.3); null without the
   * user's executable */
  gameOverGfx?: GfxOp[] | null;
  /** the event message area (the user's own event.dat text) and what a waiting script needs */
  event?: { text: string[]; need: 'key' | 'line' | null; /** the water hazard's message waits (the string at CODE+0x121C on the message line) */ hazard?: boolean };
  /** the town service open now ('service' mode) */
  service: Mm2ServiceView | null;
  /** the message stream: the last lines the engine described (events, service messages), oldest first */
  messages: { tick: number; text: string }[];
  /** the front-end screen open ('front' mode) and the keys it has taken */
  front?: { screen: FeScreen; keys: number } | null;
  /** the control room waiting ('control' mode): 'word' (the typed word), 'timed' (the timed prompt; `time` the units left, 60,000 a minute), 'closing' (the closing pictures) */
  control?: { phase: string; time: number; keys: number } | null;
}

/** the auto-map bits and the visual page of the current screen (the M routine CODE+0x223A reads the same: game-rules 25.5) */
function automapView(m: FlatMem): Mm2View['automap'] {
  const sc = m.r8(A(SCREEN)), seen: number[] = [], cells: number[] = [];
  for (let y = 0; y < 16; y++) {
    const w = m.r16(A(-20300) + sc * 32 + y * 2);
    let row = 0;
    for (let x = 0; x < 16; x++) if (w & m.r16(A(-30190) + x * 2)) row |= 1 << x;
    seen.push(row);
  }
  for (let i = 0; i < 256; i++) cells.push(m.r8(A(-21946) + i));
  return { screen: sc, seen, cells };
}
/** the party as the waiting routine's memory holds it (its equips, removes and trades are committed only when it ends; after a restore rebuilt by a view-only replay,
 * game-rules 27.3), and the typed-number reader's line when the routine waits in it (27) */
function cmdParty(st: Mm2State, c: CmdWait): { party?: Mm2Member[]; amount?: TypedNumber & { max: number } } {
  const w = cmdWaitOf(st, c);
  if (!w) return {};
  const ws = { ...st, mem: w.work } as Mm2State;
  return { party: Array.from({ length: partyN(w.work) }, (_, i) => memberView(ws, i)), ...(w.line ? { amount: { ...typedNumber(w.line.keys, w.line.max), max: w.line.max } } : {}) };
}

/** condition byte +0x26 -> names (bits from the game's own messages paired with the harnessed masks, game-rules 11.3; 0x80 and above: 0x81 dead, 0xFF eradicated, others dead or stone [hyp]) */
export function conditionNames(c: number): string[] {
  if (c >= 0x80) return [c === 0x81 ? 'dead' : c === 0xff ? 'eradicated' : 'stone'];
  const names = ['cursed', 'silenced', 'diseased', 'poisoned', 'asleep', 'paralyzed', 'unconscious'];
  return names.filter((_, i) => c & (1 << i));
}
/** the stat byte pairs (working, base) in the creation order (rules5 build: might, intellect, personality, endurance, speed, accuracy, luck) */
const STAT_PAIRS: [number, number][] = [[0x6b, 0x10], [0x6c, 0x11], [0x6d, 0x12], [0x73, 0x27], [0x6e, 0x13], [0x6f, 0x14], [0x70, 0x15]];

function itemsAt(st: Mm2State, ch: number, base: number): Mm2Item[] {
  const m = st.mem, out: Mm2Item[] = [];
  for (let i = 0; i < 6; i++) {
    const id = m.r8(ch + base + i);
    if (id === 0) continue;
    const flags = m.r8(ch + base + 12 + i);
    out.push({ id, name: itemName(st.world, id, flags) ?? `#${id}`, charges: m.r8(ch + base + 6 + i), flags, plus: flags & 0x3f, cursed: flags === 0xff, slot: i });
  }
  return out;
}
function memberView(st: Mm2State, i: number): Mm2Member {
  const m = st.mem, ch = charPtr(m, i), roster = s16(m.r16(A(PSLOTS) + 2 * i));
  const nm = Array.from({ length: 11 }, (_, k) => m.r8(ch + k)).filter(c => c >= 0x20 && c < 0x7f).map(c => String.fromCharCode(c)).join('').trim();
  const cond = m.r8(ch + 38);
  const equippedItems = itemsAt(st, ch, 0x28), packItems = itemsAt(st, ch, 0x3a);
  const name = (its: Mm2Item[]) => its.filter(q => q.id !== 0xff).map(q => q.name);
  return {
    slot: i, roster, hireling: roster >= 24,
    name: nm, cls: CLASS_NAMES[m.r8(ch + 15)] ?? '?', clsId: m.r8(ch + 15), race: m.r8(ch + 0x0e), sex: m.r8(ch + 0x0c), align: m.r8(ch + 0x6a), alignBase: m.r8(ch + 0x0d),
    age: m.r8(ch + 0x21), town: m.r8(ch + 0x0b) & 0x7f,
    level: m.r8(ch + 0x20), xp: m.r32(ch + 0x62), hp: m.r16(ch + 0x5e), maxHp: m.r16(ch + 0x74), baseHp: m.r16(ch + 0x60), sp: m.r16(ch + 0x58), maxSp: m.r16(ch + 0x5a),
    spellLevel: m.r8(ch + 0x23), thievery: m.r8(ch + 0x1e),
    stats: { cur: STAT_PAIRS.map(([c]) => m.r8(ch + c)), base: STAT_PAIRS.map(([, b]) => m.r8(ch + b)) },
    gems: m.r16(ch + 0x5c), gold: m.r32(ch + 0x66), food: m.r8(ch + 0x25), ac: m.r8(ch + 0x24),
    cond, conds: conditionNames(cond), alive: cond < 0x80, able: cond < 0x10,
    spells: knownSpells(m, i), spellCap: m.r8(ch + 0x72),
    equipped: name(equippedItems), pack: name(packItems), equippedItems, packItems,
  };
}
const SHOP_LISTS = ['', 'list 1', 'list 2', 'list 3', 'list 4', 'sell', 'examine'];
const digitKeys = (st: Mm2State, ok: (i: number) => boolean): Mm2SvcKey[] =>
  Array.from({ length: partyN(st.mem) }, (_, i) => i).filter(ok).map(i => ({ key: String(i + 1), label: `member ${i + 1}` }));
/** the open service as the UI layer needs it: its screen, the member, the prices it computed (from the routine's own ui reports), the keys it accepts now */
function serviceView(st: Mm2State, w: SvcWait): Mm2ServiceView {
  const m = st.mem, d = w.data;
  const real = (i: number) => s16(m.r16(A(PSLOTS) + 2 * i)) < 24;
  const two = !(w.name in SERVICE_ENTRY);
  const v: Mm2ServiceView = { name: w.name, screen: w.screen, visit: w.visit, member: typeof d.member === 'number' ? d.member : typeof d.buyer === 'number' ? d.buyer : null,
    message: w.msg !== null ? { n: w.msg, text: two ? `message ${w.msg}` : serviceMessage(w.name as ServiceName, w.msg, w.lastKey, d.mode as number | undefined) } : null, keys: [],
    need: st.ev?.need ?? 'key', data: { ...d }, gfx: w.gfx ?? null };
  const esc = { key: 'Esc', label: 'leave' };
  if (two) {
    // the services of game-rules 21.7 (rules12): their routines filter the keys themselves; the view offers the keys they read (letters, digits, Y / N, Space, Esc)
    if (v.need === 'line') {
      // the typed number (service 126): the digits the game's reader holds (game-rules 28); its keys are digits, Backspace, Enter and Esc
      const last = st.ev?.answers[st.ev.answers.length - 1];
      v.line = { text: openLine(last) ? typedNumber((last as number[]).slice(1), TELE_MAXLEN).text : '', max: TELE_MAXLEN };
      v.keys = [];
    }
    else v.keys = [...'ABCDEFG'.split('').map(k => ({ key: k, label: k })), ...Array.from({ length: 8 }, (_, i) => ({ key: String(i + 1), label: String(i + 1) })),
      { key: 'Y', label: 'yes' }, { key: 'N', label: 'no' }, { key: 'Space', label: 'continue' }, esc];
    return v;
  }
  if (v.message) v.keys = [{ key: 'Space', label: 'continue' }];
  else if (w.screen === 'door') v.keys = [{ key: 'Y', label: 'enter' }, { key: 'N', label: 'leave' }];
  else if (w.screen === 'training') {
    const ch = charPtr(m, v.member ?? 0);
    v.training = { eligible: !!d.eligible, cost: (d.cost as number | null) ?? null, need: d.need as number, level: m.r8(ch + 0x20), xp: m.r32(ch + 0x62) };
    v.keys = [...(d.eligible ? [{ key: 'T', label: 'train' }] : []), { key: 'G', label: 'character sheet' }, ...digitKeys(st, () => true), esc];
  } else if (w.screen === 'temple') {
    const sp = (d.spells as { spell: number; cost: number }[]).map(x => ({ ...x, level: spellLevelOf(m, x.spell) }));
    v.temple = { heal: d.heal as number, align: d.align as number, donate: d.donate as number, spells: sp };
    v.keys = [...(d.heal ? [{ key: 'A', label: 'heal' }] : []), ...(d.align ? [{ key: 'B', label: 'restore alignment' }] : []), ...(d.donate ? [{ key: 'C', label: 'donate' }] : []),
      ...sp.map((x, j) => ({ key: 'DEF'[j], label: `learn spell ${x.spell}` })), { key: 'G', label: 'character sheet' }, ...digitKeys(st, i => i !== v.member), esc];
  } else if (w.screen === 'temple-hireling') { v.temple = { hireling: true }; v.keys = [...digitKeys(st, () => true), esc]; }
  else if (w.screen === 'guild') {
    const sp = (d.spells as { spell: number; cost: number }[]).map(x => ({ ...x, level: spellLevelOf(m, x.spell) }));
    v.guild = { isMember: !!d.isMember, spells: sp };
    v.keys = [...(d.isMember ? sp.map((x, j) => ({ key: 'ABCD'[j], label: `learn spell ${x.spell}` })) : []), { key: 'G', label: 'character sheet' }, ...digitKeys(st, i => i !== v.member && real(i)), esc];
  } else if (w.screen === 'shop' || w.screen === 'shop-list') {
    const mode = w.screen === 'shop-list' ? d.mode as number : null;
    const stock = w.screen === 'shop-list' ? (d.slots as { id: number; charges: number; plus: number; price: number }[]).map(q => ({ id: q.id, name: q.id ? st.world.itemNames[q.id] ?? `#${q.id}` : '', charges: q.charges, flags: q.plus, plus: q.plus, cursed: false, price: q.price })) : [];
    v.shop = { mode, list: mode ? SHOP_LISTS[mode] : null, stock };
    v.keys = w.screen === 'shop'
      ? [{ key: 'A', label: 'list 1' }, { key: 'B', label: 'list 2' }, { key: 'C', label: 'list 3' }, { key: 'D', label: 'list 4' }, { key: 'E', label: 'sell' }, { key: 'F', label: 'examine' }, { key: 'G', label: 'character sheet' }, ...digitKeys(st, i => i !== v.member && real(i)), esc]
      : [...stock.map((q, j) => ({ q, j })).filter(x => x.q.id).map(x => ({ key: 'ABCDEF'[x.j], label: `${mode === 5 ? 'sell' : mode === 6 ? 'examine' : 'buy'} ${x.q.name} (${x.q.price})` })), { key: 'G', label: 'character sheet' }, ...digitKeys(st, i => i !== v.member && real(i)), { key: 'Esc', label: 'back' }];
  } else if (w.screen === 'examine') v.keys = [{ key: 'Esc', label: 'back' }];
  return v;
}

export const Mm2Engine: Engine<Mm2World, Mm2State, Mm2Cmd, Mm2Event, Mm2View> = {
  id: 'mm2',
  /** turn based: nothing happens without a command; `tickMs` is only the shell's input polling period */
  timing: { tickMs: 100, mode: 'turn' },
  detect(files: FileSet): Detection | null {
    for (const [n, size] of Object.entries(REQUIRED)) if (files.size(n) !== size) return null;
    const exe = files.read('mm2');
    if (exe && (exe[0] !== 0 || exe[1] !== 0 || exe[2] !== 3 || exe[3] !== 0xf3)) return null;
    return { engine: 'mm2', variant: 'amiga', title: 'Might and Magic II: Gates to Another World (Amiga)', evidence: Object.entries(REQUIRED).map(([n, s]) => `${n} ${s} bytes`) };
  },
  load(files: FileSet, variant: string): Mm2World {
    if (variant !== 'amiga') throw new Error(`mm2: unknown variant ${variant}`);
    const get = (n: string) => { const b = files.read(n); if (!b) throw new Error(`mm2: ${n} missing`); return b; };
    const attribRaw = get('attrib.dat'), monstersRaw = get('monsters.dat'), itemsRaw = get('items.dat');
    return {
      img: dataImage(get('mm2')), map: get('map.dat'), attribRaw, attrib: decodeAttrib(attribRaw), monstersRaw, itemsRaw, spellsRaw: get('spells.dat'), rosterRaw: get('roster.dat'),
      monsterNames: decodeMonsters(monstersRaw).map(r => r.name), itemNames: decodeItems(itemsRaw).map(r => r.name),
      evf: files.has('event.dat') ? (files.read('event.dat') ?? new Uint8Array(0)) : new Uint8Array(0),
      globe: files.has('globe.32') ? (files.read('globe.32') ?? undefined) : undefined,
      secret: ctlSecret(get('mm2')), exe: get('mm2'),
      strdat: files.has('str.dat') ? (files.read('str.dat') ?? undefined) : undefined,
    };
  },
  newGame(world, seed, opts?: unknown) { return newGameState(world, seed, opts as Mm2NewGame | undefined); },
  step: stepState,
  view(st): Mm2View {
    const m = st.mem, n = partyN(m);
    const x = m.r8(A(PX)), y = m.r8(A(PY)), sc = st.screen, f = setFacing(st.facing);
    const cell = m.r8(A(-21946) + (y << 4) + x), col = m.r8(A(-21690) + (y << 4) + x);
    const code = (cell & f.mask) >> f.shift;
    const calendar = A(-31198) + 2 * s16(m.r16(A(-31158)));
    return {
      tick: st.tick, mode: st.mode, pose: { screen: sc, x, y, facing: st.facing }, outdoor: m.r8(A(OUTDOOR)) === 1,
      ahead: { code, blocked: collisionBlocked(col, st.facing), locked: code === 2 && collisionBlocked(col, st.facing) },
      clock: { day: m.r16(calendar), year: m.r16(A(-31178) + 2 * s16(m.r16(A(-31158)))), sub: m.r16(A(-31156)) },
      party: Array.from({ length: n }, (_, i) => memberView(st, i)),
      prompt: st.prompt,
      battle: st.mode === 'battle' ? { round: st.round, melee: m.r8(A(-1316)), queued: Math.max(0, m.r8(A(MCOUNT)) - 10), monsters: monsters(m).map(q => ({ ...q, name: st.world.monsterNames[q.id] ?? `#${q.id}` })),
        menu: st.bwait ?? null, keys: st.bk?.keys.length ?? 0, keyLog: [...(st.bk?.keys ?? [])] } : null,
      spellTable: Array.from({ length: 9 }, (_, lv) => ({ base: m.r8(A(-29662) + lv), count: m.r8(A(-29653) + lv) })),
      automap: automapView(m),
      loot: st.loot.map(l => ({ id: l.id, name: st.world.itemNames[l.id] })),
      found: { gold: m.r32(A(-16144)), gems: m.r16(A(-16146)), items: [0, 1, 2].map(i => [m.r8(A(-16156) + i), m.r8(A(-16153) + i)]).filter(([id]) => id).map(([id, fl]) => ({ id, name: itemName(st.world, id, fl) })) },
      chest: st.mode === 'chest' && st.chest ? { screen: st.chest.screen, ...chestInfo(st.chest) } : null,
      gameOver: st.mode === 'over',
      gameOverGfx: st.mode === 'over' ? gameOverPicture(st) : null,
      event: { text: [...st.evText], need: st.hz ? 'key' : st.ev && !st.svc ? st.ev.need : null, ...(st.hz ? { hazard: true } : {}) },
      service: st.svc ? serviceView(st, st.svc) : null,
      line: (st.mode === 'explore' || (st.mode === 'event' && st.hz)) && st.line && m.r8(A(-31205)) ? st.line : null,
      command: st.mode === 'command' && st.xc ? { name: st.xc.name, keys: st.xc.keys.length, gfx: st.xc.gfx, blits: st.xc.blits ?? [], ...cmdParty(st, st.xc) } : null,
      messages: [...st.msgLog],
      front: st.mode === 'front' && st.fe ? { screen: st.fe.screen, keys: st.fe.keys.length } : null,
      control: st.mode === 'control' && st.ctl ? { phase: st.ctl.phase, time: m.r32(A(-31050)), keys: st.ctl.keys.length } : null,
    };
  },
  save(st): Uint8Array {
    const ev = st.ev ? { snap: b64(st.ev.snap.win), answers: st.ev.answers, need: st.ev.need, which: st.ev.which, shown: st.ev.shown, visit: st.ev.visit, visitArg: st.ev.visitArg, ...(st.ev.extSnap ? { extSnap: b64(st.ev.extSnap) } : {}) } : null;
    const chest = st.chest ? { ...st.chest, snap: b64(st.chest.snap.win) } : null;
    const o = { v: 2, seed: st.seed, tick: st.tick, facing: st.facing, mode: st.mode, prompt: st.prompt, round: st.round, loot: st.loot, chest, cont: st.cont ?? null, screen: st.screen, from: st.from, mem: b64(st.mem.win), maps: b64(st.maps), ev, evBattle: st.evBattle, evText: st.evText, svc: st.svc, msgLog: st.msgLog,
      fe: st.fe ? { screen: st.fe.screen, snap: b64(st.fe.snap.win), keys: st.fe.keys, shown: st.fe.shown } : null,
      bk: st.bk ? { snap: b64(st.bk.snap.win), keys: st.bk.keys, shown: st.bk.shown } : null, bwait: st.bwait ?? null,
      ctl: st.ctl ? { snap: b64(st.ctl.snap.win), keys: st.ctl.keys, shown: st.ctl.shown, tag: st.ctl.tag, phase: st.ctl.phase } : null,
      hz: st.hz ? { snap: b64(st.hz.snap.win), k: st.hz.k } : null, xc: st.xc ? { ...st.xc, snap: b64(st.xc.snap.win) } : null, line: st.line ?? null, disk: st.disk ? b64(st.disk) : null, scrPal: st.scrPal ?? null, ...(st.ext ? { ext: b64(st.ext) } : {}) };
    return new TextEncoder().encode(JSON.stringify(o));
  },
  restore(world, bytes): Mm2State {
    const o = JSON.parse(new TextDecoder().decode(bytes));
    if (o.v !== 1 && o.v !== 2) throw new Error('mm2: unknown save version');
    const maps = unb64(o.maps), res = mapBuffer(maps);
    const mem = loadMem(world, res);
    mem.win.set(unb64(o.mem)); wireResident(mem, world, res);
    let ev: EvWait | null = null;
    if (o.ev) { const snap = loadMem(world, res); snap.win.set(unb64(o.ev.snap)); wireResident(snap, world, res); ev = { snap, answers: o.ev.answers, need: o.ev.need, which: o.ev.which, shown: o.ev.shown, ...(o.ev.visit ? { visit: o.ev.visit, visitArg: o.ev.visitArg ?? 0 } : {}), ...(o.ev.extSnap ? { extSnap: unb64(o.ev.extSnap) } : {}) }; }
    let fe: FeWait | null = null;
    if (o.fe) { const snap = loadMem(world, res); snap.win.set(unb64(o.fe.snap)); wireResident(snap, world, res); fe = { screen: o.fe.screen, snap, keys: o.fe.keys, shown: o.fe.shown }; }
    let chest: ChestWait | null = null;
    if (o.chest) { const snap = loadMem(world, res); snap.win.set(unb64(o.chest.snap)); wireResident(snap, world, res); chest = { ...o.chest, snap }; }
    let bk: BattleWait | null = null;
    if (o.bk) { const snap = loadMem(world, res); snap.win.set(unb64(o.bk.snap)); wireResident(snap, world, res); bk = { snap, keys: o.bk.keys, shown: o.bk.shown }; }
    let ctl: CtlWait | null = null;
    if (o.ctl) { const snap = loadMem(world, res); snap.win.set(unb64(o.ctl.snap)); wireResident(snap, world, res); ctl = { snap, keys: o.ctl.keys, shown: o.ctl.shown, tag: o.ctl.tag, phase: o.ctl.phase }; }
    let hz: { snap: FlatMem; k: number } | null = null;
    if (o.hz) { const snap = loadMem(world, res); snap.win.set(unb64(o.hz.snap)); wireResident(snap, world, res); hz = { snap, k: o.hz.k }; }
    let xc: CmdWait | null = null;
    if (o.xc) { const snap = loadMem(world, res); snap.win.set(unb64(o.xc.snap)); wireResident(snap, world, res); xc = { ...o.xc, snap }; }
    const st: Mm2State = { world, seed: o.seed, tick: o.tick, mem, maps: res.subarray(0, maps.length), facing: o.facing, mode: o.mode, prompt: o.prompt, round: o.round, loot: o.loot ?? [], chest, cont: o.cont ?? null, screen: o.screen, from: o.from, ev, evBattle: o.evBattle ?? null, evText: o.evText ?? [], svc: o.svc ?? null, msgLog: o.msgLog ?? [], fe, bk, bwait: o.bwait ?? null, ctl, hz, xc, line: o.line ?? null, disk: o.disk ? unb64(o.disk) : null, scrPal: o.scrPal ?? null };
    if (o.ext) st.ext = unb64(o.ext); else if (world.ext?.initState) st.ext = world.ext.initState();   // H2
    // a battle saved before game-rules 21 (no menu wait recorded): who the menu asks first
    if (st.mode === 'battle' && !o.bk && o.bwait === undefined) st.bwait = peekRound(st);
    // version 1 (before game-rules 20): the map loader's area bytes, the neighbour pages and the view cells were not kept; fill them in (the wandering-roll option is dropped)
    if (o.v === 1 && o.mode !== 'front') { screenBytes(st); syncCell(st); }
    // a game started without the front end before the fix of 2026-12-08 (the pop-ups' pens were the DATA hunk's): the pair the front end leaves (front.ts `playPens`)
    if (o.mode !== 'front') for (const x of [mem, ev?.snap, chest?.snap, bk?.snap, ctl?.snap, hz?.snap, xc?.snap]) if (x) fixPlayPens(x);
    return st;
  },
  coverage(): CoverageRow[] { return COVERAGE; },
};

/** collision byte `col` blocks a step in direction `facing` (0 N, 1 E, 2 S, 3 W): page-1 bit pairs are W,S,E,N = bits 0, 2, 4, 6 (0x55 mask) */
const collisionBlocked = (col: number, facing: number) => ((col >> [6, 4, 2, 0][facing & 3]) & 1) !== 0;

export function describeEvent(e: Mm2Event): string {
  const n = (c: unknown) => `member ${(c as number) + 1}`;
  switch (e.what) {
    case 'step': return `steps to (${e.x},${e.y})`;
    case 'blocked': return e.why === 5 ? 'the party lacks the skill to go there' : e.why === 6 ? 'the water is too deep to cross' : 'the way is blocked';
    case 'turn': return `turns ${'NESW'[e.facing as number]}`;
    case 'encounter': return `${e.count} monster(s): ${(e.monsters as string[]).slice(0, 4).join(', ')}${e.surprise === 2 ? ' - you surprise them' : e.surprise === 3 ? ' - they surprise you' : ''}`;
    case 'fight': return 'battle is joined';
    case 'avoided': return 'the encounter is avoided';
    case 'retreated': return 'the party retreats';
    case 'battle-start': return 'battle';
    case 'round': return `round ${e.n}`;
    case 'swing': return `${n(e.char)} hits ${e.hits}x for ${e.damage}${e.killed ? ' - it dies' : ''}`;
    case 'shoot': return `${n(e.char)} shoots ${e.hits}x for ${e.damage}`;
    case 'cast': return `${n(e.char)} casts spell ${e.spell}${e.killed ? ` - ${e.killed} die` : ''}`;
    case 'cast-refused': return `${n(e.char)} cannot cast ${e.spell} (${e.why})`;
    case 'monster-attack': return `monster ${(e.mon as number) + 1} hits ${n(e.target)} ${e.hits}x for ${e.damage}`;
    case 'monster-dead': return 'a monster dies';
    case 'monster-advance': return `monster ${(e.mon as number) + 1} advances`;
    // browser audit 2026-12-05: these fell through to the raw event name in the event log
    case 'reinforcements': return `monsters call for help: ${e.count} now`;
    case 'monster-spell': return `monster ${(e.mon as number) + 1} casts a spell`;
    case 'monster-effect-unmodelled': return `a monster's spell (verb ${e.verb}) has no effect in the remake yet`;
    case 'cast-unmodelled': return `${n(e.char)}'s spell ${e.spell} is not in the remake yet`;
    case 'battle-fled': return 'the party has fled the battle';
    case 'event-cell': return 'an event square (no event.dat: not run)';
    case 'command-error': return `the ${e.command} command stopped (${e.why})`;
    case 'command-goto': return `the party is moved to screen ${e.screen} (${e.x},${e.y})`;
    case 'command-rsave': return 'the roster is saved';
    case 'train-refused': return `no training (${e.why})`;
    case 'loot-taken': return `${n(e.char)} takes ${(e.items as string[]).join(', ') || 'nothing'}`;
    case 'monster-special': return 'a monster\'s power fails';
    case 'xp': return `each survivor gains ${e.share} experience`;
    case 'loot': return `treasure: ${(e.items as { name: string }[]).map(i => i.name).join(', ')}`;
    case 'victory': return 'victory';
    case 'party-wiped': return 'the party is dead (Enter)';
    case 'roster-read': return 'the roster is read back from disk';
    case 'rest': return e.result === 'refused' ? 'no resting here' : e.result === 'no' ? 'the party does not rest' : e.result === 'unpaid' ? 'the hirelings are not paid: no rest'
      : e.result === 'ambush' ? 'the party is ambushed in its sleep' : 'the party rests';
    case 'wandering': return e.water ? 'something rises out of the water' : 'wandering monsters';
    case 'swept': return 'the party is swept away';
    case 'treasure': return `left on the square: ${e.gold} gold, ${e.gems} gems${(e.items as string[]).length ? `, ${(e.items as string[]).join(', ')}` : ''}`;
    case 'search': return `the party takes ${e.gold} gold, ${e.gems} gems${(e.items as string[]).length ? `, ${(e.items as string[]).join(', ')}` : ''}`;
    case 'search-nothing': return 'nothing here';
    case 'chest-picture': return 'a chest';
    case 'chest-detect': return `${e.trapped ? 'trapped' : 'no trap'}${e.magic ? ', magic inside' : ''}`;
    case 'cannot-act': return 'nobody can act';
    case 'wait': return `${n(e.char)} blocks`;
    case 'skip': return '';
    case 'char-fled': return `${n(e.char)} runs away`;
    case 'flee-failed': return `${n(e.char)} fails to run`;
    case 'exchange': return 'the party changes places';
    case 'cast-fizzled': return `${n(e.char)}'s spell ${e.spell} has no effect`;
    case 'battle-screen': return '';
    case 'item-msg': return '';
    case 'door-open': return 'the door opens';
    case 'door-holds': return 'the door holds';
    case 'bought': return `${n(e.char)} buys ${e.name} for ${e.price}`;
    case 'trained': return `${n(e.char)} is now level ${e.level}`;
    case 'event-text': return String(e.text).replace(/\n/g, ' ');
    case 'event-input': return e.need === 'line' ? '(type an answer)' : '(a key: Space, Y / N, 1-8 or Esc)';
    case 'event-goto': return `the party is moved to screen ${e.screen} (${e.x},${e.y})`;
    case 'event-service': return e.ported ? '' : `${e.role} (${e.svc}: its screen is not modelled yet)`;
    case 'service-open': return `${e.service}`;
    case 'service-msg': return String(e.text);
    case 'service-blessed': return '';
    case 'service-ui': return '';
    case 'service-control': return 'the guardians are beaten: the control room';
    case 'control-open': return '';
    case 'control-input': return '';
    case 'control-frame': return '';
    case 'roster-saved': return 'the roster is saved';
    case 'game-won': return 'the party has won the game';
    case 'control-wrong': return 'the control room sends the party away';
    case 'control-timeout': return 'time ran out in the control room';
    case 'service-save': return 'the inn keeps the party (roster saved)';
    case 'service-roster': return 'the roster screen';
    case 'front-open': return e.screen === 'title' ? 'the title' : '';
    case 'front-input': return '';
    case 'front-menu': return '';
    case 'front-save': return 'the roster is saved';
    case 'front-spellbook': return 'the spell book (not modelled yet)';
    case 'front-goto': return '';
    case 'front-blit': case 'front-clip': case 'front-unclip': return '';
    case 'front-play': return `the party (${e.party}) sets out from town ${(e.screen as number) + 1}`;
    case 'service-close': return `leaves the ${e.service}`;
    case 'service-input': return '';
    case 'chest-input': return '';
    case 'command-input': return '';   // a key wait of an explore command's routine (browser audit 2026-12-05: the event log filled with one line per key)
    case 'refused': return `refused: ${e.cmd}${e.why ? ` (${e.why})` : ''}`;
    case 'event-sign': return 'a sign';
    case 'event-sound': return '';
    case 'event-ext': return `extension call: ${String(e.what)} (screen ${String(e.screen)}, handler ${Number(e.handler ?? 0).toString(16)})`;   // H1 (remake-only)
    case 'event-wait': return '';
    case 'sound': return '';
    case 'options': return '';
    case 'prompt-input': return '';
    default: return e.what;
  }
}

/** the coverage report: grades follow docs/mm2/amiga/game-rules.md "MM2 rules status" (harness = diffed against the retail 68k code, code = read not run, hyp = a guess, open, stub = the engine stands in for something unmodelled) */
const COVERAGE: CoverageRow[] = [
  { area: 'RNG, rand(lo,hi)', grade: 'harness', note: 'seed maps onto the 32-bit LCG state; the original seeds it with a 16-bit srand' },
  { area: 'Monster records, encounter generation, budget, group sizes', grade: 'harness', note: 'game-rules 3, 10.1' },
  { area: 'Encounter prompt: surprise, Hide, Run, Bribe', grade: 'harness', note: '10.2; the bribe payments are the verified pool routines (15.2)' },
  { area: 'Turn order and the round loop', grade: 'harness', note: '10.3; the engine round driver is proven equal to roundLoop (round.test.ts)' },
  { area: 'Party melee and ranged attacks, damage and death of monsters', grade: 'harness', note: '4.2, 11.4' },
  { area: 'Monster turn: flee, ability gate, melee / ranged / advance / spell', grade: 'harness', note: '11.1, 11.2, 15.1; the special leaf CODE+0x1042C is a message, sound 9 and no effect (harness mspecial, 29.5)' },
  { area: 'Monster melee damage to a character, saves, 30 special effects', grade: 'harness', note: '4.1, 4.3, 11.3; the hit\'s application CODE+0xFF42 (rules16 applyHit, harness mhit, 29.2): verb draw for melee only, damage 0 = no hit, the protection halvings, save flags none' },
  { area: 'Monster spell verbs and the four leaves', grade: 'harness', note: '13.5, 15.1; verbs 9, 11-14, 29 (rules16 monsterVerbLeaf, harness mverb, 29.4)' },
  { area: 'Party spells: cast command, gates, 51 combat + 25 non-combat handlers, charge', grade: 'harness', note: '13, 14.5, 14.6, 15.1; the book bits and school per class are 5.3 (harness); casting outside the cast command\'s own gates, e.g. which squares forbid it, is the map flag only' },
  { area: 'End of battle: XP split, kill reward, treasure roll', grade: 'harness', note: '4.6, 4.7, 12.3; the gold, gems and items stay in the found buffer for Search (20.5)' },
  { area: 'Rest command: no-rest square, hirelings\' pay, ambush, rest, AC, advance_time(0x55), return to the present era', grade: 'harness', note: '5.5, 13.7, 20.4 (rules10 restCommand run whole); the Y / N question is answered Y' },
  { area: 'Search, the chest screen (open / disarm / detect / leave, the member picker), traps, the hand-over', grade: 'harness', note: '20.5 (rules10, chest mode replays keys from a snapshot); where the screen puts its text and picture is open (mm-ui-layout-capture)' },
  { area: 'Doors: unlock, bash', grade: 'harness', note: '14.4; the door trap\'s effect picker is UI (the damage half is harnessed, 15.7, not wired; the chest trap\'s picker is harnessed, 20.5)' },
  { area: 'Equipment: equip command, compatibility, AC', grade: 'harness', note: '12.1, 13.6' },
  { area: 'Town services (opcode 0x0E): inn, Hall of Training, temple, mage guild, blacksmith', grade: 'harness', note: 'game-rules 17: each routine run whole with key scripts (rules8.ts); the service mode replays keys; the inn hands over to the roster save / screen, which are the front end (stub: the party stays)' },
  { area: 'Blacksmith stock, prices, buy, sell, examine', grade: 'harness', note: '14.5, 15.3, 17.5: the four town lists from the executable, list 2 by the calendar day; the debug shopBuy / shopSell commands remain' },
  { area: 'Hall of Training: eligibility, cost, level gain', grade: 'harness', note: '5.4, 12.2, 15.4, 17.2: the hall opens from its event cell; the debug train command remains' },
  { area: 'Tavern, the special halls, vendors, rest spots, traps and found items of opcode 0x0E', grade: 'harness', note: 'game-rules 21.7 (rules12: selectors 3, 7, 8, 100, 126-131, 201-207, 226, 253 run whole with key scripts); the service mode replays keys and typed numbers; a service\'s fight is the engine\'s battle, then the service\'s rest; the press-a-key wait after it is answered (remake); their text is the routine\'s report (`service-ui`), drawn by the remake' },
  { area: 'The control room after service 253 and the win', grade: 'harness', note: 'game-rules 22.1 (rules13 controlRoom, unit ctlroom: the word, the substitution, the timed prompt, the experience, the closing pictures, every key and picture); the control mode replays keys and idle polls (ctlWait: the clock runs only with them, hyp); the time-out\'s game-over routine CODE+0x14106 is harness (as the party\'s death below)' },
  { area: 'Party death: the game-over routine', grade: 'harness', note: 'the loop head\'s party-dead call CODE+0x5376 -> CODE+0x14106 (rules16, harness gameover, 29.3): death counter, the window (port `lines.ts`, equal to the routine\'s picture), sound 7, Enter (other keys dropped), the home town, the roster read back (the remake\'s disk = its last roster save), the inn' },
  { area: 'Character creation, roster party toggle', grade: 'harness', note: '14.2, 15.6, 19.3: the creation screen runs whole in the front end (feKey); starting gold is 0 (census)' },
  { area: 'Front end: title menu, text pages, roster viewer (rename / delete), creation screen, roster screen (party, town), inn hand-over', grade: 'harness', note: 'game-rules 19 (rules9.ts): each screen run whole with key scripts, the picture checked at every key wait; the menu strip itself is Intuition (the remake draws it); a new game in the shell starts here (?front=0 skips it)' },
  { area: 'Copy-protection screen of the start-up', grade: 'stub', note: 'game-rules 19.6: described, not run (the remake goes from the menu straight to the roster screen)' },
  { area: 'Sound player CODE+0x6FB8 and audio start-up', grade: 'harness', note: 'game-rules 23 (rules14, units sndinit / sndplay / sndretail): the audio.device request stream (writes, PERVOL, FINISH, CheckIO / WaitIO, Delay ticks, key polls); no sample bank exists: the wave is computed; the mixer (Paula semantics of the requests) is hyp' },
  { area: 'Title tune and clip animation', grade: 'harness', note: '19.5: the routine (notes, clip scripts) is harnessed; the view plays the clips on a private copy of the memory; the tune\'s notes run through CODE+0x77AA (rules14 tuneNotes, unit sndtune, game-rules 23.3) and the view plays them on the shell audio stream' },
  { area: 'Movement: step forward / back, turn, passability with mountaineering / pathfinding / walk on water, screen borders, view cells, step counters, the step tick', grade: 'harness', note: '20.1-20.3 (rules10 run whole: mlpass, mlcells, mlpages, mainloop); every screen change runs the map loader CODE+0x1B2A (rules13 mapLoader, harness mlgoto, 22.2)' },
  { area: 'Wandering encounters, water monsters, the overland water hazard', grade: 'harness', note: '20.2: the loop head\'s roll rand(1, attrib +0x09) == 1, void after a step or a won fight; the hazard\'s message waits for a key in the event mode (`hz`, replayed from the loop head)' },
  { area: 'Retreat after a successful Run or a fight a member ran from', grade: 'harness', note: 'CODE+0x11646 (harness retreat, 29.1), the port rules16 `retreat` (equal on every vector): the attrib entry square, the found buffer cleared, members at condition 0x10 and above dead unless A4-1315' },
  { area: 'event.dat interpreter: cell trigger, all 51 opcodes, deferred 60..70 records, fixed / random / cell fights', grade: 'harness', note: 'game-rules 16 (rules7.ts, every retail triplet and synthetic scripts); keys and the typed answer wait in the event mode' },
  { area: 'Event host calls: map transition, signs, sound', grade: 'harness', note: 'the transition runs the map loader CODE+0x1B2A (rules13 mapLoader, unit mlgoto, game-rules 22.2); sign pictures are events; sounds play in the view (game-rules 23); opcode 0x1D is the timed wait CODE+0x6798 (event-wait, code), not a tune' },
  { area: 'Food outside rest', grade: 'harness', note: 'none exists (closed census, 14.7)' },
  { area: 'Main command loop (key dispatch, loop head and tail)', grade: 'harness', note: '20.1 (rules10 mainLoop, unit mainloop); C / D / E / M / Q / bash / unlock are host calls, the engine\'s own commands for bash / unlock' },
  { area: 'Party command menu (battle)', grade: 'harness', note: 'game-rules 21 (rules11 commandMenu, unit bcmenu: footprint, keys, host calls, the picture at every key wait); battleKey replays the round from its start; the round command feeds it the orders\' keys (remake shortcut: by character, a group letter past the prompt\'s range answered with its last letter, any prompt answered at most 4 times then Esc; m1m2-order-target); the character sheet CODE+0x907A and the options screen CODE+0x13CCE run whole on the round\'s keys (rules15, units bcsheet / bcopts, game-rules 23.4); the cast confirm Y / N is answered Y (hyp)' },
  { area: 'Traps on squares, chest disarm', grade: 'harness', note: 'the rules are harnessed (15.6, 15.7); the event services 126-131 run (game-rules 21.7)' },
  { area: 'Spells moving the party between screens, other entity kinds, quests', grade: 'open', note: 'handlers run; their screen loading is the engine\'s' },
];
