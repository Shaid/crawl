/**
 * Abandoned Places 2's registration for the generic shell. One line in tools/remake/engines.ts:
 * `import { ap2Entry } from '../abandonedplaces2/remake/shell-entry';` and add `ap2Entry` to the list.
 * The assets come from `tools/abandonedplaces2/amiga/export-walker.ts` (part of `npm run assets`).
 */
import { buildGame, makeAp2Engine, type Ap2Cmd, type Ap2EngineJson, type Ap2Event, type Ap2LevelJson, type Ap2View, type Ap2WorldJson } from './engine';
import type { EngineEntry } from '../../remake/registry';

const k = (cmd: Ap2Cmd, repeat = false) => ({ cmd, repeat });
const forward = k({ kind: 'move', rel: 0 }, true), back = k({ kind: 'move', rel: 2 }, true);
export const AP2_KEYMAP: Record<string, { cmd: Ap2Cmd; repeat: boolean }> = {
  KeyW: forward, ArrowUp: forward, KeyS: back, ArrowDown: back,
  KeyA: k({ kind: 'move', rel: 3 }, true), KeyD: k({ kind: 'move', rel: 1 }, true),
  KeyQ: k({ kind: 'turn', by: -1 }, true), ArrowLeft: k({ kind: 'turn', by: -1 }, true),
  KeyE: k({ kind: 'turn', by: 1 }, true), ArrowRight: k({ kind: 'turn', by: 1 }, true),
  Space: k({ kind: 'click' }), Enter: k({ kind: 'click' }),
  // the floor: at the party's feet and in front, left and right
  KeyZ: k({ kind: 'floor', k: 0 }), KeyX: k({ kind: 'floor', k: 1 }), KeyC: k({ kind: 'floor', k: 2 }), KeyV: k({ kind: 'floor', k: 3 }),
  Digit1: k({ kind: 'sheet', char: 0 }), Digit2: k({ kind: 'sheet', char: 1 }), Digit3: k({ kind: 'sheet', char: 2 }), Digit4: k({ kind: 'sheet', char: 3 }),
  Escape: k({ kind: 'sheet', char: null }),
  // strikes: the two front places, left and right hand
  KeyR: k({ kind: 'strike', position: 0, hand: 0 }), KeyT: k({ kind: 'strike', position: 0, hand: 1 }),
  KeyF: k({ kind: 'strike', position: 1, hand: 0 }), KeyG: k({ kind: 'strike', position: 1, hand: 1 }),
};

export const describeEvent = (e: Ap2Event): string | null =>
  e.type === 'message' ? e.text : e.type === 'level' ? `Level ${e.level}` : e.type === 'unported' ? `(not yet in the remake: ${e.what})` : null;

export const ap2Entry: EngineEntry = {
  id: 'ap2',
  title: 'Abandoned Places 2 (Amiga)',
  dataDirs: ['abandonedplaces2/amiga'],
  assetBase: '/assets/abandonedplaces2/amiga',
  engine: makeAp2Engine(null),
  bind: async (assets) => {
    const [levels, world, engine] = await Promise.all([
      assets.json<Ap2LevelJson[]>('walker/levels.json'), assets.json<Ap2WorldJson>('walker/world.json'), assets.json<Ap2EngineJson>('engine/engine.json'),
    ]);
    return makeAp2Engine(levels && world && engine ? buildGame({ levels, world, engine }) : null);
  },
  hints: {
    keymap: AP2_KEYMAP,
    help: 'W/S move, A/D sidestep, Q/E turn, Space or a click uses the switch, lever or chest you face, Z/X take or put down at your feet, C/V in front (or click the floor), 1-4 or a click on a portrait opens a sheet (click a place to take or put), Esc closes, R/T and F/G or a click on a hand strike with the two front characters, the pad bottom right walks. Spells, thrown and shot weapons are not in yet.',
    describeEvent,
    hud: (v: Ap2View) => [`level ${v.level}  x ${v.x} y ${v.y}  facing ${'NESW'[v.facing]}`, ...(v.create ? ['making the party'] : [])],
    viewFactory: async (ctx) => (await import('./view-factory')).createAp2View(ctx),
  },
};
