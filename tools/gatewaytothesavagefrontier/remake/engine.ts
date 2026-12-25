/**
 * Gateway to the Savage Frontier (Amiga), remake engine: the shell contract over
 * the verified parts. The level scripts run on our own script machine (vm.ts)
 * from blocks extracted beforehand; walking, doors and the clock are rules.ts;
 * what the commands do to the game is host.ts.
 *
 * Every question the game asks is a `wait`: the script stops behind its command
 * and goes on when the answer arrives, so a save can be made at any point.
 * Turn based: `step` with no command does nothing.
 *
 * A dungeon fight is remake/fight.ts.
 *
 * What is not ported says so when it is reached, and the script goes on (a stand-in of ours, not
 * the game's behaviour); the table below grades each area.
 */
import { hitDiceLimits, settleAttributes } from '../recalc.ts';
import type { CoverageRow, Engine, FileSet } from '../../remake/engine.ts';
import { forward, leavesMap, type MoveState, type Offers, type Walker } from '../rules.ts';
import { BLOCKS, newGlobals, scriptWrite, scriptWriteString, type ScriptGlobals, type ScriptMemory } from '../script-mem.ts';
import { squareAt, STEP, wallAt, type Facing, type ViewMap } from '../view.ts';
import { newVmState, Vm, type Flags, type VmHost, type VmMember, type VmState } from '../vm.ts';
import { fromBase64, toBase64, type GameData, type GameJson } from './data.ts';
import {
  blockHeader, blockLoaded, blockTasks, bootTasks, forwardTasks, loadMapCommand, loadWallsCommand,
  pictureCommand, typedNumber, typedText, yesNoFlags, type Picture, type Task, type WallBindings,
} from './host.ts';
import { passClock, type Unported } from '../camp.ts';
import { songCalls } from './sound.ts';
import { moveSounds } from '../sound.ts';
import { lookAhead } from '../overland.ts';
import { doorAt } from '../view.ts';
import { choose as fightChoose, direct as fightDirect, fightView, options as fightOptions, restoreFight, saveFight, startFight, type Fight, type FightView } from './fight.ts';
import { changeUp, join, leave } from '../companion.ts';
import { levelValues } from '../training.ts';
import { recalculate, sheetValues } from '../items.ts';
import { COMPANY, partyChoose, partyMenu, partyName, type PartyContext, type PartyWait } from './training-screen.ts';
import { hall, makeChoose, makeName, makeView, startMenu, type MakeContext, type MakeWait } from './make-screen.ts';
import { campChoose, campOptions, campRows, campView, openCamp, type CampContext, type CampWait } from './camp-screen.ts';
import { openSheet, refresh, sheetChoose, sheetOptions, sheetView, type SheetContext, type SheetView, type SheetWait } from './sheet.ts';
import { scriptHurt } from '../script-harm.ts';
import { findParty, nameOf, standInParty, walkerOf, type Character, type SavedParty } from './party.ts';
import type { ViewData } from '../level-view.ts';
import { openTrade, tradeChoose, tradeIntro, tradeOptions, type Place, type TradeContext, type TradeWait } from './trade.ts';
import { emptyPile, joinLoot, guestsCut, scriptTreasure, type Pile } from '../treasure.ts';
import { monsterItems } from '../monsters.ts';

export const ENGINE_ID = 'gsf';

/** a new game's place (the game's set-up, image 0x2C4C0) */
export const START = { block: 1, x: 7, y: 13, facing: 0 as Facing };

export interface World {
  game: GameData;
  party: SavedParty & { source: string };
}

export type DoorWay = 'bash' | 'pick' | 'knock' | 'exit';

export type Wait =
  | { kind: 'key' }
  | { kind: 'yesno' }
  | { kind: 'menu'; to: number; options: string[]; across: boolean }
  | { kind: 'number'; to: number }
  | { kind: 'string'; to: number }
  | { kind: 'member' }
  | { kind: 'door'; ways: DoorWay[] }
  | (SheetWait & { camp?: CampWait })
  | CampWait
  /** the party menu a script opens: a training hall is one */
  | PartyWait
  /** making characters and ordering the company (make-screen.ts) */
  | MakeWait
  /** the fight in `State.fight` asks */
  | { kind: 'fight' }
  /** a shop, the vault or a treasure */
  | TradeWait
  /** something not ported yet; Return goes on as if it were over */
  /** the closing pages, one a press */
  | { kind: 'ending'; page: number }
  | { kind: 'stub'; what: string };

export interface State {
  world: World;
  rng: number;
  mem: ScriptMemory;
  members: Character[];
  current: number;
  /** the characters made or removed, as the game keeps them in files */
  roster: Character[];
  /** counts the company's changes to the roster: the view then stores it */
  rosterStamp: number;
  vm: VmState;
  /** a script is running (and `wait` may hold it) */
  running: boolean;
  tasks: Task[];
  /** the current script block, also the level */
  block: number;
  map: number | null;
  planes: Uint8Array | null;
  walls: WallBindings;
  offers: Offers;
  /** bit 0 of the search word, kept while Look runs */
  searchKept: number;
  picture: Picture | null;
  /** the text window since it was last cleared */
  lines: string[];
  monsters: { id: number; count: number; picture: number }[];
  /** what a script has put before the party: a treasure, or a shop's goods */
  pile: Pile;
  /** what the party has stored; the game keeps it in a file of its own, the remake in the save */
  vault: Pile;
  fight: Fight | null;
  wait: Wait | null;
  over: string | null;
  /** the picture's song has been asked for (A4-0x5C4E; not saved) */
  sang?: boolean;
  /** five-minute steps of rest since the last healing */
  healCounter: number;
  /** the rest's interruption counter: never saved, as the game clears it when a game is loaded */
  checkCounter?: number;
  /** the rest was broken off: the block's routine for that runs next */
  disturbed: boolean;
}

export type Cmd =
  | { kind: 'move'; dir: 'forward' | 'left' | 'right' | 'about' }
  | { kind: 'search' }
  | { kind: 'look' }
  | { kind: 'key' }
  | { kind: 'answer'; yes: boolean }
  | { kind: 'choose'; index: number }
  | { kind: 'text'; value: string }
  /** open the current member's character screen */
  | { kind: 'sheet' }
  /** make camp */
  | { kind: 'camp' }
  /** the characters kept for this title across games (the view reads them from the shell) */
  | { kind: 'roster'; data: string }
  /** pick an item row on the items page */
  | { kind: 'select'; index: number }
  /** a direction of the eight, in a fight */
  | { kind: 'dir'; dir: number };

export type Ev =
  | { type: 'message'; text: string }
  | { type: 'unported'; what: string }
  | { type: 'door'; text: string }
  /** a call of the game's sound routine (sound.ts numbers) */
  | { type: 'sound'; n: number; after?: number }
  | { type: 'error'; text: string };

export interface View {
  block: number;
  map: number | null;
  x: number;
  y: number;
  facing: Facing;
  planes: Uint8Array | null;
  walls: WallBindings;
  /** the script words for the colour over an open and a roofed square */
  words: { open: number; roof: number };
  /** the overhead map stands where the 3D view does */
  outdoor: boolean;
  hour: number;
  minute: number;
  day: number;
  searching: boolean;
  picture: Picture | null;
  lines: string[];
  wait: { kind: Wait['kind']; options?: string[]; what?: string; page?: number } | null;
  sheet: SheetView | null;
  fight: FightView | null;
  party: { name: string; hp: number; max: number; ac: number; state: 'ok' | 'other' | 'out' }[];
  current: number;
  source: string;
  over: string | null;
}

const area = (s: State, a: number) => s.mem.area[a - BLOCKS.area.first];
const setArea = (s: State, a: number, v: number) => { s.mem.area[a - BLOCKS.area.first] = v; };
const word = (s: State, a: number) => s.mem.party[a - BLOCKS.party.first];
const setWord = (s: State, a: number, v: number) => { s.mem.party[a - BLOCKS.party.first] = v; };
const text = (codes: unknown) => String.fromCharCode(...(codes as number[]));

/** our own generator: the game's is not ported */
function random(s: State, n: number): number {
  s.rng = (Math.imul(s.rng, 1664525) + 1013904223) >>> 0;
  return n <= 1 ? 0 : Math.floor((s.rng / 0x100000000) * n);
}

const viewMap = (s: State): ViewMap | null => (s.planes ? { planes: s.planes, level: s.block } : null);
const facingOf = (s: State) => s.mem.globals.facing as Facing;

/** what a redraw stores for the script: the wall and the side ahead and the square's byte */
function see(s: State): void {
  const map = viewMap(s);
  if (!map) return;
  const g = s.mem.globals;
  const ahead = lookAhead(map, g.mapX, g.mapY, facingOf(s), area(s, 0x4be6) !== 0);
  g.valueC04E = ahead.wall;
  g.valueC04F = ahead.square;
  setArea(s, 0x4cf6, ahead.side);
}

function loadMap(s: State, block: number): void {
  const stored = s.world.game.view.maps[block];
  s.map = block;
  s.planes = stored ? fromBase64(stored) : null;
}

function loadBlock(s: State, block: number, ev: Ev[]): void {
  const stored = s.world.game.json.scripts[block];
  s.block = block;
  s.mem.script.fill(0);
  if (stored === undefined) {
    ev.push({ type: 'error', text: `no script block ${block}` });
    s.over = `no script block ${block}`;
    return;
  }
  s.mem.script.set(fromBase64(stored).subarray(0, s.mem.script.length));
  blockLoaded(s.mem, false);
}

function say(s: State, ev: Ev[], line: string, how: 'add' | 'page' | 'line'): void {
  if (how === 'page') s.lines = [];
  if (how === 'add' && s.lines.length) s.lines[s.lines.length - 1] += line;
  else s.lines.push(line);
  if (s.lines.length > 24) s.lines.splice(0, s.lines.length - 24);
  if (line.trim()) ev.push({ type: 'message', text: line });
}

const exes = new WeakMap<World, Uint8Array>();
function exeData(world: World): Uint8Array {
  let d = exes.get(world);
  if (!d) exes.set(world, d = fromBase64(world.game.json.exeData));
  return d;
}
const itemBlock = (world: World, id: number) => {
  const block = world.game.json.items[id];
  return block === undefined ? [] : monsterItems(fromBase64(block));
};

function tradeContext(s: State, place: Place): TradeContext {
  const types = sheetContext(s).types;
  return {
    members: s.members, current: s.current, pile: place === 'vault' ? s.vault : s.pile,
    factor: word(s, 0x7f6d), data: exeData(s.world), words: s.world.game.json.words,
    dice: (count, sides) => {
      let sum = 0;
      for (let i = 0; i < count; i++) sum += 1 + random(s, sides);
      return sum;
    },
    recalc: (c) => { recalculate(c.record, c.items, types); },
  };
}

/** a shop, the vault or a treasure opens; an empty treasure does not */
function enter(s: State, ev: Ev[], place: Place): void {
  const ctx = tradeContext(s, place);
  // a shop and a temple start with no money lying about; guests take their part of a treasure first
  if (place === 'shop' || place === 'temple') s.pile.coins.fill(0);
  if (place === 'treasure') {
    guestsCut(s.members.map((c) => c.record), s.pile.coins);
    if (!s.pile.items.length && !s.pile.coins.some((c) => c)) return;
  }
  const wait = openTrade(place);
  for (const line of tradeIntro(ctx, wait)) say(s, ev, line, 'line');
  s.wait = wait;
}

function partyContext(s: State): PartyContext {
  const camp = campContext(s);
  return {
    members: s.members, current: s.current, trainer: word(s, 0x7ea8), noBegin: area(s, 0x4cfd), data: exeData(s.world),
    spellNames: s.world.game.json.words.spells, classNames: s.world.game.json.words.classes, types: camp.types, dice: camp.dice, refresh: (c) => refresh(sheetContext(s), c),
  };
}

/** the script's copy of the party, after members came or went */
function partyChanged(s: State): void {
  s.mem.members = s.members.map((c) => c.record);
  membersOf(s);
  setWord(s, 0x7f3e, s.members.length);
  if (s.members.length) s.mem.record = s.members[s.current].record;
}

function dropCurrent(s: State, ev: Ev[]): void {
  say(s, ev, `${nameOf(s.members[s.current].record)} leaves the party.`, 'line');
  s.current = leave(s.members, s.current);
  partyChanged(s);
  // nobody left is the end of the road
  if (!s.members.length) s.over = 'no one in the party is left';
}

function joinParty(s: State, ev: Ev[], id: number, morale: number): void {
  const stored = s.world.game.json.monsters;
  const file = (from: Record<string, string>) => (from[String(id)] ? fromBase64(from[String(id)]) : undefined);
  const cha = file(stored.cha);
  const before = s.members.length;
  s.current = join(s.members, s.current, id, morale, cha && { cha, itm: file(stored.itm), spc: file(stored.spc) },
    (c) => levelValues(c.record, c.items, exeData(s.world)), (c) => refresh(sheetContext(s), c));
  partyChanged(s);
  if (s.members.length > before) say(s, ev, `${nameOf(s.members[s.current].record)} joins the party.`, 'line');
}

function makeContext(s: State): MakeContext {
  const party = s.world.party;
  return {
    members: s.members, current: s.current, roster: s.roster, saved: party.source.startsWith('stand-in') ? null : party.members,
    data: exeData(s.world), words: s.world.game.json.words, random: (n) => random(s, n),
    dice: (count, sides) => Array.from({ length: count }, () => 1 + random(s, sides)).reduce((a, b) => a + b, 0),
    refresh: (c) => refresh(sheetContext(s), c),
  };
}

/** a choice or a typed name in the company's pages; true when the game goes on */
function company(s: State, wait: MakeWait, cmd: Cmd, ev: Ev[]): boolean {
  if (wait.page === 'name') {
    if (cmd.kind !== 'text') return false;
    s.wait = makeName(makeContext(s), wait, cmd.value);
    return false;
  }
  if (cmd.kind !== 'choose') return false;
  const step = makeChoose(makeContext(s), wait, cmd.index);
  s.current = step.current;
  s.rosterStamp++;
  partyChanged(s);
  for (const line of step.say) say(s, ev, line, 'line');
  s.wait = step.wait;
  if (step.wait) return false;
  if (wait.script) {
    s.wait = partyMenu(partyContext(s));
    return false;
  }
  // the party sets out: a saved one brings its difficulty, a new one the game's own
  setArea(s, 0x4cf4, (wait.page === 'start' ? s.world.party.difficulty : undefined) ?? 2);
  loadBlock(s, START.block, ev);
  return true;
}

/** a part that is not ported: say so and wait, so the player sees it happen */
function stub(s: State, ev: Ev[], what: string): void {
  ev.push({ type: 'unported', what });
  s.wait = { kind: 'stub', what };
}

const types = new WeakMap<World, Uint8Array>();
function sheetContext(s: State): SheetContext {
  let t = types.get(s.world);
  if (!t) types.set(s.world, t = fromBase64(s.world.game.json.itemTypes));
  const camp = campContext(s);
  return { members: s.members, types: t, words: s.world.game.json.words, spells: camp.spells, dice: camp.dice, limits: camp.limits };
}

const spellTables = new WeakMap<World, Uint8Array>();
function campContext(s: State): CampContext {
  let t = spellTables.get(s.world);
  if (!t) spellTables.set(s.world, t = fromBase64(s.world.game.json.spells));
  return {
    members: s.members, words: s.world.game.json.words, spells: t, types: fromBase64(s.world.game.json.itemTypes), limits: hitDiceLimits(exeData(s.world)),
    clock: Array.from({ length: 7 }, (_, i) => area(s, 0x4bc6 + i)),
    healCounter: s.healCounter, checkCounter: s.checkCounter ?? 0, interval: word(s, 0x7ed2), chance: word(s, 0x7ed3),
    dice: (count, sides) => {
      let sum = 0;
      for (let i = 0; i < count; i++) sum += 1 + random(s, sides);
      return sum & 0xff;
    },
  };
}

const vmLists = new WeakMap<State, VmMember[]>();
/** the party as the script machine sees it: one list, refreshed in place so a running script sees who came and went */
function membersOf(s: State): VmMember[] {
  let list = vmLists.get(s);
  if (!list) vmLists.set(s, list = []);
  list.length = 0;
  list.push(...s.members.map((c) => ({ record: c.record, items: c.items, effects: c.effects.map((e) => e[0]) })));
  return list;
}

function hostFor(s: State, ev: Ev[]): VmHost {
  const notYet = (what: string) => ev.push({ type: 'unported', what });
  return {
    random: (n) => random(s, n),
    // traps and the like (script-harm.ts)
    ...scriptHurt((n) => random(s, n), (record, amount, slain) => {
      const name = nameOf(record);
      say(s, ev, slain ? `${name} is slain.` : `${name} takes ${amount} damage.`, 'line');
    }, (record) => s.members.find((c) => c.record === record)?.effects ?? []),
    removeItem: (m, item) => {
      const c = s.members.find((x) => x.record === m.record);
      if (c) c.items.splice(c.items.indexOf(item), 1);
    },
    recalculate: (m) => {
      const c = s.members.find((x) => x.record === m.record);
      if (c) recalculate(c.record, c.items, sheetContext(s).types);
    },
    command: (name, args) => {
      const n = (i: number) => args[i] as number;
      switch (name) {
        case 'stop':
        case 'damageDone':
          if (s.members.length && s.members.every((c) => !c.record[0x19b])) s.over = 'no one in the party is left';
          return;
        case 'pause':
        case 'redrawScene':
        case 'repaintView':
          return;
        case 'pickMember':
          if (s.members[n(0)]) s.current = n(0);
          // bit 7: a member the script marked (name and status cells written 0) is dropped (0x2CB88)
          if (n(1) && s.mem.globals.flag7C00 && s.mem.globals.flag7D00) {
            s.mem.globals.flag7C00 = 0;
            s.mem.globals.flag7D00 = 0;
            dropCurrent(s, ev);
          }
          return;
        case 'print':
        case 'printPage':
          say(s, ev, text(args[0]), name === 'printPage' ? 'page' : 'add');
          return;
        case 'newLine':
          s.lines.push('');
          return;
        case 'menuDown':
          say(s, ev, text(args[1]), 'page');
          s.wait = { kind: 'menu', to: n(0), options: args.slice(2).map(text), across: false };
          return;
        case 'menuAcross':
          s.wait = { kind: 'menu', to: n(0), options: args.slice(1).map(text), across: true };
          return;
        case 'inputNumber':
          s.wait = { kind: 'number', to: n(0) };
          return;
        case 'inputString':
          s.wait = { kind: 'string', to: n(0) };
          return;
        case 'askMember':
          say(s, ev, text(args[0]), 'page');
          s.wait = { kind: 'member' };
          return;
        case 'picture':
          s.picture = pictureCommand(s.mem, n(0));
          return;
        case 'loadScript': {
          const next = n(0) & 0xff;
          setArea(s, 0x4bf2, s.block);
          s.picture = null;
          loadBlock(s, next, ev);
          return;
        }
        case 'loadMap': {
          const block = loadMapCommand(s.mem, n(0));
          if (block !== null) loadMap(s, block);
          return;
        }
        case 'loadWalls':
          loadWallsCommand(s.mem, s.walls, [n(0), n(1), n(2)]);
          return;
        case 'passTime':
          passTime(s, ev, n(0) & 0xff, n(1) & 0xff);
          return;
        case 'showEncounter': {
          let distance = n(1) & 0xff;
          setWord(s, 0x7ec0, distance);
          const map = viewMap(s);
          let sight = 0;
          if (map) {
            let { mapX: x, mapY: y } = s.mem.globals;
            while (sight < 2 && !wallAt(map, x, y, facingOf(s))) {
              sight++;
              x += STEP[facingOf(s)][0];
              y += STEP[facingOf(s)][1];
            }
          }
          distance = Math.min(distance, sight);
          setWord(s, 0x7ec1, distance);
          // the sprite at a distance is not drawn: the close-up picture stands for it
          s.picture = pictureCommand(s.mem, n(2));
          return;
        }
        case 'clearMonsters':
          s.monsters = [];
          s.pile.items = [];
          return;
        case 'addMonsters':
          s.monsters.push({ id: n(0) & 0xff, count: Math.max(1, n(1) & 0xff), picture: n(2) & 0xff });
          return;
        case 'addCompanion':
          joinParty(s, ev, n(0) & 0xff, n(1) & 0xff);
          return;
        case 'dropMember':
          dropCurrent(s, ev);
          return;
        case 'treasure': {
          const dice = (count: number, sides: number) => {
            let sum = 0;
            for (let i = 0; i < count; i++) sum += 1 + random(s, sides);
            return sum;
          };
          scriptTreasure(s.pile, args.slice(0, 7).map((_, i) => n(i)), n(7), dice, exeData(s.world), (id) => itemBlock(s.world, id));
          return;
        }
        case 'encounter': {
          if (s.monsters.length) {
            if (beginFight(s, ev)) return;
            s.monsters = [];
            stub(s, ev, 'combat');
            return;
          }
          const place: Place = area(s, 0x4cfc) === 1 ? 'vault' : word(s, 0x7f6c) === 1 ? 'shop' : word(s, 0x7ee2) === 1 ? 'temple' : 'treasure';
          if (place === 'vault') setArea(s, 0x4cfc, 0);
          else if (place === 'shop') setWord(s, 0x7f6c, 0);
          else if (place === 'temple') setWord(s, 0x7ee2, 0);
          for (const [a, value] of encounterWords(place, word(s, 0x7eca))) setWord(s, a, value);
          enter(s, ev, place);
          return;
        }
        case 'program':
          if (n(0) === 3) { s.over = 'the game is over'; return; }
          if (n(0) === 9) { s.wait = openCamp(s.current); return; }
          if (n(0) === 0) { s.wait = partyMenu(partyContext(s)); return; }
          // (0x2E568: any other number does nothing)
          if (n(0) === 8) s.wait = { kind: 'ending', page: 0 };
          return;
        case 'engineCall':
          engineCall(s, ev, n(0));
          return;
        default:
          notYet(name);
      }
    },
  };
}

function engineCall(s: State, ev: Ev[], call: number): void {
  const g = s.mem.globals;
  switch (call) {
    case 0x0809: s.wait = { kind: 'key' }; return;
    case 0x080f: changeUp(s.members[s.current].record, exeData(s.world)); return;
    case 0x080c: s.wait = { kind: 'yesno' }; return;
    case 0x2e10: s.picture = null; see(s); return;
    case 0xc018: see(s); return;
    case 0xc01e:
      g.mapX = (g.mapX + STEP[facingOf(s)][0] + 16) % 16;
      g.mapY = (g.mapY + STEP[facingOf(s)][1] + 16) % 16;
      see(s);
      return;
    case 0x6803: return; // the next frame of an animated picture
    case 0xb200: ev.push({ type: 'sound', n: g.value03DE === 8 ? 10 : g.value03DE === 10 ? 11 : 10 }); return;
    default: ev.push({ type: 'unported', what: `engine routine 0x${call.toString(16)}` });
  }
}

const setClock = (s: State, clock: number[]) => clock.forEach((v, i) => setArea(s, 0x4bc6 + i, v));

function reportEffects(ev: Ev[], log: Unported[]): void {
  for (const what of new Set(log.map((l) => `${l.what} of effect ${l.effect}`))) ev.push({ type: 'unported', what });
}

function passTime(s: State, ev: Ev[], count: number, unit: number): void {
  const clock = Array.from({ length: 7 }, (_, i) => area(s, 0x4bc6 + i));
  const log: Unported[] = [];
  passClock(clock, count, unit, s.members, log);
  setClock(s, clock);
  reportEffects(ev, settleAttributes(s.members, log, hitDiceLimits(exeData(s.world))));
}

const walkers = (s: State): Walker[] => s.members.map((c) => walkerOf(c.record));

class NeedChoice extends Error {
  readonly offered: Offers;
  constructor(offered: Offers) { super('a locked door'); this.offered = offered; }
}

/** the forward step itself; false while a locked door waits for the choice */
function move(s: State, ev: Ev[], way: DoorWay | null): boolean {
  const g = s.mem.globals;
  setArea(s, 0x4bf0, g.mapX);
  setArea(s, 0x4bf1, g.mapY);
  const map = viewMap(s);
  if (!map) return true;
  const state: MoveState = {
    map, x: g.mapX, y: g.mapY, facing: facingOf(s), offers: s.offers,
    search: word(s, 0x7eca), blocked: word(s, 0x7ec9), dungeon: area(s, 0x4be6) !== 0,
  };
  try {
    const result = forward(state, walkers(s), {
      roll: (sides) => 1 + random(s, sides),
      choose: (offered) => {
        if (way === null) throw new NeedChoice({ ...offered });
        return way;
      },
    });
    setWord(s, 0x7ec9, state.blocked);
    if (result.kind === 'moved') {
      for (const c of moveSounds(true, false)) ev.push({ type: 'sound', ...c });
      g.mapX = state.x;
      g.mapY = state.y;
      s.picture = null;
      passTime(s, ev, 1, result.minutes === 10 ? 2 : 1);
      see(s);
    } else if (result.kind === 'hang' || way === 'bash') {
      // the game never returns from some failed tries at a wizard-locked door;
      // here (deliberately) they are a failed bash, and the question comes again
      ev.push({ type: 'door', text: 'The door holds.' });
      if (result.kind === 'hang') return false;
    } else if (way === 'pick') ev.push({ type: 'door', text: 'The lock does not give.' });
    return true;
  } catch (e) {
    if (!(e instanceof NeedChoice)) throw e;
    const ways = (['bash', 'pick', 'knock'] as const).filter((w) => e.offered[w]);
    s.wait = { kind: 'door', ways: [...ways, 'exit'] };
    return false;
  }
}

/** after a wizard-locked door held: the choice again, without stepping */
function askDoorAgain(s: State, ev: Ev[]): void {
  const members = walkers(s);
  const ways = (['bash', 'pick', 'knock'] as const).filter((w) => s.offers[w]
    && (w === 'bash' || (w === 'pick' ? members.some((m) => m.thief) : members.some((m) => m.memorised.includes(0x1f)))));
  if (ways.length) s.wait = { kind: 'door', ways: [...ways, 'exit'] };
  else { s.tasks.shift(); ev.push({ type: 'door', text: 'There is no way left to try.' }); }
}

/**
 * The machine's string buffers are dropped whenever play stops: each command
 * loads its own, and they would carry a script's literal strings (among them
 * what a typed answer is compared with) into the saves.
 */
function pump(s: State, ev: Ev[]): void {
  run(s, ev);
  s.vm.strings = newVmState().strings;
}

/** run scripts and tasks until something waits for the player or nothing is left */
function run(s: State, ev: Ev[]): void {
  const host = hostFor(s, ev);
  let vm: Vm | null = null;
  for (let guard = 0; !s.wait && !s.over; guard++) {
    if (guard > 200000) {
      ev.push({ type: 'error', text: 'a script does not end' });
      s.running = false;
      s.tasks = [];
      return;
    }
    if (s.running) {
      vm ??= new Vm(s.mem, host, membersOf(s), s.vm);
      const before = s.vm.pc;
      vm.step();
      if (s.vm.stopped) {
        s.running = false;
        if (s.vm.restart) s.tasks = blockTasks();
      } else if (s.vm.pc === before) {
        ev.push({ type: 'error', text: 'a command the game has no handler for' });
        s.running = false;
        s.tasks = [];
      }
      continue;
    }
    const task = s.tasks[0];
    if (task === undefined) return;
    if (task === 'move') {
      if (move(s, ev, null)) s.tasks.shift();
      continue;
    }
    s.tasks.shift();
    if (task === 'campMenu') s.wait = openCamp(s.current);
    else if (task === 'campEnd') {
      if (s.disturbed) s.tasks.unshift('broken');
      s.disturbed = false;
    }
    else if (task === 'level') setArea(s, 0x4bf2, s.block);
    else if (task === 'lookDone') setWord(s, 0x7eca, s.searchKept);
    else {
      see(s);
      s.vm.pc = blockHeader(s.mem.script)[task];
      s.vm.stopped = false;
      s.vm.restart = false;
      s.vm.stack.length = 0;
      s.running = true;
    }
  }
}

/**
 * The rounds that ended: a minute each on the party's clock (0x14144 begins
 * with 0x1298C). The effects have run down in the fight already.
 */
function fightClock(s: State): void {
  const f = s.fight;
  if (!f?.minutes) return;
  const clock = Array.from({ length: 7 }, (_, i) => area(s, 0x4bc6 + i));
  passClock(clock, f.minutes, 1, s.members.map((c) => ({ record: c.record, items: c.items, effects: [] })));
  setClock(s, clock);
  f.minutes = 0;
}

/** false: this fight cannot be fought (no map) */
function beginFight(s: State, ev: Ev[]): boolean {
  const map = viewMap(s);
  if (!map) return false;
  const g = s.mem.globals;
  const back = area(s, 0x4d01) !== 1;
  s.fight = startFight({
    json: s.world.game.json, members: s.members, pick: (n) => random(s, n), monsters: s.monsters,
    place: {
      partyX: g.mapX, partyY: g.mapY, centreX: back ? g.mapX : area(s, 0x4cfe) & 0xff, centreY: back ? g.mapY : area(s, 0x4d00) & 0xff,
      facing: facingOf(s), distance: word(s, 0x7ec1), noRubble: area(s, 0x4cf7) !== 0, dungeon: area(s, 0x4be6) !== 0, terrain: area(s, 0x4ca1) & 0xff,
    },
    door: (x, y, f) => doorAt(map, x, y, f as Facing),
    wall: (x, y, f) => wallAt(map, x, y, f as Facing),
    square: (x, y) => squareAt(map, x, y),
    words: {
      difficulty: area(s, 0x4cf4), noMissiles: area(s, 0x4cf7), noMagic: area(s, 0x4be5), noWayBack: area(s, 0x4d01), surprise: word(s, 0x7ecb),
      morale: word(s, 0x7ec6), moveBonus: word(s, 0x7f72), partyHit: word(s, 0x7f71), monsterHit: word(s, 0x7f70),
    },
    ground: { revive: word(s, 0x7ee6) !== 0, noItems: word(s, 0x7ee3) !== 0 },
  });
  fightClock(s);
  setWord(s, 0x7ecb, 0);
  s.monsters = [];
  s.wait = { kind: 'fight' };
  ev.push({ type: 'message', text: 'A fight!' });
  return true;
}

const atTreasure = (s: State) => (s.wait?.kind === 'trade' && s.wait.place === 'treasure') || s.fight?.asking === 'treasure';

/** the songs the game asks for around a command */
function songSounds(s: State, hoard: boolean, ev: Ev[]): void {
  const songs = songCalls({ hoardBefore: hoard, hoard: atTreasure(s), flag: area(s, 0x4cff), picture: !!s.picture, sang: !!s.sang });
  s.sang = songs.sang;
  for (const n of songs.calls) ev.push({ type: 'sound', n });
}

function fightSounds(f: Fight, ev: Ev[]): void {
  for (const n of f.sounds.splice(0)) ev.push({ type: 'sound', n });
}

/**
 * The party words the game leaves after an encounter with no monsters (0x2D964):
 * a treasure goes through the routine that ends a fight (0x3AC34), which clears
 * the fight's words; a shop, temple or vault does not. The search word keeps
 * only its first bit after any of them.
 */
export function encounterWords(place: Place, search: number): [number, number][] {
  const cleared = place === 'treasure' ? [0x7ec7, 0x7f70, 0x7f71, 0x7f72, 0x7ee3, 0x7ee6] : [];
  return [...cleared.map((a): [number, number] => [a, 0]), [0x7eca, search & 1]];
}

/** what the game writes for the script when a fight is over (0x3AC34) */
function endFight(s: State, ev: Ev[]): void {
  const f = s.fight!, r = f.result!;
  for (const line of f.log.slice(-3)) say(s, ev, line, 'line');
  setWord(s, 0x7ec7, r.lost ? 0x80 : r.fled ? 0x81 : 0);
  setArea(s, 0x4d03, f.battle.fled);
  if (f.battle.exit) setArea(s, 0x4cf9, f.battle.exit);
  if (f.battle.turnedOnFriends) setWord(s, 0x7c66, 1);
  for (const a of [0x7f70, 0x7f71, 0x7f72, 0x7ee3, 0x7ee6]) setWord(s, a, 0);
  setWord(s, 0x7eca, word(s, 0x7eca) & 1);
  const gone = new Set(r.removed.map((x) => x.record));
  const stay = s.members.filter((m) => !gone.has(m.record));
  if (r.lost || !stay.length) s.over = 'no one in the party is left';
  else {
    s.members.splice(0, s.members.length, ...stay);
    s.mem.members = s.members.map((c) => c.record);
    setWord(s, 0x7f3e, s.members.length);
    s.current = Math.min(s.current, s.members.length - 1);
    s.mem.record = s.members[s.current].record;
  }
  fightSounds(f, ev);
  // the party's end has its own song (0x3AC68)
  if (r.lost) ev.push({ type: 'sound', n: 17 });
  s.fight = null;
}

/** the answer to what is waiting; false if the command does not answer it */
function answer(s: State, cmd: Cmd, ev: Ev[]): boolean {
  const wait = s.wait!;
  switch (wait.kind) {
    case 'fight': {
      const f = s.fight!;
      if (cmd.kind === 'dir') {
        fightDirect(f, cmd.dir);
        fightClock(s);
        return false;
      }
      const label = cmd.kind === 'choose' ? fightOptions(f)[cmd.index] : undefined;
      if (label === undefined && !(cmd.kind === 'key' && f.asking === 'after')) return false;
      if (f.asking === 'after' && f.result) s.pile = joinLoot(f.result, s.pile);
      const going = fightChoose(f, label ?? '', s.current);
      fightClock(s);
      if (going) return false;
      endFight(s, ev);
      break;
    }
    case 'trade': {
      if (cmd.kind !== 'choose') return false;
      const step = tradeChoose(tradeContext(s, wait.place), wait, cmd.index);
      s.current = step.current;
      s.mem.record = s.members[s.current].record;
      for (const line of step.say) say(s, ev, line, 'line');
      for (const u of step.unported ?? []) ev.push({ type: 'unported', what: `${u.what} of effect ${u.effect}` });
      s.wait = step.wait;
      if (step.wait) return false;
      if (wait.place !== 'vault') s.pile = emptyPile();
      return true;
    }
    case 'make':
      if (!company(s, wait, cmd, ev)) return false;
      break;
    case 'party': {
      if (wait.page === 'rename') {
        if (cmd.kind !== 'text') return false;
        const named = partyName(partyContext(s), wait, cmd.value);
        s.lines = [];
        for (const line of named.say) say(s, ev, line, 'line');
        s.wait = named.wait;
        return false;
      }
      if (cmd.kind !== 'choose') return false;
      if (wait.page === 'menu' && wait.options[cmd.index] === COMPANY) {
        s.wait = hall(makeContext(s), true);
        return false;
      }
      const step = partyChoose(partyContext(s), wait, cmd.index);
      s.current = step.current;
      s.mem.record = s.members[s.current].record;
      // the pupil's ability is shown on a window of its own (our layout)
      if (step.wait?.page === 'modify') s.lines = [];
      for (const line of step.say) say(s, ev, line, 'line');
      s.wait = step.wait;
      if (step.wait) return false;
      return true;
    }
    case 'key':
    case 'stub':
      if (cmd.kind !== 'key') return false;
      break;
    case 'ending':
      if (cmd.kind !== 'key') return false;
      if (wait.page + 1 < s.world.game.json.ending.pages.length) {
        s.wait = { kind: 'ending', page: wait.page + 1 };
        return false;
      }
      break;
    case 'yesno':
      if (cmd.kind !== 'answer') return false;
      s.vm.flags = yesNoFlags(cmd.yes) as Flags;
      break;
    case 'menu': {
      const index = cmd.kind === 'choose' ? cmd.index : cmd.kind === 'key' ? 0 : -1;
      if (index < 0 || index >= wait.options.length) return false;
      scriptWrite(s.mem, wait.to, index);
      break;
    }
    case 'member':
      if (cmd.kind !== 'choose' || !s.members[cmd.index]) return false;
      s.current = cmd.index;
      s.mem.record = s.members[cmd.index].record;
      break;
    case 'number':
      if (cmd.kind !== 'text') return false;
      scriptWrite(s.mem, wait.to, typedNumber(cmd.value));
      break;
    case 'string':
      if (cmd.kind !== 'text') return false;
      scriptWriteString(s.mem, wait.to, Uint8Array.from(typedText(cmd.value)));
      break;
    case 'camp': {
      const ctx = campContext(s);
      if (cmd.kind === 'select') {
        if (cmd.index >= 0 && cmd.index < campRows(ctx, wait)) s.wait = { ...wait, item: cmd.index, note: '' };
        return false;
      }
      if (cmd.kind !== 'choose') return false;
      const step = campChoose(ctx, wait, cmd.index);
      setClock(s, ctx.clock);
      if (step.healCounter !== undefined) s.healCounter = step.healCounter;
      if (step.checkCounter !== undefined) s.checkCounter = step.checkCounter;
      for (const line of step.said ?? []) say(s, ev, line, 'line');
      for (const what of step.unported ?? []) ev.push({ type: 'unported', what });
      if (step.view) {
        refresh(sheetContext(s), s.members[wait.member]);
        s.wait = { ...openSheet(wait.member), camp: wait };
        return false;
      }
      s.wait = step.wait;
      s.current = step.wait?.member ?? wait.member;
      s.mem.record = s.members[s.current].record;
      if (step.disturbed) s.disturbed = true;
      if (step.wait) return false;
      // out of camp: whatever was to follow it goes on
      return true;
    }
    case 'sheet': {
      const ctx = sheetContext(s);
      if (cmd.kind === 'select') {
        if (wait.page === 'items' && s.members[wait.member].items[cmd.index]) s.wait = { ...wait, item: cmd.index, note: '' };
        return false;
      }
      if (cmd.kind !== 'choose') return false;
      const result = sheetChoose(ctx, wait, cmd.index);
      s.wait = result.wait ? { ...result.wait, camp: wait.camp } : wait.camp ? { ...wait.camp, member: wait.member } : null;
      if (result.unported) ev.push({ type: 'unported', what: result.unported });
      s.current = result.wait?.member ?? wait.member;
      s.mem.record = s.members[s.current].record;
      // nothing was running when the screen opened
      return false;
    }
    case 'door': {
      const way = cmd.kind === 'choose' ? wait.ways[cmd.index] : undefined;
      if (!way) return false;
      s.wait = null;
      if (move(s, ev, way)) s.tasks.shift();
      else askDoorAgain(s, ev);
      return true;
    }
  }
  s.wait = null;
  return true;
}

function command(s: State, cmd: Cmd, ev: Ev[]): void {
  // the roster the shell kept for this title, whatever the game is doing
  if (cmd.kind === 'roster') {
    s.roster = loadRoster(cmd.data) ?? s.roster;
    if (s.wait?.kind === 'make' && s.wait.page === 'hall') s.wait = hall(makeContext(s), s.wait.script, s.wait.note);
    return;
  }
  if (s.over) return;
  if (s.wait) {
    if (!answer(s, cmd, ev)) return;
    pump(s, ev);
    return;
  }
  const g: ScriptGlobals = s.mem.globals;
  setArea(s, 0x4bf2, s.block);
  if (cmd.kind === 'dir') return;
  if (cmd.kind === 'camp') {
    // the block's routine before camp runs first, then the camp, then (if the
    // rest was broken off) its routine for that
    s.tasks = ['camp', 'campMenu', 'campEnd'];
    pump(s, ev);
    return;
  }
  if (cmd.kind === 'sheet') {
    refresh(sheetContext(s), s.members[s.current]);
    s.wait = openSheet(s.current);
    return;
  }
  if (cmd.kind === 'search') {
    setWord(s, 0x7eca, word(s, 0x7eca) ^ 1);
    return;
  }
  if (cmd.kind === 'look') {
    passTime(s, ev, 1, 2);
    s.searchKept = word(s, 0x7eca) & 1;
    setWord(s, 0x7eca, 1);
    s.tasks = ['look', 'lookDone'];
  } else if (cmd.kind === 'move' && cmd.dir !== 'forward') {
    g.facing = (g.facing + (cmd.dir === 'right' ? 2 : cmd.dir === 'about' ? 4 : 6)) % 8;
    // the game is silent for turning about
    if (cmd.dir !== 'about') ev.push({ type: 'sound', n: 10 });
    s.picture = null;
    see(s);
    return;
  } else if (cmd.kind === 'move') {
    const map = viewMap(s);
    see(s);
    setWord(s, 0x7ed5, map && leavesMap({ map, x: g.mapX, y: g.mapY, facing: facingOf(s), dungeon: area(s, 0x4be6) !== 0 }) ? 1 : 0);
    s.tasks = forwardTasks();
    s.lines = [];
  } else return;
  pump(s, ev);
}

function emptyMemory(members: Character[], globals: ScriptGlobals, s: () => State): ScriptMemory {
  return {
    area: new Uint16Array(0x400),
    party: new Uint16Array(0x400),
    temp: new Uint16Array(0x200),
    script: new Uint8Array(0x1e00),
    globals,
    // nobody yet at the start: the script is not running then
    record: members[0]?.record ?? new Uint8Array(0x1b2),
    members: members.map((c) => c.record),
    host: {
      setArea: (v) => { s().mem.globals.value7F12 = v; },
      loadWallSet: (set, slot) => { s().walls[slot - 1] = set; },
    },
  };
}

const copy = (c: Character): Character => ({ record: c.record.slice(), items: c.items.map((i) => i.slice()), effects: c.effects.map((e) => e.slice()), ...(c.picture === undefined ? {} : { picture: c.picture }) });

/** `menu`: start where the game does, at the choice of a party */
export interface NewGameOptions { party?: 'stand-in' | 'menu' }

function newGame(world: World, seed: number, opts?: unknown): State {
  const { party } = (opts as NewGameOptions | undefined) ?? {};
  const standIn = party === 'stand-in', menu = party === 'menu';
  const members = menu ? [] : (standIn ? standInParty() : world.party.members).map(copy);
  const globals = newGlobals();
  Object.assign(globals, { mapX: START.x, mapY: START.y, facing: START.facing, value7F12: 1 });
  const s: State = {
    world, rng: seed >>> 0, mem: null as unknown as ScriptMemory, members, current: 0, roster: [], rosterStamp: 0, vm: newVmState(),
    running: false, tasks: bootTasks(), block: START.block, map: null, planes: null, walls: [null, null, null],
    offers: { bash: true, pick: true, knock: true }, searchKept: 0, picture: null, lines: [], monsters: [], pile: emptyPile(), vault: emptyPile(), fight: null,
    wait: null, over: null, healCounter: 0, disturbed: false,
  };
  s.mem = emptyMemory(members, globals, () => s);
  // the difficulty is a setting the saved games carry
  setArea(s, 0x4cf4, (standIn ? undefined : world.party.difficulty) ?? 2);
  setWord(s, 0x7f3e, members.length);
  if (menu) {
    s.wait = startMenu(makeContext(s));
    return s;
  }
  const ev: Ev[] = [];
  loadBlock(s, START.block, ev);
  pump(s, ev);
  return s;
}

const saveCharacter = (c: Character) => ({ record: toBase64(c.record), items: c.items.map(toBase64), effects: c.effects.map(toBase64), picture: c.picture });
const loadCharacter = (m: { record: string; items: string[]; effects: string[]; picture?: number }): Character => ({
  record: fromBase64(m.record), items: m.items.map(fromBase64), effects: m.effects.map(fromBase64), ...(m.picture === undefined ? {} : { picture: m.picture }),
});

const SAVE_VERSION = 2;

/** the roster as the title store holds it */
export const keptRoster = (s: State): string => JSON.stringify(s.roster.map(saveCharacter));

/** null: not a roster this engine wrote */
function loadRoster(data: string): Character[] | null {
  try {
    const list = (JSON.parse(data) as Parameters<typeof loadCharacter>[0][]).map(loadCharacter);
    return list.every((c) => c.record.length === 0x1b2) ? list : null;
  } catch {
    return null;
  }
}

/** the script block is saved as what differs from the extracted one, so its literal strings stay out of the save */
function scriptChanges(s: State): [number, number][] {
  const stored = s.world.game.json.scripts[s.block];
  const original = stored === undefined ? new Uint8Array(0) : fromBase64(stored);
  const out: [number, number][] = [];
  s.mem.script.forEach((v, i) => { if (v !== (original[i] ?? 0)) out.push([i, v]); });
  return out;
}
const words = (a: Uint16Array) => toBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice());

const savePile = (p: Pile) => ({ coins: p.coins, items: p.items.map(toBase64) });
const loadPile = (j?: { coins: number[]; items: string[] }): Pile => (j ? { coins: j.coins, items: j.items.map(fromBase64) } : emptyPile());

function save(s: State): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({
    engine: ENGINE_ID, version: SAVE_VERSION, rng: s.rng,
    area: words(s.mem.area), party: words(s.mem.party), temp: words(s.mem.temp), script: scriptChanges(s),
    globals: s.mem.globals,
    members: s.members.map(saveCharacter), roster: s.roster.map(saveCharacter),
    current: s.current, record: s.members.findIndex((c) => c.record === s.mem.record),
    vm: s.vm, running: s.running, tasks: s.tasks, block: s.block, map: s.map,
    planes: s.planes ? toBase64(s.planes) : null, walls: s.walls, offers: s.offers, searchKept: s.searchKept,
    picture: s.picture, lines: s.lines, monsters: s.monsters, wait: s.wait, over: s.over,
    pile: savePile(s.pile), vault: savePile(s.vault),
    fight: s.fight ? saveFight(s.fight, s.members) : null,
    healCounter: s.healCounter, disturbed: s.disturbed,
  }));
}

function restore(world: World, data: Uint8Array): State {
  const j = JSON.parse(new TextDecoder().decode(data));
  if (j.engine !== ENGINE_ID || (j.version !== 1 && j.version !== SAVE_VERSION)) throw new Error('not a save of this game and version');
  const members: Character[] = j.members.map(loadCharacter);
  const s: State = {
    world, rng: j.rng, mem: null as unknown as ScriptMemory, members, current: j.current, roster: (j.roster ?? []).map(loadCharacter), rosterStamp: 0, vm: j.vm,
    running: j.running, tasks: j.tasks, block: j.block, map: j.map, planes: j.planes === null ? null : fromBase64(j.planes),
    walls: j.walls, offers: j.offers, searchKept: j.searchKept, picture: j.picture, lines: j.lines,
    monsters: j.monsters, pile: loadPile(j.pile), vault: loadPile(j.vault), fight: null, wait: j.wait, over: j.over,
    healCounter: j.healCounter ?? 0, disturbed: j.disturbed ?? false,
  };
  s.mem = emptyMemory(members, j.globals, () => s);
  const load = (to: Uint16Array, from: string) => new Uint8Array(to.buffer).set(fromBase64(from));
  load(s.mem.area, j.area);
  load(s.mem.party, j.party);
  load(s.mem.temp, j.temp);
  const stored = world.game.json.scripts[s.block];
  if (stored !== undefined) s.mem.script.set(fromBase64(stored).subarray(0, s.mem.script.length));
  for (const [at, v] of j.script as [number, number][]) s.mem.script[at] = v;
  if (members[j.record]) s.mem.record = members[j.record].record;
  if (j.fight) s.fight = restoreFight(j.fight, world.game.json, members, (n) => random(s, n));
  return s;
}

function view(s: State): View {
  const g = s.mem.globals;
  const wait = s.wait;
  return {
    block: s.block, map: s.map, x: g.mapX, y: g.mapY, facing: facingOf(s), planes: s.planes, walls: [...s.walls] as WallBindings,
    words: { open: area(s, 0x4bfd), roof: area(s, 0x4bfe) },
    outdoor: area(s, 0x4be6) === 0,
    hour: area(s, 0x4bc9), minute: area(s, 0x4bc8) * 10 + area(s, 0x4bc7), day: area(s, 0x4bca),
    searching: (word(s, 0x7eca) & 1) !== 0, picture: s.picture, lines: [...s.lines],
    wait: wait && {
      kind: (wait.kind === 'make' && wait.page === 'name') || (wait.kind === 'party' && wait.page === 'rename') ? 'string' as const : wait.kind,
      ...(wait.kind === 'menu' || (wait.kind === 'party' && wait.page !== 'rename') || (wait.kind === 'make' && wait.page !== 'name') ? { options: wait.options }
        : wait.kind === 'door' ? { options: wait.ways as string[] }
          : wait.kind === 'fight' ? { options: fightOptions(s.fight!) }
          : wait.kind === 'trade' ? { options: tradeOptions(tradeContext(s, wait.place), wait) }
          : wait.kind === 'member' ? { options: s.members.map((c) => nameOf(c.record)) }
            : wait.kind === 'sheet' ? { options: sheetOptions(sheetContext(s), wait) }
              : wait.kind === 'camp' ? { options: campOptions(campContext(s), wait) }
              : wait.kind === 'stub' ? { what: wait.what } : wait.kind === 'ending' ? { page: wait.page } : {}),
    },
    fight: s.fight ? fightView(s.fight, s.world.game.json) : null,
    sheet: wait?.kind === 'sheet' ? sheetView(sheetContext(s), wait) : wait?.kind === 'camp' ? campView(campContext(s), wait)
      : wait?.kind === 'make' ? makeView(makeContext(s), wait) : null,
    party: s.members.map((c) => ({
      name: nameOf(c.record), hp: c.record[0x1a9], max: c.record[0x78], ac: sheetValues(c.record).armourClass,
      // the game colours the name by these two bytes of the record
      state: !c.record[0x19b] ? 'out' : c.record[0x19c] === 1 ? 'other' : 'ok',
    })),
    current: s.current, source: s.world.party.source, over: s.over,
  };
}

const coverage = (): CoverageRow[] => [
  { area: 'script machine: values, branches, memory', grade: 'harness' },
  { area: 'walking, doors, clock', grade: 'harness' },
  { area: 'block, map and wall loading, run order, menus across, typed text, pictures', grade: 'harness' },
  { area: 'menus down the screen, turning, search and look, sight distance', grade: 'code' },
  { area: 'the 3D view', grade: 'harness', note: 'draw list; pixels not compared with the running game' },
  { area: 'random numbers, text layout, encounter sprites', grade: 'stub', note: 'our own' },
  { area: 'derived character values, readying, dropping, halving, joining, carrying, item names', grade: 'harness' },
  { area: 'character screen layout and its trade and drop questions', grade: 'code' },
  { area: 'clock and effect expiry, resting, memorising, healing and effect spells outside combat', grade: 'harness' },
  { area: 'scribing; spells with their own routine; casting outside combat', grade: 'harness' },
  { area: 'what some effects do as they end or inside a fight; a few spells', grade: 'open' },
  { area: 'saving throws, hits and damage a script deals out', grade: 'code', note: 'the rules are the fight’s; effects are not heard' },
  { area: 'fights, indoors and out: the ground, round order, both sides’ turns, blows, moving, guarding, fleeing, morale, weapon choice, monsters, end of fight, experience, treasure', grade: 'harness' },
  { area: 'fight menus, aim list, treasure page, the fight screen’s layout', grade: 'stub', note: 'our own' },
  { area: 'level 1 and 2 combat spells and the computer’s choice of spell', grade: 'harness' },
  { area: 'who and what a spell is aimed at; the scroll list; modify and changing class', grade: 'harness' },
  { area: 'stepping the aim between fighters, effects heard in ordinary attacks', grade: 'stub', note: 'our own' },
  { area: 'level 3 spells, clouds, turning undead, item use, the spells items carry', grade: 'harness' },
  { area: 'one spell an item carries (98); level 4 and 5 spells no one can memorise', grade: 'open' },
  { area: 'money, buying, selling, appraising, random treasure, temple services', grade: 'harness' },
  { area: 'shop, temple, vault and treasure menus; the vault kept in the save', grade: 'stub', note: 'our own' },
  { area: 'making a character: tables, dice, ability limits, starting levels, spells and money; who may be added', grade: 'harness' },
  { area: 'the company’s pages; no picture editor beyond head and body', grade: 'stub', note: 'our own' },
  { area: 'sound', grade: 'open' },
  { area: 'identifying in the shop; the ending’s pages', grade: 'harness', note: 'the ending’s pages are read from the game’s code; frame and pacing ours' },
];

/** `data`: the extracted files (amiga/export-engine.ts); null: detection only */
export function makeGatewayEngine(data: GameData | null): Engine<World, State, Cmd, Ev, View> {
  return {
    id: ENGINE_ID,
    timing: { tickMs: 60, mode: 'turn' },
    detect(files: FileSet) {
      const need = ['GateWay', 'DiskC/ECL.glb', 'DiskC/Geo.glb'];
      if (!need.every((n) => files.has(n))) return null;
      return { engine: ENGINE_ID, variant: 'amiga', title: 'Gateway to the Savage Frontier', evidence: need.map((n) => `${n}:${files.size(n)}`) };
    },
    load(files: FileSet): World {
      if (!data) throw new Error('the engine data are missing: run npx tsx tools/gatewaytothesavagefrontier/amiga/export-engine.ts');
      return { game: data, party: findParty(files) };
    },
    newGame,
    step(s: State, cmds: Cmd[]) {
      const ev: Ev[] = [];
      for (const cmd of cmds) {
        const { mapX, mapY } = s.mem.globals;
        const hoard = atTreasure(s);
        command(s, cmd, ev);
        songSounds(s, hoard, ev);
        // the dungeon loop sounds again when the party has ended elsewhere (0x2EC3C)
        for (const c of moveSounds(false, s.mem.globals.mapX !== mapX || s.mem.globals.mapY !== mapY)) ev.push({ type: 'sound', ...c });
        if (s.fight) fightSounds(s.fight, ev);
      }
      return ev;
    },
    view,
    // nobody left, or the script's game over: the last good autosave stays
    over: (s) => !!s.over,
    save,
    restore,
    coverage,
  };
}

export const gameData = (json: GameJson, viewData: ViewData): GameData => ({ json, view: viewData });
