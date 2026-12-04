/**
 * The MM2 front end in the engine ('front' mode): the title with its menu, the menu's text pages, the roster viewer, character creation, the start-up's roster
 * screen and the inn's hand-over to it. Every screen is a harness-verified routine of `rules9.ts` (game-rules 19) run on the live memory with the keys given so
 * far; when they run out the engine waits for the next key and the following key replays the routine from the snapshot taken when the screen opened (the
 * routines are deterministic in memory + keys), exactly like the event and service modes. The view replays the same routine onto a `TextScreen` with the
 * executable's strings for the picture (`frontPicture`), so the engine itself never draws.
 *
 * Not run: the copy-protection screen the start-up shows between the menu's 'go' item and the roster screen (OVL+0x1288, game-rules 19.6; the remake skips it),
 * the title tune and the clip animation (the view plays them on a private copy of the memory: they draw and roll the RNG, nothing else).
 */
import { FlatMem } from './image';
import { g } from '../rules-mem';
import {
  type Fe, type FeText, type FeTty, type MenuItem, FeQuit, noText, nullTty,
  rosterScreen, innRoster, createScreen, viewRoster, textPage, menuLoop, selectPage, clearArea, copyPage, MENU_PICK,
} from '../rules9';

export type FeScreen = 'title' | 'about' | 'backups' | 'ram' | 'roster' | 'create' | 'view' | 'inn';
export interface FeWait {
  screen: FeScreen;
  /** the memory when the screen opened (replayed with `keys` on every key) */
  snap: FlatMem;
  keys: number[];
  /** host calls already reported (the replay repeats them) */
  shown: number;
}
export type FeResult = { kind: 'need' | 'done' | 'quit'; calls: [string, number[]][] };

class NeedFeKey extends Error { constructor() { super('front end: needs a key'); } }
const A = g;
const PSIZE = -31066, PARTY = -31082;

/** the screens a menu item opens (OVL+0x2DDA's handlers) */
export const MENU_SCREEN: Record<Exclude<MenuItem, 'town'>, FeScreen> = { about: 'about', backups: 'backups', ram: 'ram', roster: 'view', create: 'create' };

/** run `w`'s routine on `m` (already set to the snapshot) with its keys; `t` / `s` draw it (the view) or not (the engine) */
export function playFront(w: FeWait, m: FlatMem, t: FeTty = nullTty(), s: FeText = noText, onCall?: (name: string, args: number[]) => void): FeResult {
  const keys = [...w.keys], calls: [string, number[]][] = [];
  const F: Fe = {
    m, t, s,
    io: { key: () => { if (!keys.length) throw new NeedFeKey(); return keys.shift()!; }, call: (name, args) => { calls.push([name, args]); onCall?.(name, args); return 0; } },
  };
  try {
    switch (w.screen) {
      case 'title': return { kind: 'need', calls };
      case 'about': case 'backups': case 'ram': textPage(F, w.screen, () => { F.io.key(); }); break;   // the page waits for a click or a key (OVL+0x28CC, code)
      case 'view': viewRoster(F); break;
      case 'create': createScreen(F); break;
      case 'inn': innRoster(F); break;
      case 'roster': {
        // OVL+0xE9E..0xF02: the town of the last inn, page 1 cleared and shown, the outdoor byte cleared, the roster screen until Z leaves it with a party,
        // the two pen bytes A4-31308 / -31312, the party counted
        m.w8(A(-31218), m.r8(A(-31148)));
        selectPage(F, 1); clearArea(F, 4); copyPage(F, 1, 0);
        m.w8(A(-31202), 0);
        while (rosterScreen(F) === 0) { /* again */ }
        m.w8(A(-31308), 0x16); m.w8(A(-31312), 0x12);
        let n = 0; while (n < 8 && m.r16(A(PARTY) + 2 * n) !== 0xffff) n++;
        m.w16(A(PSIZE), n);
        break;
      }
    }
  } catch (e) {
    if (e instanceof NeedFeKey) return { kind: 'need', calls };
    if (e instanceof FeQuit) return { kind: 'quit', calls };
    throw e;
  }
  return { kind: 'done', calls };
}

/** a menu pick on the title (OVL+0x2DDA with the pick scripted): 'town' leaves the loop (A4-31304 /= 28); any other item names the screen it opens */
export function menuPick(m: FlatMem, item: MenuItem): FeScreen | 'town' {
  let picked = false, open: FeScreen | null = null;
  class Pause extends Error {}
  try {
    menuLoop({ m, t: nullTty(), s: noText, io: { key: () => 0, call: () => 0 } }, {
      pick: () => { if (picked) throw new Pause(); picked = true; return MENU_PICK[item]; },
      anim: () => {}, strip: () => {}, unstrip: () => {},
      run: it => { open = MENU_SCREEN[it]; },
    });
  } catch (e) { if (!(e instanceof Pause)) throw e; }
  return open ?? 'town';
}
