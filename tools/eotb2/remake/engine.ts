/**
 * Eye of the Beholder II, first round: walking a level. The rules are `rules.ts` (checked against START.EXE), the
 * level entry `level.ts`. There is no script, monster, item, character or camp code; the view says so.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { readDataSegment, readStart } from './exe.ts';
import { loadLevel2 } from './level.ts';
import { B, Game2 } from './rules.ts';

export interface LevelFile { inf: Uint8Array; maze: Uint8Array; set: string }
export interface Eotb2World { ds: Uint8Array; start: { level: number; block: number; dir: number }; levels: LevelFile[] }
export interface Eotb2State { world: Eotb2World; g: Game2; events: Eotb2Event[]; log: string[]; tick: number }
export type Eotb2Cmd =
  | { kind: 'move'; dir: 'forward' | 'back' | 'left' | 'right' } | { kind: 'turn'; dir: 'left' | 'right' }
  | { kind: 'click' } | { kind: 'press'; x: number; y: number };
export type Eotb2Event = { type: 'message' | 'unported' | 'error'; text: string } | { type: 'blocked' };
export interface Eotb2View {
  level: number; wallSet: string; x: number; y: number; facing: number;
  walls: Uint8Array; vmp: Uint8Array; doors: boolean[];
  /** the door in the face ahead, null when there is none */
  doorAhead: 'open' | 'closed' | 'moving' | null;
  buttons: Record<number, { x: number; y: number; w: number; h: number }>;
  log: string[];
}

/** DS:39B8, 0x3C bytes each: the program's button records (rectangle at +0x1E); 50-55 step and turn, 59 the view */
export const button = (ds: Uint8Array, i: number) => {
  const at = 0x39b8 + 0x3c * i + 0x1e, v = (o: number) => ds[at + o]! | (ds[at + o + 1]! << 8);
  return { x: v(0), y: v(2), w: v(4), h: v(6) };
};
export const PAD: Record<number, Eotb2Cmd> = {
  50: { kind: 'move', dir: 'forward' }, 51: { kind: 'move', dir: 'back' }, 52: { kind: 'move', dir: 'left' },
  53: { kind: 'move', dir: 'right' }, 54: { kind: 'turn', dir: 'left' }, 55: { kind: 'turn', dir: 'right' }, 59: { kind: 'click' },
};
/** ticks between two steps of the doors: not read from the program (hyp) */
const DOOR_TICKS = 5;

/** what a save keeps of the data segment: everything this round's rules can change, and the wall tables */
const KEPT: [number, number][] = [
  [B.blocks, 0x2800], [B.wallVmp, 0x140], [B.doors, 9], [B.force, 30], [B.level, 8], [B.seed, 4], [B.footstep, 2], [B.steps, 2],
];

export function makeEotb2Engine(levels: LevelFile[] | null): Engine<Eotb2World, Eotb2State, Eotb2Cmd, Eotb2Event, Eotb2View> {
  const fresh = (world: Eotb2World): Eotb2State => {
    const st = { world, events: [] as Eotb2Event[], log: [] as string[], tick: 0 } as unknown as Eotb2State;
    st.g = new Game2({
      call: (name, args) => {
        // the one message the ported rules print that needs saying: a door that will not give (DS:5BD2, the user's text)
        if (name === 'print' && args[0] === 0x5bd2) {
          let text = '';
          for (let i = 0x5bd2; world.ds[i] && text.length < 60; i++) if (world.ds[i]! >= 32) text += String.fromCharCode(world.ds[i]!);
          st.events.push({ type: 'message', text });
        }
        if (name.startsWith('hit')) return 1;            // no decoration or button picture to aim at: the view counts
        if (name.startsWith('wall.special')) st.events.push({ type: 'unported', text: `what this wall does (special type ${name.slice(12)})` });
        return 0;
      },
    }, world.ds.slice());
    return st;
  };
  const enter = (st: Eotb2State, level: number) => {
    const l = st.world.levels[level - 1];
    if (!l) throw new Error(`EOB2 has no level ${level}`);
    st.g.d.set(st.world.ds.subarray(B.wallVmp, B.wallVmp + 0x140), B.wallVmp);
    loadLevel2(st.g, level, l.inf, l.maze);
  };
  const act = (st: Eotb2State, c: Eotb2Cmd): void => {
    const g = st.g, run = () => { st.events.push({ type: 'unported', text: 'the script of this square' }); };
    if (c.kind === 'move') { if (!g.move(c.dir, () => {})) st.events.push({ type: 'blocked' }); }
    else if (c.kind === 'turn') g.turn(c.dir);
    else if (c.kind === 'click') g.click(run);
    else {
      for (const [i, cmd] of Object.entries(PAD)) {
        const r = button(st.world.ds, Number(i));
        if (c.x >= r.x && c.x < r.x + r.w && c.y >= r.y && c.y < r.y + r.h) { act(st, cmd); return; }
      }
    }
  };
  return {
    id: 'eotb2',
    timing: { tickMs: 55 },
    detect(files: FileSet) {
      const names = ['START.EXE', 'LEVEL4.INF', 'LEVEL4.MAZ'];
      if (!names.every(n => files.has(n))) return null;
      return { engine: 'eotb2', variant: 'dosvga', title: 'Eye of the Beholder II', evidence: names.map(n => `${n} ${files.size(n)}`) };
    },
    load(files: FileSet) {
      const exe = files.read('START.EXE');
      if (!exe) throw new Error('START.EXE is missing');
      if (!levels) throw new Error('EOB2 levels are not extracted: run `npm run eotb2:extract`');
      return { ds: readDataSegment(exe), start: readStart(exe), levels };
    },
    newGame(world, seed, opts) {
      const st = fresh(world), g = st.g, o = (opts ?? {}) as { level?: number; block?: number; dir?: number };
      enter(st, o.level ?? world.start.level);
      g.w32(B.seed, seed >>> 0);
      g.w16(B.party, o.block ?? world.start.block);
      g.w16(B.dir, o.dir ?? world.start.dir);
      return st;
    },
    step(st, cmds) {
      st.events = [];
      try {
        for (const c of cmds) act(st, c);
        if (++st.tick % DOOR_TICKS === 0) st.g.doorStep();
      } catch (e) {
        st.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      for (const e of st.events) {
        if (e.type === 'unported') st.log.push(`Not in the remake yet: ${e.text}.`);
        else if (e.type === 'message') st.log.push(e.text);
      }
      st.log.splice(0, st.log.length - 2);
      return st.events;
    },
    view(st) {
      const g = st.g, party = g.u16(B.party), facing = g.u16(B.dir) & 3, level = g.u16(B.level);
      const ahead = g.step(party, facing), wall = g.s8(g.block(ahead) + (facing ^ 2)), flags = g.flagsOf(wall);
      return {
        level, wallSet: st.world.levels[level - 1]!.set, x: party & 31, y: party >> 5, facing,
        walls: Uint8Array.from({ length: 4096 }, (_, i) => g.u8(g.block(i >> 2) + (i & 3))),
        vmp: g.d.slice(B.wallVmp, B.wallVmp + 256), doors: Array.from({ length: 256 }, (_, w) => (g.flagsOf(w) & 8) !== 0),
        doorAhead: !(flags & 8) ? null : flags & 0x10 ? 'open' : flags & 0x20 ? 'closed' : 'moving',
        buttons: Object.fromEntries(Object.keys(PAD).map(i => [Number(i), button(st.world.ds, Number(i))])),
        log: [...st.log],
      };
    },
    save(st) {
      const data = KEPT.map(([a, n]) => btoa(String.fromCharCode(...st.g.d.subarray(a, a + n))));
      return new TextEncoder().encode(JSON.stringify({ game: 'eotb2', v: 1, tick: st.tick, log: st.log, data }));
    },
    restore(world, bytes) {
      const s = JSON.parse(new TextDecoder().decode(bytes)) as { game: string; v: number; tick: number; log: string[]; data: string[] };
      if (s.game !== 'eotb2' || s.v !== 1) throw new Error('not an EOB2 save of this version');
      const st = fresh(world);
      s.data.forEach((d, i) => st.g.d.set(Uint8Array.from(atob(d), c => c.charCodeAt(0)), KEPT[i]![0]));
      st.g.script = world.levels[st.g.u16(B.level) - 1]!.inf;
      st.tick = s.tick;
      st.log = s.log;
      return st;
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'Stepping, turning, passability, walls of force', grade: 'harness' },
        { area: 'Level entry: walls, square flags, wall tables (first sub-level)', grade: 'harness' },
        { area: 'Walls of the view', grade: 'harness', note: 'the tile map; decorations and door pictures are not drawn' },
        { area: 'Doors: buttons, moving, switches that change a wall', grade: 'harness', note: 'speed and where to aim are guesses' },
        { area: 'Door pictures', grade: 'stub', note: 'a labelled panel, only in the face straight ahead' },
        { area: 'Scripts', grade: 'open', note: 'nothing triggers; no stairs or teleports' },
        { area: 'Monsters', grade: 'open', note: 'none, and their squares are free' },
        { area: 'Items', grade: 'open' },
        { area: 'Party and characters', grade: 'stub', note: 'four labelled stand-ins' },
        { area: 'Camp, spells, combat, sound', grade: 'open' },
      ];
    },
  };
}
