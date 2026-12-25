/**
 * Gateway to the Savage Frontier's registration for the generic shell. One line
 * in tools/remake/engines.ts: `import { gsfEntry } from '../gatewaytothesavagefrontier/remake/shell-entry';`
 * and add `gsfEntry` to the list. The data come from
 * `npx tsx tools/gatewaytothesavagefrontier/amiga/export-engine.ts`.
 */
import type { EngineEntry } from '../../remake/registry';
import type { ViewData } from '../level-view.ts';
import type { GameJson } from './data.ts';
import { gameData, makeGatewayEngine, type Cmd, type Ev, type View } from './engine.ts';

const k = (cmd: Cmd, repeat = false) => ({ cmd, repeat });
const forward = k({ kind: 'move', dir: 'forward' }, true);
const left = k({ kind: 'move', dir: 'left' }, true);
const right = k({ kind: 'move', dir: 'right' }, true);
const about = k({ kind: 'move', dir: 'about' });

export const GSF_KEYMAP: Record<string, { cmd: Cmd; repeat: boolean }> = {
  KeyW: forward, ArrowUp: forward, KeyA: left, ArrowLeft: left, KeyD: right, ArrowRight: right, KeyS: about, ArrowDown: about,
  KeyF: k({ kind: 'search' }), KeyL: k({ kind: 'look' }), KeyV: k({ kind: 'sheet' }), KeyC: k({ kind: 'camp' }),
};

export const describeEvent = (e: Ev): string | null =>
  e.type === 'sound' ? null
    : e.type === 'message' || e.type === 'door' ? e.text
    : e.type === 'unported' ? `(not yet in the remake: ${e.what})`
      : `error: ${e.text}`;

const DIRECTIONS = ['north', '', 'east', '', 'south', '', 'west'];

export const gsfEntry: EngineEntry = {
  id: 'gsf',
  title: 'Gateway to the Savage Frontier (Amiga)',
  dataDirs: ['ssi/GatewayToSavageFrontier/data'],
  assetBase: '/assets/gatewaytothesavagefrontier/amiga',
  engine: makeGatewayEngine(null),
  bind: async (assets) => {
    const json = await assets.json<GameJson>('engine/game.json');
    const view = await assets.json<ViewData>('view/view.json');
    return makeGatewayEngine(json && view ? gameData(json, view) : null);
  },
  hints: {
    newGameOptions: { party: 'menu' },
    keymap: GSF_KEYMAP,
    help: 'W forward, A/D turn, S turn about, F search on or off, L look, V character screen, C make camp (up and down pick a row). When asked: the number or first letter of a choice, Return to go on, Y or N, or type the answer and press Return. In a fight: M move, A aim, D done, Q quick (letters of the choices); move with the arrows, Home, PageUp, End, PageDown or the keypad; Return takes the target. Walking, scripts, text, the outdoor map, and fights indoors and out with low-level spells (C on your turn), shops, temples, the vault and treasures.',
    describeEvent,
    hud: (v: View) => [
      `block ${v.block}  map ${v.map ?? '-'}  x ${v.x} y ${v.y}  facing ${DIRECTIONS[v.facing]}${v.searching ? '  searching' : ''}`,
      `day ${v.day}  ${String(v.hour).padStart(2, '0')}:${String(v.minute).padStart(2, '0')}`,
      `party from: ${v.source}`,
      ...(v.fight ? [`fight, round ${v.fight.round}: ${v.wait?.options?.join(' ') || 'Return'}`] : []),
      ...(v.over ? [v.over] : []),
    ],
    viewFactory: async (ctx) => (await import('./view-factory.ts')).createGatewayView(ctx),
  },
};
