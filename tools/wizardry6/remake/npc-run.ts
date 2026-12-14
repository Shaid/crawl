/**
 * The W6 remake's NPC meeting (state 0x12, game-rules section 22): the game's LAB_1811 -> LAB_1A1F (npc.ts, harness-checked) driven by the
 * player's keys, clicks and member picks.
 *
 * As the combat order menu (menu.ts), the meeting runs on a copy-on-write layer over the engine's memory and on its own copy of the generator,
 * from the state it began in (`NpcInfo.rng0`) with the inputs given so far; nothing reaches the engine state until LAB_19EB returns, then its
 * writes and the generator are committed and the top-level state it left (10 = the fight, else back to exploring) runs. A save holds only
 * `NpcInfo`; a restore replays it. The engine runs it on a screen without fonts; the shell replays the same inputs on its live screen.
 *
 * Round 2 (game-rules section 23): the member pick LAB_17D9 is the game's (npc.ts `memberPick`: the same keys and clicks as the menu), the
 * script processor LAB_1848 and the closing triggers LAB_18A5 run (npc-script.ts) on section 6 of the user's scenario.dbs.
 *
 * Round 3 (game-rules section 24): TALK runs the talk unit LAB_1B35 and script case 6 its reply LAB_1B2D (npc-talk.ts): typed lines are
 * keys (`NpcInput.key`, the game's getkey bytes) and replay with the other inputs; the parser's tables come from the user's messages.
 *
 * Round 4 (game-rules section 25): TRADE (buy, sell, give: npc-trade.ts `trade`), STEAL (`steal`), SPELL and USE (npc-magic.ts) and the
 * refusal line LAB_19A0 run; their pickers take the same keys and clicks, the gift's amount is typed (a 'line' wait), the NPC's triggers
 * (events 1, 2, 3, 4, 10) run its scripts. Gold, items, stock, attitude and the party effects are written to the meeting's layer and
 * committed with it.
 *
 * Engine choices (not the game's): mouse mode (A4-18598 = 1); the game's timed pause LAB_1796 (after a refusal, a box, a rumour) ends at once
 * (a 'delay' wait is answered with a tick and stores no input); the
 * closing text LAB_1835 (script case 41) does not wait for a key (its messages are reported, the wait ends at once); a script calling
 * scripts deeper than `SCRIPT_DEPTH` stops (the game has no guard: its stack overflows); the talk unit's key wait LAB_179C has no blinking
 * marker; the scene end LAB_1776 is reported, not drawn. A save from round 1 holding `{ pick }` inputs replays with the round-1 pick command.
 */
import { W6Rng } from '../rules';
import { W6Fonts, W6Screen, setupWindows, exploreScreen, type W6PlayWindows, type W6Win } from '../screen';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import { npcSetup, npcOpen, npcClose, npcFree, npcMeeting, gameMenu, gamePick, askPick, ND, type NpcInput, type NpcWait, type MeetingEnd, type NpcUi } from '../npc';
import { runScriptGen, eventTriggerGen, type ScriptIO } from '../npc-script';
import { talkInit, talk, talkReply, talkUi, talkPrint, talkPrintAt, openWindow, closeWindow, type TalkIO, type TalkUi } from '../npc-talk';
import { trade, steal, refuse, type T as TradeRun } from '../npc-trade';
import { castSpell, useItem } from '../npc-magic';
import { MenuBytes } from './menu';
import { A4 } from './image';

export interface NpcInfo { rng0: [number, number, number]; inputs: NpcInput[]; mouse: number }
export interface NpcTarget { screen: W6Screen; windows: W6PlayWindows }
export interface NpcRun { mem: MenuBytes; rng: W6Rng; wait: NpcWait | null; done: boolean; end?: MeetingEnd; fx: Effect[]; target: NpcTarget; name: W6Win; talk: TalkUi }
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

/** routines left to the game's later passes: reported, not run */
export const UNPORTED: Readonly<Record<string, string>> = {
  LAB_1776: 'scene end',
};
/** an engine guard on script calls (not the game's) */
export const SCRIPT_DEPTH = 32;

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
  talkInit(c, deps.msg);
  const u: NpcUi = { s: t.screen, ws: t.windows, msg: deps.msg };
  const name = npcOpen(u, m, A4);
  const tio: TalkIO = { ui: talkUi(t.screen, t.windows, deps.msg), script: (who, idx) => runScriptGen(c, sio, fx, who, idx) };
  const sio: ScriptIO = {
    read: deps.read,
    talk: (who, op, arg) => talkReply(c, tio, fx, who, op, arg),
    ui: {
      open: () => openWindow(c, tio), close: () => closeWindow(c, tio),
      print: (id) => talkPrint(c, tio, fx, id), printAt: (addr, colour) => talkPrintAt(c, tio, fx, addr, colour),
    },
    message: (id, addr) => { if (addr === null) return; const s = deps.msg(id) ?? ''; for (let j = 0; j <= s.length; j++) m.w8(addr + j, j < s.length ? s.charCodeAt(j) & 0xff : 0); },
    found: (id) => deps.msg(id) !== undefined,
    poll: (n) => (n === 'jt-32604' ? 1 : 0),
    depth: SCRIPT_DEPTH,
  };
  const tr: TradeRun = { c, fx, io: { ui: u, read: deps.read, event: (who, ev, w, b1, b2) => eventTriggerGen(c, sio, fx, who, ev, w, b1, b2) } };
  const legacy = info.inputs.some((x) => 'pick' in x);
  const gen = npcMeeting(c, {
    menu: gameMenu(c, u), pick: legacy ? askPick : gamePick(c, u), ui: u,
    script: (who, idx) => runScriptGen(c, sio, fx, who, idx),
    event: (who, ev, w, b1, b2) => eventTriggerGen(c, sio, fx, who, ev, w, b1, b2),
    talk: (who) => talk(c, tio, fx, who),
    trade: (who) => trade(tr, who), steal: (who) => steal(tr, who), refuse: (id) => refuse(tr, id),
    spell: (win, who) => castSpell(tr, win!, who), use: (win, who) => useItem(tr, win!, who),
  }, fx);
  const run: NpcRun = { mem: m, rng, wait: null, done: false, fx, target: t, name, talk: tio.ui };
  let r = gen.next(), i = 0;
  for (;;) {
    if (r.done) {
      npcClose(u, name);
      npcFree(c);
      run.done = true; run.end = r.value;
      return run;
    }
    if (r.value.kind === 'delay') { r = gen.next({ tick: true }); continue; }
    if (i >= info.inputs.length) { run.wait = r.value; return run; }
    const inp = info.inputs[i++]!;
    if (legacy && r.value.kind === 'pick' && !('pick' in inp)) throw new Error('a member pick is waiting');
    if ((!legacy || r.value.kind === 'menu') && 'pick' in inp) throw new Error('no member pick command is waited for');
    r = gen.next(inp);
  }
}

/** the talk unit's window as text rows (character codes of its cells; empty when no talk is open) */
export function talkLines(run: NpcRun): string[] {
  const w = run.talk.win;
  if (!w) return [];
  const out: string[] = [];
  for (let r = 0; r < w.h; r++) {
    let t = '';
    for (let c = 0; c < w.w; c++) { const ch = w.cells[2 * (r * w.w + c)]!; t += ch >= 0x20 && ch < 0x7f ? String.fromCharCode(ch) : ' '; }
    out.push(t.trimEnd());
  }
  return out;
}
