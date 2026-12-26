/**
 * Treasures of the Savage Frontier as a shell engine: walking the dungeon maps
 * with their scripts.
 *
 * The step, the walls and the clock are the checked ports (`../rules.ts`,
 * `../view.ts`); the scripts run on `script.ts` (what that passes over is
 * listed there). Locked doors are not opened. The party is the user's saved one. The
 * start square, facing and block are the new game's (code, images 0x4D8C4 and
 * 0x2A4E6).
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine.ts';
import { newVmState } from '../../gatewaytothesavagefrontier/vm.ts';
import { squareAt, type Facing } from '../../gatewaytothesavagefrontier/view.ts';
import { scriptWrite } from '../script-mem.ts';
import { forward, sideAt, turn } from '../rules.ts';
import { wallAtTreasures } from '../view.ts';
import { flagsOf, loadBlock, loadMonsters, menuAt, newRunner, pump, type Load, type Runner, type RunnerHost } from './script.ts';
import type { MonsterFiles } from '../monsters.ts';
import { standInParty, type Character } from './party.ts';
import { nameOf } from '../../gatewaytothesavagefrontier/remake/party.ts';

export const ENGINE_ID = 'tsf';
export const START = { x: 7, y: 13, facing: 0 as Facing };
/** the block a new game loads (script word 0x16 is 0; 0x2A4E6) */
export const START_MAP = 16;

export interface TreasureData {
  palette: number[][];
  colourTable: number[];
  maps: Record<string, string>;
  walls: Record<string, string>;
  tiles: Record<string, string>;
  skies: { width: number; height: number; x: number; y: number; pixels: string }[];
  sets: Record<string, [number, number, number]>;
  colours: Record<string, { open?: number; roof?: number }>;
  scripts: Record<string, string>;
  pictures: Record<string, { width: number; height: number; pixels: string; palette?: number[][] }>;
  /** the user's saved characters; empty without a save */
  party?: { record: string; items: string[]; effects: string[] }[];
  /** MonCha, MonItm and MonSpc by number */
  monsters?: { cha: Record<string, string>; itm: Record<string, string>; spc: Record<string, string> };
}

export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export type Cmd =
  | { kind: 'move'; dir: 'forward' | 'left' | 'right' | 'about' }
  | { kind: 'map'; by: 1 | -1 }
  | { kind: 'key' }
  | { kind: 'choose'; n: number };
export type Ev = { type: 'message'; text: string };

export interface State {
  data: TreasureData | null;
  map: number;
  planes: Uint8Array;
  x: number;
  y: number;
  facing: Facing;
  run: Runner;
  message: string;
}

export interface View {
  map: number; planes: Uint8Array; x: number; y: number; facing: Facing; message: string;
  day: number; hour: number; minute: number;
  block: number; lines: string[]; picture: number | null;
  wait: 'key' | 'menu' | null; choices: string[];
  party: { name: string; ac: number; hp: number }[];
}

export const mapIds = (data: TreasureData | null) => Object.keys(data?.maps ?? {}).map(Number).sort((a, b) => a - b);

function monsterFiles(data: TreasureData | null): MonsterFiles {
  const of = (kind: 'cha' | 'itm' | 'spc') => (id: number) => {
    const s = data?.monsters?.[kind][id];
    return s === undefined ? undefined : fromBase64(s);
  };
  return { cha: of('cha'), itm: of('itm'), spc: of('spc') };
}

const partyOf = (data: TreasureData | null): Character[] => (data?.party ?? [])
  .map((c) => ({ record: fromBase64(c.record), items: c.items.map(fromBase64), effects: c.effects.map(fromBase64) }));

function loadMap(s: State, id: number): boolean {
  if (!s.data?.maps[id]) return false;
  s.map = id;
  s.planes = fromBase64(s.data.maps[id]);
  return true;
}

function host(s: State, events: Ev[]): RunnerHost {
  const note = (text: string) => {
    s.message = text;
    events.push({ type: 'message', text });
  };
  const g = s.run.mem.globals;
  return {
    monsters: monsterFiles(s.data),
    block: (id) => (s.data?.scripts[id] === undefined ? undefined : fromBase64(s.data.scripts[id])),
    loadMap: (id) => { if (!loadMap(s, id)) note(`Map ${id} is not one the remake can draw.`); },
    note,
    entered(id) { if (!s.data?.maps[id]) note('The party leaves for a part of the game not drawn yet.'); },
    sync(direction) {
      if (direction === 'out') {
        Object.assign(s, { x: g.mapX & 15, y: g.mapY & 15, facing: (g.facing & 6) as Facing });
        return;
      }
      const map = { planes: s.planes, level: s.map };
      Object.assign(g, { mapX: s.x, mapY: s.y, facing: s.facing, value2D: squareAt(map, s.x, s.y), value32: wallAtTreasures(map, s.x, s.y, s.facing) });
    },
    move() {
      const map = { planes: s.planes, level: s.map };
      const words = s.run.mem.words;
      const side = sideAt(map, s.x, s.y, s.facing);
      const step = { map, x: s.x, y: s.y, facing: s.facing, blocked: words[3], search: words[0x19], clock: Array.from(words.subarray(5, 12)) };
      // where the party stood, for scripts that put it back (the forward key, 0x2A69C)
      words[0x17] = s.x;
      words[0x18] = s.y;
      const moved = forward(step) === 'moved';
      words[3] = step.blocked;
      words.set(step.clock, 5);
      if (moved) Object.assign(s, { x: step.x, y: step.y });
      else {
        note(side === 0 ? 'The way is closed.' : 'A locked door. Opening it is not in the remake yet.');
        // no look script where no step was taken
        s.run.queue = s.run.queue.filter((p) => p !== 'look');
      }
    },
  };
}

/** a new game, or a jump to another map by the remake's shortcut */
function enter(s: State, id: number, events: Ev[]): void {
  const run = s.run;
  Object.assign(s, START);
  run.mem.words[0x16] = id;
  Object.assign(run, { vm: null, wait: null, lines: [], unread: false, picture: null, queue: ['entry', 'step', 'look'] });
  loadMap(s, id);
  loadBlock(run, host(s, events), id);
  pump(run, host(s, events));
}

export function makeTreasureEngine(data: TreasureData | null): Engine<TreasureData | null, State, Cmd, Ev, View> {
  return {
    id: ENGINE_ID,
    timing: { tickMs: 100, mode: 'turn' },
    detect(files: FileSet) {
      const need = ['Treasure', 'diskb/geo.glb', 'DiskC/WallDef.glb'];
      if (!need.every((n) => files.has(n))) return null;
      return { engine: ENGINE_ID, variant: 'amiga', title: 'Treasures of the Savage Frontier', evidence: need.map((n) => `${n}:${files.size(n)}`) };
    },
    load() {
      if (!data) throw new Error('run `npm run tsf:extract` first');
      return data;
    },
    newGame(world, seed) {
      const s: State = { data: world, map: 0, planes: new Uint8Array(1024), ...START, run: newRunner(seed, partyOf(world)), message: '' };
      // noon, so that the sky is the day's
      s.run.mem.words[8] = 12;
      if (world) enter(s, START_MAP, []);
      return s;
    },
    step(s, cmds) {
      const events: Ev[] = [];
      const run = s.run;
      for (const c of cmds) {
        const wait = run.wait;
        if (wait) {
          if (wait.kind === 'menu') {
            if (c.kind !== 'choose') continue;
            const menu = menuAt(run, wait.at);
            if (c.n < 0 || c.n >= menu.choices.length) continue;
            scriptWrite(run.mem, menu.to, c.n);
          } else if (wait.kind === 'ask') {
            if (c.kind !== 'choose' || (c.n !== 0 && c.n !== 1)) continue;
            if (run.vm) run.vm.flags = flagsOf(c.n ? 0x4e : 0x59, 0x59);
          } else if (c.kind !== 'key') continue;
          run.wait = null;
          run.unread = false;
          s.message = '';
          pump(run, host(s, events));
          continue;
        }
        if (c.kind === 'key' || c.kind === 'choose') continue;
        s.message = '';
        if (c.kind === 'map') {
          const ids = mapIds(s.data);
          if (ids.length) enter(s, ids[(ids.indexOf(s.map) + c.by + ids.length) % ids.length], events);
          continue;
        }
        run.lines = [];
        run.unread = false;
        run.picture = null;
        if (c.dir === 'forward') run.queue = ['step', 'move', 'look'];
        else {
          s.facing = turn(s.facing, c.dir);
          run.queue = ['look'];
        }
        pump(run, host(s, events));
      }
      return events;
    },
    view(s) {
      const { map, planes, x, y, facing, message, run } = s;
      const clock = run.mem.words.subarray(5, 12);
      const menu = run.wait?.kind === 'menu' ? menuAt(run, run.wait.at) : null;
      return {
        map, planes, x, y, facing, message, day: clock[4], hour: clock[3], minute: clock[2] * 10 + clock[1],
        block: run.block, lines: [...run.lines], picture: run.picture,
        wait: run.wait && (run.wait.kind === 'key' ? 'key' : 'menu'),
        choices: run.wait?.kind === 'ask' ? ['Yes', 'No'] : menu?.choices ?? [],
        party: run.members.map((m) => ({ name: nameOf(m.record), ac: 60 - m.record[0x19e], hp: m.record[0x1a9] })),
      };
    },
    // only what differs from the block as stored goes into a save, and no text
    save(s) {
      const run = s.run;
      const stored = s.data?.scripts[run.block] === undefined ? new Uint8Array(0) : fromBase64(s.data.scripts[run.block]);
      const changed: [number, number][] = [];
      run.mem.script.forEach((v, i) => { if (v !== (stored[i] ?? 0)) changed.push([i, v]); });
      const words: [number, number][] = [];
      run.mem.words.forEach((v, i) => { if (v) words.push([i, v]); });
      const vm = run.vm && { pc: run.vm.pc, stack: run.vm.stack, flags: run.vm.flags };
      // the party's records as they differ from the saved game's
      const start = partyOf(s.data);
      const members: [number, number, number][] = [];
      run.members.forEach((m, k) => {
        const from = start[k]?.record ?? standInParty()[k].record;
        m.record.forEach((v, i) => { if (v !== from[i]) members.push([k, i, v]); });
      });
      return new TextEncoder().encode(JSON.stringify({
        version: 3, members, pen: run.pen, loads: run.loads, map: s.map, x: s.x, y: s.y, facing: s.facing, block: run.block, changed, words, vm,
        queue: run.queue, wait: run.wait, picture: run.picture, seed: run.seed,
      }));
    },
    restore(world, bytes) {
      const j = JSON.parse(new TextDecoder().decode(bytes));
      if (j.version < 1 || j.version > 3) throw new Error(`unknown save version ${j.version}`);
      const s: State = { data: world, map: 0, planes: new Uint8Array(1024), x: j.x, y: j.y, facing: j.facing, run: newRunner(j.seed ?? 1, partyOf(world)), message: '' };
      const run = s.run;
      loadMap(s, j.map);
      loadBlock(run, host(s, []), j.block ?? j.map);
      if (j.version === 1) {
        run.mem.words.set(j.clock ?? [], 5);
        return s;
      }
      for (const [k, i, v] of j.members ?? []) if (run.members[k]) run.members[k].record[i] = v;
      run.pen = j.pen ?? run.pen;
      for (const load of (j.loads ?? []) as Load[]) loadMonsters(run, monsterFiles(world), load);
      for (const [i, v] of j.changed) run.mem.script[i] = v;
      for (const [i, v] of j.words) run.mem.words[i] = v;
      if (j.vm) run.vm = { ...newVmState(j.vm.pc), stack: j.vm.stack, flags: j.vm.flags };
      Object.assign(run, { queue: j.queue, wait: j.wait, picture: j.picture });
      return s;
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'walls, doors and the 3D view', grade: 'harness', note: 'view ops equal on made-up maps; pixels not compared' },
        { area: 'forward step and clock', grade: 'harness' },
        { area: 'turning', grade: 'code' },
        { area: 'start map, square and facing', grade: 'code', note: "the block's entry script, which may move the party, does not run; [ and ] change maps (remake shortcut)" },
        { area: 'script computing commands', grade: 'harness' },
        { area: 'script text, pictures, horizontal menu, map and block loading', grade: 'code' },
        { area: 'script waits, yes/no question, colour marks', grade: 'harness' },
        { area: 'monster loading (0x0B, 0x1C)', grade: 'harness', note: 'the difficulty is assumed to be the middle one' },
        { area: 'fights', grade: 'open', note: 'counted as not won' },
        { area: 'treasure, shops, temple, damage, companions, experience', grade: 'stub', note: 'passed over' },
        { area: 'typed answers', grade: 'open', note: 'the script stops there' },
        { area: 'locked doors', grade: 'open' },
        { area: 'the saved party', grade: 'code', note: 'read from the saved game at extraction; stand-ins without one' },
        { area: 'items, combat, derived character values', grade: 'open' },
        { area: 'wilderness', grade: 'open' },
        { area: 'screen layout, frame, font, sound', grade: 'stub', note: 'our own layout, no frame art, no sound' },
      ];
    },
  };
}
