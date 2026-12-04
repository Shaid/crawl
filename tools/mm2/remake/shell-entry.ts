/**
 * Might & Magic II's registration for the generic shell (tools/remake): data directory, a static key map, HUD and event text. The shell's key map cannot depend on the game's mode,
 * so it is the union of explore / prompt / battle keys with no key doing two jobs (a command sent in the wrong mode is refused by the engine and harmless); the walker-page hook
 * (`browser.ts`, `keys.ts`) has the richer mode-aware policy (per-member orders, spell choice). Turn based: the shell calls `step` only when a key produced a command.
 * Registering is ONE line in tools/remake/engines.ts: `import { mm2Entry } from '../mm2/remake/shell-entry';` and add `mm2Entry` to the list.
 */
import { Mm2Engine, describeEvent, type Mm2Cmd, type Mm2View, type Mm2Event } from './engine';
import { Mm2Keys, hudLines, VISIT_KEYS } from './keys';
import type { EngineEntry } from '../../remake/registry';

const k = (cmd: Mm2Cmd, repeat = false) => ({ cmd, repeat });
export const MM2_KEYMAP: Record<string, { cmd: Mm2Cmd; repeat: boolean }> = {
  KeyW: k({ kind: 'move', dir: 'forward' }, true), ArrowUp: k({ kind: 'move', dir: 'forward' }, true),
  KeyS: k({ kind: 'move', dir: 'back' }, true), ArrowDown: k({ kind: 'move', dir: 'back' }, true),
  KeyQ: k({ kind: 'turn', by: -1 }, true), ArrowLeft: k({ kind: 'turn', by: -1 }, true), KeyE: k({ kind: 'turn', by: 1 }, true), ArrowRight: k({ kind: 'turn', by: 1 }, true),
  KeyR: k({ kind: 'rest' }), KeyU: k({ kind: 'unlock', char: 5 }), KeyB: k({ kind: 'bash' }), KeyM: k({ kind: 'encounter' }), KeyT: k({ kind: 'train', char: 0 }), KeyL: k({ kind: 'takeLoot', char: 0 }), KeyG: k({ kind: 'search' }),
  KeyA: k({ kind: 'prompt', choice: 'attack' }), KeyH: k({ kind: 'prompt', choice: 'hide' }), KeyF: k({ kind: 'prompt', choice: 'run' }),
  Space: k({ kind: 'round' }), Enter: k({ kind: 'round' }),   // in the event mode Space answers the script's key wait
  // an event script's key read (Y / N questions, a member digit, Esc); refused (harmless) when no script waits
  KeyY: k({ kind: 'answer', key: 0x59 }), KeyN: k({ kind: 'answer', key: 0x4e }), Escape: k({ kind: 'answer', key: 0x1b }),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(d => [`Digit${d}`, k({ kind: 'answer', key: 0x30 + d })])),
  // debug: open a town service without its event cell (in the picture, a waiting service takes every key through the view's own key hook)
  ...Object.fromEntries(VISIT_KEYS.map((s, i) => [`F${i + 1}`, k({ kind: 'visit', service: s })])),
  // debug: meet monsters (M in the walker view; the original-mode view gives M to the game's auto-map, game-rules 26.2)
  F6: k({ kind: 'encounter' }),
};

/** the debug text HUD (`?hud=1`) and the old walker-only picture (`?mm2view=walker`) stay behind page flags; the default picture is the original-mode screen */
const flag = (name: string, value?: string) => typeof location !== 'undefined' && (value === undefined ? new URLSearchParams(location.search).has(name) : new URLSearchParams(location.search).get(name) === value);

export const mm2Entry: EngineEntry = {
  id: 'mm2',
  title: 'Might and Magic II (Amiga)',
  dataDirs: ['mm2/amiga/data'],
  assetBase: '/assets/mm2/amiga',
  engine: Mm2Engine,
  hints: {
    keymap: MM2_KEYMAP,
    help: 'The game\'s keys: cursor keys / keypad 8 2 4 6 move and turn, B bash, R rest, U unlock, P / O protection / options panel, 1-8 view a member; at an encounter A attack, B bribe (1-3, amount, Enter), H hide, R run; in battle one key per member: A attack, F fight, S shoot, B block, R run, C cast (Space fights the round now); events and services take their own keys. M the auto-map. W/S/Q/E also move; F6 meets monsters (M in the walker view), F1-F5 open the inn, training, temple, guild, shop (debug). ?hud=1 shows the debug HUD, ?mm2view=walker the old view. A new game starts at the title: its menu strip (click the bar) has the roster viewer, new characters and the way to town; ?front=0 skips it.',
    describeEvent: (e: Mm2Event) => { const t = describeEvent(e); return t ? `${e.tick} ${t}` : null; },
    hud: (v: Mm2View) => (flag('hud') || flag('mm2view', 'walker') ? hudLines(v, new Mm2Keys(), []).filter(l => !l.startsWith('W/S move')).slice(0, 18) : []),
    // a new game starts at the front end (title, menu, roster screen: game-rules 19) in the original-mode view; ?front=0 starts in town with the roster's first six
    newGameOptions: { front: !flag('front', '0') && !flag('mm2view', 'walker') },
    viewUrl: '/tools/walker/index.html?game=mm2&play=1',
    viewFactory: async ctx => (flag('mm2view', 'walker') ? (await import('./view-factory')).createMm2View(ctx) : (await import('../../mm-classic/mm2/view')).createMm2ClassicView(ctx)),
  },
};
