/**
 * The title picture and menu `OV3+0x314` with its name prompt `+0x1442`, as the list of requests they make, in order.
 * Equal to the program on made-up numbers, keys and answers (`rules_oracle/rules27.py`, `__tests__/title.test.ts`).
 *
 * The check out of the manual that the program makes before the menu (`+0x40`) is NOT ported and never will be: the
 * request `check` stands where it is called and its result is ignored here.
 *
 * Every number is read by its place in the overlay (`k`); names and texts are named by their places too.
 */

export type WindowArgs = [x: number, y: number, w: number, h: number, style: number, a: number, b: number, c: number];
export type TitleRequest =
  | ['disk', number, number] | ['settle'] | ['screen', number] | ['flip'] | ['copy'] | ['load', number]
  /** the menu's text is made: its format (a place in the overlay), with the draw list at `A4-0x3ADC` */
  | ['format', number]
  | ['palette'] | ['fade', number, number] | ['song'] | ['noAreas']
  /** the answer: the program's key code (0 and 1 are also the two buttons) */
  | ['key']
  /** open a window and print: the text is the data segment's notice, a place in the overlay, or the made menu */
  | ['window', ...WindowArgs, 'notice' | number] | ['print', 'menu'] | ['close', number]
  | ['check']
  /** the answer: how many games are saved */
  | ['saves', number]
  /** the answer: 1 when a name was entered, 0 when it was given up */
  | ['askName', number, number]
  /** the answer: the chosen game, 0xFFFF for none */
  | ['pick']
  | ['hold', 'on' | 'off'] | ['mouse'] | ['free']
  | ['create'] | ['date', number, number] | ['loadGame', number]
  | ['quit'];

export type TitleEnd = 'new' | 'load' | 'quit';

/** `saved` in the answers of `saves`: the count; `pick`: the number. `k` reads a constant of the overlay */
export function* titleScreen(k: (at: number) => number): Generator<TitleRequest, TitleEnd, number> {
  const win = (at: number[], text: 'notice' | number): TitleRequest =>
    ['window', k(at[0]!), k(at[1]!), k(at[2]!), k(at[3]!), k(at[4]!), k(at[5]!), k(at[6]!), k(at[7]!), text];
  yield ['disk', k(0x320), k(0x31c)];
  yield ['settle'];
  yield ['screen', 0x640];
  yield ['flip'];
  yield ['copy'];
  yield ['load', 0x64c];
  yield ['format', 0x656];
  yield ['palette'];
  yield ['fade', k(0x396), k(0x392)];
  yield ['song'];
  yield ['noAreas'];
  let key = yield ['key'];
  if (key === k(0x3b4)) { yield ['quit']; return 'quit'; }
  yield win([0x3e2, 0x3de, 0x3da, 0x3d6, 0x3d2, 0x3ce, 0x3ca, 0x3c6], 'notice');
  key = yield ['key'];
  if (key === k(0x3f0)) { yield ['quit']; return 'quit'; }
  yield ['check'];
  yield ['print', 'menu'];
  // the dispatch subtracts its way through the choices
  const load = k(0x5e8), quit = load + k(0x5ee), loadKey = quit + k(0x5f4), startKey = loadKey + k(0x5fc);
  for (;;) {
    key = (yield ['key']) & 0xffff;
    if (key === 0 || key === startKey) {
      const saved = yield ['saves', 0x6a9];
      if ((saved << 24 >> 24) >= k(0x448)) {
        yield win([0x472, 0x46e, 0x46a, 0x466, 0x462, 0x45e, 0x45a, 0x456], 0x6be);
        yield* released();
        yield ['key'];
        yield ['close', k(0x496)];
        continue;
      }
      // `+0x1442`: the new game is named
      yield win([0x1466, 0x1462, 0x145e, 0x145a, 0x1456, 0x1452, 0x144e, 0x144a], 0x149c);
      const named = yield ['askName', k(0x1472), k(0x146e)];
      yield ['close', k(0x1480)];
      if (!(named & 0xffff)) continue;
      yield ['create'];
      // the program dates a new game
      yield ['date', k(0x50c), k(0x512)];
      yield ['free'];
      yield ['close', k(0x606)];
      yield ['free'];
      yield ['noAreas'];
      return 'new';
    }
    if (key === load || key === loadKey) {
      const saved = (yield ['saves', 0x741]) & 0xff;
      if (!saved) {
        yield win([0x5a2, 0x59e, 0x59a, 0x596, 0x592, 0x58e, 0x58a, 0x586], 0x756);
        yield ['hold', 'on'];
        yield ['noAreas'];
        yield ['key'];
        yield ['hold', 'off'];
        yield ['close', k(0x5ba)];
        yield* released();
        continue;
      }
      let game = 0;
      if (saved !== k(0x540)) {
        const got = (yield ['pick']) & 0xffff;
        if (got === 0xffff) continue;
        game = got & 0xff;
      }
      yield ['close', k(0x564)];
      yield ['loadGame', game];
      yield ['free'];
      yield ['noAreas'];
      return 'load';
    }
    if (key === quit) { yield ['quit']; return 'quit'; }
  }
}

/** the program waits for the mouse button to be let go */
function* released(): Generator<TitleRequest, void, number> {
  while (yield ['mouse']);
}
