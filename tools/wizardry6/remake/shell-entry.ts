/**
 * Wizardry 6's registration for the generic shell (tools/remake): data directory, engine factory (binds the walker's generated level files and the decoded message text),
 * HUD and event text, and the in-shell 3D view. The view takes every key through the mode-aware policy (`keys.ts`); the static key map is only for a shell without a view
 * (the text HUD). `?debug=1` adds the test keys (a fight, a chest, a round without orders).
 * Registering is ONE line in tools/remake/engines.ts.
 */
import { W6Engine, makeEngine, parseLevels, describeEvent, type W6Cmd, type W6View, type W6Event, type W6Assets } from './engine';
import { W6Keys, hudLines } from './keys';
import type { EngineEntry, AssetAccess } from '../../remake/registry';

const k = (cmd: W6Cmd, repeat = false) => ({ cmd, repeat });
/** events the shell plays or that say nothing to a player: not in the log */
const SILENT: ReadonlySet<string> = new Set(['turn', 'bump', 'round-clock', 'view', 'wait', 'sound', 'map-changed', 'options', 'options-done', 'training', 'training-left', 'camp-done', 'chest-done']);
const param = (n: string): string | null => (typeof location !== 'undefined' ? new URLSearchParams(location.search).get(n) : null);
/** the mode-aware key policy of the in-shell view (its member selection is shared with the HUD) */
export const shellKeys = new W6Keys(param('debug') === '1');
export const W6_KEYMAP: Record<string, { cmd: W6Cmd; repeat: boolean }> = {
  KeyW: k({ kind: 'move', dir: 'forward' }, true), ArrowUp: k({ kind: 'move', dir: 'forward' }, true),
  KeyS: k({ kind: 'move', dir: 'back' }, true), ArrowDown: k({ kind: 'move', dir: 'back' }, true),
  KeyA: k({ kind: 'move', dir: 'left' }, true), KeyD: k({ kind: 'move', dir: 'right' }, true),
  KeyQ: k({ kind: 'turn', by: -1 }, true), ArrowLeft: k({ kind: 'turn', by: -1 }, true), KeyE: k({ kind: 'turn', by: 1 }, true), ArrowRight: k({ kind: 'turn', by: 1 }, true),
};

/** the generated assets the engine needs beyond the user's files: the walker's level files and the decoded message text */
export async function w6Assets(assets: AssetAccess): Promise<W6Assets> {
  const raws = await Promise.all(Array.from({ length: 14 }, (_, l) => assets.json<unknown>(`dungeon/level${String(l).padStart(2, '0')}.json`)));
  if (raws.some(r => !r)) throw new Error('wizardry6: dungeon level files missing (npm run w6:levels)');
  const mf = await assets.json<{ messages: Record<string, string> }>('data/messages-full.json');
  return { levels: parseLevels(raws), msg: mf ? id => mf.messages[String(id)] : undefined };
}

export const w6Entry: EngineEntry = {
  id: 'wizardry6',
  title: 'Wizardry VI: Bane of the Cosmic Forge (Amiga)',
  dataDirs: ['wizardry6/amiga'],
  assetBase: '/assets/wizardry6/amiga',
  engine: W6Engine,
  bind: async assets => makeEngine(await w6Assets(assets)),
  hints: {
    keymap: W6_KEYMAP,
    help: 'Everything on the picture takes clicks. F8 changes the walls and monsters between the Amiga and the SNES pictures. F7 turns Wizardry 7’s stone, trees and water on (needs its files). Keys: cursor keys and Return in every menu (choose its last entry, or the crossed circle of the spell picker, to go back); typed lines take letters, Backspace, Return. New game: make characters under the character menu, add them to the party, start. '
      + 'Exploring: W/S/A/D or the cursor keys move and turn (Q/E too), Return opens the options menu (search, review and equip, spells, rest, save); 1-6 select a member, C casts and T uses an item for that member. '
      + 'Creation: Up/Down choose, Right adds, Left takes back; Return or a click stops the karma roll. In a fight a click or Return cuts the waits short. A talk with someone ends when you take your leave in words, or with Esc; at a question someone insists on, Esc takes the party back a step. F9 changes between the original screens and the shared ones (walking, the options menu and the character page).',
    describeEvent: (e: W6Event) => (SILENT.has(e.what) ? null : `${e.tick} ${describeEvent(e)}`),
    hud: (v: W6View) => hudLines(v, shellKeys, []).slice(0, v.mode === 'create' ? 24 : 9),
    // `?w6start=stub` starts in the dungeon with the engine's template party (debug; the default is the roster screen and creation)
    newGameOptions: param('w6start') === 'stub' ? { start: 'stub' } : {},
    viewUrl: '/tools/walker/index.html?game=wizardry6&play=1',
    viewFactory: async ctx => { const [o, s] = await Promise.all([import('./view-factory'), import('./enhanced-view')]); return s.createW6EnhancedView(ctx, o.createW6View); },
  },
};
