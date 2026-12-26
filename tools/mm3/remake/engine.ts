/**
 * Might & Magic III (Amiga) as a shell engine, round 1: the party of the game's own starting state walks the indoor
 * maps, with the program's own movement, clock and view draw list (`tools/mm3/walk.ts`, `view.ts`, rules ports) over an
 * image of the program's data segment. Events, the outdoor view, monsters, battle and the town services are not in yet.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { ImageMem } from '../image-mem.ts';
import { g } from '../rules-mem.ts';
import { charLevel, savingThrow, CHAR0, CHAR_SIZE, SEED } from '../rules.ts';
import { timePasses } from '../rules3.ts';
import { stepTick, thievery, trapDamage } from '../rules4.ts';
import { partySkill } from '../rules6.ts';
import { crossEdges, loadBlocks, walk, MOVE, W, type BlockHost, type WalkHost } from '../walk.ts';
import { drawList, redrawIndoor, SHEET, type Draw } from '../view.ts';
import { dataHunkOf } from './data-hunk.ts';

export const EXE_NAME = 'Might&MagicIII';
/** `world.json` of `npm run mm3:extract` */
export interface WorldJson { version: number; mazes: Record<string, string>; party: string; roster: string; seriesOfMap: number[]; series: Record<string, string>; skies: string[] }
export interface Mm3World { data: Uint8Array; mazes: Map<number, Uint8Array>; party: Uint8Array; roster: Uint8Array; series: (map: number) => string }

export type Mm3Cmd = { kind: 'move'; code: number } | { kind: 'pick'; who: number };
export type Mm3Event = { type: 'message'; text: string } | { type: 'sound'; n: number };
export interface Mm3State { world: Mm3World; m: ImageMem; log: string[]; ask: number | null }
export interface Member { name: string; level: number; hp: number; sp: number; dead: boolean }
export interface Mm3View {
  map: number; x: number; y: number; facing: number; outdoor: boolean; series: string; night: boolean; minutes: number; day: number; year: number;
  draws: Draw[]; dark: boolean; party: Member[]; log: string[]; ask: boolean;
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
    series: map => j.series[String(j.seriesOfMap[map - 1] ?? 0)] ?? 'twn',
  };
}

const image = (world: Mm3World) => { const m = new ImageMem(); m.bytes.set(world.data); return m; };
const blockHost = (world: Mm3World): BlockHost => ({
  maze: id => world.mazes.get(id) ?? new Uint8Array(0x340),
  flag: () => false,                                       // quest flags: with events, a later round
});

/** what the loop does after a command: keep the party inside the loaded blocks, then redraw */
function redraw(st: Mm3State, say: (t: string) => void) {
  const { m, world } = st;
  if (m.r8(g(W.events))) {
    crossEdges(m, {
      ...blockHost(world),
      entered: map => { m.w8(g(W.outdoors), isOutdoor(map) ? 1 : 0); say(`You enter map ${map}.`); },
    });
  }
  if (!m.r8(g(W.outdoors))) redrawIndoor(m);
  m.w8(g(W.events), 0);                                    // the square's events: not run yet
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
  loadBlocks(m, map, blockHost(world));
  m.w8(g(W.block), 0);
  m.w8(g(W.outdoors), isOutdoor(map) ? 1 : 0);
  m.w8(g(W.events), 1);
  const st: Mm3State = { world, m, log: [], ask: null };
  redraw(st, t => st.log.push(t));
  return st;
}

class NeedPick extends Error {}

function command(st: Mm3State, code: number, pick: number | null, out: Mm3Event[]) {
  const { m } = st;
  const say = (text: string) => { out.push({ type: 'message', text }); st.log = [...st.log, text].slice(-LOG); };
  const host: WalkHost = {
    tick: () => {
      for (const [what, args] of stepTick(m)) {
        if (what !== 'timepass') continue;                 // 'monsterview': no monsters yet
        // calls timePasses logs for unported parts (R+0xC704, R+0xB64A, the sky swap OV4+0xBFB2) are not answered
        timePasses(m, args[0] as number, { save: (i, k) => savingThrow(m, chr(i), k), night: 0 });
      }
    },
    sound: n => out.push({ type: 'sound', n }),
    skill: k => partySkill(m, k) !== 0,
    pickMember: () => {
      if (m.r8(g(W.count)) === 1) return 0;
      if (pick === null) throw new NeedPick();
      return pick;
    },
    thievery: who => thievery(m, chr(who)),
    level: who => charLevel(m, chr(who)),
    trap: (damage, kind, who) => { say('A trap springs from the lock!'); trapDamage(m, damage, kind, who); },
    message: () => say('The way is still guarded.'),
    // 'monster view' (the redraw of nearby monsters after a turn) has nothing to show while there are none
    missing: what => { if (what !== 'monster view') say(`Not in the remake yet: ${what}.`); },
  };
  walk(m, code, host);
  if (out.some(e => e.type === 'sound' && e.n === 0x2a)) say('The lock gives way.');
  else if (pick !== null) say('The lock holds.');
  redraw(st, say);
}

function member(m: ImageMem, i: number): Member {
  const c = chr(i);
  let name = '';
  for (let k = 0; k < 16 && m.r8(c + k); k++) name += String.fromCharCode(m.r8(c + k));
  return { name, level: charLevel(m, c), hp: (m.r16(c + 0x126) << 16) >> 16, sp: m.r16(c + 0x128), dead: (m.r8(c + 0x120) | m.r8(c + 0x121) | m.r8(c + 0x122)) !== 0 };
}

export function viewOf(st: Mm3State): Mm3View {
  const { m, world } = st;
  const outdoor = m.r8(g(W.outdoors)) !== 0;
  const map = m.r8(g(W.map));
  const minutes = m.r16(g(-0x131a));
  return {
    map, x: m.r8(g(W.x)), y: m.r8(g(W.y)), facing: m.r8(g(W.facing)), outdoor, series: world.series(map),
    night: !(minutes >= 0x12c && minutes < 0x4ec), minutes, day: m.r8(g(-0x1327)), year: m.r16(g(-0x1326)),
    draws: outdoor ? [] : drawList(m), dark: m.r8(g(0x21fb)) !== 0,
    party: Array.from({ length: m.r8(g(W.count)) }, (_, i) => member(m, i)),
    log: st.log, ask: st.ask !== null,
  };
}

export const COVERAGE: CoverageRow[] = [
  { area: 'movement, turning, passability, lock on a walk, map edges', grade: 'harness' },
  { area: 'indoor view: walls, floor, sky, scenery draw list', grade: 'harness', note: 'the list; the blit itself is code grade' },
  { area: 'clock and time passing', grade: 'harness' },
  { area: 'new game: the party, place and clock of the user\'s own starting state', grade: 'code' },
  { area: 'outdoor view', grade: 'open' },
  { area: 'monsters and objects in the view', grade: 'open' },
  { area: 'map events, doors with scripts, stairs, signs', grade: 'stub', note: 'no square does anything yet' },
  { area: 'battle', grade: 'open', note: 'rules ported, not wired' },
  { area: 'town services, camp, rest, items, spells', grade: 'open', note: 'rules ported, not wired' },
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
        if (cmd.kind === 'pick') {
          if (st.ask === null) continue;
          const code = st.ask;
          if (cmd.who < 0) { st.ask = null; continue; }
          if (cmd.who >= st.m.r8(g(W.count))) continue;
          st.ask = null;
          command(st, code, cmd.who, out);
        } else if (st.ask === null) {
          if (!(Object.values(MOVE) as number[]).includes(cmd.code)) continue;
          const kept = st.m.bytes.slice(), log = st.log;
          try {
            command(st, cmd.code, null, out);
          } catch (e) {
            if (!(e instanceof NeedPick)) throw e;
            // ask who tries the lock, then play the whole command again with the answer
            st.m.bytes.set(kept);
            st.log = log;
            st.ask = cmd.code;
            out.length = 0;
            out.push({ type: 'message', text: 'A locked door. Who tries the lock? (1-8, Esc)' });
            st.log = [...st.log, out[0].type === 'message' ? out[0].text : ''].slice(-LOG);
          }
        }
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
      return new TextEncoder().encode(JSON.stringify({ v: 1, runs, log: st.log, ask: st.ask }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; runs: [number, string][]; log: string[]; ask: number | null };
      if (s.v !== 1) throw new Error(`MM3 save version ${s.v}`);
      const m = image(world);
      for (const [at, data] of s.runs) m.bytes.set(unb64(data), at);
      return { world, m, log: s.log, ask: s.ask };
    },
    coverage: () => COVERAGE,
  };
}
