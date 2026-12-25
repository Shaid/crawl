/**
 * EOB1's registration for the generic shell. One line in tools/remake/engines.ts:
 * `import { eotb1Entry } from '../eotb/remake/shell-entry';` and add `eotb1Entry` to the list.
 * Level data come from `npx tsx tools/eotb/remake/extract.ts`.
 */
import { makeEotb1Engine, type EotbCmd, type EotbEvent, type EotbView } from './engine';
import { parseLevels, type LevelsJson } from './levels';
import type { EngineEntry } from '../../remake/registry';

const k = (cmd: EotbCmd, repeat = false) => ({ cmd, repeat });
const forward = k({ kind: 'move', dir: 'forward' }, true), back = k({ kind: 'move', dir: 'back' }, true);
export const EOTB_KEYMAP: Record<string, { cmd: EotbCmd; repeat: boolean }> = {
  KeyW: forward, ArrowUp: forward, KeyS: back, ArrowDown: back,
  KeyA: k({ kind: 'move', dir: 'left' }, true), KeyD: k({ kind: 'move', dir: 'right' }, true),
  KeyQ: k({ kind: 'turn', dir: 'left' }, true), ArrowLeft: k({ kind: 'turn', dir: 'left' }, true),
  KeyE: k({ kind: 'turn', dir: 'right' }, true), ArrowRight: k({ kind: 'turn', dir: 'right' }, true),
  Space: k({ kind: 'click' }), Enter: k({ kind: 'click' }),
};

export const describeEvent = (e: EotbEvent): string | null =>
  e.type === 'message' ? e.text
    : e.type === 'blocked' ? 'You can\'t go that way.'
      : e.type === 'level' ? `Level ${e.level}`
        : e.type === 'unported' ? `(not yet in the remake: ${e.what})`
          : e.type === 'error' ? `error: ${e.text}` : null;

export const eotb1Entry: EngineEntry = {
  id: 'eotb1',
  title: 'Eye of the Beholder (DOS)',
  dataDirs: ['eotb/dosvga'],
  assetBase: '/assets/eotb/dosvga/engine',
  engine: makeEotb1Engine(null),
  bind: async assets => {
    const j = await assets.json<LevelsJson>('levels.json');
    return makeEotb1Engine(j ? parseLevels(j) : null);
  },
  hints: {
    keymap: EOTB_KEYMAP,
    help: 'W/S move, A/D sidestep, Q/E turn, Space or a click on the picture uses the wall ahead. Round 1: no party, items or monsters.',
    describeEvent,
    hud: (v: EotbView) => [`level ${v.level} (${v.wallSet})  x ${v.x} y ${v.y}  facing ${'NESW'[v.facing]}`, ...(v.doorAhead === null ? [] : [`door ahead: ${v.doorAhead >= 1 ? 'open' : v.doorAhead <= 0 ? 'closed' : 'moving'}`])],
    viewFactory: async ctx => (await import('./view-factory')).createEotbView(ctx),
  },
};
