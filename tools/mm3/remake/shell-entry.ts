/**
 * MM3's registration for the generic shell. In tools/remake/engines.ts:
 * `import { mm3Entry } from '../mm3/remake/shell-entry';` and add `mm3Entry` to the list.
 * Maps, party and pictures come from `npm run mm3:extract`.
 */
import type { EngineEntry } from '../../remake/registry';
import { makeMm3Engine, type Mm3Event, type Mm3View, type WorldJson } from './engine';
import { MM3_KEYMAP } from './keys';
export { MM3_KEYMAP };

export const mm3Entry: EngineEntry = {
  id: 'mm3',
  title: 'Might & Magic III (Amiga), walking the indoor maps',
  dataDirs: ['mm3/amiga'],
  assetBase: '/assets/mm3/amiga/engine',
  engine: makeMm3Engine(null),
  bind: async assets => makeMm3Engine(await assets.json<WorldJson>('world.json') ?? null, () => Math.floor(Date.now() / 1000)),
  hints: {
    keymap: MM3_KEYMAP,
    help: 'Mouse: click the view to walk and turn, a portrait for that member, the nine buttons for their commands; questions of ours show key buttons (a typed answer needs the keyboard). Keys: W/S step, A/D sidestep, Q/E or the left and right arrows turn, Space waits a moment. Walking into a locked door lets one member try the lock: 1-8 choose, Esc leaves it. Squares run their scripts: answer with Y or N, a number key, or type and press Enter. Out of a fight: C cast, R rest, I information, M map, V notes, B bash what is ahead, X dismiss a member, F1-F8 or 1-8 a member\'s page (E changes places; I items: 1-9 pick, E wear, R off, U use, D drop, F1-F8 give). In a fight: U use an item, A attack, F quick action, B block, R run, C cast, O choose the quick action, Q quick reference, 1-3 choose the target, arrows turn. Town doors open the smithy (B buy, I sell / repair / identify; 1-9 pick, W A M shelves), the guild (at night; members buy spells), training, temple, bank, inn and tavern: the letters each screen names, F1-F8 or 1-8 who, Esc leaves. F9 shows the DOS version\'s 256-colour pictures instead of the Amiga\'s (?mm3art=vga; needs npm run mm3:extract:vga; the game is the same). Comma turns the music off and on, full stop the effects. Tab, or a click on the small place at the foot of the view, opens the control panel: E effects, M music, D delay, L load, S save, Q leave for the title, W the wizard\'s help. On a member page the letters A-W open its boxes and Q the quick reference; the information screen and the quick reference close on any key. Signing in at an inn opens the roster, where characters are made. The ending film plays when the game is won: its console takes six keys, Escape leaves it. A new game opens on the title: a key twice, then S (or the button) starts and names a game, L loads one; a lost party\'s scene and the film lead back to it; ?mm3start=town goes straight into play. Needs npm run mm3:extract.',
    describeEvent: (e: unknown) => { const ev = e as Mm3Event; return ev.type === 'message' ? ev.text : null; },
    hud: (v: unknown) => { const s = v as Mm3View; return [`map ${s.map}  x ${s.x} y ${s.y}  facing ${'NSEW'[s.facing]}`]; },
    viewFactory: async ctx => (await import('./view-factory')).createMm3View(ctx),
  },
};
