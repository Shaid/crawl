/**
 * The W6 remake's combat order menu: the game's LAB_0C05 (combat-menu.ts, harness-checked) driven by the player's keys and clicks.
 *
 * The menu runs on a copy-on-write layer over the engine's memory and on its own copy of the generator, from the state the round began in
 * (`MenuInfo.rng0`) with the inputs given so far; nothing reaches the engine state until the routine ends, then its writes (the members'
 * orders, the table A4-10534, the generator) are committed and the round runs. A save holds only `MenuInfo`; a restore replays it. The engine
 * runs it on a screen without fonts (the routine's regions and cursors do not depend on the glyphs); the shell replays the same inputs on its
 * live screen to draw it (screen-view.ts).
 *
 * Engine choices (not the game's): mouse mode (A4-18598 = 1, the game's mouse setting) unless the save says otherwise; the key map at
 * A4-15180 from message 0xf3c as LAB_0984 loads it. The spell and item picks (LAB_0B92 / LAB_0BE4, combat-picks.ts, game-rules 19) run as the
 * game's: realm, spell and power, or the item, then the target, by the same keys and clicks; item records come from the user's scenario.dbs.
 * Blink frames (`{ tick }`) are never stored: the shell adds them at the end of a replay for the display only.
 */
import { W6Rng } from '../rules';
import { W6Fonts, W6Screen, setupWindows, exploreScreen, type W6PlayWindows } from '../screen';
import { combatOpen, roundOpen, allyShrink, haveAllies, type W6Bytes, type W6CombatWindows } from '../combat-screen';
import { MD, orderMenu, type MenuInput, type MenuWait } from '../combat-menu';
import { A4 } from './image';
import type { Mem } from '../combat';

export interface MenuInfo { rng0: [number, number, number]; inputs: MenuInput[]; mouse: number }

/** reads fall through to `base`, writes stay here (in write order, for the commit) */
export class MenuBytes implements W6Bytes {
  readonly over = new Map<number, number>();
  base: W6Bytes;
  constructor(base: W6Bytes) { this.base = base; }
  u8(a: number): number { const v = this.over.get(a); return v === undefined ? this.base.u8(a) : v; }
  w8(a: number, v: number): void { this.over.set(a, v & 0xff); }
  u16(a: number): number { return (this.u8(a) << 8) | this.u8(a + 1); }
  w16(a: number, v: number): void { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number): void { this.w16(a, v >>> 16); this.w16(a + 2, v); }
  u32(a: number): number { return ((this.u16(a) << 16) | this.u16(a + 2)) >>> 0; }
  s8(a: number): number { return (this.u8(a) << 24) >> 24; }
  s16(a: number): number { return (this.u16(a) << 16) >> 16; }
}

export interface MenuTarget { screen: W6Screen; windows: W6PlayWindows; combat: W6CombatWindows }
export interface MenuRun { mem: MenuBytes; rng: W6Rng; wait: MenuWait | null; done: boolean; target: MenuTarget }

type Msg = (id: number) => string | undefined;

/** a screen without fonts with the windows the menu draws in (the play windows, the exploration command window, the combat windows) */
export function headlessTarget(m: W6Bytes, msg: Msg): MenuTarget {
  const screen = new W6Screen(new W6Fonts());
  const windows = setupWindows(screen);
  exploreScreen(screen, windows, msg);
  const combat = combatOpen(screen, windows);
  roundOpen(screen, windows, combat, m, A4, msg);
  if (haveAllies(m, A4)) allyShrink(screen, windows, combat, m, A4, msg);
  return { screen, windows, combat };
}

/**
 * Run the menu over `base` from `info` to its next wait. `target` = the screen to draw on (the shell's live screen, built from the same
 * memory); else a headless one. `mem` = the layer the target was built with (its group list counts), else a new one.
 */
export interface MenuOpts {
  /** LoadRecord section 1: item record `id` (74 bytes), for the item pick */
  item?: (id: number) => Uint8Array | undefined;
  /** blink frames after the stored inputs (display only: the shell's blink, never stored) */
  ticks?: number;
}
/**
 * Engine choice: the game's input mode (A4-18598: 1 mouse, 0 keys) follows the player's last input, in every menu run (party-run.ts as well): a key player sees the
 * highlight the game draws in key mode only, a mouse player the mouse layout. The configuration screen's own setting is saved, and holds until the next input.
 */
export const inputMode = (m: { w16(a: number, v: number): void }, input: object): void => {
  if ('click' in input) m.w16(A4 + MD.mouse, 1); else if ('key' in input) m.w16(A4 + MD.mouse, 0);
};
export function runMenu(base: Mem, info: MenuInfo, msg: Msg, target?: MenuTarget, mem?: MenuBytes, opts: MenuOpts = {}): MenuRun {
  const m = mem ?? new MenuBytes(base);
  const t = target ?? headlessTarget(m, msg);
  const km = msg(0xf3c);
  if (km !== undefined) [...Array.from(km, ch => ch.charCodeAt(0) & 0xff), 0].forEach((x, k) => m.w8(A4 + MD.keymap + k, x));
  m.w16(A4 + MD.mouse, info.mouse);
  m.w16(A4 + MD.blink, 0xffff);
  const rng = new W6Rng(info.rng0);
  const gen = orderMenu({ s: t.screen, ws: t.windows, cw: t.combat, m, a4: A4, msg, random: n => rng.random(n), ...(opts.item ? { item: opts.item } : {}) });
  const run: MenuRun = { mem: m, rng, wait: null, done: false, target: t };
  let k = 0, ticks = opts.ticks ?? 0;
  let r = gen.next();
  for (;;) {
    if (r.done) { run.done = true; run.wait = null; return run; }
    const w = r.value;
    if (k >= info.inputs.length) {
      if (ticks > 0) { ticks--; r = gen.next({ tick: true }); continue; }
      run.wait = w; return run;
    }
    const inp = info.inputs[k++]!;
    inputMode(m, inp);
    r = gen.next(inp);
  }
}

/** the commit: the menu's writes into the engine's memory, its generator into the state's */
export function commitMenu(run: MenuRun, m: Mem, rng: W6Rng): void {
  for (const [a, v] of run.mem.over) m.w8(a, v);
  rng.s = [...run.rng.s] as [number, number, number];
}

/** the game's input codes (what getkey returns; the key map A4-15180 lists them: message 0xf3c) from DOM key codes (hyp: the Amiga's cursor keys and Return give these) */
export const MENU_KEYS: Readonly<Record<string, number>> = { Escape: 0x1b, ArrowLeft: 0x08, ArrowUp: 0x09, ArrowRight: 0x0a, ArrowDown: 0x0b, Enter: 0x0d, NumpadEnter: 0x0d };
