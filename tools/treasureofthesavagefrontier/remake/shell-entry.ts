/**
 * Treasures of the Savage Frontier's registration for the generic shell. One
 * line in tools/remake/engines.ts:
 * `import { tsfEntry } from '../treasureofthesavagefrontier/remake/shell-entry';`
 * and add `tsfEntry` to the list. The data come from `npm run tsf:extract`.
 */
import type { EngineEntry } from '../../remake/registry';
import { makeTreasureEngine, type Cmd, type Ev, type TreasureData, type View } from './engine.ts';

const move = (dir: 'forward' | 'left' | 'right' | 'about', repeat = true) => ({ cmd: { kind: 'move', dir } as Cmd, repeat });
const map = (by: 1 | -1) => ({ cmd: { kind: 'map', by } as Cmd, repeat: false });

export const TSF_KEYMAP: Record<string, { cmd: Cmd; repeat: boolean }> = {
  KeyW: move('forward'), ArrowUp: move('forward'), KeyA: move('left'), ArrowLeft: move('left'),
  KeyD: move('right'), ArrowRight: move('right'), KeyS: move('about', false), ArrowDown: move('about', false),
  BracketLeft: map(-1), BracketRight: map(1),
};

export const tsfEntry: EngineEntry = {
  id: 'tsf',
  title: 'Treasures of the Savage Frontier (Amiga, walking only)',
  dataDirs: ['ssi/TreasureSavageFrontNTSC/data'],
  assetBase: '/assets/treasureofthesavagefrontier/amiga',
  engine: makeTreasureEngine(null),
  bind: async (assets) => makeTreasureEngine(await assets.json<TreasureData>('engine.json') ?? null),
  hints: {
    keymap: TSF_KEYMAP,
    help: 'W forward, A/D turn, S turn about, [ and ] another map (a remake shortcut). Walking only: no scripts, the party is a stand-in, locked doors stay shut.',
    describeEvent: (e: Ev) => e.text,
    hud: (v: View) => [`map ${v.map}  x ${v.x} y ${v.y}`, `day ${v.day}  ${String(v.hour).padStart(2, '0')}:${String(v.minute).padStart(2, '0')}`, 'stand-in party'],
    viewFactory: async (ctx) => (await import('./view-factory.ts')).createTreasureView(ctx),
  },
};
