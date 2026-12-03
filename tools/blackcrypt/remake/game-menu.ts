/**
 * The game menu and the menus after it (game-rules 28): the game task's menu loop and BlackCrypt's main menu, ported as one generator over BlackCrypt's menu screen
 * (`menu-screen.ts`, harness). What runs where in the original:
 *
 *   game task, S_1   +0xD40C  the game function. The main loop +0xD6D8 returns when A4+0x1E88 != 0 (Esc raw 0x45 or the options panel's region 0x5B write 1, the
 *                             death routine 2, FORCEHAMMER 3). For 1 it sends message 7 with **menu 2** (the game menu) and acts on the answer (jump table +0xD646):
 *                               1 load: +0x19D28(1), straight to menu 4; loaded -> page (word 1, text S_1 +0xD4D2's PEA), A4+0x1E88 = 0, A4+0x1E72 = 1 (the options
 *                                 panel), Delay(100), display set-up, main loop; not loaded -> menu 2 again
 *                               2 / 3 save and play / save and quit: menu 3; a slot (the FORCEHAMMER test, `menuSaves`) writes config word +0x60, checks GAMESAVE:, packs the
 *                                 map +0x18D00(0) and writes +0x1957A(0); saved: 2 -> page (+0xD5AA's PEA), Delay(300), play on; 3 -> message 0 (BlackCrypt quits to
 *                                 AmigaDOS); not saved (cancel, or a failure after its own disk page) -> menu 2 again
 *                               4 create new party -> message 1 (BlackCrypt runs the character creation overlay bcdfp)
 *                               5 resume: A4+0x1EB0 set (a load failed since this game function started) -> page (word 0, with the click prompt; +0xD606's PEA)
 *                                 and menu 2 again; else A4+0x1E88 = 0, A4+0x1E72 = 1, display set-up, main loop (no page, no delay)
 *                               6 exit to AmigaDOS -> message 0
 *                             For 2 (the whole party dead): message 7 with **menu 6** (four centred lines, the count 10: any left press goes on), then message 8.
 *                    +0x19D28 the load loop: arg 0 loads the slot already chosen, arg 1 asks first; a failure 1 / 2 shows its page (word 0; +0x19D5C / +0x19D72 PEAs) and
 *                             sets A4+0x1EB0, 3 returns 1 at once; then menu 4: a slot loads (+0x19E00), cancel returns 3.
 *   main task, BlackCrypt     message 0: LAB_001B (reply, wait for the game task, Delay(25), UnLoadSeg) and exit. Message 1: LAB_001B and LAB_003E(bcdfp, 4).
 *                             Message 8: LAB_001B and the **main menu** LAB_001C (menu 1): 1 load game -> menu 4, a slot starts the game task (LAB_003E(bcdft, 5));
 *                             its game function loads with +0x19D28(0): loaded -> page (+0xD43E's PEA), Delay(200), play; a cancel in its menu 4 -> message 8
 *                             (main menu again), its error return 1 -> message 0; 2 create new party; 3 configuration menu (LAB_007C, its own screen, not ported);
 *                             4 exit to AmigaDOS.
 * Grades: the menus and pages on the screen are harness (`menu-screen.ts`, `oracle_menu.c`, the `chain` vectors); the order and the branches here are code (the routines
 * above, read in the user's S_1 and BlackCrypt). The page texts and Delay lengths come from the user's S_1 (`rules-tables.json` `gameMenu`), never from this file.
 * The remake's own: a save is the shell's slot "game <letter>" (the menu's letter); a load is that slot (a missing slot is the game's failure 1, "could not load"); the
 * load itself replaces the session's state, so the page after it is shown by the next view (`loadIntro`). Not modelled: the disk checks and requesters, save failures
 * (a shell slot cannot fail), the configuration menu, character creation (the shell's New game stands in), quitting to AmigaDOS (the view goes black).
 */
import { menuSaves, slotLetter } from './ending-view';
import type { MenuMsg, MenuYield } from './menu-screen';

/** the page texts and delays of the game function, as S_1 offsets and DOS ticks (1/50 s) read from the user's S_1 (rules-tables.json `gameMenu`) */
export interface GameMenuTables {
  /** the game function's start after a main-menu load: page and Delay */ begin: { page: number; delay: number };
  /** menu 2 item 1, loaded */ load: { page: number; delay: number };
  /** menu 2 item 2, saved */ resume: { page: number; delay: number };
  /** menu 2 item 5 refused (A4+0x1EB0) */ refuse: number;
  /** +0x19D28's failure pages 1..3 */ loadError: number[];
}
/** what the screen routines give the flow: BlackCrypt's LAB_005F (menu) and LAB_008A (page), as MenuMachine has them */
/* eslint-disable @typescript-eslint/no-explicit-any -- the flow's generator sends a batch (MenuMsg[]) or a load / save answer (number); the screen routines only ever get batches */
export interface MenuScreen {
  menu(n: number, cfg: number): Generator<MenuYield, number, any>;
  page(lines: Uint8Array[], word: number, inMessage?: boolean): Generator<MenuYield, void, any>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
/** the flow's requests beyond the screen: Delay(n) (DOS ticks, 50 per second), a load / save of slot `letter` (answered with the game's result: 0 = done, 1 = could not),
 *  a note (a branch the remake does not run, for the status line) */
export type FlowYield = MenuYield | { delay: number } | { load: string; page: number; delay: number } | { save: string } | { note: string };
/** how the flow ends: `play` = the main loop runs again (A4+0x1E88 = 0, A4+0x1E72 = 1); `loaded` = a slot was loaded (the page and delay come after, on the loaded game);
 *  `quit` = message 0 (BlackCrypt exits to AmigaDOS); `newParty` = message 1 (character creation) */
export type FlowEnd = { kind: 'play' } | { kind: 'loaded'; letter: string } | { kind: 'quit' } | { kind: 'newParty' };
export type FlowGen<T> = Generator<FlowYield, T, MenuMsg[] | number | undefined>;
/** A4+0x1EB0: set by a failed load, cleared only when the game function starts (+0xD430) */
export interface FlowState { eb0: number }

/** `lines(off)`: the page's NUL-ended lines from an S_1 offset (until an empty one) */
export type PageLines = (off: number) => Uint8Array[];

/** +0x19D28(arg): 0 = loaded, 1 = a failure 3 (the game function then sends message 0), 3 = cancelled in menu 4. `first` = the slot already chosen (arg 0) */
export function* loadLoop(scr: MenuScreen, cfg: number, T: GameMenuTables, lines: PageLines, st: FlowState, first: string | null, after: { page: number; delay: number }): FlowGen<number> {
  let d4 = 0;
  let d3 = first !== null ? ((yield { load: first, ...after }) as number) : 4;
  for (;;) {
    if (d3 === 3) d4 = 1;
    if (d3 === 0 || d4 !== 0) return d4;
    if (d3 >= 1 && d3 <= 3) { yield* scr.page(lines(T.loadError[d3 - 1]), 0, true); st.eb0 = 1; }
    const a = yield* scr.menu(4, cfg);
    if (menuSaves(a, cfg)) d3 = (yield { load: slotLetter(a), ...after }) as number;
    else d4 = 3;
  }
}

/** the game function's loop from the main loop's return with A4+0x1E88 = `exit` (1 the game menu, 2 the party dead) */
export function* gameFunction(scr: MenuScreen, cfg: number, T: GameMenuTables, lines: PageLines, st: FlowState, exit: 1 | 2): FlowGen<FlowEnd> {
  if (exit === 2) { yield* scr.menu(6, cfg); return yield* mainTask(scr, cfg, T, lines, st); }   // message 7 menu 6, then message 8
  for (;;) {
    const d3 = yield* scr.menu(2, cfg);
    if (d3 === 1) {
      const r = yield* loadLoop(scr, cfg, T, lines, st, null, T.load);
      if (r === 0) return { kind: 'loaded', letter: '' };
    } else if (d3 === 2 || d3 === 3) {
      const a = yield* scr.menu(3, cfg);
      if (menuSaves(a, cfg)) {
        const r = (yield { save: slotLetter(a) }) as number;
        if (r === 0) {
          if (d3 === 3) return { kind: 'quit' };
          yield* scr.page(lines(T.resume.page), 1, true);
          yield { delay: T.resume.delay };
          return { kind: 'play' };
        }
      }
    } else if (d3 === 4) return { kind: 'newParty' };
    else if (d3 === 5) {
      if (!st.eb0) return { kind: 'play' };
      yield* scr.page(lines(T.refuse), 0, true);
    } else if (d3 === 6) return { kind: 'quit' };
  }
}

/** message 8: BlackCrypt's LAB_001B (Delay(25)) and its main menu LAB_001C; a load starts a new game function (A4+0x1EB0 cleared, +0xD430) that loads the chosen slot */
export function* mainTask(scr: MenuScreen, cfg: number, T: GameMenuTables, lines: PageLines, st: FlowState): FlowGen<FlowEnd> {
  for (;;) {
    yield { delay: 25 };
    for (;;) {
      const d2 = yield* scr.menu(1, cfg);
      if (d2 === 1) {
        const a = yield* scr.menu(4, cfg);
        if (!menuSaves(a, cfg)) continue;
        st.eb0 = 0;
        const r = yield* loadLoop(scr, cfg, T, lines, st, slotLetter(a), T.begin);
        if (r === 0) return { kind: 'loaded', letter: slotLetter(a) };
        if (r === 1) return { kind: 'quit' };
        break;                                   // 3: message 8 again
      }
      if (d2 === 2) return { kind: 'newParty' };
      if (d2 === 3) { yield { note: 'the configuration menu (BlackCrypt LAB_007C) is not ported: back to the main menu' }; continue; }
      if (d2 === 4) return { kind: 'quit' };
    }
  }
}

/** the page and Delay after a load, on the loaded game (+0xD43A..+0xD46A / +0xD4C0..+0xD4F6): `work` = the menu screen's working palette (LAB_0109) carried over */
export interface LoadIntro { page: number; delay: number; work: Uint16Array; eb0: number }
/** the intro waiting for the view of a freshly loaded state (the load replaced the session's state, and with it the view) */
const intros = new WeakMap<object, LoadIntro>();
export function setLoadIntro(state: object, intro: LoadIntro) { intros.set(state, intro); }
export function takeLoadIntro(state: unknown): LoadIntro | null { if (!state || typeof state !== 'object') return null; const i = intros.get(state) ?? null; if (i) intros.delete(state); return i; }

/** the intro itself: the page (word 1, no prompt: its own lines ask for the click), then Delay(n) on the black screen */
export function* introFlow(scr: MenuScreen, lines: Uint8Array[], delay: number): FlowGen<void> {
  yield* scr.page(lines, 1, true);
  yield { delay };
}

/**
 * Real-time driver (as `MenuClock`): one 'tof' per vertical blank, presses queued like the window's IDCMP port, Delay in DOS ticks of 20 ms, the load / save requests
 * through `hooks` (a load is asynchronous: the flow waits, the screen stays as it is).
 */
export interface FlowHooks { load(letter: string, page: number, delay: number): Promise<number>; save(letter: string): number; note?(text: string): void }
export class FlowClock<T> {
  done = false; result: T | undefined;
  private acc = 0; private waiting = false; private tof = false; private delayMs = 0; private pending = false; private inp: MenuMsg[] | number | undefined;
  private readonly gen: FlowGen<T>; private readonly queue: MenuMsg[]; private readonly blankMs: number; private readonly hooks: FlowHooks;
  constructor(gen: FlowGen<T>, queue: MenuMsg[], blankMs: number, hooks: FlowHooks) { this.gen = gen; this.queue = queue; this.blankMs = blankMs; this.hooks = hooks; this.pump(); }
  private pump() {
    for (;;) {
      if (this.pending) return;
      if (this.tof) { if (this.acc < this.blankMs) return; this.acc -= this.blankMs; this.tof = false; }
      if (this.delayMs > 0) { if (this.acc < this.delayMs) return; this.acc -= this.delayMs; this.delayMs = 0; }
      if (this.waiting) { if (!this.queue.length) { this.acc = 0; return; } this.inp = this.queue.splice(0); this.waiting = false; }
      const r = this.gen.next(this.inp); this.inp = undefined;
      if (r.done) { this.done = true; this.result = r.value; return; }
      const y = r.value;
      if (y === 'wait') this.waiting = true;
      else if (y === 'tof') this.tof = true;
      else if ('load' in y) { this.pending = true; void this.hooks.load(y.load, y.page, y.delay).then(v => v, () => 1).then(v => { this.pending = false; this.inp = v; this.pump(); }); return; }
      else if ('delay' in y) this.delayMs = y.delay * 20;
      else if ('save' in y) this.inp = this.hooks.save(y.save);
      else this.hooks.note?.(y.note);
    }
  }
  press(msg: MenuMsg) { this.queue.push(msg); this.pump(); }
  advance(dtMs: number) { if (this.done) return; if (!this.pending) this.acc += Math.min(dtMs, 500); this.pump(); }
}
