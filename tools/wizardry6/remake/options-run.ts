/**
 * The W6 remake's exploration options menu (LAB_0898, game-rules section 30, pass 25): the game's menu (options-menu.ts, harness-checked) driven
 * by the player's keys and clicks.
 *
 * As SPELL / USE (camp-run.ts) the run sits on a copy-on-write layer over the engine's memory and on its own copy of the generator, from the state
 * it began in (`OptInfo.rng0`) with the inputs given so far; nothing reaches the engine state until LAB_0898 returns, then its writes and the
 * generator are committed. A save holds only `OptInfo`; a restore replays it. The engine runs it on a screen without fonts; the shell replays the
 * same inputs on its live screen (screen-view.ts).
 *
 * The two waits that are routines of their own are answered here, inside the replay: REST (LAB_0808) runs the rest screen (rest-screen.ts,
 * game-rules 39) on the layer and gives its result. A `paced` menu (the shell's) waits there instead: the shell plays the passes on its own copy
 * (`OptRun.rest`) and answers with the pass at which the player ended it; the save runs the ported LAB_0870 (savegame.ts) on the layer and hands the file to the engine
 * (`disk`), which keeps it in the state and gives it to the shell's title store: the user's files are never written.
 *
 * REVIEW leaves the menu with state 0x11, which the game's dispatcher hands to LAB_1294: the character sheet (sheet.ts, game-rules 32) runs in the same
 * replay, on the same inputs.
 */
import { W6Rng } from '../rules';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import { optionsMenu, type OptInput, type OptWait } from '../options-menu';
import { AMBIENT, restScreen, runRest, type RestStep } from '../rest-screen';
import { reviewState, type SheetWait } from '../sheet';
import { statusTablesFrom } from '../screen';
import { saveGame, type LevelCache } from '../savegame';
import { levelUpState, type LevelCtx } from '../levelup';
import type { EquipTables } from '../equip';
import type { SheetClassTables } from '../sheet-edit';
import { forceDoor, pickLock, type LockPolls } from '../thief';
import type { Ctx } from '../planner';
import { MenuBytes, inputMode } from './menu';
import { headlessNpcTarget, type NpcTarget } from './npc-run';
import { A4 } from './image';

/** the end of a paced rest: the step (pass or key test, counted from 0) at which the player ended it, -1 = never */
export type RestInput = { rest: number };
export interface OptInfo { rng0: [number, number, number]; inputs: (OptInput | RestInput)[]; mouse: number; paced?: boolean;
  /** the sheet an equip order opens in a fight (state 0x11, back to 0xd): the member's place; no options menu before it */
  sheet?: number }
/** a paced rest being waited for: the screen's steps over a copy of the layer, and what it asks to be heard and redrawn */
export interface RestLive { steps: Generator<RestStep, number, boolean | undefined>; fx: Effect[]; /** the layer the rest runs on, as far as it has been played */ mem: MenuBytes }
export interface OptRun { mem: MenuBytes; rng: W6Rng; wait: OptWait | SheetWait | null; done: boolean; fx: Effect[]; item: number; target: NpcTarget; disk?: Uint8Array; rest?: RestLive }
export interface OptDeps {
  msg: (id: number) => string | undefined;
  /** where the level blocks are (the game's level cache) */
  cache: LevelCache;
  /** what the character sheet reads: item records, the class tables, the string the armour class is opened with (absent: REVIEW is not run) */
  sheet?: { item: (id: number) => ArrayLike<number>; equip: () => EquipTables; acOpen: Uint8Array; classes: () => SheetClassTables; wport?: readonly Uint8Array[] };
}

const s16 = (v: number) => (v << 16) >> 16;
/** restParty's view of the layer (it reads words signed and writes longs) */
function ctxOver(m: MenuBytes, rng: W6Rng): Ctx {
  const b = {
    u8: (a: number) => m.u8(a), w8: (a: number, v: number) => m.w8(a, v), u16: (a: number) => m.u16(a), w16: (a: number, v: number) => m.w16(a, v),
    u32: (a: number) => m.u32(a), s16: (a: number) => s16(m.u16(a)), s8: (a: number) => (m.u8(a) << 24) >> 24,
    w32: (a: number, v: number) => { m.w16(a, v >>> 16); m.w16(a + 2, v & 0xffff); },
  };
  return { m: b, rng, a4: A4 } as unknown as Ctx;
}

/** run LAB_0898 over `base` from `info` to its next input wait (or its end) */
export function runOptions(base: W6Bytes, info: OptInfo, deps: OptDeps, target?: NpcTarget): OptRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const fx: Effect[] = [];
  m.w16(A4 - 18598, info.mouse);
  // what the game set up before (engine side): the key string A4-10874 = message 0x7d1 (LAB_0764, written at the play screen's set-up), and the
  // start-up's hardware word A4-18600 (CODE+0x4972: LAB_00F0) with bit 12 = a mouse is present (engine choice: the shell always has a pointer)
  const keys = Array.from(deps.msg(0x7d1) ?? '', (ch) => ch.charCodeAt(0) & 0xff);
  if (m.u8(A4 - 10874) === 0) { keys.forEach((b, k) => m.w8(A4 - 10874 + k, b)); m.w8(A4 - 10874 + keys.length, 0); }
  if (!(m.u8(A4 - 18600) & 0x10)) m.w8(A4 - 18600, m.u8(A4 - 18600) | 0x10);
  const g = (function* (): Generator<OptWait | SheetWait, number, OptInput> {
    if (info.sheet !== undefined) { m.w16(A4 - 18610, 0x11); m.w16(A4 - 18608, 0xd); m.w16(A4 - 15304, info.sheet); }
    const item = info.sheet !== undefined ? -1 : yield* optionsMenu({ s: t.screen, ws: t.windows, m, a4: A4, msg: deps.msg, random: (n) => rng.random(n), fx });
    if (deps.sheet && m.u16(A4 - 18610) === 0x11) {
      const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k)));
      // the sheet's waits take keys and clicks only (never the member pick's `pick` answer)
      yield* reviewState({ s: t.screen, ws: t.windows, m, a4: A4, rng, msg: deps.msg, tables, fx, ...deps.sheet }) as unknown as Generator<SheetWait, void, OptInput>;
    }
    return item;
  })();
  let k = 0, disk: Uint8Array | undefined;
  for (let r = g.next(); ;) {
    if (r.done) return { mem: m, rng, wait: null, done: true, fx, item: r.value, target: t, disk };
    const w = r.value;
    if (w.kind === 'rest') {
      const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k)));
      const own: Effect[] = [];
      const rc = { ctx: ctxOver(m, rng), s: t.screen, ws: t.windows, tables, msg: deps.msg, fx: own };
      let at: number | undefined;
      if (info.paced) {
        // keys and clicks given to the menu meanwhile are lost, as in the game's wait
        while (k < info.inputs.length && !('rest' in info.inputs[k]!)) k++;
        if (k >= info.inputs.length) return { mem: m, rng, wait: w, done: false, fx, item: -1, target: t, disk, rest: { steps: restScreen(rc), fx: own, mem: m } };
        at = (info.inputs[k++] as RestInput).rest;
      }
      const pick = runRest(rc, at);
      fx.push(...own.filter(([n]) => n !== AMBIENT));   // the ambient sounds belong to the passes, which the shell plays
      r = g.next({ pick });
      continue;
    }
    if (w.kind === 'save') {
      disk = saveGame({ m, a4: A4, s: t.screen, ws: t.windows, msg: deps.msg, cache: deps.cache });
      r = g.next({ pick: 0 });
      continue;
    }
    if (w.kind === 'lock' || w.kind === 'force') {
      // the tumbler / force game (LAB_06F9 / LAB_06DD, thief.ts, harnessed on their own): the rounds run until the key poll answers CR; engine choice:
      // the player's CR arrives on the third round (the game's rounds are real time)
      let a = 0;
      const polls: LockPolls = { keyAvailable: () => (++a >= 3 ? 1 : 0), key: () => 0x0d, timer: () => 0 };
      m.w16(A4 - 18594, 0);   // JT -32622 clears the click word
      const res = (w.kind === 'lock' ? pickLock : forceDoor)(ctxOver(m, rng), w.who!, w.idx!, polls, fx);
      r = g.next({ pick: res });
      continue;
    }
    if (k >= info.inputs.length) return { mem: m, rng, wait: w, done: false, fx, item: -1, target: t, disk };
    const inp = info.inputs[k++]! as OptInput;
    inputMode(m, inp);
    r = g.next(inp);
  }
}

/** the level-up screens in progress (state 0x16, levelup.ts): replayed like the options menu; `then` = what the engine does afterwards */
export interface LevelInfo { rng0: [number, number, number]; inputs: OptInput[]; mouse: number; then: 'fight' | 'spot';
  /** saves from before the treasure module: found items still to hand out */
  loot?: boolean }
export interface LevelRun { mem: MenuBytes; rng: W6Rng; wait: SheetWait | null; done: boolean; fx: Effect[]; /** the member on the screen */ who?: number }
export type LevelDeps = Omit<OptDeps, 'cache'> & { sheet: NonNullable<OptDeps['sheet']>; xp: (cls: number) => readonly number[] };

/** run LAB_1705 over `base` from `info` to its next input wait (or its end) */
export function runLevelUp(base: W6Bytes, info: LevelInfo, deps: LevelDeps, target?: NpcTarget): LevelRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const fx: Effect[] = [];
  m.w16(A4 - 18598, info.mouse);
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k)));
  m.w16(A4 - 10596, 0xffff);      // LAB_1294
  const c: LevelCtx = { s: t.screen, ws: t.windows, m, a4: A4, rng, msg: deps.msg, tables, fx, ...deps.sheet, xp: deps.xp }, g = levelUpState(c);
  let k = 0;
  for (let r = g.next(); ;) {
    if (r.done) return { mem: m, rng, wait: null, done: true, fx };
    if (k >= info.inputs.length) return { mem: m, rng, wait: r.value, done: false, fx, who: c.who };
    const inp = info.inputs[k++]!;
    inputMode(m, inp);
    r = g.next(inp as never);
  }
}

/** the configuration bytes the game keeps in its scenario header (A4-29902..-29897: sound, delay, level, input mode, graphics mode) */
export const CONFIG_AT = -29902, CONFIG_LEN = 6;
