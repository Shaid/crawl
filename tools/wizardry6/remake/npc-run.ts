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
 * Round 5 (game-rules section 26): the greeting box LAB_17B4 (at the start when record +106 is set, and for scripts cases 1 / 35) runs
 * (npc-scene.ts `greetingBox`; its key wait is a 'more' wait, an input like the talk unit's); LAB_194A's sound choice writes A4-8814 / -15098
 * (`npcSound`). The picture and its scene (LAB_194A, LAB_1764 / LAB_1709 / LAB_1774, the slides LAB_1776) and the pauses' timing are the
 * shell's: `runNpc` reports them in order through the optional `NpcSceneHooks` and the shell plays them on its own layer and generator
 * (remake/npc-view.ts); the engine state never holds scene bytes.
 *
 * Engine choices (not the game's): mouse mode (A4-18598 = 1); the game's timed pause LAB_1796 stores no input (a 'delay' wait is answered
 * with a tick; the scene's steps run in full, the shell plays its length); the
 * closing text LAB_1835 (script case 41) is drawn and waits as the game's (`closingScreen`; its mark is lit, not blinking); a script calling
 * scripts deeper than `SCRIPT_DEPTH` stops (the game has no guard: its stack overflows); the talk unit's key wait LAB_179C has no blinking
 * marker. Pass 23 (game-rules 28.4): the scene's routines run here on the meeting's generator (`liveScene`); the pauses run their whole
 * n x 10 steps and an answered wait no idle step (a player who answers at once: the game's generator at a wait depends on the player's time). A save from round 1 holding `{ pick }` inputs replays with the round-1 pick command.
 */
import { W6Rng } from '../rules';
import { W6Fonts, W6Screen, setupWindows, exploreScreen, type W6PlayWindows, type W6Win } from '../screen';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import { npcSetup, npcOpen, npcClose, npcFree, npcMeeting, gameMenu, gamePick, askPick, ND, type NpcInput, type NpcWait, type MeetingEnd, type NpcUi } from '../npc';
import { runScriptGen, eventTriggerGen, type ScriptIO } from '../npc-script';
import { talkInit, talk, talkReply, TURNED_AWAY, talkUi, talkPrint, talkPrintAt, openWindow, closeWindow, closingScreen, type TalkIO, type TalkUi } from '../npc-talk';
import { trade, steal, refuse, type T as TradeRun } from '../npc-trade';
import { castSpell, useItem } from '../npc-magic';
import { bareHand } from '../camp-magic';
import { greetingBox, npcSound, frame, frameStep, initAnim, loadPicture, pauseSteps, slideSteps, SD } from '../npc-scene';
import type { NpcSceneHooks } from '../npc';
import { D, W6PicBank, type W6SceneCtx, type W6SceneIO } from '../combat-screen';
import { PLANE } from '../screen';
import { MenuBytes, inputMode } from './menu';
import { A4 } from './image';

export interface NpcInfo { rng0: [number, number, number]; inputs: NpcInput[]; mouse: number }
export interface NpcTarget { screen: W6Screen; windows: W6PlayWindows }
export interface NpcRun { mem: MenuBytes; rng: W6Rng; wait: NpcWait | null; done: boolean; end?: MeetingEnd; fx: Effect[]; target: NpcTarget; name: W6Win; talk: TalkUi; /** Esc at a question the game asks until it is answered: the party turns back */ turnedAway?: boolean }
export interface NpcDeps {
  msg: (id: number) => string | undefined;
  /** ReadSection: record `idx` of scenario section `sec` from the user's scenario.dbs */
  read: (sec: number, idx: number) => Uint8Array;
  /** the 12 scene entries' addresses (the engine's own block) */
  scene: (k: number) => number;
  /** LoadRecord(8, pic): the section-8 record of a picture (the scene's slots) */
  section8?: (p: number) => Uint8Array | undefined;
}

/**
 * The meeting's scene routines run as the game runs them, on the meeting's memory and generator (game-rules 28.4, w6-npc-scene-rng): LAB_194A's
 * picture, LAB_1709 and slide-in, the slides LAB_1776, LAB_1764 / LAB_1709 / LAB_1774 of the box and the scripts, the pauses LAB_1796 at their full
 * n x 10 steps (no input is stored in a pause), and one LAB_1769 for each click an input wait does not take. `io` draws (the shell's tests); the
 * engine's is headless (no picture files, a scratch BitMap: the bytes the routines write do not depend on the pictures).
 */
export function liveScene(c: W6SceneCtx): NpcSceneHooks {
  const { m } = c;
  const run = (g: Generator<number, void, void>): void => { for (let r = g.next(); !r.done; r = g.next()) { /* each step's frame */ } };
  return {
    open: () => { loadPicture(c, m.u8(A4 + SD.pic), 4); m.w16(A4 + D.grid, 4); initAnim(c, 4, 0); run(slideSteps(c, 0)); },
    load: (pic, slot) => loadPicture(c, pic, slot),
    init: (slot, col) => initAnim(c, slot, col),
    frame: () => frame(c),
    slide: (flag) => run(slideSteps(c, flag)),
    pause: (n) => { for (let k = pauseSteps(n); k > 0; k--) frameStep(c); },
    step: () => frameStep(c),
  };
}
const SCRATCH = new Uint8Array(4 * PLANE);
/** the engine's scene context: the meeting's memory and generator, nothing drawn */
export function headlessScene(m: W6Bytes, rng: W6Rng, deps: NpcDeps): W6SceneCtx {
  const io: W6SceneIO = {
    random: (n) => rng.random(n), redraw: () => {}, present: () => {}, sound: () => {}, wait: () => {},
    section8: (p) => deps.section8?.(p), picFile: () => undefined,
  };
  return { m, a4: A4, bank: new W6PicBank(), draw: SCRATCH, plane: PLANE, io };
}
/** calls the hooks of `a` (the shell's records and stops) before those of `b` (the scene run) */
function both(a: NpcSceneHooks | undefined, b: NpcSceneHooks): NpcSceneHooks {
  if (!a) return b;
  const out: NpcSceneHooks = {};
  for (const k of ['open', 'load', 'init', 'frame', 'slide', 'pause', 'step'] as const) {
    const f = a[k] as ((...x: unknown[]) => void) | undefined, g = b[k] as ((...x: unknown[]) => void) | undefined;
    (out as Record<string, unknown>)[k] = (...x: unknown[]) => { f?.(...x); g?.(...x); };
  }
  return out;
}
/** the shell's hooks, or a function making them from the meeting's memory and generator (the view's record of each call's state) */
export type NpcSceneArg = NpcSceneHooks | ((m: MenuBytes, rng: W6Rng) => NpcSceneHooks);

/** a screen without fonts with the exploration windows the meeting draws over */
export function headlessNpcTarget(msg: (id: number) => string | undefined): NpcTarget {
  const screen = new W6Screen(new W6Fonts());
  const windows = setupWindows(screen);
  exploreScreen(screen, windows, msg);
  return { screen, windows };
}

/** routines left to the game's later passes: reported, not run (none since round 5) */
export const UNPORTED: Readonly<Record<string, string>> = {};
/** thrown by `stopHooks` at the timed scene call the shell is playing */
export const NPC_STOP = Symbol('npc-stop');
/** the picture calls that take time in the shell (the slide-in of LAB_194A, the slides LAB_1776, the pauses LAB_1796), counted in call order */
export const TIMED_SCENE_CALLS = ['open', 'slide', 'pause'] as const;
/** hooks that stop the meeting's replay at its `stopAt`-th timed scene call (the screen as it stands there: the shell's pause / slide picture) */
export function stopHooks(stopAt: number): NpcSceneHooks {
  let k = 0;
  const hit = () => { if (k++ === stopAt) throw NPC_STOP; };
  return { open: hit, slide: hit, pause: hit };
}
/** an engine guard on script calls (not the game's) */
export const SCRIPT_DEPTH = 32;

/** run the meeting over `base` from `info` to its next wait (or its end) */
export function runNpc(base: W6Bytes, info: NpcInfo, deps: NpcDeps, target?: NpcTarget, sceneArg?: NpcSceneArg): NpcRun {
  const m = new MenuBytes(base);
  const t = target ?? headlessNpcTarget(deps.msg);
  const rng = new W6Rng(info.rng0);
  const scene = both(typeof sceneArg === 'function' ? sceneArg(m, rng) : sceneArg, liveScene(headlessScene(m, rng, deps)));
  const c = { m, a4: A4, random: (n: number) => rng.random(n), scene, hand: (who: number, k: number) => bareHand({ m, a4: A4 }, who, k) };
  const fx: Effect[] = [];
  let k = 0;
  npcSetup(c, {
    read: deps.read,
    alloc: () => deps.scene(k++),
    message: (id, addr) => { const s = deps.msg(id) ?? ''; for (let j = 0; j <= s.length; j++) m.w8(addr + j, j < s.length ? s.charCodeAt(j) & 0xff : 0); },
    // LAB_194A, before the stock roll: the sound choice, the picture and its slide-in (on the meeting's generator)
    picture: () => { npcSound(c, fx); scene.open?.(m); },
  }, fx);
  m.w16(A4 + ND.mouse, info.mouse);
  talkInit(c, deps.msg);
  const u: NpcUi = { s: t.screen, ws: t.windows, msg: deps.msg };
  const name = npcOpen(u, m, A4);
  const tio: TalkIO = { ui: talkUi(t.screen, t.windows, deps.msg), script: (who, idx) => runScriptGen(c, sio, fx, who, idx) };
  const sio: ScriptIO = {
    read: deps.read,
    talk: function* (who, op, arg) { const v = yield* talkReply(c, tio, fx, who, op, arg); if (v === TURNED_AWAY) run.turnedAway = true; return v; },
    ui: {
      open: () => openWindow(c, tio), close: () => closeWindow(c, tio),
      print: (id) => talkPrint(c, tio, fx, id), printAt: (addr, colour) => talkPrintAt(c, tio, fx, addr, colour), closing: closingScreen(c, tio),
    },
    message: (id, addr) => { if (addr === null) return; const s = deps.msg(id) ?? ''; for (let j = 0; j <= s.length; j++) m.w8(addr + j, j < s.length ? s.charCodeAt(j) & 0xff : 0); },
    found: (id) => deps.msg(id) !== undefined,
    poll: (n) => (n === 'jt-32604' ? 1 : 0),
    depth: SCRIPT_DEPTH,
    box: (msg, mode) => greetingBox(c, u, fx, msg, mode),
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
    greeting: (msg, mode) => greetingBox(c, u, fx, msg, mode),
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
    inputMode(m, inp);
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
