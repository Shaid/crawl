/**
 * Might & Magic III (Amiga) as a shell engine, round 2: the party of the game's own starting state walks the indoor
 * maps, with the program's own movement, clock and view draw list (`tools/mm3/walk.ts`, `view.ts`, rules ports) over an
 * image of the program's data segment, and the squares' event scripts (`squares.ts`). Each map's monsters and objects are
 * placed by the program's own loader. The outdoor view, their pictures, battle and the town services are not in yet.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { ImageMem } from '../image-mem.ts';
import { g, type Mem } from '../rules-mem.ts';
import { charLevel, savingThrow, CHAR0, CHAR_SIZE, SEED } from '../rules.ts';
import { timePasses } from '../rules3.ts';
import { endEffects, objectHere, recoverMonsters, skyMap } from '../loop.ts';
import { stepTick, thievery, trapDamage } from '../rules4.ts';
import { partySkill } from '../rules6.ts';
import { crossEdges, loadBlocks, walk, MOVE, W, type BlockHost, type WalkHost } from '../walk.ts';
import { composeIndoor, drawList, redrawIndoor, SHEET, type Draw } from '../view.ts';
import { monstersMove } from '../monsters-move.ts';
import { dataHunkOf, dataStrings } from './data-hunk.ts';
import { loadSquareData } from '../events.ts';
import { flagSet, loadMap } from '../rules4.ts';
import { runSquare, type AskKind, type SquareIo } from './squares.ts';

export const EXE_NAME = 'Might&MagicIII';
/** `world.json` of `npm run mm3:extract` */
export interface WorldJson { version: number; mazes: Record<string, string>; party: string; roster: string; events: Record<string, string>; bins: Record<string, string>; texts: Record<string, string>; pictures: Record<string, string>; seriesOfMap: number[]; series: Record<string, string>; skies: string[]; monsterPictures: Record<string, string> }
export interface Mm3World { data: Uint8Array; mazes: Map<number, Uint8Array>; events: Map<number, Uint8Array>; bins: Map<number, Uint8Array>; texts: Map<number, Uint8Array>; words: string[]; pictures: Record<string, string>; monsterPictures: Record<string, string>; party: Uint8Array; roster: Uint8Array; series: (map: number) => string }

export type Mm3Cmd = { kind: 'move'; code: number } | { kind: 'pick'; who: number } | { kind: 'yes'; yes: boolean } | { kind: 'type'; text: string };
/** a command waiting for input: `code` null = the arrival at the start square */
export interface Ask { code: number | null; answers: (number | string)[]; kind: AskKind; label: string; window: string[] }
export type Mm3Event = { type: 'message'; text: string } | { type: 'sound'; n: number };
export interface Mm3State {
  world: Mm3World; m: ImageMem; log: string[]; ask: Ask | null; window: string[];
  /** what a map left behind held, put back on return (ours: the program's own map state save is not ported) */
  kept: Record<number, string>;
  /** the player has been told that fights are not in */
  warned: boolean;
  /** the picture files the loader named for this map: five of objects (the program reuses those bytes for text afterwards), then three of monsters */
  pictures: string[];
}
export interface Member { name: string; level: number; hp: number; sp: number; dead: boolean }
export interface Mm3View {
  map: number; x: number; y: number; facing: number; outdoor: boolean; series: string; night: boolean; minutes: number; day: number; year: number;
  draws: Draw[];
  /** the list as the composer's next redraws make it, one animation cycle (the first entry is `draws`) */
  frames: Draw[][];
  /** the files behind the five object picture slots */
  pictures: string[];
  dark: boolean; party: Member[]; log: string[]; ask: { kind: AskKind; label: string } | null; window: string[];
}

/** the values the port stands in for the sheet pointers the list names */
export const sheetMark = (slot: number) => 0x00aa0000 + slot;

const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const isOutdoor = (map: number) => { const d = map - 1; return d >= 0x28 && d !== 0x68 && d !== 0x69; };
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const LOG = 4;

function makeWorld(files: FileSet, j: WorldJson): Mm3World {
  const exe = files.read(EXE_NAME);
  if (!exe) throw new Error(`${EXE_NAME} is missing`);
  return {
    data: dataHunkOf(exe).slice(),
    mazes: new Map(Object.entries(j.mazes).map(([k, v]) => [Number(k), unb64(v)])),
    party: unb64(j.party), roster: unb64(j.roster),
    bins: new Map(Object.entries(j.bins).map(([k, v]) => [Number(k), unb64(v)])),
    events: new Map(Object.entries(j.events).map(([k, v]) => [Number(k), unb64(v)])),
    texts: new Map(Object.entries(j.texts).map(([k, v]) => [Number(k), unb64(v)])),
    pictures: j.pictures, monsterPictures: j.monsterPictures,
    words: dataStrings(exe, Array.from({ length: 13 }, (_, i) => 0x7ffe - 0x46ea + 4 * i)),
    series: map => j.series[String(j.seriesOfMap[map - 1] ?? 0)] ?? 'twn',
  };
}

const image = (world: Mm3World) => { const m = new ImageMem(); m.bytes.set(world.data); return m; };
const blockHost = (st: { world: Mm3World; m: ImageMem }): BlockHost => ({
  maze: id => st.world.mazes.get(id) ?? new Uint8Array(0x340),
  flag: id => flagSet(st.m, g(-0x12fc), id),
});
const loadSquares = (st: Mm3State, map: number) => loadSquareData(st.m, st.world.events.get(map) ?? new Uint8Array(0), st.world.texts.get(map) ?? new Uint8Array(0));

/** the data segment with the three files the loader reads laid beside it */
const STAGE = 0x40000000;
function staged(m: ImageMem, files: Uint8Array[]): { mem: Mem; loads: [number, number][] } {
  const at: number[] = [];
  let size = 0;
  for (const f of files) { at.push(size); size += f.length; }
  const buf = new Uint8Array(size);
  files.forEach((f, i) => buf.set(f, at[i]!));
  const mem: Mem = {
    r8: a => (a >= STAGE ? buf[a - STAGE]! : m.r8(a)),
    r16: a => (mem.r8(a) << 8) | mem.r8(a + 1),
    r32: a => ((mem.r16(a) << 16) | mem.r16(a + 2)) >>> 0,
    w8: (a, v) => m.w8(a, v), w16: (a, v) => m.w16(a, v), w32: (a, v) => m.w32(a, v),
  };
  return { mem, loads: files.map((f, i) => [STAGE + at[i]!, f.length]) };
}

/** A4 ranges a map keeps while the party is elsewhere: the monsters' arrays, then the objects with their count */
const MONSTERS = [0xf42, 0xdee, 0x11ea, 0x1096, 0x188e, 0x133e, 0x1492, 0x173a];
const keptRanges = (m: ImageMem): [number, number][] => [
  ...MONSTERS.map((d): [number, number] => [d, 2 * m.r8(g(0x1f72))]),
  [-0x1042, 12 * m.r8(g(0x3344)) + 12],
];

/** the program's map change: keep what the old map held, then its loader places the new map's monsters and objects */
export function enterMap(st: Mm3State, map: number, from: number | null) {
  const { m, world } = st;
  if (from !== null) {
    const parts = [new Uint8Array([m.r8(g(0x1f72)), m.r8(g(0x3344))]), ...keptRanges(m).map(([d, n]) => m.bytes.subarray(g(d) - g(-0x7ffe), g(d) - g(-0x7ffe) + n))];
    st.kept = { ...st.kept, [from]: b64(Uint8Array.from(parts.flatMap(p => [...p]))) };
  }
  const files = [world.bins.get(map), world.events.get(map), world.texts.get(map)].map(f => f ?? new Uint8Array(0));
  // a map with no placement file has nobody and nothing on it
  if (!files[0]!.length) files[0] = new Uint8Array(7).fill(0xff);
  const { mem, loads } = staged(m, files);
  m.w32(g(0xcb6), 0);
  loadMap(mem, map - 1, { loads });
  st.pictures = Array.from({ length: 5 }, (_, i) => world.pictures[String(m.r8(g(-0x1280) + i))] ?? '');
  // the loader's monster pictures: three per map, by number
  const of = map === 0x69 ? 0x41 : map;
  for (let i = 0; i < 3; i++) st.pictures.push(of < 0x42 ? world.monsterPictures[String(m.r8(g(-0x3e9b) + of * 3 + i - 3))] ?? '' : '');
  for (let i = 0; i < 5; i++) m.w32(g(0xc4a) + 4 * i, sheetMark(0xc4a + 4 * i));
  for (let i = 0; i < 3; i++) m.w32(g(0xc5e) + 4 * i, sheetMark(0xc5e + 4 * i));
  m.w32(g(0xcaa), sheetMark(0xcaa));
  const kept = st.kept[map];
  if (kept) {
    const b = unb64(kept);
    m.w8(g(0x1f72), b[0]!);
    m.w8(g(0x3344), b[1]!);
    let at = 2;
    for (const [d, n] of keptRanges(m)) { m.put(d, b.subarray(at, at + n)); at += n; }
  }
  loadSquares(st, map);
}

/** whether a monster stands on the party's square */
function monsterHere(m: ImageMem) {
  const x = m.r8(g(W.x)), y = m.r8(g(W.y));
  for (let i = 0; i < m.r8(g(0x1f72)); i++) if (m.r16(g(0xf42) + 2 * i) === x && m.r16(g(0xdee) + 2 * i) === y && m.r16(g(0x1492) + 2 * i)) return true;
  return false;
}

class NeedInput extends Error {
  readonly kind: AskKind;
  readonly label: string;
  readonly window: string[];
  constructor(kind: AskKind, label: string, window: string[]) {
    super('input');
    this.kind = kind; this.label = label; this.window = window;
  }
}

/** what one command may ask the player and tell them */
interface Turn { say(t: string): void; ask(kind: AskKind, label: string): number | string; sound(n: number): void }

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
  if (!m.r8(g(W.outdoors))) {
    redrawIndoor(m);
    // a step leaves the monsters' turn pending; the program takes it a few redraws later. Their shots are not resolved yet.
    if (m.r8(g(-0x32e0))) { monstersMove(m); redrawIndoor(m); }
  }
  if (!st.warned && monsterHere(m)) {
    st.warned = true;
    turn.say('A monster has reached the party. Fights are not in the remake yet.');
  }
  m.w8(g(W.events), 0);
}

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
  const st: Mm3State = { world, m, log: [], ask: null, window: [], kept: {}, warned: false, pictures: [] };
  loadBlocks(m, map, blockHost(st));
  m.w8(g(W.block), 0);
  m.w8(g(W.outdoors), isOutdoor(map) ? 1 : 0);
  enterMap(st, map, null);
  m.w8(g(W.events), 1);
  command(st, null, [], []);
  return st;
}

/** one command (or the arrival alone, `code` null), rolled back and left waiting if it needs an answer */
function command(st: Mm3State, code: number | null, answers: (number | string)[], out: Mm3Event[]) {
  const bytes = st.m.bytes.slice(), log = st.log, window = st.window, kept = st.kept, warned = st.warned, pictures = st.pictures;
  let used = 0;
  const turn: Turn = {
    say: text => { out.push({ type: 'message', text }); st.log = [...st.log, text].slice(-LOG); },
    ask: (kind, label) => {
      if (used < answers.length) return answers[used++]!;
      throw new NeedInput(kind, label, st.window);
    },
    sound: n => out.push({ type: 'sound', n }),
  };
  st.window = [];
  revision.set(st, (revision.get(st) ?? 0) + 1);
  try {
    if (code !== null) move(st, code, turn, out);
    arrive(st, turn);
  } catch (e) {
    if (!(e instanceof NeedInput)) throw e;
    // ask, then play the whole command again with the answer
    st.m.bytes.set(bytes);
    st.kept = kept;
    st.warned = warned;
    st.pictures = pictures;
    st.log = log;
    st.window = window;
    st.ask = { code, answers, kind: e.kind, label: e.label, window: e.window };
    out.length = 0;
    out.push({ type: 'message', text: e.label });
  }
}

/** minutes go by, with what the clock's routine leaves to its callers */
function passTime(st: Mm3State, minutes: number, turn: Turn) {
  const { m } = st;
  const night = skyMap(m);
  for (const [what, args] of timePasses(m, minutes, { save: (i, k) => savingThrow(m, chr(i), k), night: night ? 1 : 0 })) {
    if (what === 'b64a') endEffects(m, args[0] as number);
    // OV4+0xC704 at dawn: hirelings (roster numbers from 20) want their pay
    else if (what === 'c704' && Array.from({ length: m.r8(g(W.count)) }, (_, i) => m.r8(g(-0x1670 + i))).some(id => id >= 20)) turn.say('The hirelings\' pay is not in the remake yet.');
    else if (what === 'bfb2') m.w8(g(0x715e), m.r16(g(-0x131a)) >= 0x12c && m.r16(g(-0x131a)) < 0x4ec ? 0 : 1);
    else if (what === 'mapreset') st.kept = {};
    else if (what === 'flag') { const at = (args[0] as number) + ((args[1] as number) >> 3); m.w8(at, m.r8(at) & ~(0x80 >> ((args[1] as number) & 7))); }
  }
}

function move(st: Mm3State, code: number, turn: Turn, out: Mm3Event[]) {
  const { m } = st;
  let picked = false;
  const host: WalkHost = {
    tick: () => {
      for (const [what, args] of stepTick(m)) {
        // the monsters' own moves ('monsterview'), if the last step's are still pending
        if (what === 'monsterview') monstersMove(m);
        if (what === 'timepass') passTime(st, args[0] as number, turn);
      }
    },
    sound: n => turn.sound(n),
    skill: k => partySkill(m, k) !== 0,
    pickMember: () => {
      if (m.r8(g(W.count)) === 1) return 0;
      const who = Number(turn.ask('pick', 'A locked door. Who tries the lock? (1-8, Esc)'));
      picked = who >= 0;
      return who;
    },
    thievery: who => thievery(m, chr(who)),
    level: who => charLevel(m, chr(who)),
    trap: (damage, kind, who) => { turn.say('A trap springs from the lock!'); trapDamage(m, damage, kind, who); },
    message: () => turn.say('The way is still guarded.'),
    // 'monster view' (the redraw of nearby monsters after a turn): `arrive` redraws after every command
    missing: what => { if (what !== 'monster view') turn.say(`Not in the remake yet: ${what}.`); },
  };
  walk(m, code, host);
  if (out.some(e => e.type === 'sound' && e.n === 0x2a)) turn.say('The lock gives way.');
  else if (picked) turn.say('The lock holds.');
}

function member(m: ImageMem, i: number): Member {
  const c = chr(i);
  let name = '';
  for (let k = 0; k < 16 && m.r8(c + k); k++) name += String.fromCharCode(m.r8(c + k));
  return { name, level: charLevel(m, c), hp: (m.r16(c + 0x126) << 16) >> 16, sp: m.r16(c + 0x128), dead: (m.r8(c + 0x120) | m.r8(c + 0x121) | m.r8(c + 0x122)) !== 0 };
}

const cycles = new WeakMap<Mm3State, { of: number; frames: Draw[][] }>();
const revision = new WeakMap<Mm3State, number>();
/** what the composer draws when it runs again and again while nothing else happens, worked on a copy of memory */
function animation(st: Mm3State): Draw[][] {
  const of = revision.get(st) ?? 0, kept = cycles.get(st);
  if (kept && kept.of === of) return kept.frames;
  const copy = new ImageMem();
  copy.bytes.set(st.m.bytes);
  const frames = [drawList(copy)], first = JSON.stringify(frames[0]);
  while (frames.length < 24) {
    composeIndoor(copy);
    const next = drawList(copy);
    if (JSON.stringify(next) === first) break;
    frames.push(next);
  }
  cycles.set(st, { of, frames });
  return frames;
}

export function viewOf(st: Mm3State): Mm3View {
  const { m, world } = st;
  const outdoor = m.r8(g(W.outdoors)) !== 0;
  const map = m.r8(g(W.map));
  const minutes = m.r16(g(-0x131a));
  return {
    map, x: m.r8(g(W.x)), y: m.r8(g(W.y)), facing: m.r8(g(W.facing)), outdoor, series: world.series(map),
    night: !(minutes >= 0x12c && minutes < 0x4ec), minutes, day: m.r8(g(-0x1327)), year: m.r16(g(-0x1326)),
    draws: outdoor ? [] : drawList(m), frames: outdoor ? [] : animation(st),
    pictures: st.pictures, dark: m.r8(g(0x21fb)) !== 0,
    party: Array.from({ length: m.r8(g(W.count)) }, (_, i) => member(m, i)),
    log: st.log, ask: st.ask && { kind: st.ask.kind, label: st.ask.label }, window: st.ask ? st.ask.window : st.window,
  };
}

export const COVERAGE: CoverageRow[] = [
  { area: 'movement, turning, passability, lock on a walk, map edges', grade: 'harness' },
  { area: 'indoor view: walls, floor, sky, scenery draw list', grade: 'harness' },
  { area: 'sprite painter: every mode, mirroring, clipping', grade: 'harness', note: 'by pixels, against our own blitter model' },
  { area: 'clock and time passing', grade: 'harness' },
  { area: 'new game: the party, place and clock of the user\'s own starting state', grade: 'code' },
  { area: 'outdoor view', grade: 'open' },
  { area: 'map loader: monsters and objects placed, the object a chest lock names', grade: 'harness' },
  { area: 'monsters and objects kept when a map is left', grade: 'code', note: 'ours; the program\'s map state save is not ported' },
  { area: 'objects in the view, their places and animation', grade: 'harness', note: 'the rate the frames change at is ours' },
  { area: 'monsters seen and drawn in the indoor view', grade: 'harness' },
  { area: 'monsters moving towards the party (indoors)', grade: 'harness', note: 'when the move runs after a step is code-read; their shots do nothing yet' },
  { area: 'square events: scripts, their field tests, gifts and takes', grade: 'harness', note: 'runner and field routines; how the engine answers their calls is code grade' },
  { area: 'town services, found items, the ending', grade: 'stub', note: 'named when a square asks for them; a speaker\'s yes / no question is code grade' },
  { area: 'battle', grade: 'open', note: 'rules ported, not wired' },
  { area: 'camp, rest, items, spells', grade: 'open', note: 'rules ported, not wired' },
  { area: 'character creation, the inn, the game\'s own screen frame and menus', grade: 'open' },
  { area: 'sound and music', grade: 'open' },
  { area: 'copy protection', grade: 'open', note: 'not run' },
];

export function makeMm3Engine(json: WorldJson | null): Engine<Mm3World, Mm3State, Mm3Cmd, Mm3Event, Mm3View> {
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
    newGame: (world, seed) => newGame(world, seed),
    step(st, cmds) {
      const out: Mm3Event[] = [];
      for (const cmd of cmds) {
        const a = st.ask;
        if (a) {
          const v = cmd.kind === 'pick' && a.kind === 'pick' && cmd.who < st.m.r8(g(W.count)) ? cmd.who
            : cmd.kind === 'pick' && cmd.who < 0 ? (a.kind === 'text' ? '' : 0)
              : cmd.kind === 'yes' && a.kind === 'yesno' ? Number(cmd.yes)
                : cmd.kind === 'type' && a.kind === 'text' ? cmd.text : null;
          if (v === null) continue;
          st.ask = null;
          command(st, a.code, [...a.answers, v], out);
        } else if (cmd.kind === 'move' && (Object.values(MOVE) as number[]).includes(cmd.code)) command(st, cmd.code, [], out);
      }
      return out;
    },
    view: viewOf,
    save(st) {
      // only what differs from the program's data segment as loaded
      const runs: [number, string][] = [];
      const a = st.m.bytes, base = st.world.data;
      for (let i = 0; i < a.length;) {
        if (a[i] === (base[i] ?? 0)) { i++; continue; }
        let j = i + 1;
        while (j < a.length && a[j] !== (base[j] ?? 0)) j++;
        runs.push([i, b64(a.subarray(i, j))]);
        i = j;
      }
      return new TextEncoder().encode(JSON.stringify({ v: 5, runs, log: st.log, ask: st.ask, window: st.window, kept: st.kept, warned: st.warned, pictures: st.pictures }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; runs: [number, string][]; log: string[]; ask: Ask | null; window: string[]; kept: Record<number, string>; warned: boolean; pictures: string[] };
      if (s.v !== 5) throw new Error(`MM3 save version ${s.v}`);
      const m = image(world);
      for (const [at, data] of s.runs) m.bytes.set(unb64(data), at);
      return { world, m, log: s.log, ask: s.ask, window: s.window, kept: s.kept, warned: s.warned, pictures: s.pictures };
    },
    coverage: () => COVERAGE,
  };
}
