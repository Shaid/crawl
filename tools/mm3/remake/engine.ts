/**
 * Might & Magic III (Amiga) as a shell engine, round 2: the party of the game's own starting state walks the indoor
 * maps, with the program's own movement, clock and view draw list (`tools/mm3/walk.ts`, `view.ts`, rules ports) over an
 * image of the program's data segment, and the squares' event scripts (`squares.ts`). Each map's monsters and objects are
 * placed by the program's own loader. Town services run as ported screens
 * (`town.ts`).
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { DATA_BASE, DATA_LEN, ImageMem } from '../image-mem.ts';
import { g, type Mem } from '../rules-mem.ts';
import { information } from '../info.ts';
import { BORDER_STEPS, borderList, buttonRects, partyList, portraitRects, FRAME, MAIN_TABLE, PANEL, type Rect } from '../frame.ts';
import { worstCondition, charLevel, getStat, maxHp, maxSp, armourClass, savingThrow, CHAR0, CHAR_SIZE, SEED } from '../rules.ts';
import { advanceClock, timePasses } from '../rules3.ts';
import { restock } from '../services.ts';
import { endEffects, objectHere, recoverMonsters, skyMap } from '../loop.ts';
import { rest, stepTick, thievery, trapDamage } from '../rules4.ts';
import { partySkill } from '../rules6.ts';
import { advance, cellAt, crossEdges, loadBlocks, walk, wallAt, MOVE, W, type BlockHost, type WalkHost } from '../walk.ts';
import { composeIndoor, composeOutdoor, drawList, redrawIndoor, redrawOutdoor, missileMark, missileOf, SHEET, type Draw } from '../view.ts';
import { engaged, FIGHT, fightCommand, castOutside, openMember, itemHost, monstersAct, partyShoot, SHOOT_KEY, startFight, endCommand, type FightEvent, type FightHost, type SubScreen } from '../fight.ts';
import { itemScreen, type ItemHost, type ItemMode, type ItemMsg, type ItemWait } from '../items.ts';
import { spellCost } from '../rules2.ts';
import { dataHunkOf, dataStrings } from './data-hunk.ts';
import { SONG_FILES, type SoundSet } from '../sound/director.ts';
import type { ServiceSong } from '../sound/tables.ts';
import { serviceOfAsk } from './town.ts';
import { toEntrance } from '../fight.ts';
import { statLines, statWords, type StatWords } from './statbox-text.ts';
import { arena } from '../arena.ts';
import { arenaShown } from './arena-boxes.ts';
import { DELAY, panelKey, wizardHelp, type PanelAt } from '../control-panel.ts';
import { detectList, endingScore, hallWave, identify, payHirelings, saveParty, statBox } from '../rules7.ts';
import { InnMem, ROSTER_AT, ROSTER_BYTES, runInn, type InnView, type InnWords } from './inn.ts';
import { partyToRoster } from '../roster.ts';
import { loadSquareData } from '../events.ts';
import { keepBlocks, keepMap, type MapFiles } from '../keep.ts';
import { flagSet, loadMap } from '../rules4.ts';
import { runSquare, type AskKind, type SquareIo } from './squares.ts';
import { overlayString, readList, type Box } from './boxes.ts';
import type { TownShown } from './town-windows.ts';
import { itemScreenPicture, type ItemShown } from './item-boxes.ts';
import { memberShown } from './member-boxes.ts';
import { restAsk, restDanger, restReport, turnedBack, wagesWindow } from '../notice-windows.ts';
import { askShown, itemWords, windowBox } from './item-boxes.ts';
import type { ServiceWindow } from '../service-windows.ts';
import { screenWords, type InnPaper } from './inn-screen.ts';
import { memberPage } from '../member.ts';
import { bash, dismiss, DISMISS_LIST, pickMember, viewNotes, type AskHost, type Notes } from '../panel-buttons.ts';
import { CARTOGRAPHER, eyeOpen, eyeTiles, eyeWindow, MAP_LIST, mapTiles, mapWindow, markSquare, type Tile } from '../automap.ts';
import { gatherSplats, type Splat } from '../splats.ts';
import { castShown, panelBox } from './cast-boxes.ts';
import { findsView, type FindsIo } from './finds-boxes.ts';

export const EXE_NAME = 'Might&MagicIII';
/** `world.json` of `npm run mm3:extract` */
export interface WorldJson { version: number; mazes: Record<string, string>; party: string; roster: string; events: Record<string, string>; bins: Record<string, string>; texts: Record<string, string>; pictures: Record<string, string>; seriesOfMap: number[]; series: Record<string, string>; skies: string[]; monsterPictures: Record<string, string>; monsterNames: Record<string, string>; spellNames: Record<string, string>; itemNames: Record<string, string>; weekdays?: string[]; outdoorSheets?: Record<string, string>; tavern?: string; spldesc?: string; jester?: string; awards?: string; mapSheets?: Record<string, string>; corak?: string; quests?: string }
export interface Mm3World { /** the words of the member page's stat boxes */ stat: StatWords; tavern: Uint8Array; spldesc: Uint8Array; jester: Uint8Array; data: Uint8Array; mazes: Map<number, Uint8Array>; events: Map<number, Uint8Array>; bins: Map<number, Uint8Array>; texts: Map<number, Uint8Array>; /** the user's song files and the executable they are read with */ sound?: SoundSet; /** the program's words for race, sex, class and alignment */ inn: InnWords; words: string[]; pictures: Record<string, string>; monsterPictures: Record<string, string>; monsterNames: Record<string, string>; spellNames: Record<string, string>; itemNames: Record<string, string>; outdoorSheets: Record<string, string>; weekdays: string[]; party: Uint8Array; roster: Uint8Array; series: (map: number) => string; /** the tile sheet the map button draws with */ mapSheet: (map: number) => string; /** the view button's texts */ notes: Notes }

export type Mm3Cmd = { kind: 'filmDone' } | { kind: 'move'; code: number } | { kind: 'pick'; who: number } | { kind: 'yes'; yes: boolean } | { kind: 'type'; text: string } | { kind: 'fight'; code: number }
  /** the title's `Start a New Game` */
  | { kind: 'start' };
/** a command of a fight stopped at one of its screens: the keys so far are played again from the memory before it */
export interface Sub { code: number; keys: number[]; kind: SubScreen['screen'] | 'control'; lines: string[]; said: number; /** the program's window over our lines */ shown?: Shownwindows; /** what the control panel waits on */ at?: PanelAt }
/** a command waiting for input: `code` null = the arrival at the start square */
/** the program's windows on screen (`boxes.ts`), and whether the text lines stand in them */
export interface Shownwindows {
  boxes?: Box[] | undefined;
  /** the lines of `window` are in the program's windows: ours does not show them */
  boxed?: boolean | undefined;
  /** printed on the screen itself (a town service's picture), and a service column's click areas */
  screen?: TownShown['screen'] | undefined;
  areas?: TownShown['areas'] | undefined;
  /** the question is asked by the program's own window or buttons; `any` = any key answers it */
  prompt?: 'ask' | 'any' | undefined;
  /** the program's windows hold everything: none of our lines or key buttons beside them */
  full?: boolean | undefined;
  /** the roster screen or creation as the program's own pages */
  inn?: InnPaper | undefined;
  /** the view as it stood when the question was asked: the state itself goes back to before the command */
  scene?: Mm3View['draws'] | undefined;
}
export interface Ask extends Shownwindows { code: number | null; answers: (number | string)[]; kind: AskKind; label: string; window: string[] }
export type Mm3Event = { type: 'message'; text: string } | { type: 'sound'; n: number; /** heard after so many steps of the command's flight have been shown */ step?: number }
  /** a button of the control panel that the shell carries out: the switches, the save slots, leaving for the title */
  | { type: 'panel'; what: 'effects' | 'music' | 'save' | 'load' | 'quit' };
export interface Mm3State {
  world: Mm3World; m: ImageMem; log: string[]; ask: Ask | null; window: string[];
  /** the program's windows as they stand: shown, never read by a rule */
  shown: Shownwindows;
  /** the thirty roster records; the party's own are copies beside the data segment */
  roster: Uint8Array;
  /** the roster screen or creation page a question is asked on */
  inn: (InnView & { shown: Shown }) | null;
  /** the files of the working directory that play has changed (`keep.ts`) */
  kept: Record<string, string>;
  /** what a fight has already said is not in the remake: each once a game */
  told: string[];
  sub: Sub | null;
  /** the game is won and the ending film is to be shown: its score */
  film: number | null;
  /** set on a new game until its title is passed or a command is played; never saved */
  title?: boolean;
  /** the picture files the loader named for this map: five of objects (the program reuses those bytes for text afterwards), then three of monsters */
  pictures: string[];
}
export interface Member { name: string; level: number; hp: number; sp: number; dead: boolean; condition: string }
/** the engaged monsters in the order the program letters them, whose turn it is and whom a blow goes to */
/** what the strip and the list of names show of the party */
export interface Shown { frame: Pick<Mm3View['frame'], 'strip' | 'portraits' | 'roster'>; party: Member[] }
export interface FightView { screen: { kind: Sub['kind']; lines: string[] } | null; actor: number; target: number; foes: ({ name: string; health: 'full' | 'hurt' | 'low' } | null)[]; /** the program's panel, with the user's executable at hand */ panel: Box | null }
export interface Mm3View {
  /** missiles of the last command, one list per redraw, and a count that tells commands apart */
  flight: Draw[][]; turn: number;
  /** the program's control panel and party strip as draw lists, the click areas, and the roster place behind each portrait */
  /** `border`: the frame round the view, once for each step of its figures (one entry while none moves) */
  frame: { border: Draw[][]; panel: Draw[]; strip: Draw[]; buttons: Rect[]; portraits: Rect[]; roster: number[] };
  map: number; x: number; y: number; facing: number; outdoor: boolean; ground: string[] | null; series: string; night: boolean; minutes: number; day: number; year: number;
  draws: Draw[];
  /** the list as the composer's next redraws make it, one animation cycle (the first entry is `draws`) */
  frames: Draw[][];
  /** the files behind the five object picture slots */
  pictures: string[];
  /** what a new hit or miss draws once before the loop */
  flash: Draw[][];
  fight: FightView | null; lost: boolean;
  /** the ending film waits to be shown, with this score */
  film: number | null;
  /** a new game whose title has not been passed; any command passes it */
  title: boolean;
  /** the inn's roster screen or character creation */
  inn: (InnView & { shown: Shown }) | null;
  /** the town service on screen, for its song */
  service: ServiceSong | null;
  /** the screen a command is waiting at, in a fight or out of one */
  screen: { kind: Sub['kind']; lines: string[] } | null;
  /** the control panel while it is up */
  control: { at: PanelAt; delay: number } | null;
  dark: boolean; party: Member[]; log: string[]; ask: { kind: AskKind; label: string } | null; window: string[];
  shown: Shownwindows;
  /** the little map of the Wizard Eye, while the spell is in force */
  eye: Box | null;
  /** pictures on the portraits that the last command left, and a count that tells commands apart */
  splats: { list: Splat[]; turn: number };
  /** the sign over the view with the board it names */
  sign: { text: string; lists: Box['lists'] } | null;
}

/** the values the port stands in for the sheet pointers the list names */
export const sheetMark = (slot: number) => (0x00aa0000 + slot) >>> 0;

const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const isOutdoor = (map: number) => { const d = map - 1; return d >= 0x28 && d !== 0x68 && d !== 0x69; };
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const LOG = 4;

const stringsOf = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s.split('\0'); };

function makeWorld(files: FileSet, j: WorldJson): Mm3World {
  const exe = files.read(EXE_NAME);
  if (!exe) throw new Error(`${EXE_NAME} is missing`);
  return {
    data: dataHunkOf(exe).slice(),
    stat: statWords(exe, dataHunkOf(exe), unb64(j.awards ?? '')),
    sound: { exe, files: new Map(SONG_FILES.flatMap(n => { const f = files.read(n); return f ? [[n, f] as const] : []; })) },
    mazes: new Map(Object.entries(j.mazes).map(([k, v]) => [Number(k), unb64(v)])),
    party: unb64(j.party), roster: unb64(j.roster), tavern: unb64(j.tavern ?? ''), spldesc: unb64(j.spldesc ?? ''), jester: unb64(j.jester ?? ''), outdoorSheets: j.outdoorSheets ?? {},
    bins: new Map(Object.entries(j.bins).map(([k, v]) => [Number(k), unb64(v)])),
    events: new Map(Object.entries(j.events).map(([k, v]) => [Number(k), unb64(v)])),
    texts: new Map(Object.entries(j.texts).map(([k, v]) => [Number(k), unb64(v)])),
    pictures: j.pictures, monsterPictures: j.monsterPictures, monsterNames: j.monsterNames, spellNames: j.spellNames, itemNames: j.itemNames, weekdays: j.weekdays ?? [],
    inn: {
      classes: dataStrings(exe, Array.from({ length: 10 }, (_, i) => 0x7ffe - 0x483e + 4 * i)), races: dataStrings(exe, Array.from({ length: 5 }, (_, i) => 0x7ffe - 0x4812 + 4 * i)),
      sexes: dataStrings(exe, [0, 1].map(i => 0x7ffe - 0x47ee + 4 * i)), aligns: dataStrings(exe, [0, 1, 2].map(i => 0x7ffe - 0x47fa + 4 * i)),
    },
    words: dataStrings(exe, Array.from({ length: 13 }, (_, i) => 0x7ffe - 0x46ea + 4 * i)),
    series: map => j.series[String(j.seriesOfMap[map - 1] ?? 0)] ?? 'twn',
    mapSheet: map => (isOutdoor(map) ? 'out.til' : j.mapSheets?.[String(j.seriesOfMap[map - 1] ?? 0)] ?? ''),
    notes: { maps: stringsOf(unb64(j.corak ?? '')), quests: stringsOf(unb64(j.quests ?? '')) },
  };
}

const image = (world: Mm3World) => { const m = new ImageMem(); m.bytes.set(world.data); return m; };
const blockHost = (st: { world: Mm3World; m: ImageMem; kept?: Mm3State['kept'] }): BlockHost => ({
  maze: id => (st.kept ? fileOf(st as Mm3State, `d${id}`, st.world.mazes.get(id)) : st.world.mazes.get(id)) ?? new Uint8Array(0x340),
  // nothing is written before a map has been loaded (a new game)
  keep: () => { if (st.kept && st.m.r32(g(0xcb6))) keepBlocks(st.m, mapFiles(st as Mm3State, st.m.r8(g(0xdb8)))); },
  flag: id => flagSet(st.m, g(-0x12fc), id),
});
const loadSquares = (st: Mm3State, map: number) => loadSquareData(st.m, fileOf(st, `e${map}`, st.world.events.get(map)) ?? new Uint8Array(0), st.world.texts.get(map) ?? new Uint8Array(0));

/** the data segment with the three files the loader reads laid beside it */
const STAGE = 0x40000000;
function staged(m: ImageMem, files: Uint8Array[]): { mem: Mem; loads: [number, number][] } {
  const at: number[] = [];
  let size = 0;
  for (const f of files) { at.push(size); size += f.length; }
  const buf = new Uint8Array(size);
  files.forEach((f, i) => buf.set(f, at[i]!));
  const mem: Mem = {
    // a placement file may name a picture slot it does not fill; the program then reads a byte past its data segment,
    // which we cannot know: 0 (ours)
    r8: a => (a >= STAGE ? buf[a - STAGE]! : a >= DATA_BASE && a < DATA_BASE + DATA_LEN ? m.r8(a) : 0),
    r16: a => (mem.r8(a) << 8) | mem.r8(a + 1),
    r32: a => ((mem.r16(a) << 16) | mem.r16(a + 2)) >>> 0,
    w8: (a, v) => m.w8(a, v), w16: (a, v) => m.w16(a, v), w32: (a, v) => m.w32(a, v),
  };
  return { mem, loads: files.map((f, i) => [STAGE + at[i]!, f.length]) };
}

/**
 * The working directory's files as play has changed them (`keep.ts`, the program's `mm3.cur`): `e<map>` the square
 * events, `d<id>` a maze block, `b<map>` the placement file. A plain number is what a save from before this held.
 */
const fileOf = (st: Mm3State, key: string, shipped: Uint8Array | undefined) => (st.kept[key] !== undefined ? unb64(st.kept[key]!) : shipped);
const putFile = (st: Mm3State, key: string, bytes: Uint8Array) => { st.kept = { ...st.kept, [key]: b64(bytes) }; };
const mapFiles = (st: Mm3State, map: number): MapFiles => ({
  events: (_, bytes) => putFile(st, `e${map}`, bytes),
  block: (id, bytes) => { if (id) putFile(st, `d${id}`, bytes); },
  placement: () => fileOf(st, `b${map}`, st.world.bins.get(map)) ?? new Uint8Array(0),
  setPlacement: (_, bytes) => { if (bytes.length) putFile(st, `b${map}`, bytes); },
});

/** what the program writes of the map it leaves */
function keepSquares(st: Mm3State, map: number) {
  const { m } = st, count = m.r8(g(0x1f72)), file = st.world.bins.get(map) ?? new Uint8Array(0);
  // ours: monsters that a fight added beyond the file's own are not written (the program would write them over the
  // file's end mark and what follows it)
  let records = 0;
  while (3 * records < file.length && file[3 * records] !== 0xff) records++;
  m.w8(g(0x1f72), Math.min(count, records));
  keepMap(m, mapFiles(st, map), map);
  m.w8(g(0x1f72), count);
}

/** a save from before the files held what a map left: the monsters' and objects' arrays, put over what was loaded */
const MONSTERS = [0xf42, 0xdee, 0x11ea, 0x1096, 0x188e, 0x133e, 0x1492, 0x173a];
function olderKept(st: Mm3State, map: number) {
  const { m } = st, old = st.kept[map];
  if (old === undefined) return;
  const b = unb64(old);
  m.w8(g(0x1f72), b[0]!);
  m.w8(g(0x3344), b[1]!);
  let at = 2;
  for (const [d, n] of [...MONSTERS.map(d => [d, 2 * b[0]!] as const), [-0x1042, 12 * b[1]! + 12] as const]) { m.put(d, b.subarray(at, at + n)); at += n; }
  const rest = { ...st.kept };
  delete rest[map];
  st.kept = rest;
}

/** the program's map change: keep what the old map held, then its loader places the new map's monsters and objects */
export function enterMap(st: Mm3State, map: number, from: number | null) {
  if (from !== map) putString(st.m, SIGN_BUF, '', SIGN_ROOM);
  const { m, world } = st;
  if (from !== null) keepSquares(st, from);
  const files = [fileOf(st, `b${map}`, world.bins.get(map)), fileOf(st, `e${map}`, world.events.get(map)), world.texts.get(map)].map(f => f ?? new Uint8Array(0));
  // a map with no placement file has nobody and nothing on it
  if (!files[0]!.length) files[0] = new Uint8Array(7).fill(0xff);
  const { mem, loads } = staged(m, files);
  m.w32(g(0xcb6), 0);
  loadMap(mem, map - 1, { loads });
  // such an object has no picture to draw or animate: it is put out of sight (ours)
  for (let i = 0; i < m.r8(g(0x3344)); i++) {
    const rec = g(-0x1042) + 12 * i;
    if (m.r16(rec + 8) === 0xffff) { m.w16(rec, 0x80); m.w16(rec + 2, 0x80); m.w16(rec + 8, 0); m.w16(rec + 6, 0); }
  }
  // the program keeps the map's number here too (`R+0x8D58`, `OV4+0x9B70`); shop shelves and temple prices are read by it
  m.w8(g(0xdb8), map);
  st.pictures = Array.from({ length: 5 }, (_, i) => world.pictures[String(m.r8(g(-0x1280) + i))] ?? '');
  // the loader's monster pictures: three per map, by number
  const of = map === 0x69 ? 0x41 : map;
  for (let i = 0; i < 3; i++) st.pictures.push(of < 0x42 ? world.monsterPictures[String(m.r8(g(-0x3e9b) + of * 3 + i - 3))] ?? '' : '');
  for (let i = 0; i < 5; i++) m.w32(g(0xc4a) + 4 * i, sheetMark(0xc4a + 4 * i));
  for (let i = 0; i < 3; i++) m.w32(g(0xc5e) + 4 * i, sheetMark(0xc5e + 4 * i));
  m.w32(g(0xcaa), sheetMark(0xcaa));
  olderKept(st, map);
  loadSquares(st, map);
}

/** the program's one redraw (`OV4+0x0000`) is two: indoors and out */
/** the steps of a flight of missiles as the redraws of one command drew them, to be played once on screen: not state */
const flights = new WeakMap<ImageMem, Draw[][]>();
function redraw(m: ImageMem, sound: Turn['sound']) {
  // a missile stopped by a wall is heard when the flight is played that far
  const o = { sound: (n: number) => sound(n, flights.get(m)?.length ?? 0) };
  if (m.r8(g(W.outdoors))) redrawOutdoor(m, o); else redrawIndoor(m, o);
  const list = drawList(m);
  if (list.some(d => missileOf(d.sheet) >= 0)) {
    const steps = flights.get(m) ?? [];
    if (steps.length < 40) flights.set(m, [...steps, list]);
  }
}
const compose = (m: ImageMem) => { if (m.r8(g(W.outdoors))) composeOutdoor(m); else composeIndoor(m); };
const inFight = (m: ImageMem) => m.r8(g(-0x104a)) === 2;
const lost = (m: ImageMem) => m.r8(g(-0x3307)) !== 0;

/** the redraw starts a fight when a monster is engaged (`OV4+0x001E..0x004C`) */
function meet(st: Mm3State, turn: Turn) {
  const { m } = st;
  if (lost(m) || inFight(m) || m.r8(g(-0x33a9)) || !engaged(m)) return;
  turn.say('A fight!');
  if (!startFight(m, fightHost(st, turn))) ending(st, turn);
}
function ending(st: Mm3State, turn: Turn) {
  const { m } = st;
  turn.say(lost(m) ? 'The whole party has fallen. Load a saved game or start a new one.' : 'The fight is over.');
  redraw(m, turn.sound);
}

/** the hand-out's window while a square or a step waits on it */
const findsIo = (st: Mm3State, turn: Turn): FindsIo => ({
  under: () => st.shown, show: shown => { st.shown = shown; }, wait: () => { turn.ask('key', 'Press a key.'); }, sound: turn.sound,
});

const foeName = (st: Mm3State, type: number) => st.world.monsterNames[String(type)] ?? 'monster';
function fightHost(st: Mm3State, turn: Turn): FightHost {
  const { m } = st;
  const name = (i: number) => member(m, i).name;
  return {
    redraw: () => redraw(m, turn.sound),
    load: missileMark,
    time: () => passTime(st, 1, turn),
    // the screens of a command are answered by `fight`; the opening of a fight has none
    nextKey: () => { throw new Error('a screen outside a command'); },
    view: findsView(m, st.world.sound?.exe, findsIo(st, turn)),
    discard: () => { turn.say('Every pack is full: the finds are left where they are.'); return false; },
    calls: calls => { for (const [what, args] of calls) if (what === 'cue') turn.sound(args[0] as number); },
    // the one question a rest may ask cannot be put in the middle of a spell: ours answers yes
    rest: () => restParty(st, { ...turn, ask: () => 1 }),
    note: (e: FightEvent) => {
      // the program can wait for a command while the turn stands on a monster (a fight that opens with a round used
      // up, as after a broken-off rest): its own command then names no member, and there is nothing of ours to say
      if ('member' in e && e.member >= m.r8(g(W.count))) return;
      if (e.e === 'attack') turn.say(e.killed ? `${name(e.member)} kills the ${foeName(st, e.type)}.` : e.damage ? `${name(e.member)} hits the ${foeName(st, e.type)} for ${e.damage}.` : `${name(e.member)} misses.`);
      else if (e.e === 'cast') turn.say(`${name(e.member)} casts ${spellName(st, e.spell)}.`);
      else if (e.e === 'unpaid') turn.say(e.why === 'sp' ? 'Not enough spell points.' : e.why === 'gems' ? 'Not enough gems.' : e.why === 'combat' ? `${spellName(st, e.spell)} cannot be cast in a fight.` : `${name(e.member)} cannot cast now.`);
      else if (e.e === 'found') turn.say(`${name(e.member)} takes: ${st.world.itemNames[String(e.item)] ?? 'an item'}.`);
      else if (e.e === 'gold') turn.say(`The party takes ${e.gold} gold and ${e.gems} gems.`);
      else if (e.e === 'struck') turn.say(e.damage ? `${name(e.member)} is hit for ${e.damage}.` : `${name(e.member)} is struck, unharmed.`);
      else if (e.e === 'ran') turn.say(e.got ? `${name(e.member)} gets away.` : `${name(e.member)} cannot get away.`);
      else if (e.e === 'block') turn.say(`${name(e.member)} blocks.`);
      else if (e.e === 'used') turn.say(e.spell < 0 ? `${name(e.member)} uses it.` : `${name(e.member)} uses it: ${spellName(st, e.spell)}.`);
      else if (e.e === 'item') turn.say(itemMessage(st, e.msg));
      else if (e.e === 'absent') absent(st, turn, e.what);
      else if (e.e === 'shot') turn.say('Something shoots at the party!');
      else if (e.e === 'failed') turn.say('The spell has nothing to work on.');
    },
  };
}

function absent(st: Mm3State, turn: Turn, what: string) {
  if (st.told.includes(what)) return;
  st.told = [...st.told, what];
  turn.say(`Not in the remake yet: ${what}.`);
}
/** what a command code of the program's dispatcher does in a fight here */
/** the information screen's codes: the button (in a fight) and the key */
const INFO = new Set([7, 73]);
/** the quick reference (code 8 or 81); our lines are for a host without the program's windows */
const QUICK = new Set([8, 81]);
const quickLines = (m: ImageMem) => Array.from({ length: m.r8(g(W.count)) }, (_, i) => {
  const c = chr(i), p = member(m, i);
  return `${i + 1} ${p.name.slice(0, 11)}  L${p.level} hp ${p.hp}/${maxHp(m, c)} sp ${p.sp}/${maxSp(m, c)} ac ${armourClass(m, c, 0)}${p.condition ? ` ${p.condition}` : ''}`;
});
const spellName = (st: Mm3State, spell: number) => st.world.spellNames[String(spell)] ?? 'a spell';
const experience = (m: ImageMem) => Array.from({ length: m.r8(g(W.count)) }, (_, i) => m.r32(chr(i) + 0x12c));
/** the code our shell sends for resting out of a fight (the program's key R, which in a fight runs) */
const REST_KEY = 82;
/** the panel's other buttons out of a fight: Bash, Dismiss, View, Map */
const BASH = 66, DISMISS = 68, NOTES = 86, MAP = 77, BUTTONS = [BASH, DISMISS, NOTES, MAP];
/** the program's command 9: the control panel (a place on the view, or Tab) */
const PANEL_CODE = 9;
/** our own code for the wizard's help, carried out as a command of its own */
const WIZARD = -9;
const PANEL_LINES: Record<PanelAt, string[]> = {
  buttons: ['Control panel: E effects, M music, D delay, L load, S save', 'Q quit, W the wizard\'s help; another key closes.'],
  noLoad: ['No loading in a fight.'], noSave: ['No saving in a fight.'], noSaveHere: ['This place cannot be saved in.'], saved: ['The game is saved.'],
  quit: ['Leave the game? (Y / N)'], wizard: ['Ask for the wizard\'s help? (Y / N)'],
};
const panelSub = (at: PanelAt): Sub => ({ code: PANEL_CODE, keys: [], kind: 'control', lines: PANEL_LINES[at], said: 0, at });

/** one key on the control panel; what the shell must do goes out as events */
function control(st: Mm3State, key: number, out: Mm3Event[]) {
  const { m } = st, at = st.sub!.at!;
  revision.set(st, (revision.get(st) ?? 0) + 1);
  if (at === 'wizard' && (key === 0 || key === 89)) { st.sub = null; fight(st, WIZARD, out); return; }
  const next = panelKey(m, at, key, {
    words: PANEL_WORDS, game: '',
    // which games there are is the shell's to know: it is asked to load, and offers its list
    saves: () => 1, pick: () => true,
    emit: op => {
      if (op[0] === 'save') out.push({ type: 'panel', what: 'save' });
      else if (op[0] === 'load') out.push({ type: 'panel', what: 'load' });
      else if (op[0] === 'exit') out.push({ type: 'panel', what: 'quit' });
    },
  });
  if (at === 'buttons' && (key === 0 || key === 69)) out.push({ type: 'panel', what: 'effects' });
  if (at === 'buttons' && (key === 1 || key === 77)) out.push({ type: 'panel', what: 'music' });
  st.sub = next && panelSub(next);
}
/** the rules of the panel are run here; its words are composed by the view, from the user's file */
const PANEL_WORDS = { string: () => '', name: () => '', list: () => 0 };

class NeedKey extends Error { readonly screen: SubScreen; constructor(screen: SubScreen) { super('a key is wanted'); this.screen = screen; } }

/** one command of a fight, from the start or with the keys its screens have had so far */
function fight(st: Mm3State, code: number, out: Mm3Event[], sub: Sub | null = null) {
  const { m } = st;
  const events: Mm3Event[] = [], told_lines = new Set<number>();
  const turn: Turn = {
    say: (text, quiet) => { if (quiet) told_lines.add(events.length); events.push({ type: 'message', text }); },
    ask: () => { throw new Error('no question in a fight'); },
    page: shown => { found = { ...shown, boxed: true, full: true }; host.nextKey({ screen: 'key' }); found = null; },
    sound: (n, step) => events.push({ type: 'sound', n, ...(step === undefined ? {} : { step }) }),
    time: minutes => passTime(st, minutes, turn),
  };
  const emit = () => {
    events.forEach((e, i) => {
      if (i < (sub?.said ?? 0)) return;
      out.push(e);
      if (e.type === 'message') st.log = [...st.log, told_lines.has(i) ? TOLD + e.text : e.text].slice(-LOG);
    });
  };
  revision.set(st, (revision.get(st) ?? 0) + 1);
  flights.delete(st.m);
  st.window = [];
  // class 12 of the shooting monsters shares a picture the program loads with the fight's
  m.w32(g(-0x1676), missileMark(12));
  // the program redraws while it waits, so the last command's splats are gone by the next key
  if (!sub) for (let i = 0; i < 8 && splashing(m); i++) compose(m);
  const inside = inFight(m);
  // the information screen and the quick reference: a window that any key closes, and no turn taken
  if (INFO.has(code) || QUICK.has(code)) {
    const kind = INFO.has(code) ? 'info' : 'reference';
    if (sub) { st.sub = null; return; }
    const exe = st.world.sound?.exe;
    const windows = memberShown(m, st.world.stat, { screen: kind }, exe);
    st.sub = { code, keys: [], kind, lines: kind === 'info' ? infoLines(st) : quickLines(m), said: 0, ...(windows ? { shown: { ...windows, boxed: true, full: true } } : {}) };
    return;
  }
  const before = m.bytes.slice(), told = st.told, had = experience(m), keys = sub?.keys ?? [], pictures = st.pictures, kept = st.kept;
  let used = 0;
  const map = m.r8(g(W.map)), at = m.r16(g(W.x));
  let loaded = map;
  const load = (to: number) => {
    m.w8(g(W.map), to);
    m.w8(g(W.block), 0);
    loadBlocks(m, to, blockHost(st));
    m.w8(g(W.outdoors), isOutdoor(to) ? 1 : 0);
    enterMap(st, to, loaded);
    loaded = to;
  };
  const base = fightHost(st, turn);
  let told_: ItemMsg | null = null, page: ItemShown | null = null;
  const exe = st.world.sound?.exe, picture = exe ? itemScreenPicture(exe) : null;
  let found: Shownwindows | null = null;
  const host: FightHost = {
    ...base,
    failedWaits: true,
    view: findsView(m, st.world.sound?.exe, {
      under: () => ({}), show: shown => { found = shown; }, sound: turn.sound,
      wait: () => { host.nextKey({ screen: 'key' }); found = null; },
    }),
    note: e => { if (e.e === 'item') told_ = e.msg; base.note?.(e); },
    nextKey: screen => {
      // the item screen's picture follows the waits: its page is the one drawn at the last command's wait
      if (screen.screen === 'items' && picture) page = picture(m, (screen.mode ?? (inside ? 7 : 0)) as ItemMode, screen.wait, told_);
      if (used < keys.length) return keys[used++]!;
      throw new NeedKey(screen);
    },
    // the hand-out with full packs (`OV4+0x13FD0`, code): the item screen on the first member until room is made
    discard: () => {
      turn.say('The packs are full, and there is something that must be taken.', true);
      const was = m.r8(g(-0x104a));
      m.w8(g(-0x104a), 1);
      itemScreen(m, chr(0), 8, itemHost(m, host, () => {}, 8));
      m.w8(g(-0x104a), was);
      return true;
    },
    calls: calls => {
      base.calls!(calls);
      // `OV4+0x97E6(n)`: the party is put on another map; `OV4+0x0060`: on the map's entrance
      for (const [what, args] of calls) {
        if (what === 'ov4_97e6') load(args[0] as number);
        else if (what === 'ov4_60') toEntrance(m);
      }
    },
  };
  let over = false;
  try {
    if (code === WIZARD) {
      wizardHelp(m, { emit: op => {
        if (op[0] === 'cue') turn.sound(op[1]);
        else if (op[0] === 'tomap') load(op[1]);
        else if (op[0] === 'entrance') toEntrance(m);
      } });
      if (inside) over = endCommand(m, host) === 'over';
    } else if (inside) over = fightCommand(m, code, host) === 'over';
    else if (code === FIGHT.cast || code === 67) castOutside(m, host);
    else if (code === SHOOT_KEY) { partyShoot(m, host); host.time(); }
    else if (code >= 201 && code - 201 < m.r8(g(W.count))) openMember(m, host, code - 201);
  } catch (e) {
    if (!(e instanceof NeedKey)) throw e;
    // what was said stays said; the memory goes back and the command is played again with the next key
    emit();
    // described before the memory goes back: the screen shows what the keys so far have done
    const s = e.screen;
    // the hand-out's redraw has taken the fallen out of the view
    const finds = s.screen === 'key' ? { ...(found as Shownwindows | null), scene: drawList(m) } : null;
    const windows = s.screen === 'items' ? (page as ItemShown | null) : finds ? null : memberShown(m, st.world.stat, s, st.world.sound?.exe) ?? (exe ? castShown(m, s, exe) : null);
    const shown = finds ?? (windows ? { boxes: windows.boxes, areas: windows.areas, boxed: true, full: true } : null);
    // ours, for a host without the program's windows (and what a bot reads): the list of things stays under a notice
    const lines = subLines(st, s.screen === 'items' && (s.wait.want === 'message' || s.wait.want === 'confirm') ? { ...s, wait: { want: 'command', member: s.wait.member, page: s.wait.page, selected: -1, mark: -1 } } : s);
    m.bytes.set(before);
    st.told = told;
    st.pictures = pictures;
    st.kept = kept;
    st.sub = { code, keys, kind: e.screen.screen, lines, said: events.length, ...(shown ? { shown } : {}) };
    return;
  }
  st.sub = null;
  const gained = experience(m).map((x, i) => [i, x - had[i]!] as const).filter(([, x]) => x > 0);
  if (gained.length) turn.say(`Experience: ${gained.map(([i, x]) => `${member(m, i).name} ${x}`).join(', ')}.`);
  if (over) ending(st, turn);
  emit();
  if (inside) return;
  const now = m.r8(g(W.map));
  if (now !== loaded) load(now);
  if (now !== map || m.r16(g(W.x)) !== at) command(st, null, [], out);
  else {
    const said = events.length;
    redraw(m, turn.sound);
    out.push(...events.slice(said));
  }
}

/** the screen a command is waiting at, in our own words */
function subLines(st: Mm3State, s: SubScreen): string[] {
  const { m } = st;
  const cost = (who: number, spell: number) => { const c = spellCost(m, chr(who), spell); return `${c.sp} sp${c.gems ? `, ${c.gems} gems` : ''}`; };
  const action = (who: number) => ['attack', 'cast', 'block', 'run'][m.r8(chr(who) + 0x7c)] ?? 'nothing';
  if (s.screen === 'key') return [...st.log.slice(-3), 'Press Enter.'];
  if (s.screen === 'info') return infoLines(st);
  if (s.screen === 'reference') return quickLines(m);
  if (s.screen === 'exchange') return [`Change ${member(m, s.member).name}'s place with whose?`, '1-8 who   Esc leave'];
  if (s.screen === 'spell') {
    const spell = m.r8(chr(s.member) + 0x7b);
    return [`${member(m, s.member).name} may cast:`, spell < 0x4d ? `${spellName(st, spell)} (${cost(s.member, spell)})` : 'no spell chosen', 'C cast   N choose another   Esc leave'];
  }
  if (s.screen === 'book') {
    if (!s.spells.length) return ['No spells to choose from.', 'Esc leave'];
    return [...s.spells.slice(s.page, s.page + 10).map((spell, i) => `${(i + 1) % 10}${s.page + i === s.chosen ? '>' : ' '}${spellName(st, spell)} (${cost(s.member, spell)})`), 'digit choose, up/down, Enter take, Esc'];
  }
  if (s.screen === 'items') return itemLines(st, s.wait, s.mode);
  if (s.screen === 'page') return pageLines(st, s.member);
  if (s.screen === 'stat') {
    const c = chr(s.member);
    const words = statLines(st.world.stat, statBox(m, c, s.box, { awards: st.world.stat.kinds }), { at: c, name: member(m, s.member).name });
    // box 14 is the awards: with none the program's list is blank
    return [...words, ...(s.box === 14 && words.length < 2 ? ['None yet.'] : []), 'Press Enter.'];
  }
  if (s.screen === 'identify') {
    const lines = (identify(m) ?? []).flatMap(f => (f ? [`${foeName(st, f.type)}  hp ${f.hp}  ac ${f.ac}`,
      `  attacks ${f.attacks}  ${st.world.stat.names.get(m.r32(g(-0x45a2) + 4 * f.special)) ?? ''}`] : []));
    return [...lines, 'Press Enter.'];
  }
  if (s.screen === 'detect') return [...detectLines(m), 'Press Enter.'];
  if (s.screen === 'number') return ['Type a number, then Enter.', 'Esc to give up'];
  if (s.screen === 'member') return ['On whom? 1-8, Esc to give up'];
  if (s.screen === 'beacon') return ['R return to the beacon   S set it here', 'Esc leave'];
  if (s.screen === 'element') return ['Which element?', 'F fire  E electricity  C cold  A acid', 'Esc to give up'];
  if (s.screen === 'quick') return [`${member(m, s.member).name}'s quick action: ${action(s.member)}`, 'N next   1-8 another   Esc done'];
  return [st.log[st.log.length - 1] ?? '', 'Press Enter.'];
}

const WORN = ['', 'held', 'worn', 'worn', 'worn', 'worn', 'worn', 'ring', 'medal', 'worn', 'worn', 'worn', 'worn', 'held'];
const COMMANDS = ['wear', 'take off', 'use', 'throw away'];
const itemName = (st: Mm3State, id: number) => st.world.itemNames[String(id)] ?? `item ${id}`;
/** the item screen in our own layout */
/** the screens a spell or a full pack opens: the title and what its keys do */
const SPELL_SCREENS: Partial<Record<number, [string, string]>> = {
  3: ['Seen by magic.', 'Esc'], 4: ['Recharge.', '1-9, then R   F1-F8 who   Esc'], 5: ['Duplicate.', '1-9, then D   F1-F8 who   Esc'],
  6: ['Enchant.', '1-9, then E   F1-F8 who   Esc'], 8: ['A needed thing must fit: throw something away.', '1-9 throw away   F1-F8 who'],
};
function itemLines(st: Mm3State, w: ItemWait, mode?: number): string[] {
  const { m } = st, c = chr(w.member), who = member(m, w.member).name;
  if (w.want === 'message') return [st.log[st.log.length - 1] ?? '', 'Press Enter.'];
  if (w.want === 'confirm') return [`Throw away ${itemName(st, m.r8(c + 0xdc + w.slot))}?`, 'Y or N'];
  const rows = Array.from({ length: 9 }, (_, i) => {
    const slot = w.page + i, id = m.r8(c + 0xdc + slot);
    if (!id) return null;
    const flags = m.r8(c + 0x90 + slot), state = [WORN[m.r8(c + 0x7d + slot)], flags & 0x80 ? 'broken' : '', flags & 0x40 ? 'cursed' : ''].filter(Boolean).join(', ');
    const magic = mode === 3 && m.r8(c + 0xef + slot) ? `, ${flags & 0x3f} charges` : '';
    return `${i + 1}${w.want === 'command' && w.selected === slot ? '>' : ' '}${itemName(st, id)}${state ? ` (${state})` : ''}${magic}`;
  }).filter((r): r is string => r !== null);
  const spell = SPELL_SCREENS[mode ?? 0];
  if (spell && w.want !== 'row') return [spell[0], `${who}'s things${w.page ? ', page 2' : ''}:`, ...(rows.length ? rows : ['nothing']), spell[1]];
  return [`${who}'s things${w.page ? ', page 2' : ''}:`, ...(rows.length ? rows : ['nothing']),
    w.want === 'row' ? `Which to ${COMMANDS[w.command]}? 1-9, Esc` : 'E wear R off U use D drop', w.want === 'row' ? '' : 'F1-F8 give/who  Esc'];
}

/** a member's page in our own layout; the numbers come from the program's verified routines */
function infoLines(st: Mm3State): string[] {
  const i = information(st.m);
  return [`${st.world.weekdays[i.weekday] ?? ''}sday  ${i.hour}:${String(i.minute).padStart(2, '0')} ${i.pm ? 'pm' : 'am'}`, `Day ${i.day}  Year ${i.year}`,
    ...(i.effects.length ? i.effects.map(e => (e.value === null ? e.label : `${e.label}  ${e.value}`)) : ['No spell is on the party.'])];
}

/** the program's little map of spell 37: the party's arrow in the middle, the number of monsters on a square around it */
function detectLines(m: ImageMem): string[] {
  const rows = Array.from({ length: 7 }, () => new Array<string>(7).fill('.'));
  const list = detectList(m);
  for (let i = 0; i + 4 < list.length && list[i] !== 0x1f; i += 4) rows[(list[i + 1]! - 25) / 7]![(list[i]! - 5) / 9] = String(list[i + 3]);
  rows[3]![3] = '^v><'[m.r8(g(W.facing))] ?? '*';
  return ['Monsters about:', ...rows.map(r => r.join(' '))];
}

function pageLines(st: Mm3State, i: number): string[] {
  const { m } = st, c = chr(i), who = member(m, i), stat = (k: number) => getStat(m, c, k, 0);
  const row = (...cells: string[]) => cells.map(t => t.padEnd(13)).join('').trimEnd();
  // the letters are the program's twenty stat boxes in its order (ours); ten lines is what fits over the key buttons
  return [`${who.name}${who.condition ? `  ${who.condition}` : ''}`,
    row(`A Mgt ${stat(0)}`, `B Int ${stat(1)}`, `C Per ${stat(2)}`), row(`D End ${stat(3)}`, `F Spd ${stat(4)}`, `G Acy ${stat(5)}`),
    row(`H Lck ${stat(6)}`, 'J Age', `K Lvl ${who.level}`), row(`L AC ${armourClass(m, c, 0)}`, `M HP ${who.hp}/${maxHp(m, c)}`, `N SP ${who.sp}/${maxSp(m, c)}`),
    row('O Resist', 'P Skills', 'Q Awards'), row(`R XP ${m.r32(c + 0x12c)}`, `S Gold ${m.r32(g(-0x1308))}`, `T Gems ${m.r32(g(-0x1304))}`), row(`U Food ${m.r16(g(-0x1318))}`, 'V Condition'),
    'I items   E places   1-8 who   Esc'];
}

function itemMessage(st: Mm3State, msg: ItemMsg): string {
  switch (msg.what) {
    case 'short': return 'You do not have enough for that.';
    case 'worn': return 'One like it is worn already.';
    case 'class': return `This class cannot use the ${itemName(st, msg.item)}.`;
    case 'conflict': return `Take off the ${itemName(st, msg.other)} first.`;
    case 'ringsFull': return 'No more rings can be worn.';
    case 'medalsFull': return 'No more medals can be worn.';
    case 'cannotEquip': return `The ${itemName(st, msg.item)} cannot be worn.`;
    case 'cursed': return 'It is cursed and will not come off.';
    case 'full': return `${member(st.m, msg.member).name} can carry no more.`;
    case 'notHere': return 'Nothing can be used here.';
    case 'condition': return 'In that state nothing can be used.';
    case 'fromPage': return 'In a fight, use it with U.';
    case 'noPower': return 'It has no power to use.';
    case 'cannotUse': return 'It cannot be used now.';
    case 'necessary': return `The ${itemName(st, msg.item)} cannot be thrown away.`;
    case 'notRechargeable': return 'That cannot be recharged.';
    case 'tooPowerful': return 'That is too powerful to copy.';
    case 'notEnchantable': return 'That cannot be enchanted.';
    default: return 'That cannot be done here.';
  }
}

/** whether a monster stands on the party's square */
class NeedInput extends Error {
  readonly kind: AskKind;
  readonly label: string;
  readonly window: string[];
  readonly shown: Shownwindows;
  constructor(kind: AskKind, label: string, window: string[], shown: Shownwindows) {
    super('input');
    this.kind = kind; this.label = label; this.window = window; this.shown = shown;
  }
}

/** what one command may ask the player and tell them */
interface Turn {
  /** `told`: the program's own window says it, so our line goes to the shell's log but is not drawn on the picture */
  say(t: string, told?: boolean): void;
  ask(kind: AskKind, label: string): number | string; sound(n: number, step?: number): void; time(minutes: number): void;
  /** a window of the program's over what stands, until a key */
  page(shown: Page): void;
}
type Page = Pick<Shownwindows, 'boxes' | 'areas'>;
/**
 * The pictures a command leaves on the portraits, for the view to show once: not state. A command that waits is played
 * again with every answer, so what it had blitted before is not shown a second time.
 */
const splats = new WeakMap<Mm3State, { list: Splat[]; turn: number; all: number }>();
function splatted(st: Mm3State, cmd: Mm3Cmd, run: () => void) {
  const was = splats.get(st), again = st.ask !== null || (st.sub !== null && cmd.kind === 'fight'), all: Splat[] = [];
  gatherSplats(all, run);
  const list = all.slice(again ? was?.all ?? 0 : 0);
  splats.set(st, { list: list.length ? list : was?.list ?? [], turn: (was?.turn ?? 0) + Number(list.length > 0), all: all.length });
}
/** marks a line of the log that the picture need not repeat (not seen as text, and kept in a saved game) */
export const TOLD = '\u2063';
const ANY_KEY: NonNullable<Page['areas']> = [{ rect: [0, 0, 320, 200], code: 13 }];

/** say a line, and where the user's file is at hand show the program's notice for it and wait */
function tell(st: Mm3State, turn: Turn, line: string, win: (w: ReturnType<typeof itemWords>) => ServiceWindow) {
  const exe = st.world.sound?.exe;
  turn.say(line, !!exe);
  if (exe) turn.page({ boxes: [windowBox(win(itemWords(exe)))], areas: ANY_KEY });
}

/**
 * A member's page asked for on the roster screen (`OV3+0x776` calls `OV7+0x0A96`): the page and its boxes, the item
 * screen and the quick reference, all inside the command that waits. Using a thing from here does nothing (ours).
 */
function innMember(st: Mm3State, turn: Turn, exe: Uint8Array, who: number): void {
  const { m, world } = st, under = st.shown;
  const show = (boxes: Box[], areas: TownShown['areas'] | undefined) => { st.shown = { boxes, areas, boxed: true, full: true }; };
  const asked = (s: SubScreen): number => {
    const page = memberShown(m, world.stat, s, exe);
    if (page) show(page.boxes, page.areas);
    return Number(turn.ask('shop', 'At the roster.'));
  };
  const picture = itemScreenPicture(exe);
  let told: ItemMsg | null = null;
  const items: ItemHost = {
    key: w => {
      const page = picture(m, 0, w, told);
      if (page) show(page.boxes, page.areas);
      return Number(turn.ask('shop', 'At the roster.'));
    },
    note: msg => { told = msg; },
    use: () => { turn.say('That cannot be used here.'); },
    sound: turn.sound,
  };
  memberPage(m, who, {
    ...items,
    page: (member, place, index) => asked({ screen: 'page', member, ...(place === undefined ? {} : { place }), ...(index === undefined ? {} : { index }) }),
    exchange: (member, place) => asked({ screen: 'exchange', member, ...(place === undefined ? {} : { place }) }),
    stat: (member, box, place) => { asked({ screen: 'stat', member, box, ...(place === undefined ? {} : { place }) }); },
    reference: () => { asked({ screen: 'reference', page: true }); },
  });
  st.shown = under;
}

/** the program's windows as the squares open them; a new object each change, so a waiting command keeps its own */
function boxHost(st: Mm3State, exe: Uint8Array): NonNullable<SquareIo['boxes']> {
  const put = (boxes: Box[]) => { st.shown = { ...st.shown, boxes, boxed: true }; };
  const now = () => st.shown.boxes ?? [];
  return {
    open: box => put([...now(), box]),
    print: (text, lists) => {
      const boxes = now(), top = boxes[boxes.length - 1];
      const bottom: Box = top ?? { x: 0, y: 0x8f, w: 0x140, h: 0x38, pen: 1, style: 4, frame: true, texts: [] };
      put([...boxes.slice(0, -1), { ...bottom, texts: [...bottom.texts, text], ...(lists ? { lists: { ...bottom.lists, ...lists } } : {}) }]);
    },
    service: (shown, alone) => { st.shown = { boxes: shown.boxes, screen: shown.screen, areas: shown.areas, boxed: alone }; },
    // a notice to dismiss, over what stands: any key or click closes it
    over: box => { st.shown = { ...st.shown, boxes: [...now(), box], areas: ANY_KEY, boxed: st.shown.boxed ?? true }; },
    // the item screen's windows over what stands now; the returned call puts that back
    pages: () => {
      const under = st.shown;
      return {
        show: page => { st.shown = { ...under, boxes: [...(under.boxes ?? []), ...page.boxes], areas: page.areas, boxed: true, full: true }; },
        done: () => { st.shown = under; },
      };
    },
    close: count => { if (count > 0 && now().length) put(now().slice(0, Math.max(0, now().length - count))); },
    prompt: any => { st.shown = { ...st.shown, prompt: any ? 'any' : 'ask' }; },
    sign: text => putString(st.m, SIGN_BUF, text, SIGN_ROOM),
    exe,
    string: (overlay, at) => overlayString(exe, overlay, at),
    name: disp => dataStrings(exe, [0x7ffe + disp])[0] ?? '',
  };
}

/** the sign's buffer (`A4+0x3274`, 150 bytes), cleared by a step and by a change of map as the program clears it */
const SIGN_BUF = 0x3274, SIGN_ROOM = 0x96;
function putString(m: ImageMem, at: number, text: string, room: number) {
  for (let i = 0; i < room; i++) m.w8(g(at) + i, i < text.length && i < room - 1 ? text.charCodeAt(i) : 0);
}

/** what the loop does after a command: keep the party inside the loaded blocks, redraw, then the square's events */
function arrive(st: Mm3State, turn: Turn) {
  const { m, world } = st;
  let loaded = m.r8(g(W.map));
  const change = (map: number) => {
    m.w8(g(W.outdoors), isOutdoor(map) ? 1 : 0);
    enterMap(st, map, loaded);
    loaded = map;
  };
  const cross = {
    ...blockHost(st),
    entered: (map: number) => { change(map); turn.say(`You enter map ${map}.`); },
  };
  if (m.r8(g(W.events))) crossEdges(m, cross);
  if (m.r8(g(W.events))) {
    const io: SquareIo = {
      ask: turn.ask, say: turn.say, sound: turn.sound, words: world.words, cross,
      window: (text, more) => { st.window = more ? [...st.window, text] : [text]; },
      screen: lines => { st.window = lines; st.shown = {}; },
      finds: findsView(m, world.sound?.exe, findsIo(st, turn)),
      ...(world.sound ? { boxes: boxHost(st, world.sound.exe) } : {}),
      ending: () => finish(st, turn),
      discard: () => {
        turn.say('The packs are full, and there is something that must be taken.', true);
        const was = m.r8(g(-0x104a));
        m.w8(g(-0x104a), 1);
        let notes = '';
        let told_: ItemMsg | null = null;
        const picture = world.sound && itemScreenPicture(world.sound.exe), pages = io.boxes?.pages();
        const host: ItemHost = {
          key: w => {
            const page = picture?.(m, 8, w, told_);
            // our lines are kept for a host without the program's windows
            io.screen([...itemLines(st, w, 8), ...(notes ? [notes] : [])]);
            if (page && pages) pages.show(page);
            const k = Number(turn.ask('shop', 'The packs are full.'));
            notes = '';
            return k;
          },
          note: msg => { notes = itemMessage(st, msg); told_ = msg; },
          use: () => {},
          sound: n => turn.sound(n),
        };
        itemScreen(m, chr(0), 8, host);
        m.w8(g(-0x104a), was);
        io.screen([]);
      },
      arena: () => {
        const r = arena(m, {
          enter: () => {
            io.screen(['The arena. Its fights grow with each one won.', 'Go in and fight? (Y / N)']);
            arenaShown(m, { at: 'door' }, io.boxes);
            const yes = Number(turn.ask('yesno', 'The arena. (Y / N)')) !== 0;
            io.screen([]);
            return yes;
          },
          told: stage => {
            io.screen([]);
            arenaShown(m, stage, io.boxes);
            turn.ask('key', 'Press a key.');
            io.screen([]);
          },
          loadMap: () => io.loadMap(m.r8(g(-0x1665))),
          entrance: () => toEntrance(m),
          pictures: (slot, type) => { st.pictures[5 + slot] = world.monsterPictures[String(type)] ?? ''; },
        });
        if (r.how === 'won') turn.say(`The arena is won: ${r.wins} in all, and ${r.wins * 1000} experience to each.`, !!io.boxes);
        else if (r.how === 'unfinished') turn.say('The arena\'s fight is not finished.', !!io.boxes);
      },
      inn: () => {
        saveAtSignIn(st);
        const exe = world.sound?.exe;
        const under = st.shown;
        runInn(m, st.roster, {
          words: world.inn, ask: turn.ask, panel: v => { st.inn = v && { ...v, shown: partyNow(m) }; }, sound: turn.sound,
          ...(exe ? {
            pages: { words: screenWords(exe, world.stat), exe, show: paper => { st.shown = paper ? { inn: paper, boxes: paper.boxes, areas: paper.areas, prompt: paper.prompt, boxed: true, full: true } : under; } },
            member: (i: number) => { innMember(st, turn, exe, i); return true; },
          } : {}),
        });
      },
      tavern: world.tavern, spldesc: world.spldesc, jester: world.jester,
      spellName: id => world.spellNames[id] ?? `spell ${id}`,
      mark: () => { if (partySkill(m, CARTOGRAPHER)) markSquare(m); },
      time: n => turn.time(n),
      advance: n => clockCalls(st, turn, advanceClock(m, n)),
      endEffects: mode => endEffects(m, mode),
      itemName: id => itemName(st, id),
      loadMap: map => {
        m.w8(g(W.map), map);
        m.w8(g(W.block), 0);
        loadBlocks(m, map, blockHost(st));
        change(map);
      },
    };
    for (const [, [n]] of objectHere(m)) turn.sound(n!);   // which object a lock on this square opens
    if (runSquare(m, io)) loadSquares(st, m.r8(g(W.map)));
  }
  recoverMonsters(m);
  redraw(m, turn.sound);
  // a step leaves the monsters' turn pending; the program takes it a few redraws later
  if (m.r8(g(-0x32e0))) { monstersAct(m, fightHost(st, turn)); redraw(m, turn.sound); }
  meet(st, turn);
  m.w8(g(W.events), 0);
}

/** the program's save (`OV4+0x14B04`) as far as the remake holds it: the members, and those who left, go into the roster */
function saveAtSignIn(st: Mm3State) {
  const { m } = st;
  // ours: a saved game from before the second count was kept right is not allowed to drop members
  if (m.r8(g(-0x1671)) < m.r8(g(W.count))) m.w8(g(-0x1671), m.r8(g(W.count)));
  saveParty(new InnMem(m, st.roster), ROSTER_AT);
}

/** the game is finished (`OV4+0xB306..`): the party is saved, marked and scored; the program then shows its ending film */
function finish(st: Mm3State, turn: Turn) {
  const { m } = st;
  saveAtSignIn(st);
  m.w8(g(-0x1664), 1);
  m.w8(g(-0x1663), 1);
  const score = endingScore(m, secondsPlayed(st));
  m.w32(g(-0x35a6), score);
  // the program shows the film and then its title screen, which the remake lacks: play goes on here (ours)
  st.film = score;
  st.window = ['The quest is done: this is the end of the game.', `Score: ${score}`, 'The party is in the roster; you may play on.'];
  turn.say(`The game is won. Score: ${score}.`);
}

/** debug aid for tests: the party is put on a map, loaded as a map change loads it */
export function putOnMap(st: Mm3State, map: number): void {
  const { m } = st, from = m.r8(g(W.map));
  m.w8(g(W.map), map);
  m.w8(g(W.block), 0);
  loadBlocks(m, map, blockHost(st));
  m.w8(g(W.outdoors), isOutdoor(map) ? 1 : 0);
  enterMap(st, map, from);
}

/**
 * The time played, as the program keeps it (read): the seconds in `A4-0x1300` plus those of the running session
 * (`R+0x6900`); its save adds them up and starts the session again (`R+0x7B0E`). Wall clock, so the state holds only
 * what has been saved; the session's start is not state. Without a clock (tests) no time passes.
 */
const sessions = new WeakMap<Mm3State, { now: () => number; since: number }>();
const startSession = (st: Mm3State, now: () => number) => { sessions.set(st, { now, since: now() }); };
export function secondsPlayed(st: Mm3State): number {
  const s = sessions.get(st);
  return (st.m.r32(g(PLAYED)) + (s ? Math.max(0, s.now() - s.since) : 0)) >>> 0;
}
const PLAYED = -0x1300;

export function newGame(world: Mm3World, seed: number): Mm3State {
  const m = image(world);
  m.put(-0x1672, world.party);
  // the party's records sit in party order at A4-0xC78; the party block names them by roster number
  const count = m.r8(g(W.count));
  for (let i = 0; i < count; i++) {
    const id = m.r8(g(-0x1670 + i));
    m.put(CHAR0 + i * CHAR_SIZE, world.roster.subarray(id * CHAR_SIZE, (id + 1) * CHAR_SIZE));
    m.w8(g(-0xc81 + i), i);
  }
  m.w32(g(SEED), seed >>> 0);
  for (const d of Object.values(SHEET)) m.w32(g(d), sheetMark(d));
  const map = m.r8(g(W.map));
  const st: Mm3State = { world, m, log: [], ask: null, window: [], shown: {}, kept: {}, told: [], sub: null, film: null, pictures: [], roster: rosterOf(world), inn: null };
  loadBlocks(m, map, blockHost(st));
  m.w8(g(W.block), 0);
  m.w8(g(W.outdoors), isOutdoor(map) ? 1 : 0);
  enterMap(st, map, null);
  m.w8(g(W.events), 1);
  command(st, null, [], []);
  return st;
}

/** the shipped roster, all thirty places */
const rosterOf = (world: Mm3World) => { const r = new Uint8Array(ROSTER_BYTES); r.set(world.roster.subarray(0, ROSTER_BYTES)); return r; };

/** how many sounds of a waiting command the player has had: not state */
const heard = new WeakMap<Mm3State, number>();

/** one command (or the arrival alone, `code` null), rolled back and left waiting if it needs an answer */
function command(st: Mm3State, code: number | null, answers: (number | string)[], out: Mm3Event[]) {
  const roster = st.roster.slice();
  st.inn = null;
  const bytes = st.m.bytes.slice(), log = st.log, window = st.window, shown = st.shown, kept = st.kept, pictures = st.pictures;
  let used = 0;
  // the command is played again for every answer: what has sounded once is left out
  const start = out.length, had = answers.length ? heard.get(st) ?? 0 : 0;
  const fresh = () => {
    let n = 0;
    for (let i = start; i < out.length; i++) if (out[i]!.type === 'sound' && n++ < had) out.splice(i--, 1);
    return n;
  };
  const turn: Turn = {
    say: (text, quiet) => { out.push({ type: 'message', text }); st.log = [...st.log, quiet ? TOLD + text : text].slice(-LOG); },
    page: page => {
      const under = st.shown;
      st.shown = { ...under, boxes: [...(under.boxes ?? []), ...(page.boxes ?? [])], areas: page.areas, boxed: true, full: true };
      turn.ask('key', 'Press a key.');
      st.shown = under;
    },
    ask: (kind, label) => {
      if (used < answers.length) return answers[used++]!;
      throw new NeedInput(kind, label, st.window, { ...st.shown, scene: viewOf(st).draws });
    },
    sound: (n, step) => out.push({ type: 'sound', n, ...(step === undefined ? {} : { step }) }),
    time: minutes => passTime(st, minutes, turn),
  };
  st.window = [];
  st.shown = {};
  revision.set(st, (revision.get(st) ?? 0) + 1);
  flights.delete(st.m);
  try {
    if (code === REST_KEY) restParty(st, turn);
    else if (code !== null && BUTTONS.includes(code)) panelButton(st, code, turn);
    else if (code !== null) move(st, code, turn, out);
    // the two pages leave the world as it is
    if (code !== NOTES && code !== MAP) arrive(st, turn);
    fresh();
    heard.delete(st);
  } catch (e) {
    if (!(e instanceof NeedInput)) throw e;
    // ask, then play the whole command again with the answer
    st.m.bytes.set(bytes);
    st.roster.set(roster);
    st.kept = kept;
    st.pictures = pictures;
    st.log = log;
    st.window = window;
    st.shown = shown;
    st.ask = { code, answers, kind: e.kind, label: e.label, window: e.window, ...e.shown };
    heard.set(st, Math.max(had, fresh()));
    const sounds = out.slice(start).filter(x => x.type === 'sound');
    out.length = 0;
    out.push(...sounds, { type: 'message', text: e.label });
  }
}

/** minutes go by, with what the clock's routine leaves to its callers */
/** rest (`R+0xFEA6`, verified); the ten ticks run the monsters here, and one reaching the party breaks the rest off (ours) */
function restParty(st: Mm3State, turn: Turn) {
  const { m } = st;
  const food = m.r16(g(-0x1318));
  let broken = false;
  let refused = false;
  const calls = rest(m, {
    // a member below 1 in an attribute may die of it: the program asks first
    ask: () => {
      const exe = st.world.sound?.exe, under = st.shown;
      if (exe) {
        const asked = askShown(m, exe, restAsk(itemWords(exe)));
        // the asker's two buttons answer as Y and N
        st.shown = { ...under, boxes: [...(under.boxes ?? []), ...asked.boxes], areas: asked.areas?.map(a => ({ rect: a.rect, code: a.code ? 78 : 89 })), boxed: true, full: true };
      }
      refused = turn.ask('yesno', 'Some of the party may die in their sleep. Rest anyway? (Y / N)') === 0;
      st.shown = under;
      return refused ? 0 : 1;
    },
    walk: [cellAt(m, m.r8(g(W.x)), m.r8(g(W.y)), 4)], yn: [], ticks: [],
    tick: () => {
      for (const [what, args] of stepTick(m)) {
        if (what === 'monsterview') monstersAct(m, fightHost(st, turn));
        if (what === 'timepass') passTime(st, args[0] as number, turn);
      }
      if (engaged(m)) { m.w8(g(-0x104a), 1); broken = true; }
    },
  });
  for (const [what, args] of calls) {
    if (what === 'timepass') passTime(st, args[0] as number, turn);
    else if (what === 'b64a') endEffects(m, args[0] as number);
  }
  const report = calls.find(([what]) => what === 'sprintf')?.[1];
  if (report) tell(st, turn, `The party rests and eats ${food - m.r16(g(-0x1318))} food.`, w => restReport(w, report[2] === 0x1011c, report[3] as number));
  else if (refused) turn.say('The party stays awake.');
  else if (broken) turn.say('The rest is broken off!');
  else tell(st, turn, 'This is no place to rest, or too dangerous to try.', restDanger);
}

function passTime(st: Mm3State, minutes: number, turn: Turn) {
  const { m } = st;
  const night = skyMap(m);
  clockCalls(st, turn, timePasses(m, minutes, { save: (i, k) => savingThrow(m, chr(i), k), night: night ? 1 : 0 }));
}

/** what the clock's routines leave to their callers */
function clockCalls(st: Mm3State, turn: Turn, calls: ReturnType<typeof timePasses>) {
  const { m } = st;
  for (const [what, args] of calls) {
    if (what === 'b64a') endEffects(m, args[0] as number);
    // OV4+0xC704 at dawn: hirelings (roster numbers from 20) want their pay
    else if (what === 'c704') {
      const names = new Map(Array.from({ length: m.r8(g(W.count)) }, (_, i) => [m.r8(g(-0x1670) + i), member(m, i).name] as const));
      const paid = payHirelings(m), exe = st.world.sound?.exe;
      const rows = paid.map(p => ({ ...p, name: names.get(p.id) ?? 'A hireling' }));
      for (const p of rows) {
        if (p.how === 'paid') turn.say(`${p.name} takes ${p.price} gold in wages.`, !!exe);
        else if (p.how === 'left') turn.say(`There is not ${p.price} gold for ${p.name}'s wages: ${p.name} leaves.`, !!exe);
      }
      if (exe && rows.length) turn.page({ boxes: [windowBox(wagesWindow(itemWords(exe), rows))], areas: ANY_KEY });
    }
    else if (what === 'bfb2') m.w8(g(0x715e), m.r16(g(-0x131a)) >= 0x12c && m.r16(g(-0x131a)) < 0x4ec ? 0 : 1);
    else if (what === 'mapreset') restock(m);        // `R+0xC1E6`: the shops' shelves; no map file is touched
    else if (what === 'flag') { const at = (args[0] as number) + ((args[1] as number) >> 3); m.w8(at, m.r8(at) & ~(0x80 >> ((args[1] as number) & 7))); }
  }
}

/** the minute a step takes; the monsters' own moves ('monsterview'), if the last step's are still pending */
function tick(st: Mm3State, turn: Turn) {
  for (const [what, args] of stepTick(st.m)) {
    if (what === 'monsterview') monstersAct(st.m, fightHost(st, turn));
    if (what === 'timepass') passTime(st, args[0] as number, turn);
  }
}

/** the windows of the panel's buttons as `../panel-buttons.ts` opens them; `under` is what stood before */
function askHost(st: Mm3State, turn: Turn, label: string, say: string): AskHost {
  const exe = st.world.sound?.exe, under = st.shown, boxes: Box[] = [];
  const put = (areas: Shownwindows['areas']) => { if (exe) st.shown = { ...under, boxes: [...(under.boxes ?? []), ...boxes], areas, boxed: true, full: true }; };
  return {
    words: exe ? itemWords(exe) : PANEL_WORDS,
    emit: op => {
      if (op[0] === 'w') boxes.push(windowBox({ open: op[1], texts: [op[2]] }, { [DISMISS_LIST & 0xffff]: [{ sheet: 'esc.icn', x: 0xb1, y: 0, flags: 0, frame: 0 }] }));
      else if (op[0] === 'p') boxes.at(-1)!.texts.push(op[1]);
      else { boxes.splice(-op[1]); st.shown = under; }
    },
    key: want => {
      put(want === 'any' ? ANY_KEY : label === DISMISS_LABEL ? [{ rect: [0xeb, 0x78, 0x18, 0x14], code: 27 }] : undefined);
      if (want === 'any') { if (say) turn.say(say, !!exe); turn.ask('key', 'Press a key.'); return 13; }
      const who = Number(turn.ask('pick', label));
      return who < 0 ? 27 : 201 + who;
    },
  };
}
const DISMISS_LABEL = 'Who is to leave the party? (1-8, Esc)';

const mapItems = (sheet: string, tiles: readonly Tile[]) => tiles.map(t => ({ sheet, x: t.x, y: t.y, flags: 0x8000, frame: t.frame }));
/** the little map as it would be drawn now: the program draws it afresh after every step and turn */
function eyeBox(st: Mm3State): Box | null {
  const { m, world } = st, exe = world.sound?.exe;
  return exe && eyeOpen(m) && !inFight(m) ? windowBox(eyeWindow(m, itemWords(exe)), { [MAP_LIST]: mapItems(world.mapSheet(m.r8(g(W.map))), eyeTiles(m)) }) : null;
}

/** Bash, Dismiss, View and Map (`OV4+0x7C52`; the first two take the minute of a step) */
function panelButton(st: Mm3State, code: number, turn: Turn) {
  const { m, world } = st, exe = world.sound?.exe;
  if (code === BASH) {
    const x = m.r8(g(W.x)), y = m.r8(g(W.y)), facing = m.r8(g(W.facing));
    putString(m, SIGN_BUF, '', SIGN_ROOM);
    tick(st, turn);
    if (lost(m)) return;
    // nothing in the way: the same as a step
    if (!wallAt(m, x, y, m.r16(g(-0x32fa) + 2 * facing))) advance(m, facing, walkHost(st, turn, () => {}));
    else if (bash(m, { sound: turn.sound })) turn.say('The way is broken open!');
    else if (!m.r8(g(W.outdoors))) turn.say('It holds, and it hurts.');
    m.w8(g(W.events), 1);
  } else if (code === DISMISS) {
    tick(st, turn);
    if (lost(m)) return;
    const names = Array.from({ length: m.r8(g(W.count)) }, (_, i) => member(m, i).name);
    const who = dismiss(m, askHost(st, turn, DISMISS_LABEL, 'Nobody can leave the party here.'));
    if (who >= 0) turn.say(`${names[who]} leaves the party.`);
  } else if (code === NOTES) viewNotes(m, world.notes, askHost(st, turn, '', ''));
  else {
    const skill = (k: number) => partySkill(m, k) !== 0;
    turn.page(exe ? { boxes: [windowBox(mapWindow(m, itemWords(exe), skill), { [MAP_LIST]: mapItems(world.mapSheet(m.r8(g(W.map))), mapTiles(m, skill)) })], areas: ANY_KEY } : {});
  }
}

function walkHost(st: Mm3State, turn: Turn, chosen: (who: number) => void): WalkHost {
  const { m } = st;
  return {
    tick: () => tick(st, turn),
    sound: n => turn.sound(n),
    skill: k => partySkill(m, k) !== 0,
    pickMember: () => {
      const who = pickMember(m, askHost(st, turn, 'A locked door. Who tries the lock? (1-8, Esc)', 'That one cannot do it now.'));
      chosen(who);
      return who;
    },
    thievery: who => thievery(m, chr(who)),
    level: who => charLevel(m, chr(who)),
    trap: (damage, kind, who) => { turn.say('A trap springs from the lock!'); for (const [what, [n]] of trapDamage(m, damage, kind, who)) if (what === 'cue') turn.sound(n as number); },
    message: id => tell(st, turn, 'The way is still guarded.', w => turnedBack(w, id as 'hall1' | 'hall2')),
    wave: second => {
      const types = second ? -0x3dcb : -0x3dce;
      for (let i = 0; i < 3; i++) {
        st.pictures[5 + i] = st.world.monsterPictures[String(m.r8(g(types) + i))] ?? '';
        hallWave(m, second !== 0, i);
      }
      turn.say('The guards are down, and more come.');
    },
    // 'monster view' (the redraw of nearby monsters after a turn): `arrive` redraws after every command
    missing: what => { if (what !== 'monster view') turn.say(`Not in the remake yet: ${what}.`); },
  };
}

function move(st: Mm3State, code: number, turn: Turn, out: Mm3Event[]) {
  const { m } = st;
  let picked = false;
  const host = walkHost(st, turn, who => { picked = who >= 0 && m.r8(g(W.count)) > 1; });
  putString(m, SIGN_BUF, '', SIGN_ROOM);
  walk(m, code, host);
  if (out.some(e => e.type === 'sound' && e.n === 0x2a)) turn.say('The lock gives way.');
  else if (picked) turn.say('The lock holds.');
}

function member(m: ImageMem, i: number): Member {
  const c = chr(i);
  let name = '';
  for (let k = 0; k < 16 && m.r8(c + k); k++) name += String.fromCharCode(m.r8(c + k));
  const worst = worstCondition(m, c);
  return { name, condition: CONDITIONS[worst] ?? '', level: charLevel(m, c), hp: (m.r16(c + 0x126) << 16) >> 16, sp: m.r16(c + 0x128), dead: (m.r8(c + 0x120) | m.r8(c + 0x121) | m.r8(c + 0x122)) !== 0 };
}

/** words of our own for the sixteen condition counters; the ones whose effect is not read stay unnamed */
const CONDITIONS: Record<number, string> = { 8: 'asleep', 9: 'confused', 10: 'confused', 11: 'paralysed', 12: 'out cold', 13: 'dead', 14: 'stone', 15: 'gone' };

/** the party member whose command is awaited; -1 when the turn stands on nobody */
function actorOf(m: ImageMem): number {
  const turn = (m.r8(g(-0x3309)) << 24) >> 24;
  if (turn === -1) return -1;
  const who = m.r8(g(-0xc81 + turn));
  return who < m.r8(g(W.count)) ? who : -1;
}

function fightView(st: Mm3State): FightView | null {
  const { m } = st;
  if (!inFight(m)) return null;
  return {
    screen: st.sub && { kind: st.sub.kind, lines: st.sub.lines },
    panel: st.world.sound?.exe ? panelBox(m, st.world.sound.exe, actorOf(m)) : null,
    actor: actorOf(m),
    target: m.r8(g(0x715c)),
    foes: [0x1f73, -0x1ba, -0x1b9].map(d => {
      const n = m.r8(g(d));
      if (!n) return null;
      const type = m.r16(g(0x173a) + 2 * (n - 1)), hp = m.r16(g(0x1492) + 2 * (n - 1)), full = m.r16(g(-0x6120) + 2 * type);
      // `R+0x11F42`: the colour of the name
      return { name: foeName(st, type), health: hp === full ? 'full' as const : hp < full >> 2 ? 'low' as const : 'hurt' as const };
    }),
  };
}

const cycles = new WeakMap<Mm3State, { of: number; frames: Draw[][]; flash: Draw[][] }>();
const revision = new WeakMap<Mm3State, number>();
/** what the composer draws when it runs again and again while nothing else happens, worked on a copy of memory */
const splashing = (m: ImageMem) => Array.from({ length: 12 }, (_, i) => m.r8(g(0x1e8c + i))).some(n => n > 0);
function animation(st: Mm3State): { frames: Draw[][]; flash: Draw[][] } {
  const of = revision.get(st) ?? 0, kept = cycles.get(st);
  if (kept && kept.of === of) return kept;
  const copy = new ImageMem();
  copy.bytes.set(st.m.bytes);
  // the splats of a hit or a miss count down as they are drawn: play those redraws once, ahead of the loop
  const splats = () => splashing(copy);
  const flash: Draw[][] = [];
  if (splats()) flash.push(drawList(copy));
  while (splats() && flash.length < 8) { compose(copy); flash.push(drawList(copy)); }
  if (flash.length) compose(copy);
  const frames = [drawList(copy)], first = JSON.stringify(frames[0]);
  while (frames.length < 24) {
    compose(copy);
    const next = drawList(copy);
    if (JSON.stringify(next) === first) break;
    frames.push(next);
  }
  const made = { of, frames, flash };
  cycles.set(st, made);
  return made;
}

/** the party as the strip and the list of names show it */
function partyNow(m: ImageMem): Shown {
  return {
    frame: { strip: partyList(m, sheetMark), portraits: portraitRects(m), roster: Array.from({ length: 8 }, (_, i) => m.r8(g(-0x1670) + i)) },
    party: Array.from({ length: m.r8(g(W.count)) }, (_, i) => member(m, i)),
  };
}

/** the sign over the view: the buffer's text while nothing has engaged the party */
function signOf(m: ImageMem, series: string): Mm3View['sign'] {
  if (m.r8(g(0x1f73)) !== 0) return null;
  let text = '';
  for (let i = 0; i < SIGN_ROOM; i++) { const c = m.r8(g(SIGN_BUF) + i); if (!c) break; text += String.fromCharCode(c); }
  return text ? { text, lists: { 1: readList(m, -0x32c2, [`${series}wl4.vga`]) } } : null;
}

/** the frame round the view with its figures' steps */
function borders(m: ImageMem): Draw[][] {
  const at = (beat: number) => borderList(m, sheetMark, k => partySkill(m, k) !== 0, beat), all = [at(0), at(1)];
  if (JSON.stringify(all[0]) === JSON.stringify(all[1])) return all.slice(0, 1);
  return Array.from({ length: BORDER_STEPS }, (_, i) => at(i));
}

export function viewOf(st: Mm3State): Mm3View {
  const { m, world } = st;
  const outdoor = m.r8(g(W.outdoors)) !== 0;
  const map = m.r8(g(W.map));
  const minutes = m.r16(g(-0x131a));
  const drawn = animation(st);
  // a command that waits shows the view of the moment it asked
  const still = st.ask?.scene ?? st.sub?.shown?.scene;
  // the map's ground pictures as the loader names them: seven by the record's bytes 0x300..0x306, then the water
  const ground = outdoor ? [...Array.from({ length: 7 }, (_, i) => world.outdoorSheets[String(m.r8(g(-0xde) + 0x300 + i))] ?? ''), 'water'].map(n => (n ? `${n}.vga` : '')) : null;
  // the play screen's lists: the sheet addresses the program keeps for them are stood in for by marks
  m.w32(g(PANEL.global), sheetMark(FRAME.global));
  m.w32(g(PANEL.buttons), sheetMark(inFight(m) ? FRAME.fight : FRAME.buttons));
  m.w32(g(FRAME.bars), sheetMark(FRAME.bars));
  const inn = st.ask ? st.inn : null;
  // memory goes back to before the command while it waits, so the party as the roster screen left it travels with the page
  const now = inn?.shown ?? partyNow(m);
  return {
    frame: { ...now.frame, border: borders(m), panel: drawList(m, PANEL.list), buttons: buttonRects(m, g(MAIN_TABLE[0]), g(MAIN_TABLE[1]), g(MAIN_TABLE[2]), g(MAIN_TABLE[3])) }, map, x: m.r8(g(W.x)), y: m.r8(g(W.y)), facing: m.r8(g(W.facing)), outdoor, series: world.series(map),
    night: !(minutes >= 0x12c && minutes < 0x4ec), minutes, day: m.r8(g(-0x1327)), year: m.r16(g(-0x1326)),
    ground, draws: still ?? drawList(m), frames: still ? [still] : drawn.frames, flash: drawn.flash, flight: flights.get(m) ?? [], turn: flights.has(m) ? revision.get(st) ?? 0 : 0, fight: fightView(st), screen: st.sub && { kind: st.sub.kind, lines: st.sub.lines }, film: st.film, title: st.title === true, lost: lost(m), inn, service: st.ask ? serviceOfAsk(st.ask.label) : null,
    pictures: st.pictures, dark: m.r8(g(0x21fb)) !== 0,
    party: now.party,
    control: st.sub?.kind === 'control' ? { at: st.sub.at!, delay: m.r8(g(DELAY)) } : null,
    log: st.log, ask: st.ask && { kind: st.ask.kind, label: st.ask.label }, window: st.ask ? st.ask.window : st.window,
    shown: st.ask ?? st.sub?.shown ?? st.shown, sign: signOf(m, world.series(map)),
    eye: eyeBox(st), splats: splats.get(st) ?? { list: [], turn: 0 },
  };
}

export const COVERAGE: CoverageRow[] = [
  { area: 'movement, turning, passability, lock on a walk, map edges', grade: 'harness' },
  { area: 'indoor view: walls, floor, sky, scenery draw list', grade: 'harness' },
  { area: 'sprite painter: every mode, mirroring, clipping', grade: 'harness', note: 'by pixels, against our own blitter model' },
  { area: 'clock and time passing', grade: 'harness' },
  { area: 'new game: the party, place and clock of the user\'s own starting state', grade: 'code' },
  { area: 'outdoor view: ground, scenery, objects and monsters as a draw list, painted', grade: 'harness' },
  { area: 'fights out of doors', grade: 'harness', note: 'the fight engine compared on outdoor maps too' },
  { area: 'map loader: monsters and objects placed, the object a chest lock names', grade: 'harness' },
  { area: 'what is kept of a map that is left', grade: 'harness', note: 'events, maze blocks, monsters\' and objects\' places; when it happens is read' },
  { area: 'objects in the view, their places and animation', grade: 'harness', note: 'the rate the frames change at is ours' },
  { area: 'monsters seen and drawn in the indoor view', grade: 'harness' },
  { area: 'missiles of shots and spells in both views', grade: 'harness', note: 'draw lists on made-up state and pixels on the user\'s maps' },
  { area: 'party shots outside a fight (S)', grade: 'code' },
  { area: 'monsters moving towards the party (indoors)', grade: 'harness', note: 'when the move runs after a step is code-read; their shots are resolved by the volley' },
  { area: 'square events: scripts, their field tests, gifts and takes', grade: 'harness', note: 'runner and field routines; how the engine answers their calls is code grade' },
  { area: 'town services: smithy (buy, sell, repair, identify), guild, training, temple, bank, inn, tavern, jester, shop restocking', grade: 'harness', note: 'whole screens with keys; the pages are ours, and after signing in the party walks out again' },
  { area: 'the arena', grade: 'harness', note: 'the routine whole, and its windows at every key wait' },
  { area: 'the ending: the item test and the score', grade: 'harness', note: 'the party saved, marked and scored, the time played in it (wall clock; its keeping is read, not run)' },
  { area: 'the ending film', grade: 'harness', note: 'the list of requests and the two painters; the printer, fades, waits and sound on screen are read, not compared' },
    { area: 'the title and its menu, the lost party\'s scene', grade: 'harness', note: 'lists of requests on made-up numbers; the windows\' frames and line places are ours; the check out of the manual is left out; the shell\'s save slots stand for the program\'s files' },
  { area: 'a speaker\'s yes / no question', grade: 'code' },
  { area: 'fight: attack, block, run, target, turn, round order, the monsters\' turns', grade: 'harness', note: 'whole made-up fights; screen and sound are our own' },
  { area: 'after a fight: the hand-out of finds', grade: 'harness', note: 'the screen for full packs is harness grade, how it is opened code grade' },
  { area: 'fight: casting, the spell list, the quick action', grade: 'harness', note: 'rules and keys; screens are our own' },
  { area: 'items: the item screen, wear, give, throw away, use in and out of a fight', grade: 'harness', note: 'screens are our own; the spells on items open it; the shops are not restocked' },
  { area: 'a member\'s page', grade: 'harness', note: 'its keys; the layout and values shown are ours' },
  { area: 'casting outside a fight', grade: 'code', note: 'the spell handlers are verified' },
  { area: 'rest', grade: 'harness', note: 'what the monsters do during it is our wiring' },
  { area: 'information screen: day, time, effects in force', grade: 'harness', note: 'the program\'s window' },
  { area: 'member page: exchanging places', grade: 'harness' },
  { area: 'quick reference', grade: 'harness', note: 'its window on made-up strings; the two click places are code grade' },
  { area: 'monsters\' shots and their volley', grade: 'code', note: 'routines harnessed on their own; missiles drawn as the composer lists them, how long a step shows is ours' },
  { area: 'spells that open a display of their own (two)', grade: 'harness', note: 'what they list; the windows are ours' },
  { area: 'member page: the page, its twenty stat boxes and the question of exchanging places', grade: 'harness', note: 'windows and words at every key wait against the program on made-up strings; icons, cursor, mark and click places are code grade; nothing compared with the running game' },
  { area: 'hirelings\' pay at dawn, leaving, and the save at sign-in', grade: 'harness', note: 'the save\'s files and map state are not ported' },
  { area: 'the guarded halls\' next wave', grade: 'harness', note: 'the monsters; the reload of their pictures is code grade' },
  { area: 'the inn\'s roster screen and character creation: what each key does', grade: 'harness', note: 'whole screens with scripted keys; the pages are ours. Signing in writing the party into the roster is code grade' },
  { area: 'the windows of the map squares, the signs and the title', grade: 'harness', note: 'window open, frame and printer against the program on made-up text; not compared with the running game' },
  { area: 'the windows of the town services (not the item screens)', grade: 'harness', note: 'words and windows at every key wait against the program on made-up strings; pictures and click areas are code grade' },
  { area: 'the item screen: its page in every mode, the notices and questions over it, what an identified item does', grade: 'harness', note: 'words, windows, icons and click places against the program on made-up strings and tables; which wait shows what is code grade, and nothing is compared with the running game' },
  { area: 'menus and page layouts of the guild and casting screens', grade: 'open' },
  { area: 'music and effects: the player, the effect switch, the maps\' songs', grade: 'harness', note: 'audio.device requests and the player\'s memory; the four channels as we play them are code grade, not compared with a machine, and nobody has listened' },
  { area: 'when songs change (services, party death), which fight and shop sounds reach the player', grade: 'code' },
  { area: 'the control panel: keys, windows, the two questions and refusals, the wizard\'s help', grade: 'harness', note: 'whole runs on made-up strings; click places are code grade; load and save go to the shell\'s slots, leaving starts the title (ours)' },
  { area: 'the panel\'s Bash, Dismiss, View and Map, the choice of a member, the little map of the Wizard Eye', grade: 'harness', note: 'whole runs on made-up maps, names and strings; click places, and how the engine joins them, are code grade' },
  { area: 'the picker of saved games', grade: 'harness', note: 'its page and keys; the games are the shell\'s slots' },
  { area: 'the frame round the view (compass, figures, gems) and the pictures on hurt or healed portraits', grade: 'harness', note: 'lists and places; how long a step shows is ours' },
  { area: 'copy protection', grade: 'open', note: 'not run' },
];

export function makeMm3Engine(json: WorldJson | null, clock: () => number = () => 0): Engine<Mm3World, Mm3State, Mm3Cmd, Mm3Event, Mm3View> {
  return {
    id: 'mm3',
    timing: { tickMs: 100, mode: 'turn' },
    detect(files) {
      if (!files.has(EXE_NAME) || !files.has('global.cc')) return null;
      return { engine: 'mm3', variant: 'amiga', title: 'Might & Magic III (Amiga)', evidence: [EXE_NAME, 'global.cc'] };
    },
    load(files) {
      if (!json) throw new Error('MM3 assets are missing: run `npm run mm3:extract`');
      return makeWorld(files, json);
    },
    newGame: (world, seed) => { const st = newGame(world, seed); startSession(st, clock); st.title = true; return st; },
    step(st, cmds) {
      const out: Mm3Event[] = [];
      for (const cmd of cmds) splatted(st, cmd, () => {
        if (cmd.kind === 'start') {
          // at the title of a new game the game is already there; after the film or a lost party it is begun anew
          if (!st.title) {
            const fresh = newGame(st.world, (st.m.r32(g(SEED)) + 1) >>> 0);
            Object.assign(st, fresh);
            startSession(st, clock);
          }
          st.title = false;
          return;
        }
        // a command played means the title has been passed (bots and tests play without it)
        st.title = false;
        const a = st.ask;
        if (a) {
          const keyed = a.kind === 'svc' || a.kind === 'shop' || a.kind === 'inn' || a.kind === 'create';
          const v = a.kind === 'key' ? 13 : keyed && cmd.kind === 'pick' ? (cmd.who < 0 ? 27 : 201 + cmd.who)
            : cmd.kind === 'fight' && a.kind === 'yesno' && [89, 78].includes(cmd.code) ? Number(cmd.code === 89)
            : cmd.kind === 'fight' && a.kind === 'pick' && cmd.code === 27 ? -1
            : cmd.kind === 'pick' && a.kind === 'pick' && cmd.who < st.m.r8(g(W.count)) ? cmd.who
            : cmd.kind === 'pick' && cmd.who < 0 ? (a.kind === 'text' ? '' : 0)
              : cmd.kind === 'yes' && a.kind === 'yesno' ? Number(cmd.yes)
                : cmd.kind === 'type' && a.kind === 'text' ? cmd.text
                  : cmd.kind === 'fight' && keyed ? cmd.code : null;
          if (v === null) return;
          st.ask = null;
          command(st, a.code, [...a.answers, v], out);
        } else if (lost(st.m)) return;
        // the control panel takes every key until it closes
        else if (st.sub?.kind === 'control') { if (cmd.kind === 'fight') control(st, cmd.code, out); }
        else if (cmd.kind === 'fight' && cmd.code === PANEL_CODE && st.film === null && !st.sub) { revision.set(st, (revision.get(st) ?? 0) + 1); st.sub = panelSub('buttons'); }
        // nothing else happens until the film has been seen
        else if (st.film !== null) { if (cmd.kind === 'filmDone') st.film = null; }
        else if (inFight(st.m)) {
          // turning is the same code in a fight as on a walk; other steps wait for the fight's end
          if (st.sub) {
            if (cmd.kind === 'fight' || st.sub.kind === 'key') { const sub = st.sub; fight(st, sub.code, out, { ...sub, keys: [...sub.keys, cmd.kind === 'fight' ? cmd.code : 13] }); }
          } else if (cmd.kind === 'fight') fight(st, cmd.code, out);
          else if (cmd.kind === 'move' && (cmd.code === FIGHT.left || cmd.code === FIGHT.right)) fight(st, cmd.code, out);
          else if (cmd.kind === 'pick' && cmd.who >= 0 && cmd.who < 3) fight(st, 49 + cmd.who, out);
        } else if (st.sub) {
          if (cmd.kind === 'fight' || st.sub.kind === 'key') { const sub = st.sub; fight(st, sub.code, out, { ...sub, keys: [...sub.keys, cmd.kind === 'fight' ? cmd.code : 13] }); }
        } else if (cmd.kind === 'fight' && (cmd.code === REST_KEY || BUTTONS.includes(cmd.code))) command(st, cmd.code, [], out);
        else if (cmd.kind === 'fight') fight(st, cmd.code, out);
        else if (cmd.kind === 'pick' && cmd.who >= 0) fight(st, 201 + cmd.who, out);
        else if (cmd.kind === 'move' && (Object.values(MOVE) as number[]).includes(cmd.code)) command(st, cmd.code, [], out);
      });
      return out;
    },
    view: viewOf,
    over: st => lost(st.m),
    save(st) {
      // only what differs from the program's data segment as loaded
      const runs: [number, string][] = [];
      // as the program's save does, the time of this session goes into the saved count (the state itself keeps its own)
      const banked = st.m.r32(g(PLAYED));
      st.m.w32(g(PLAYED), secondsPlayed(st));
      const a = st.m.bytes.slice(), base = st.world.data;
      st.m.w32(g(PLAYED), banked);
      for (let i = 0; i < a.length;) {
        if (a[i] === (base[i] ?? 0)) { i++; continue; }
        let j = i + 1;
        while (j < a.length && a[j] !== (base[j] ?? 0)) j++;
        runs.push([i, b64(a.subarray(i, j))]);
        i = j;
      }
      return new TextEncoder().encode(JSON.stringify({ v: 6, roster: b64(st.roster), inn: st.inn, runs, log: st.log, ask: st.ask, window: st.window, shown: st.shown, kept: st.kept, told: st.told,
        // the panel is never part of a saved game: the program saves from it and loads without it
        sub: st.sub?.kind === 'control' ? null : st.sub, film: st.film, pictures: st.pictures }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; runs: [number, string][]; log: string[]; ask: Ask | null; window: string[]; shown?: Shownwindows; kept: Record<string, string>; told?: string[]; sub?: Sub | null; film?: number | null; pictures: string[]; roster?: string; inn?: Mm3State['inn'] };
      if (s.v !== 5 && s.v !== 6) throw new Error(`MM3 save version ${s.v}`);
      const m = image(world);
      for (const [at, data] of s.runs) m.bytes.set(unb64(data), at);
      if (!m.r8(g(0xdb8))) m.w8(g(0xdb8), m.r8(g(W.map)));      // saves made before this was kept
      // saves made before the outdoor view lack the names of its pictures
      for (const d of Object.values(SHEET)) m.w32(g(d), sheetMark(d));
      const roster = s.roster ? unb64(s.roster) : rosterOf(world);
      if (!s.roster) partyToRoster(new InnMem(m, roster), ROSTER_AT);      // saves from before the roster: the shipped one, the party written into it
      const st: Mm3State = { world, m, roster, inn: s.inn ?? null, log: s.log, ask: s.ask, window: s.window, shown: s.shown ?? {}, kept: s.kept, told: s.told ?? [], sub: s.sub ?? null, film: s.film ?? null, pictures: s.pictures };
      startSession(st, clock);
      return st;
    },
    coverage: () => COVERAGE,
  };
}
