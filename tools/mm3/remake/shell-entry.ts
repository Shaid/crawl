/**
 * MM3's registration for the generic shell. In tools/remake/engines.ts:
 * `import { mm3Entry } from '../mm3/remake/shell-entry';` and add `mm3Entry` to the list.
 * Maps, party and pictures come from `npm run mm3:extract`.
 */
import type { EngineEntry } from '../../remake/registry';
import { makeMm3Engine, type Mm3Cmd, type Mm3Event, type Mm3View, type WorldJson } from './engine';
import { MOVE } from '../walk.ts';

const move = (code: number) => ({ cmd: { kind: 'move', code } as Mm3Cmd, repeat: true });
const pick = (who: number) => ({ cmd: { kind: 'pick', who } as Mm3Cmd, repeat: false });
export const MM3_KEYMAP: Record<string, { cmd: Mm3Cmd; repeat: boolean }> = {
  KeyW: move(MOVE.forward), ArrowUp: move(MOVE.forward), KeyS: move(MOVE.back), ArrowDown: move(MOVE.back),
  KeyQ: move(MOVE.left), ArrowLeft: move(MOVE.left), KeyE: move(MOVE.right), ArrowRight: move(MOVE.right),
  KeyA: move(MOVE.strafeLeft), KeyD: move(MOVE.strafeRight), Space: move(MOVE.wait),
  KeyY: { cmd: { kind: 'yes', yes: true }, repeat: false }, KeyN: { cmd: { kind: 'yes', yes: false }, repeat: false },
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`Digit${i + 1}`, pick(i)])), Escape: pick(-1),
};

export const mm3Entry: EngineEntry = {
  id: 'mm3',
  title: 'Might & Magic III (Amiga), walking the indoor maps',
  dataDirs: ['mm3/amiga'],
  assetBase: '/assets/mm3/amiga/engine',
  engine: makeMm3Engine(null),
  bind: async assets => makeMm3Engine(await assets.json<WorldJson>('world.json') ?? null),
  hints: {
    keymap: MM3_KEYMAP,
    help: 'W/S step, A/D sidestep, Q/E or the left and right arrows turn, Space waits a moment. Walking into a locked door lets one member try the lock: 1-8 choose, Esc leaves it. Squares run their scripts: answer with Y or N, a number key, or type and press Enter. Out of a fight: C cast, R rest, F1-F8 or 1-8 a member\'s page (I items: 1-9 pick, E wear, R off, U use, D drop, F1-F8 give). In a fight: U use an item, A attack, F quick action, B block, R run, C cast, O choose the quick action, 1-3 choose the target, arrows turn. Town doors open the smithy (B buy, I sell / repair / identify; 1-9 pick, W A M shelves), the guild (at night; members buy spells), training, temple, bank, inn and tavern: the letters each screen names, F1-F8 or 1-8 who, Esc leaves. Not in yet: the arena, fights out of doors, the outdoor view, character making, sound. Needs npm run mm3:extract.',
    describeEvent: (e: unknown) => { const ev = e as Mm3Event; return ev.type === 'message' ? ev.text : null; },
    hud: (v: unknown) => { const s = v as Mm3View; return [`map ${s.map}  x ${s.x} y ${s.y}  facing ${'NSEW'[s.facing]}`]; },
    viewFactory: async ctx => (await import('./view-factory')).createMm3View(ctx),
  },
};
