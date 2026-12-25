/**
 * Eye of the Beholder (DOS) remake engine, round 1: walking, doors, wall switches and the level scripts of the
 * user's own game. Rules are `../rules.ts` / `../script.ts` (harnessed against EOB.EXE); this file is the glue:
 * commands, level changes, the calls the rules make into unported code (turned into events), save and view.
 * No party, items, monsters' behaviour or combat yet (docs/eotb/remake-plan.md).
 */
import type { Engine, FileSet } from '../../remake/engine';
import { A, Game, clickWall } from '../rules.ts';
import { run } from '../script.ts';
import { loadLevel } from '../level.ts';
import { readDataSegment, readStart } from './exe.ts';

export interface LevelFile { maze: Uint8Array; inf: Uint8Array }
export interface EotbWorld { ds: Uint8Array; start: { block: number; dir: number }; levels: LevelFile[] }
export type EotbCmd =
  | { kind: 'move'; dir: 'forward' | 'back' | 'left' | 'right' }
  | { kind: 'turn'; dir: 'left' | 'right' }
  | { kind: 'click' };
export type EotbEvent =
  | { type: 'moved' } | { type: 'blocked' }
  | { type: 'message'; text: string }
  | { type: 'sound'; id: number }
  | { type: 'level'; level: number }
  | { type: 'unported'; what: string }
  | { type: 'error'; text: string };
export interface EotbState { g: Game; events: EotbEvent[]; stored: Record<number, { walls: string; monsters: string }>; world: EotbWorld }
export interface EotbView {
  level: number; wallSet: string; x: number; y: number; facing: 0 | 1 | 2 | 3;
  /** 1024 x 4 raw wall numbers and the level's wall number -> view type table */
  walls: Uint8Array; vmp: Uint8Array;
  /** the door on the block ahead: 0 closed .. 1 open; null = no door there */
  doorAhead: number | null;
}

/** calls that only draw, or feed code the engine does not have: silently ignored */
const SILENT = new Set(['text.open', 'text.close', 'print.color', 'monsters.update', '2414:0d63', '2aad:0480', 'screen.closeA', 'screen.closeB', 'screen.fade', 'screen.draw', 'level.leave']);

const b64 = (a: Uint8Array) => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]!); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const wallBytes = (g: Game) => Uint8Array.from({ length: 4096 }, (_, i) => g.u8(A.blocks + 9 * (i >> 2) + (i & 3)));

/** 1-based level number -> the header of its script */
function headerName(inf: Uint8Array, o: number) { let s = ''; for (let i = o; i < o + 12 && inf[i]; i++) s += String.fromCharCode(inf[i]!); return s; }

function store(st: EotbState) {
  const g = st.g, level = g.u16(A.level);
  st.stored[level] = { walls: b64(wallBytes(g)), monsters: b64(g.d.slice(A.monsters, A.monsters + 0x348)) };
  g.w16(A.visited, g.u16(A.visited) | (1 << (level - 1)));
}

/** enter a level: the fresh load, then (for a level seen before) its stored walls and monsters */
function enter(st: EotbState, level: number) {
  const g = st.g, file = st.world.levels[level - 1];
  if (!file) throw new Error(`no level ${level}`);
  loadLevel(g, level, file.inf, file.maze);
  const old = st.stored[level];
  if (old) {
    const walls = unb64(old.walls);
    for (let i = 0; i < 4096; i++) g.w8(A.blocks + 9 * (i >> 2) + (i & 3), walls[i]!);
    g.d.set(unb64(old.monsters), A.monsters);
    for (let i = 0; i < 30; i++) { const p = g.block(g.u16(A.monsters + 0x1c * i + 2)) + 4; g.w8(p, g.u8(p) + 1); }   // 65e5:109d
  }
  g.w8(A.doorTimer + 0xf, 0);
}

function host(st: () => EotbState) {
  return {
    call(name: string, args: number[]): number {
      const s = st(), g = s.g, ev = s.events;
      if (name === 'print') {
        if (args[1] === g.scriptSeg) {
          let text = '';
          for (let i = args[0]!; i < g.script.length && g.script[i]; i++) text += String.fromCharCode(g.script[i]!);
          ev.push({ type: 'message', text });
        }
        return 0;
      }
      if (name === 'sound' || name === 'sound.door') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      if (name === 'sound.at') { ev.push({ type: 'sound', id: args[0]! & 0xff }); return 0; }
      if (name === 'level.store') { store(s); return 0; }
      if (name === 'level.load') { const level = args[0]!; enter(s, level); ev.push({ type: 'level', level }); return 0; }
      if (name === 'hit' || name === 'hit.door') return 1;   // no pointer: a click lands on the thing ahead
      if (name === 'char.test') return 1;                    // no characters yet, so nothing is damaged
      if (!SILENT.has(name)) ev.push({ type: 'unported', what: name });
      return 0;
    },
  };
}

function fresh(world: EotbWorld): EotbState {
  const g: Game = new Game(host(() => st), world.ds.slice());   // the host reads `st` only when a rule calls out
  const st: EotbState = { g, events: [], stored: {}, world };
  return st;
}

function view(st: EotbState): EotbView {
  const g = st.g, level = g.u16(A.level), block = g.u16(A.party), facing = (g.u16(A.dir) & 3) as 0 | 1 | 2 | 3;
  const ahead = g.step(block, facing);
  let doorAhead: number | null = null;
  for (let s = 0; s < 4; s++) {
    const f = g.flagsOf(g.wall(ahead, s));
    if (!(f & 8)) continue;
    // count the animation steps between closed (flag 0x20) and open (flag 0x10) around the current wall number
    const w = g.wall(ahead, s);
    let lo = w, hi = w;
    while (lo > 1 && !(g.flagsOf(lo) & 0x20)) lo--;
    while (hi < A.wallCount - 1 && !(g.flagsOf(hi) & 0x10)) hi++;
    doorAhead = hi > lo ? (w - lo) / (hi - lo) : 0;
    break;
  }
  const vmp = new Uint8Array(256);
  vmp.set(g.d.subarray(A.wallVmp, A.wallVmp + A.wallCount));
  return { level, wallSet: headerName(st.world.levels[level - 1]!.inf, 14), x: block & 31, y: block >> 5, facing, walls: wallBytes(g), vmp, doorAhead };
}

export function makeEotb1Engine(levels: LevelFile[] | null): Engine<EotbWorld, EotbState, EotbCmd, EotbEvent, EotbView> {
  const eng: Engine<EotbWorld, EotbState, EotbCmd, EotbEvent, EotbView> = {
    id: 'eotb1',
    timing: { tickMs: 55 },   // the BIOS tick; which clock the game's timers count is a hypothesis
    detect(files: FileSet) {
      const names = ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'];
      if (!names.every(n => files.has(n))) return null;
      return { engine: 'eotb1', variant: 'dosvga', title: 'Eye of the Beholder', evidence: names.map(n => `${n} ${files.size(n)}`) };
    },
    load(files: FileSet) {
      const exe = files.read('EOB.EXE');
      if (!exe) throw new Error('EOB.EXE is missing');
      if (!levels) throw new Error('EOB1 levels are not extracted: run `npx tsx tools/eotb/remake/extract.ts`');
      return { ds: readDataSegment(exe), start: readStart(exe), levels };
    },
    newGame(world, seed, opts) {
      const st = fresh(world), g = st.g;
      const o = (opts ?? {}) as { level?: number; block?: number; dir?: number };
      g.w32(A.seed, seed >>> 0);
      g.w16(A.party, o.block ?? world.start.block);
      g.w16(A.dir, o.dir ?? world.start.dir);
      enter(st, o.level ?? 1);
      return st;
    },
    step(st, cmds) {
      const g = st.g, runner = (b: number, f: number) => run(g, b, f);
      st.events = [];
      try {
        for (const c of cmds) {
          if (c.kind === 'move') st.events.push({ type: g.move(c.dir, runner) ? 'moved' : 'blocked' });
          else if (c.kind === 'turn') g.turn(c.dir);
          else if (c.kind === 'click') clickWall(g, runner);
        }
        g.tick();
      } catch (e) {
        st.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      return st.events;
    },
    view,
    save(st) {
      // only what differs from the user's own data segment, so a save carries no table of the game
      const base = st.world.ds, d = st.g.d, runs: [number, string][] = [];
      for (let i = 0; i < d.length; i++) {
        if (d[i] === base[i]) continue;
        let j = i + 1;
        while (j < d.length && d[j] !== base[j]) j++;
        runs.push([i, b64(d.subarray(i, j))]);
        i = j;
      }
      return new TextEncoder().encode(JSON.stringify({ v: 1, level: st.g.u16(A.level), runs, stored: st.stored }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; level: number; runs: [number, string][]; stored: EotbState['stored'] };
      if (s.v !== 1 || !world.levels[s.level - 1]) throw new Error('unknown EOB1 save');
      const st = fresh(world);
      for (const [o, b] of s.runs) st.g.d.set(unb64(b), o);
      st.stored = s.stored;
      st.g.script = world.levels[s.level - 1]!.inf;
      return st;
    },
    coverage: () => [
      { area: 'random numbers, dice', grade: 'harness' },
      { area: 'step, strafe, turn, blocked', grade: 'harness' },
      { area: 'level scripts (26 opcodes, conditions)', grade: 'harness', note: 'calls into unported code are events' },
      { area: 'doors, wall switches', grade: 'harness', note: 'door leaf drawn as a placeholder' },
      { area: 'timer rate', grade: 'hyp' },
      { area: 'level entry, first visit', grade: 'harness' },
      { area: 'return to a visited level', grade: 'code' },
      { area: 'items, niches, plates with items', grade: 'open' },
      { area: 'party, character creation', grade: 'open' },
      { area: 'monsters, combat, spells', grade: 'open' },
    ],
  };
  return eng;
}
