/**
 * EOB2's registration for the generic shell. In tools/remake/engines.ts:
 * `import { eotb2Entry } from '../eotb2/remake/shell-entry';` and add `eotb2Entry` to the list.
 * Level data come from `npm run eotb2:extract`.
 */
import type { EngineEntry } from '../../remake/registry';
import { makeEotb2Engine, type Eotb2Cmd, type Eotb2Event, type Eotb2Gfx, type Eotb2View, type LevelFile } from './engine';

const k = (cmd: Eotb2Cmd) => ({ cmd, repeat: cmd.kind !== 'click' });
export const EOTB2_KEYMAP: Record<string, { cmd: Eotb2Cmd; repeat: boolean }> = {
  KeyW: k({ kind: 'move', dir: 'forward' }), ArrowUp: k({ kind: 'move', dir: 'forward' }),
  KeyS: k({ kind: 'move', dir: 'back' }), ArrowDown: k({ kind: 'move', dir: 'back' }),
  KeyA: k({ kind: 'move', dir: 'left' }), KeyD: k({ kind: 'move', dir: 'right' }),
  KeyQ: k({ kind: 'turn', dir: 'left' }), ArrowLeft: k({ kind: 'turn', dir: 'left' }),
  KeyE: k({ kind: 'turn', dir: 'right' }), ArrowRight: k({ kind: 'turn', dir: 'right' }),
  Space: k({ kind: 'click' }), Enter: k({ kind: 'click' }), KeyR: k({ kind: 'rest' }), KeyC: k({ kind: 'camp' }),
};

export const describeEvent = (e: Eotb2Event): string | null =>
  e.type === 'sound' ? null : e.type === 'blocked' ? 'You can\'t go that way.' : e.type === 'unported' ? `(not yet in the remake: ${e.text})` : e.type === 'error' ? `error: ${e.text}` : e.text;

interface LevelsJson { levels: { inf: string; subs: { maz: string; set: string }[] }[] }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export const parseLevels = (j: LevelsJson): LevelFile[] => j.levels.map(l => ({ inf: unb64(l.inf), subs: l.subs.map(s => ({ maze: unb64(s.maz), set: s.set })) }));

export interface GfxJson { pages: Record<string, string>; dats: Record<string, string> }
const each = (r: Record<string, string>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, unb64(v)]));
export const parseGfx = (j: GfxJson): Eotb2Gfx => ({ pages: each(j.pages), dats: each(j.dats) });

export const eotb2Entry: EngineEntry = {
  id: 'eotb2',
  title: 'Eye of the Beholder II (DOS), walking and level scripts',
  dataDirs: ['eotb2/dosvga'],
  assetBase: '/assets/eotb2/dosvga/engine',
  engine: makeEotb2Engine(null),
  bind: async assets => {
    const j = await assets.json<LevelsJson>('levels.json');
    const g = await assets.json<GfxJson>('gfx.json');
    return makeEotb2Engine(j ? parseLevels(j) : null, g ? parseGfx(g) : null);
  },
  hints: {
    keymap: EOTB2_KEYMAP,
    help: 'W/S step, A/D sidestep, Q/E turn; Space uses the wall ahead, a click on the view must be on the button or switch itself; the arrows on the screen work by click. A click on the floor in front of you picks an item up or puts the held one down; a niche takes a click on its picture. A portrait opens that member\'s carried things (the arrows go to the next member, the portrait there closes it); a hand in the party panel takes or gives; two names clicked change places. A new game asks for a new party, the one of EOBDATA0.SAV, or a party of the first game: from a slot of its remake here, or from its EOBDATA.SAV copied into this game\'s data directory; mark four and take them. Making a party: choose a box, race, class, alignment, a face; on the sheet the four buttons roll again, change the numbers, change the face or keep (arrows and Space work too); type a name and Space; PLAY (or P) when four stand. Stairs and switches work where the level script needs nothing else. In a conversation the left and right keys move between the answers and Space takes one, or click it. Monsters walk and strike; F and G make the two front members strike with their main hand, and a right click on a hand in the party panel uses it. A click on the upper half of the view throws the held thing; a hand with a thrown weapon throws, one with a bow or sling shoots. C, or a click at the lower right, makes camp: rest, memorise, pray, scribe, preferences, save and load; click a line or use up, down and Space; in the spell list left and right change the level, the right button or Backspace takes a spell back, Esc goes back. R starts the camp rest at once; any key breaks a rest off. A right click on a mage\'s spell book or a priest\'s holy symbol in a hand opens the spell book under the view: click a level, then a spell to cast it, the arrows for more, the bottom line to close; a spell for one member then takes a click on that member\'s box (Esc calls it off and the spell is gone). A right click on a hand also reads a scroll, waves a wand or drinks a potion. To eat, take food up with the pointer, open a member\'s page and click the plate button. Sounds need npm run eotb2:sound; the camp\'s preferences switch them off. A few spells and story scenes are not in yet; the log says so.',
    describeEvent,
    hud: (v: Eotb2View) => [`level ${v.level} (${v.wallSet})  x ${v.x} y ${v.y}  facing ${'NESW'[v.facing]}`,
      ...(v.doorAhead ? [`door ahead: ${v.doorAhead}`] : [])],
    viewFactory: async ctx => (await import('./view-factory')).createEotb2View(ctx),
  },
};
