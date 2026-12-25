/**
 * Theron's Quest's registration for the generic shell. In tools/remake/engines.ts:
 * `import { theronsQuestEntry } from '../theronsquest/remake/shell-entry';` and add
 * `theronsQuestEntry` to the list. Dungeons come from `npm run theronsquest:data`.
 */
import type { EngineEntry } from '../../remake/registry.ts';
import { makeTheronEngine, type Cmd, type Ev, type View } from './engine.ts';
import { DUNGEONS, parseDungeon, type DungeonJson } from './world.ts';
import type { Command } from './layout.ts';
import type { Place } from '../pcecd/play.ts';

const move = (command: Command) => ({ cmd: { kind: 'move', command } satisfies Cmd, repeat: true });
const pick = (dungeon: number) => ({ cmd: { kind: 'choose', dungeon } satisfies Cmd, repeat: false });
const reach = { cmd: { kind: 'reach' } satisfies Cmd, repeat: false };
const place = (p: Place) => ({ cmd: { kind: 'place', place: p } satisfies Cmd, repeat: false });

export const THERON_KEYMAP: Record<string, { cmd: Cmd; repeat: boolean }> = {
  KeyW: move('forward'), ArrowUp: move('forward'), KeyS: move('back'), ArrowDown: move('back'),
  KeyA: move('sidestepLeft'), KeyD: move('sidestepRight'),
  KeyQ: move('left'), ArrowLeft: move('left'), KeyE: move('right'), ArrowRight: move('right'),
  Space: reach, Enter: reach,
  // near corners of the own square, far corners of the one ahead, the alcove
  KeyZ: place(0), KeyX: place(1), KeyV: place(3), KeyC: place(2), KeyB: place('alcove'),
  ...Object.fromEntries(Array.from({ length: DUNGEONS }, (_, q) => [`Digit${q + 1}`, pick(q)])),
};

export const describeEvent = (e: Ev): string | null =>
  e.type === 'blocked' ? 'You can\'t go that way.'
    : e.type === 'map' ? `Map ${e.map}`
      : e.type === 'dungeon' ? `Dungeon ${e.dungeon + 1}` : null;

export const theronsQuestEntry: EngineEntry = {
  id: 'theronsquest',
  title: "Dungeon Master: Theron's Quest (PC Engine CD)",
  dataDirs: ['theronsquest/pcecd'],
  assetBase: '/assets/theronsquest/pcecd/remake',
  engine: makeTheronEngine(null),
  bind: async (assets) => {
    const all = await Promise.all(Array.from({ length: DUNGEONS }, (_, q) => assets.json<DungeonJson>(`quest${q + 1}.json`)));
    return makeTheronEngine(all.every((j) => j !== null) ? { dungeons: all.map((j) => parseDungeon(j!)) } : null);
  },
  hints: {
    keymap: THERON_KEYMAP,
    help: 'Choose a dungeon (click or 1 to 7). W/S move, A/D sidestep, Q/E turn, or the arrows under the picture. Click a door button, a wall switch or a thing on the picture (Space presses what is straight ahead). With something in the hand, click the floor to put it down, or an alcove or keyhole to use it (Z/X your square, C/V the one ahead, B the alcove). No fights yet: creatures stand still; nothing is thrown.',
    describeEvent,
    hud: (v: View) => (v.mode === 'choose' ? [] : [`dungeon ${v.dungeon + 1}  map ${v.map}  x ${v.x} y ${v.y}  facing ${'NESW'[v.direction]}`]),
    viewFactory: async (ctx) => (await import('./view-factory.ts')).createTheronView(ctx),
  },
};
