/**
 * Test helper: drive the engine's roster menu and creation screens (LAB_1285 / LAB_123C) with a fixed policy read from the view's wait, keys only.
 */
import type { Engine } from '../../remake/engine';
import { MENU_KEYS } from './menu';
import type { W6Cmd, W6Event, W6State, W6View, W6World } from './engine';

type E = Engine<W6World, W6State, W6Cmd, W6Event, W6View>;
const CYCLE: Record<string, readonly string[]> = {
  attr: ['ArrowRight', 'ArrowRight', 'ArrowDown'],
  // Return turns the page: the screen ends once the points are spent
  skill: ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'Enter'],
  realm: ['Enter', 'ArrowDown', 'Enter', 'ArrowRight', 'Enter', 'ArrowDown', 'Enter', 'ArrowLeft'],
};

/** the next key at the wait: the first entry of a menu, spend the points, stop the karma at once, the first spell, keep the character */
export function creationKey(E: E, st: W6State, i: number): W6Cmd {
  const w = E.view(st).create!.wait!;
  let code = 'Enter';
  // once the bonus points are spent the attribute screen has its done region (the fifth)
  if (w.prompt === 'attr' && w.regions.length >= 5) code = 'Enter';
  else if (CYCLE[w.prompt]) code = CYCLE[w.prompt]![i % CYCLE[w.prompt]!.length]!;
  return { kind: 'menuKey', key: MENU_KEYS[code]! };
}

/** from the roster menu: its create item, the name, then the screens until the menu waits again (or `stopAfter` inputs); the inputs given */
export function createCharacter(E: E, st: W6State, name: string, stopAfter = Infinity): number {
  const run = (c: W6Cmd) => E.step(st, [c]);
  const first = E.view(st).create!.wait!.regions[0]!;
  run({ kind: 'menuClick', x: 8 * first[0] + 1, y: 8 * first[1] + 1 });
  for (const ch of name + '\r') run({ kind: 'menuKey', key: ch.charCodeAt(0) });
  let n = 0;
  for (; n < stopAfter && E.view(st).create!.wait!.prompt !== 'menu'; n++) {
    run(creationKey(E, st, n));
    if (n > 3000) throw new Error('creation did not end at ' + E.view(st).create!.wait!.prompt);
  }
  return n;
}

/** from a new game's party menu to the roster menu (its training item) and, with leaveRosterMenu, back (that menu's last item). With an empty
 *  party the items are add (only when the roster has a free character), resume, training, ... */
export function toRosterMenu(E: E, st: W6State): void {
  const view = E.view(st).create!, r = view.wait!.regions[view.roster.some(x => !x.inParty) ? 2 : 1]!;
  E.step(st, [{ kind: 'menuClick', x: 8 * r[0] + 1, y: 8 * r[1] + 1 }]);
  if (E.view(st).create!.screen !== 'training') throw new Error('the roster menu did not open');
}
export function leaveRosterMenu(E: E, st: W6State): void {
  const r = E.view(st).create!.wait!.regions.at(-1)!;
  E.step(st, [{ kind: 'menuClick', x: 8 * r[0] + 1, y: 8 * r[1] + 1 }]);
}
