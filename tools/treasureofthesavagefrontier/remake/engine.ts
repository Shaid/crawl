/**
 * Treasures of the Savage Frontier as a shell engine: walking the dungeon maps.
 *
 * The step, the walls and the clock are the checked ports (`../rules.ts`,
 * `../view.ts`). No scripts run, so nothing on a map happens; locked doors are
 * not opened; the party is a stand-in. The start square and facing are the
 * new game's (code, image 0x4D8C4); which map it is on is not traced.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine.ts';
import { type Facing, type ViewMap } from '../../gatewaytothesavagefrontier/view.ts';
import { forward, sideAt, turn } from '../rules.ts';

export const ENGINE_ID = 'tsf';
export const START = { x: 7, y: 13, facing: 0 as Facing };

export interface TreasureData {
  palette: number[][];
  colourTable: number[];
  maps: Record<string, string>;
  walls: Record<string, string>;
  tiles: Record<string, string>;
  skies: { width: number; height: number; x: number; y: number; pixels: string }[];
  sets: Record<string, [number, number, number]>;
  colours: Record<string, { open?: number; roof?: number }>;
}

export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export type Cmd = { kind: 'move'; dir: 'forward' | 'left' | 'right' | 'about' } | { kind: 'map'; by: 1 | -1 };
export type Ev = { type: 'message'; text: string };

export interface State {
  data: TreasureData | null;
  map: number;
  planes: Uint8Array;
  x: number;
  y: number;
  facing: Facing;
  /** script words 5..11 */
  clock: number[];
  message: string;
}

export type View = Omit<State, 'data' | 'clock'> & { day: number; hour: number; minute: number };

export const mapIds = (data: TreasureData | null) => Object.keys(data?.maps ?? {}).map(Number).sort((a, b) => a - b);

/** the lowest map on which the new game's square can be left (our choice; the game's is not traced) */
export function startMap(data: TreasureData): number {
  const open = (id: number) => {
    const map: ViewMap = { planes: fromBase64(data.maps[id]), level: id };
    return sideAt(map, START.x, START.y, START.facing) === 1;
  };
  const ids = mapIds(data);
  return ids.find(open) ?? ids[0] ?? 0;
}

function enter(s: State, id: number): void {
  s.map = id;
  s.planes = s.data ? fromBase64(s.data.maps[id]) : new Uint8Array(1024);
  Object.assign(s, START);
  s.message = `Map ${id}.`;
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
    newGame(world) {
      const s: State = { data: world, map: 0, planes: new Uint8Array(1024), ...START, clock: [0, 0, 0, 0, 0, 0, 0], message: '' };
      // noon, so that the sky is the day's
      s.clock[3] = 12;
      if (world) enter(s, startMap(world));
      return s;
    },
    step(s, cmds) {
      const events: Ev[] = [];
      for (const c of cmds) {
        s.message = '';
        if (c.kind === 'map') {
          const ids = mapIds(s.data);
          if (ids.length) enter(s, ids[(ids.indexOf(s.map) + c.by + ids.length) % ids.length]);
        } else if (c.dir !== 'forward') s.facing = turn(s.facing, c.dir);
        else {
          const map = { planes: s.planes, level: s.map };
          const side = sideAt(map, s.x, s.y, s.facing);
          const step = { map, x: s.x, y: s.y, facing: s.facing, blocked: 0, search: 0, clock: s.clock };
          if (forward(step) === 'moved') Object.assign(s, { x: step.x, y: step.y });
          else s.message = side === 0 ? 'The way is closed.' : 'A locked door. Opening it is not in the remake yet.';
        }
        if (s.message) events.push({ type: 'message', text: s.message });
      }
      return events;
    },
    view(s) {
      const { map, planes, x, y, facing, message, clock } = s;
      return { map, planes, x, y, facing, message, day: clock[4], hour: clock[3], minute: clock[2] * 10 + clock[1] };
    },
    save(s) {
      // the art and the map planes come back from the data on load
      return new TextEncoder().encode(JSON.stringify({ version: 1, ...s, data: undefined, planes: undefined }));
    },
    restore(world, bytes) {
      const { version, ...rest } = JSON.parse(new TextDecoder().decode(bytes));
      if (version !== 1) throw new Error(`unknown save version ${version}`);
      return { ...rest, data: world, planes: world ? fromBase64(world.maps[rest.map]) : new Uint8Array(1024) };
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'walls, doors and the 3D view', grade: 'harness', note: 'view ops equal on made-up maps; pixels not compared' },
        { area: 'forward step and clock', grade: 'harness' },
        { area: 'turning', grade: 'code' },
        { area: 'start square and facing', grade: 'code', note: 'the start map is our choice; [ and ] change maps (remake shortcut)' },
        { area: 'scripts, events, encounters, stairs', grade: 'open', note: 'nothing on a map happens' },
        { area: 'locked doors', grade: 'open' },
        { area: 'party, items, combat', grade: 'stub', note: 'a stand-in party; no saved game is read' },
        { area: 'wilderness', grade: 'open' },
        { area: 'screen layout, frame, font, sound', grade: 'stub', note: 'our own layout, no frame art, no sound' },
      ];
    },
  };
}
