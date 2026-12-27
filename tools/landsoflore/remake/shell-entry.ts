/**
 * Lands of Lore's registration for the generic shell. In tools/remake/engines.ts:
 * `import { lolEntry } from '../landsoflore/remake/shell-entry';` and add `lolEntry` to the list.
 * Levels, scripts and wall sets come from `npm run lol:extract`.
 */
import type { EngineEntry } from '../../remake/registry';
import { makeLolEngine, type LolCmd, type LolEvent, type LolView } from './engine';
import { loadAssets } from './level-data';

const k = (cmd: LolCmd, repeat = true) => ({ cmd, repeat });
export const LOL_KEYMAP: Record<string, { cmd: LolCmd; repeat: boolean }> = {
  KeyW: k({ kind: 'move', dir: 'forward' }), ArrowUp: k({ kind: 'move', dir: 'forward' }),
  KeyS: k({ kind: 'move', dir: 'back' }), ArrowDown: k({ kind: 'move', dir: 'back' }),
  KeyA: k({ kind: 'move', dir: 'left' }), KeyD: k({ kind: 'move', dir: 'right' }),
  KeyQ: k({ kind: 'turn', dir: 'left' }), ArrowLeft: k({ kind: 'turn', dir: 'left' }),
  KeyE: k({ kind: 'turn', dir: 'right' }), ArrowRight: k({ kind: 'turn', dir: 'right' }),
  Space: k({ kind: 'click' }, false), Enter: k({ kind: 'click' }, false),
  Digit1: k({ kind: 'answer', button: 1 }, false), Digit2: k({ kind: 'answer', button: 2 }, false), Digit3: k({ kind: 'answer', button: 3 }, false),
  KeyR: k({ kind: 'rest' }, false),
  KeyU: k({ kind: 'use', member: 0 }, false),
  PageDown: k({ kind: 'level', step: 1 }, false), PageUp: k({ kind: 'level', step: -1 }, false),
};

export const describeEvent = (e: LolEvent): string | null =>
  e.type === 'sound' || e.type === 'music' || e.type === 'load-music' || e.type === 'speech' || e.type === 'hush' ? null : e.type === 'blocked' ? 'You can\'t go that way.' : e.type === 'finale' ? 'The game is finished.' : e.type === 'note' ? e.text : `error: ${e.text}`;

export const lolEntry: EngineEntry = {
  id: 'lol',
  title: 'Lands of Lore (DOS), exploring only',
  dataDirs: ['landsoflore/dosvga'],
  assetBase: '/assets/landsoflore/dosvga/engine',
  engine: makeLolEngine(null),
  bind: async assets => {
    const a = await loadAssets(<T>(path: string) => assets.json<T>(path));
    return makeLolEngine(a?.levels ?? null, a ?? undefined);
  },
  hints: {
    keymap: LOL_KEYMAP,
    help: 'W/S step, A/D sidestep, Q/E turn; Space, or a click on the view, uses the wall ahead. PageUp / PageDown jump to another level (the remake\'s own keys). Space, a click or 1 to 3 read on and answer. A click takes up a thing on the floor; with one in hand, a click low in the view puts it down, and the row below stores it. Monsters walk, close in and strike; a click on the weapon in a member\'s panel strikes back. The button under the weapon in a panel opens the four strengths of the spell chosen in the list at the top left; a healing then asks for a click on the panel it is for. Sound, music and the recorded voices play once their files are made (npm run lol:sound); V switches the voices off and on.',
    describeEvent,
    hud: (v: LolView) => [`level ${v.level} (${v.wallSet})  x ${v.x} y ${v.y}  facing ${'NESW'[v.facing]}`],
    viewFactory: async ctx => (await import('./view-factory')).createLolView(ctx),
  },
};
