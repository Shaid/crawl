/**
 * The W6 remake's NPC meeting (state 0x12, game-rules section 22): the game's LAB_1811 -> LAB_1A1F (npc.ts, harness-checked) driven by the
 * player's keys, clicks and member picks.
 *
 * As the combat order menu (menu.ts), the meeting runs on a copy-on-write layer over the engine's memory and on its own copy of the generator,
 * from the state it began in (`NpcInfo.rng0`) with the inputs given so far; nothing reaches the engine state until LAB_19EB returns, then its
 * writes and the generator are committed and the top-level state it left (10 = the fight, else back to exploring) runs. A save holds only
 * `NpcInfo`; a restore replays it. The engine runs it on a screen without fonts; the shell replays the same inputs on its live screen.
 *
 * Engine choices (not the game's), round 1: mouse mode (A4-18598 = 1); the member pick LAB_17D9 (not ported) is an engine command
 * (`npcPick`); the script processor LAB_1848 (not ported) answers 0 (no script ends the meeting, no script effect runs); the actions that are
 * not ported (talk, trade, spell, use, steal) and the closing event LAB_18A5 do nothing but are reported as events. Grade: stub.
 */
import { W6Rng } from '../rules';
import { W6Fonts, W6Screen, setupWindows, exploreScreen, type W6PlayWindows, type W6Win } from '../screen';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import { npcSetup, npcOpen, npcClose, npcFree, npcMeeting, gameMenu, askPick, ND, type NpcInput, type NpcWait, type MeetingEnd, type NpcUi } from '../npc';
import { MenuBytes } from './menu';
import { A4 } from './image';

export interface NpcInfo { rng0: [number, number, number]; inputs: NpcInput[]; mouse: number }
export interface NpcTarget { screen: W6Screen; windows: W6PlayWindows }
export interface NpcRun { mem: MenuBytes; rng: W6Rng; wait: NpcWait | null; done: boolean; end?: MeetingEnd; fx: Effect[]; target: NpcTarget; name: W6Win }
export interface NpcDeps {
  msg: (id: number) => string | undefined;
  /** ReadSection: record `idx` of scenario section `sec` from the user's scenario.dbs */
  read: (sec: number, idx: number) => Uint8Array;
  /** the 12 scene entries' addresses (the engine's own block) */
  scene: (k: number) => number;
}

/** a screen without fonts with the exploration windows the meeting draws over */
export function headlessNpcTarget(msg: (id: number) => string | undefined): NpcTarget {
  const screen = new W6Screen(new W6Fonts());
  const windows = setupWindows(screen);
  exploreScreen(screen, windows, msg);
  return { screen, windows };
}

/** routines the round leaves to the game's later passes: reported, not run */
export const UNPORTED: Readonly<Record<string, string>> = {
  'jt-32166': 'talk', LAB_19C9: 'trade', LAB_1975: 'spell', LAB_1972: 'use', LAB_19D5: 'steal', LAB_19A0: 'refuses', LAB_17B4: 'greeting',
  LAB_18A5: 'event', LAB_1848: 'script', LAB_1776: 'scene end',
};

/** run the meeting over `base` from `info` to its next wait (or its end) */
export function runNpc(base: W6Bytes, info: NpcInfo, deps: NpcDeps, target?: NpcTarget): NpcRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const c = { m, a4: A4, random: (n: number) => rng.random(n) };
  const fx: Effect[] = [];
  let k = 0;
  npcSetup(c, {
    read: deps.read,
    alloc: () => deps.scene(k++),
    message: (id, addr) => { const s = deps.msg(id) ?? ''; for (let j = 0; j <= s.length; j++) m.w8(addr + j, j < s.length ? s.charCodeAt(j) & 0xff : 0); },
  }, fx);
  m.w16(A4 + ND.mouse, info.mouse);
  const u: NpcUi = { s: t.screen, ws: t.windows, msg: deps.msg };
  const name = npcOpen(u, m, A4);
  const gen = npcMeeting(c, { menu: gameMenu(c, u), pick: askPick, script: () => 0, ui: u }, fx);
  const run: NpcRun = { mem: m, rng, wait: null, done: false, fx, target: t, name };
  let r = gen.next(), i = 0;
  for (;;) {
    if (r.done) {
      npcClose(u, name);
      npcFree(c);
      run.done = true; run.end = r.value;
      return run;
    }
    if (i >= info.inputs.length) { run.wait = r.value; return run; }
    const inp = info.inputs[i++]!;
    if (r.value.kind === 'pick' && !('pick' in inp)) throw new Error('a member pick is waiting');
    if (r.value.kind === 'menu' && 'pick' in inp) throw new Error('the menu is waiting, not a member pick');
    r = gen.next(inp);
  }
}
