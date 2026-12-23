/**
 * Wizardry 6's registration for the generic shell (tools/remake): data directory, engine factory (binds the walker's generated level files and the decoded message text),
 * a static key map, HUD and event text, and the in-shell 3D view. The key map cannot depend on the game's mode, so it is the union of explore / combat keys with no key
 * doing two jobs (a command sent in the wrong mode is refused by the engine and harmless); the walker-page hook (`browser.ts`, `keys.ts`) has the richer mode-aware policy.
 * Registering is ONE line in tools/remake/engines.ts.
 */
import { W6Engine, makeEngine, parseLevels, describeEvent, type W6Cmd, type W6View, type W6Event, type W6Assets } from './engine';
import { W6Keys, hudLines } from './keys';
import type { EngineEntry, AssetAccess } from '../../remake/registry';

const k = (cmd: W6Cmd, repeat = false) => ({ cmd, repeat });
/** the mode-aware key policy the in-shell view uses on the roster / creation screens (its cursors are shared with the HUD) */
export const shellKeys = new W6Keys();
export const W6_KEYMAP: Record<string, { cmd: W6Cmd; repeat: boolean }> = {
  KeyW: k({ kind: 'move', dir: 'forward' }, true), ArrowUp: k({ kind: 'move', dir: 'forward' }, true),
  KeyS: k({ kind: 'move', dir: 'back' }, true), ArrowDown: k({ kind: 'move', dir: 'back' }, true),
  KeyA: k({ kind: 'move', dir: 'left' }, true), KeyD: k({ kind: 'move', dir: 'right' }, true),
  KeyQ: k({ kind: 'turn', by: -1 }, true), ArrowLeft: k({ kind: 'turn', by: -1 }, true), KeyE: k({ kind: 'turn', by: 1 }, true), ArrowRight: k({ kind: 'turn', by: 1 }, true),
  KeyR: k({ kind: 'camp' }), KeyU: k({ kind: 'pickLock', who: 0 }), KeyM: k({ kind: 'encounter' }), KeyK: k({ kind: 'chest' }),
  Space: k({ kind: 'round' }), Enter: k({ kind: 'round' }), KeyF: k({ kind: 'planAll', plan: { act: 'run' } }), KeyH: k({ kind: 'planAll', plan: { act: 'hide' } }),
  KeyL: k({ kind: 'fountainLeave' }),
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
    help: 'New game: the party menu (cursor keys + Return, or click). Its training item opens the roster menu (the game’s screens; its creation item asks for a name and runs the creation screens: lists Up/Down + Enter, attributes and skills Up/Down choose, Right add, Left take back, Enter; Enter or a click stops the karma roll). W/S/A/D move, Q/E turn, R camp, 1-6 select a member, C cast a spell, T use an item (then click the picks or use the cursor keys, Return, Esc), U pick the lock ahead, M meet wandering monsters (debug), K chest (debug; the chest screen takes clicks or the cursor keys and Return); in a fight Space plays a round (F run / H hide for everyone first); L leaves a fountain; Return or a click closes the map of the wizard eye; a puzzle takes a click or the cursor keys and Return, or a typed line; after a fight the found items are handed out by click or keys.',
    describeEvent: (e: W6Event) => (e.what === 'turn' || e.what === 'bump' || e.what === 'round-clock' ? null : `${e.tick} ${describeEvent(e)}`),
    hud: (v: W6View) => hudLines(v, shellKeys, []).slice(0, v.mode === 'create' ? 24 : 9),
    // `?w6start=stub` starts in the dungeon with the engine's template party (debug; the default is the roster screen and creation)
    newGameOptions: typeof location !== 'undefined' && new URLSearchParams(location.search).get('w6start') === 'stub' ? { start: 'stub' } : {},
    viewUrl: '/tools/walker/index.html?game=wizardry6&play=1',
    viewFactory: async ctx => (await import('./view-factory')).createW6View(ctx),
  },
};
