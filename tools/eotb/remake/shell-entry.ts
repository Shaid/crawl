/**
 * EOB1's registration for the generic shell. One line in tools/remake/engines.ts:
 * `import { eotb1Entry } from '../eotb/remake/shell-entry';` and add `eotb1Entry` to the list.
 * Level data come from `npx tsx tools/eotb/remake/extract.ts`.
 */
import { makeEotb1Engine, type EotbCmd, type EotbEvent, type EotbView } from './engine';
import { parseGfx, parseLevels, type GfxJson, type LevelsJson } from './levels';
import type { EngineEntry } from '../../remake/registry';

const k = (cmd: EotbCmd, repeat = false) => ({ cmd, repeat });
const forward = k({ kind: 'move', dir: 'forward' }, true), back = k({ kind: 'move', dir: 'back' }, true);
export const EOTB_KEYMAP: Record<string, { cmd: EotbCmd; repeat: boolean }> = {
  KeyW: forward, ArrowUp: forward, KeyS: back, ArrowDown: back,
  KeyA: k({ kind: 'move', dir: 'left' }, true), KeyD: k({ kind: 'move', dir: 'right' }, true),
  KeyQ: k({ kind: 'turn', dir: 'left' }, true), ArrowLeft: k({ kind: 'turn', dir: 'left' }, true),
  KeyE: k({ kind: 'turn', dir: 'right' }, true), ArrowRight: k({ kind: 'turn', dir: 'right' }, true),
  Space: k({ kind: 'click' }), Enter: k({ kind: 'click' }),
  // inventory of member 1 to 4, and back
  Digit1: k({ kind: 'open', char: 0 }), Digit2: k({ kind: 'open', char: 1 }), Digit3: k({ kind: 'open', char: 2 }), Digit4: k({ kind: 'open', char: 3 }),
  KeyC: k({ kind: 'camp' }),
  Escape: k({ kind: 'close' }), Backspace: k({ kind: 'close' }),
  // the two front members strike with their main hand
  KeyF: k({ kind: 'use', char: 0, hand: 0 }), KeyG: k({ kind: 'use', char: 1, hand: 0 }),
  // the two floor places at the party's feet
  KeyZ: k({ kind: 'floor', sub: 0 }), KeyX: k({ kind: 'floor', sub: 1 }),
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
    const g = await assets.json<GfxJson>('gfx.json');
    return makeEotb1Engine(j ? parseLevels(j) : null, g ? parseGfx(g) : null);
  },
  hints: {
    keymap: EOTB_KEYMAP,
    help: 'A new game starts by making four members (up and down, Enter, or click; type the name). W/S move, A/D sidestep, Q/E turn, Space or a click uses the wall ahead, 1-4 inventory, Esc closes it, Z/X floor at your feet, F/G the two front members strike. Portraits, hands, slots, floor and arrows on the screen work by click; a right click on a hand uses what it holds: a weapon strikes, a thrown thing or bow shoots, a potion is drunk, a scroll or wand casts, a spell book or holy symbol opens the memorised spells (level tabs, lines and close below the view), then click a character for spells that ask whom. The upper part of the view throws the item on the pointer. Pressing one name and then another swaps their places; the corner button of the inventory page turns it over. The plate on the inventory page eats the item on the pointer. C or the Camp button makes camp: rest, memorise, pray, scribe; click a line (the right button takes a memorised spell back), left and right change the spell level, X takes a spell back, Esc goes back.',
    describeEvent,
    hud: (v: EotbView) => [`level ${v.level} (${v.wallSet})  x ${v.x} y ${v.y}  facing ${'NESW'[v.facing]}`,
      ...(v.doorAhead === null ? [] : [`door ahead: ${v.doorAhead >= 1 ? 'open' : v.doorAhead <= 0 ? 'closed' : 'moving'}`]),
      ...(v.party === 'stand-in' ? ['stand-in party (no saved game in the data directory)'] : [])],
    viewFactory: async ctx => (await import('./view-factory')).createEotbView(ctx),
  },
};
