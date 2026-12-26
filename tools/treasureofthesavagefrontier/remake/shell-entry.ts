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
  Enter: { cmd: { kind: 'key' }, repeat: false }, Space: { cmd: { kind: 'key' }, repeat: false },
  ...Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`Digit${n + 1}`, { cmd: { kind: 'choose', n } as Cmd, repeat: false }])),
};

export const tsfEntry: EngineEntry = {
  id: 'tsf',
  title: 'Treasures of the Savage Frontier (Amiga, early)',
  dataDirs: ['ssi/TreasureSavageFrontNTSC/data'],
  assetBase: '/assets/treasureofthesavagefrontier/amiga',
  engine: makeTreasureEngine(null),
  bind: async (assets) => makeTreasureEngine(await assets.json<TreasureData>('engine.json') ?? null),
  hints: {
    keymap: TSF_KEYMAP,
    help: 'W forward, A/D turn, S turn about; Return or Space goes on, a number picks from a menu. [ and ] another map (a remake shortcut). The party is a stand-in; fights and treasure are passed over, locked doors stay shut.',
    describeEvent: (e: Ev) => e.text,
    hud: (v: View) => [`map ${v.map}  x ${v.x} y ${v.y}`, `day ${v.day}  ${String(v.hour).padStart(2, '0')}:${String(v.minute).padStart(2, '0')}`, 'stand-in party'],
    viewFactory: async (ctx) => (await import('./view-factory.ts')).createTreasureView(ctx),
  },
};
