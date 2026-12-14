/**
 * Might & Magic I (DOS/EGA) remake engine, rounds 1-5 (docs/mm1/remake-plan.md): the fourth implementation of tools/remake/engine.ts and the
 * first for MM1. A thin, UI-free layer over the harness-verified rules in tools/mm1/*.ts (no rule code shared with MM2: see
 * docs/mm1/mm2-engine-port-study.md). Everything lives in one memory image laid out as the game lays it out (`image.ts`), so the verified ports run
 * on it exactly as they ran in the Unicorn oracle.
 *
 * Modes: explore (walk: `Step`, `cellLoad`, edge exits through `screenKey`), greeting and battle (round 4: `encounter` 0x2F87 and the round driver
 * run from the image with video, so the game draws them; rounds 1-3 ran the ports `Surprise` / `combatInit` + `CombatLoop`, kept for old saves), event
 * (round 2: the game's own bytes run by the interpreter in
 * `runtime.ts` - special cells, shops / temple / tavern / training / food / statues reached from them, the inn and the main menu, the chest flow),
 * over (the deliberate age hang; rounds 1-4 also the party's death, which round 5 runs from the image: `alldead`'s screen, then the main menu).
 * Round 5: the game's timed delays still pass at once inside a command (turn based), but the screen at each is kept (`Mm1State.frames`) for the shell
 * to play back on real time; `newGame({ screen })` starts on any screen (`starts.ts`).
 * Prompts: an event run (round 4: the greeting and the battle too) stops at a key wait with its CPU state; the engine keeps a memory and video snapshot
 * there and the next key continues the run from it (rounds 1-3 replayed the routine from its start with the longer script; all state, RNG included, is
 * in memory, so both are exact).
 * `draw` is the engine's `arrive`: the verified cell loader, then the game's own `stclr` (special cell -> the overlay dispatcher and handler, else
 * the wandering-encounter flag, else the main loop) run from the image.
 *
 * Evidence grades: harness = the routine is diffed against MM.EXE under Unicorn; code = read from the code, not run; stub = reported, not executed.
 */
import { Mm1Mem, image, loadRoster, formParty, loadScreen, screenFor, setFacing, facingOf, member, diffRuns, applyRuns, egaSetup, startUp, TOWN_STARTS, X, Y, NPARTY, MAZE1, type Mm1Files, type Runs } from './image.ts';
import { Mm1Video, type VideoSave } from './video.ts';
import { cellLoad, parseOvr, tableLayout, dispatch, type Ovr } from '../ovr.ts';
import { parseMapSlugsFromExe, MM1_MAP_FILE_SIZE, findEntry } from '../map.ts';
import { MM1_STARTS } from '../starts.ts';
import { Step, Surprise, Rest, Door } from '../world.ts';
import { rtRun, RT, SERVICES, INN_WAIT, grabPlanes, type RtOut, type RtPhase, type RtFrame, type RtText } from './runtime.ts';
import type { CpuState } from '../x86.ts';
import { siteOf } from './battle.ts';
import { SLIDE_UNITS } from './delay-clock.ts';
import { ClipSink, clipStreamOf, clipStateFromImage, newClipState, mm1Clips, CLOCKS_PER_MS, INSN_CLOCKS, TIMER_OVERHEAD, SOUND, type ClipState, type ClipStream, type ClipPlayRec, type SoundState, type SoundStream, type PortWrite, type SoundHost, type FlatMem } from './sound.ts';
import { Scr, ScrUnsupported, type Regs } from '../screen.ts';
import { titleBegin, titleStep, hasTitle, titleTimeout, TITLE_FILES, type TitleState, type TitleCtx, type TitlePhase } from './title.ts';
import { encGen, victory, resOut } from '../after.ts';
import { CombatLoop, combatInit, Unmodelled, WON, RAN, ALLDEAD, NEEDKEY, type Site } from '../round.ts';
import { runDrv, Host, type DrvState, type DrvOut } from './battle-driver.ts';
import { deadScreen, deadKey, DEAD_WAIT } from './dead.ts';
import { service } from './services.ts';
import { idleKey, mlKey, zeroRegs, type MlStop, type MlRegs } from './mainloop.ts';
import { bsubStart, bsubKey, BSUB_BACK, type BStop } from './battle-sub.ts';
import { stclr } from './arrival.ts';
import { menuBody, menuWaitKey, isMenuWait, gostart } from './menu.ts';
import { town as innTown } from './inn.ts';
import { RNG_STATE, type Call } from '../rules.ts';
import type { Engine, FileSet, Detection, CoverageRow } from '../../remake/engine';

export const REQUIRED: Record<string, number> = { 'MM.EXE': 119264, 'MAZEDATA.DTA': MM1_MAP_FILE_SIZE, 'ROSTER.DTA': 0x900 };

export interface Mm1World { files: Mm1Files; base: Mm1Mem; ovr: Map<number, Ovr> }

export type Mm1Mode = 'explore' | 'greeting' | 'battle' | 'event' | 'over';
/** what an event run is: a special cell (and the screens its handler leads to), the inn / main menu, the chest */
export type Mm1EventKind = 'cell' | 'inn' | 'chest' | 'explore' | 'create' | 'greeting' | 'battle' | 'pause' | 'dead' | 'menu' | 'title';
export type Mm1Cmd =
  | { kind: 'move'; dir: 'forward' | 'back'; polls?: number }
  | { kind: 'turn'; dir: 'left' | 'right'; polls?: number }
  | { kind: 'rest'; polls?: number }
  /** one key as the game reads it (greeting menu, battle commands, targets, digits, ESC 0x1B). Pass 6: `polls` = the keyboard polls the game's
   *  `wait_` made before the key came (the player's wait; the shell passes elapsed time / one poll; they reseed the RNG at the key, game-rules 13.2) */
  | { kind: 'key'; key: number; polls?: number }
  /** debug: start a wandering encounter here */
  | { kind: 'encounter' }
  /** debug: go to the inn of the current town (the inn cells' own sequence: `loadgo` + `retfmaze`) */
  | { kind: 'inn' }
  /** debug: stand on square (x, y) of the current screen facing 0 N / 1 E / 2 S / 3 W and arrive there (`draw`) */
  | { kind: 'goto'; x: number; y: number; facing: number }
  /** `mm1-remake-title-intro`: no key where the game polls or waits with a time-out (the title's `mykbhit`, a demo page's `machdelay`): the shell sends it when
   *  the view's `timed` has passed; ignored anywhere else */
  | { kind: 'wait' };

export type Mm1Event = { tick: number } & (
  | { what: 'moved'; screen: number; x: number; y: number; facing: number; dark: boolean }
  | { what: 'blocked'; stop: number }
  | { what: 'screen'; screen: number; slug: string }
  | { what: 'special'; cell: number; handler: number | 'miss' | 'nomask' | 'custom' }
  /** text the game printed (puts), as it is in the user's files */
  | { what: 'text'; text: string; row: number; col: number }
  /** the run reached code the interpreter does not model, or a screen the engine does not offer; the key (if any) is refused */
  | { what: 'unmodelled'; why: string }
  | { what: 'encounter'; monsters: number }
  | { what: 'prompt'; mode: Mm1Mode; site?: Site; kind?: Mm1EventKind }
  | { what: 'battle'; result: 'won' | 'ran' | 'dead' }
  /** round 5: the party is dead (`alldead` 0x6555 from the image: the death screen, then the main menu) */
  | { what: 'alldead' }
  | { what: 'calls'; calls: Call[] }
  | { what: 'refused'; why: string }
  | { what: 'over'; why: string });

interface Replay { snap: Runs; keys: number[] }
/** an event run: entry, input registers, the roster file as it was at the start, texts already shown */
export interface EventRun extends Replay {
  entry: number; regs: Record<string, number>; roster0: string; kind: Mm1EventKind; shown: number; waitAt?: number;
  /** round 3: video memory where the run began (each replay redraws from it); `enter` = the entry is itself a terminal (`draw`, `inwait`) */
  vsnap?: VideoSave; enter?: boolean;
  /** `mykbhit` polls answered "no key" before it reports one (the runtime's default 1); an arrival chained inside one command gets 0 (**hyp**): a
   *  spinning floor or an avalanche that redraws until a key is down stops at the second pass instead of looping */
  kbk?: number;
  /** round 4: battle-end marks already reported (a replay passes them again) */
  marksShown?: number;
  /** round 4: where the run stopped at its last key wait (the snapshot is then taken there, `keys` are the keys since): the CPU state, the
   *  `mykbhit` poll count and the phase. A key continues the run from there instead of replaying it from its start (the same run, by construction:
   *  all state is in the memory, the video and this CPU state); without it (an older save) the run replays from its entry with all its keys. */
  cpu?: CpuState; kn?: number; phase?: RtPhase;
  /** P5: `cpu` is where a generated handler handed the run over (a gate exit), not a key wait: the ported part's texts and marks (`preTexts`, `preMarks`) still
   *  go ahead of the run's own; cleared at the run's first stop */
  hand?: true;
  /** round 4: the run stopped at a timed pause (`RT.PAUSE`): the next key only continues it */
  paused?: boolean;
  /** pass 6: the run uses stub set 6 (`wait_` from the image, the screen loads from the image, `TERMINALS_V6`); older saves' runs (no mark) keep set 5 */
  set?: 6;
  /** pass 6: the `wait_` polls before each key of `keys` */
  polls?: number[];
  /** `mm1-remake-sound`: the run plays the game's sound (the player from the image, the timer interrupt); older saves' runs (no mark) keep the sound leaves */
  snd?: true;
  /** P4: the death screen as TypeScript (dead.ts): the key wait is the state, no CPU to resume */
  dead?: true;
  /** P4 (mainloop.ts): a key wait of the ported main loop (`volume`'s, an empty search's): the registers the code there holds; the key wait is the state */
  ml?: MlRegs;
  /** P4: the return addresses of the subroutines a ported key wait sits in (the trade's member pick and typed amount, the cast's target) */
  mlRet?: number[];
  /** P2 (2026-12-08): the instructions a ported routine ran just before the entry (`draw` up to `stclr`), counted on the sound clock whenever the run starts
   *  from its entry, as the interpreter's timer counted them when `draw` ran from the image inside the run */
  pre?: number;
  /** `rt-port-mm1-battle`: a run the engine started inside a battle (a command key the game's own code takes): it hands the battle back to the driver at the round's entries */
  back?: true;
  /** P2: what the ported routines before the entry printed (`resfrinn`'s and `draw`'s `puts`), logged ahead of the run's own text when it starts from its entry */
  preTexts?: RtText[];
  /** P4: run marks the ported code before the entry passed (`pblanks`' 'blocked'), reported ahead of the run's own when it starts from its entry */
  preMarks?: string[];
  /** P4 fifth piece (battle-sub.ts): a key wait of the battle's sub-run (sheets, protect, quick reference, use item) held as engine state (`ml`, `mlRet`) */
  bsub?: true;
}
export interface Mm1State {
  world: Mm1World;
  mem: Mm1Mem;
  mode: Mm1Mode;
  screen: number;
  tick: number;
  /** rounds 1-3 (the ports; kept so older saves restore): the greeting / battle replays. Round 4 runs both from the image as an event run. */
  greet?: Replay;
  battle?: Replay & { site?: Site };
  /** `rt-port-mm1-battle` (P3 control flow): the battle driver's state (remake/battle-driver.ts): the encounter, the greeting and the battle as one resumable TypeScript run;
   *  absent in older saves, which play on as the image run they were made in (`event`) */
  drv?: DrvState;
  /** round 4: where the battle waits (from the `wait_` return address of the image run) */
  site?: Site;
  /** the battle driver's key wait as the image's `wait_` return address (UI layers read `waitOf`; the image run keeps it in `event.waitAt`) */
  waitAt?: number;
  event?: EventRun;
  /** ROSTER.DTA as the game keeps it on disk (base64): read by `loadgo`, written by `saveros` at the inn */
  roster: string;
  /** the last texts printed, for a text HUD and the remaster's message pane: one entry per screen line (`say`) */
  lines: string[];
  /** the line being printed (`say`): its text so far, row, end column, and whether it is already the last entry of `lines`; absent in older saves */
  linePend?: { text: string; row: number; end: number; shown: boolean };
  over?: string;
  /** arrivals chained inside one command (a handler that jumps to `draw` re-runs `stclr`); bounded */
  chain?: number;
  /** round 3: EGA video memory, the back buffer and the shape buffers, drawn by the game's own routines (`mm1-runtime-puts`) */
  video: Mm1Video;
  /** round 5 (`mm1-remake-delays`): the screens the game held at its timed delays during the last `step` call, in order (the shell plays them on
   *  real time before the final picture); transient, not saved. `frameTick` = the tick they belong to. */
  frames?: RtFrame[];
  frameTick?: number;
  /** pass 6: the stand-in for the player's timing when a key comes without `polls` (tests, the fuzz, a shell without a clock): an LCG state, saved. The
   *  game's RNG is reseeded at every key from `wait_`'s poll counters, so a constant count would make the stream far poorer than the game's (game-rules 13.2) */
  pollRng?: number;
  /** `mm1-remake-sound`: the timer of the game's sound player (its clock, the next tick, the port 0x61 latch), saved; the player's own state is in the
   *  code segment (CS:0x1874..0x1879), which the memory diff saves */
  snd?: SoundState;
  /** `rt-port-mm1-sound`: the clip model's state (clock, the sound playing and its first note's clock), saved; older saves have `snd` instead (mapped at the first run) */
  clip?: ClipState;
  /** `mm1-remake-sound`: the speaker's port writes of the last `step` call from its first key on, and the sound playing on after it (transient, as
   *  `frames`; oracle path only) */
  sound?: SoundStream;
  /** `rt-port-mm1-sound`: the sounds the last `step` call started, each clip with its first note's ms from the step's first key (a sound playing on at the end plays
   *  in full; transient, as `frames`: the shell plays it from the start of the frames' playback) */
  clips?: ClipStream;
  /** `mm1-remake-title-intro`: the title sequence before the main menu (title.ts); saved */
  title?: TitleState;
  /** transient (P4): the state before a main-loop key whose ported code hands a run to the image, while that run starts (restored if the image refuses it) */
  undo?: Mm1Undo;
  /** transient: the writes (oracle), the sounds started and the origin gathered during a `step` call */
  sndStep?: { writes: PortWrite[]; plays: ClipPlayRec[]; origin?: number; start: number; starts: number[] };
}

export interface Mm1Undo { event?: EventRun; mode: Mm1Mode; mem: Mm1Mem; video: Mm1Video; clip: ClipState; frames?: number; plays: number; starts: number; origin?: number }

/** a party member as the record holds it (data-structure.md "ROSTER.DTA"): the presentation layer's adapter maps it, labels come from the game's tables */
export interface Mm1Member {
  name: string; level: number; hp: number; maxHp: number; sp: number; maxSp: number; cond: number; speed: number;
  sex: number; align: number; race: number; cls: number; age: number; xp: number; spellLevel: number;
  /** 7 attributes (current) in the record's order: intellect, might, personality, endurance, speed, accuracy, luck */
  stats: number[]; base: number[];
  gold: number; gems: number; food: number; ac: number;
  /** item ids (0 = empty) and charges: six equipped, six in the pack */
  equipped: number[]; pack: number[]; eqCharges: number[]; packCharges: number[];
}

export interface Mm1View {
  mode: Mm1Mode;
  kind?: Mm1EventKind;
  lines: string[];
  pose: { screen: number; slug: string; x: number; y: number; facing: number };
  party: Mm1Member[];
  monsters: { slot: number; hp: number; cond: number; level: number }[];
  site?: Site;
  over?: string;
  /** `mm1-remake-title-intro`: the game goes on without a key after this many `machdelay` units once the screen's playback is over (0 = at once); absent = it waits for a key */
  timed?: number;
}

const STEP_ENTRY = { forward: 0x4d7e, back: 0x4e81, left: 0x4f43, right: 0x4f7a } as const;
const DRAW = 0xf45;
const ARROW = { forward: 0xc8, back: 0xd0, left: 0xcb, right: 0xcd } as const;
/** edge loaders CODE+0x4FF8 yplus / 0x5022 xplus / 0x504C ymin / 0x5076 xmin (code): new coordinate, then loadnext(getod(a), getod(b), getod(c)) */
const EDGES: Record<number, { set: [number, number]; al: number; bl: number; bp: number }> = {
  0x4ff8: { set: [Y, 0], al: 0x08, bl: 0x09, bp: 0x0a },
  0x5022: { set: [X, 0], al: 0x0b, bl: 0x0c, bp: 0x0d },
  0x504c: { set: [Y, 0xf], al: 0x0e, bl: 0x0f, bp: 0x10 },
  0x5076: { set: [X, 0xf], al: 0x11, bl: 0x12, bp: 0x13 },
};

const getod = (m: Mm1Mem, o: number) => m.r8(m.r16(0x132) + o);
const ascii = (m: Mm1Mem, a: number, n: number) => { let s = ''; for (let i = 0; i < n; i++) { const c = m.r8(a + i); if (c === 0) break; s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '?'; } return s.trim(); };

function filesFrom(fs: FileSet): Mm1Files {
  const need = (n: string) => { const b = fs.read(n); if (!b) throw new Error(`MM1: missing ${n}`); return b; };
  const exe = need('MM.EXE');
  return { exe, maze: need('MAZEDATA.DTA'), roster: need('ROSTER.DTA'), slugs: parseMapSlugsFromExe(exe), ovr: n => fs.read(n),
    wallpix: fs.read('WALLPIX.DTA') ?? undefined, monpix: fs.read('MONPIX.DTA') ?? undefined, screens: screensOf(fs) };
}

/** the title's SCREEN files, read at load (the shell's file set fetches what `load` reads) */
function screensOf(fs: FileSet): (name: string) => Uint8Array | undefined {
  const got = new Map<string, Uint8Array>();
  for (const n of TITLE_FILES) { const b = fs.read(n); if (b) got.set(n, b); }
  return n => got.get(n);
}

/** `mm1-remake-title-intro`: a title routine (title.ts) on the engine's memory, video and clip clock; its frames and sounds are the step's */
function titleRun(st: Mm1State, f: (c: TitleCtx) => TitlePhase | 'exit' | void): TitlePhase | 'exit' | void {
  const sink = new ClipSink(clipOf(st), mm1Clips.index);
  const c: TitleCtx = { m: st.mem, video: st.video, sink, frames: st.frames ?? [], screens: n => st.world.files.screens?.(n) };
  const r = f(c);
  sink.finish(st.mem);
  st.clip = sink.state();
  if (st.sndStep) {
    st.sndStep.plays.push(...sink.plays); st.sndStep.starts.push(...sink.starts);
    // the title's exit silences the tune (`Noteoff_`): the step's stream starts there, as a key read by `wait_` does
    if (r === 'exit' && st.sndStep.origin === undefined) st.sndStep.origin = sink.t.clock;
  }
  return r;
}
/** a command at the title: the key the game's `mygetch` / `machdelay` reads, or none (`wait`); past the title, the main menu */
function titleCmd(st: Mm1State, out: Mm1Event[], c: Mm1Cmd) {
  const t = st.title!;
  const key = c.kind === 'wait' ? null : c.kind === 'key' ? c.key & 0xff : c.kind === 'move' || c.kind === 'turn' ? ARROW[c.dir] : c.kind === 'rest' ? 0x52 : undefined;
  if (key === undefined) { emit(st, out, { what: 'refused', why: `${c.kind} at the title` }); return; }
  let r: TitlePhase | 'exit' | void;
  try { r = titleRun(st, x => titleStep(x, t.phase, key)); } catch (e) {
    if (!(e instanceof ScrUnsupported)) throw e;
    emit(st, out, { what: 'unmodelled', why: e.message }); r = 'exit';
  }
  if (r === 'exit') { st.title = undefined; menuStart(st, out, t.town); return; }
  t.phase = r as TitlePhase;
  emit(st, out, { what: 'prompt', mode: 'event', kind: 'title' });
}
/** the main menu as the game reaches it after the title (`gostart` 0x5202): the town's screen loaded (the engine's), the roster in DS:0x3CFA, nobody in the party */
function menuStart(st: Mm1State, out: Mm1Event[], town: number) {
  const m = st.mem, t = TOWN_STARTS[town - 1];
  st.mode = 'explore';
  enter(st, screenFor(m, t.al, t.bl, 1), out);
  loadRoster(m, st.world.files.roster);
  for (let i = 0; i < 6; i++) m.w8(0x2395 + i, 0xff);
  m.w8(NPARTY, 0);
  if (useDriver()) mlRun(st, out, h => menuBody(h, zeroRegs())); else script(st, out, RT.GOSTART, {}, 'menu');
}

/** the polls for a key without its own count (pass 6): a pseudo-random wait of 0..1023 polls (about 0 to 0.4 s on the reference machine) */
export function standInPolls(st: Mm1State): number {
  const r = (Math.imul(st.pollRng ?? 0x1234567, 1103515245) + 12345) >>> 0;
  st.pollRng = r;
  return (r >>> 16) & 0x3ff;
}

function emit(st: Mm1State, out: Mm1Event[], e: Record<string, unknown>) {
  // pass 6 (play audit item 4): a screen change starts the text log afresh (the `?hud=1` HUD kept the old screen's lines)
  if (e.what === 'screen') { st.lines = []; st.linePend = undefined; }
  out.push({ tick: st.tick, ...e } as Mm1Event);
}

/** the oracle switch (tests only): `image` = run the ported routines from the image as rounds 3-6 did (`loadtype`, the `loadnext` message, `resfrinn`, `draw`),
 *  so engine-level parity tests compare the two paths on the same commands (docs/remake-runtime-interpreter-inventory.md X2, X3, P2). Play never sets it. */
/** the battle runs as the TypeScript driver unless a test asks for the image path (`image`) or for the player's own sound (`sound`: the driver plays clips) */
const useDriver = () => !mm1Oracle.image && !mm1Oracle.sound;
export const mm1Oracle: { image: boolean; sound?: SoundOracle; trace?: [string, number, number, number][]; /** with `image`: the screen ports stay on inside the image run (their stubs mark the gaps; battle-costs-tool.ts) */ portsOnly?: boolean;
  /** tests (battle-sub.test.ts): the battle driver hands its sub-run keys (sheets, protect, quick reference, use item) to the image at 0x980C as before P4's fifth piece */
  battleImage?: boolean;
  /** tests only: the image path too stops at `encounter` 0x2F87 and starts the battle driver there (arrival.test: the state and clock at the hand-over) */
  encStop?: boolean } = { image: false };

/** `rt-port-mm1-sound` (2026-12-08): the oracle for the sound side (tests only, `sound-image.ts`): the game's own PC-speaker player run on the interpreter in place of the
 *  clip model, so the engine-level parity tests compare which sound starts when and how long the waits last on the same commands. Play never sets it. */
export interface SoundOracle {
  newState(): SoundState;
  sink(s: SoundState): SoundHost & { state(): SoundState; writes: PortWrite[] };
  /** the sound playing on after the last run: its writes, on a copy of the memory */
  tail(m: Mm1Mem, s: SoundState): PortWrite[];
  streamOf(writes: PortWrite[], origin: number, starts: number[]): SoundStream;
}
/** the clip model's state of a game state: the saved one, else an old save's player words (image path) mapped through the clip index, else a fresh one */
function clipOf(st: Mm1State): ClipState {
  if (st.clip) return st.clip;
  const m = st.mem, snd = st.snd;
  const c = snd ? clipStateFromImage(snd, { flag: m.cs[SOUND.FLAG], mute: m.cs[SOUND.MUTE], ptr: m.cs[SOUND.PTR] | (m.cs[SOUND.PTR + 1] << 8), counter: m.cs[SOUND.COUNTER] | (m.cs[SOUND.COUNTER + 1] << 8) }, mm1Clips.index) : newClipState();
  return (st.clip = c);
}
/** the sound side of one run: the clip sink, or (oracle) the image player's sink */
type RunSink = SoundHost & { finish?(m: FlatMem): void; state(): SoundState | ClipState; writes?: PortWrite[]; plays?: ClipPlayRec[] };
function sinkOf(st: Mm1State): RunSink {
  const o = mm1Oracle.sound;
  return o ? o.sink(st.snd ?? o.newState()) as RunSink : new ClipSink(clipOf(st), mm1Clips.index);
}
/** `n` clocks of the game's own time on the sound clock (what a port ran before the run's entry) */
function soundAdvance(st: Mm1State, n: number) {
  if (mm1Oracle.sound) { if (st.snd) st.snd = { ...st.snd, clock: st.snd.clock + n }; }
  else { const c = clipOf(st); st.clip = { ...c, clock: c.clock + n * TIMER_OVERHEAD }; }
}

/** the screen layer's ports (tools/mm1/screen.ts) over the engine's memory and video */
function scr(st: Mm1State, texts?: RtText[]): Scr {
  return new Scr({ m: st.mem, seg: st.video.seg, out: st.video.out, pix: pixOf(st), calls: [], texts });
}

/** enter a MAZEDATA screen (loadmaze + the overlay), then `loadtype` CODE+0x4639 (X2, a port since 2026-12-08; round 3 ran it from the image): the
 *  screen's three wall sets through `getshape` into the shape buffers, which `draw`'s `plot` copies into the back buffer */
function enter(st: Mm1State, screen: number, out: Mm1Event[]) {
  loadScreen(st.mem, st.world.files, screen);
  st.screen = screen;
  emit(st, out, { what: 'screen', screen, slug: st.world.files.slugs[screen] });
  if (mm1Oracle.image) {
    const r = rtRun(st.mem, LOADTYPE, { keys: [], roster: unb64(st.roster), video: st.video, pix: pixOf(st) });
    if (r.stop === 'unmodelled') emit(st, out, { what: 'unmodelled', why: `loadtype: ${r.why}` });
    return;
  }
  scr(st).loadtype();
}
const LOADTYPE = 0x4639, RESFRINN = 0x45eb, INNOUT = 0x64a6, LOADMSG = 0x50af;

/** `resfrinn` CODE+0x45EB: clear, command list, party lines (X3, a port since 2026-12-08), then its `jmp draw` (the engine's arrival, a port too) */
function resfrinn(st: Mm1State, out: Mm1Event[]) {
  if (mm1Oracle.image) { script(st, out, RESFRINN, {}, 'cell'); return; }
  const texts: RtText[] = [];
  const s = scr(st, texts);
  s.resfrinn();
  arrive(st, out, s.n, texts);
}

/** round 5 (play audit): `loadnext` CODE+0x509D whole, as the game runs it: its message (0x50AF, three `ph2` lines), `loadmaze` (the engine's), `loadtype`
 *  and then **`resfrinn`** 0x45EB (clear, command list, party lines; it ends in `draw`). Rounds 2-4 went from `loadtype` straight to `draw`, so after an
 *  exit the bottom rows and the command column showed `loadtype`'s scratch in the back buffer. The message, `loadtype` and `resfrinn` are ports (X2, X3). */
function loadNext(st: Mm1State, out: Mm1Event[], scr0: number) {
  if (mm1Oracle.image) {
    const r = rtRun(st.mem, LOADMSG, { keys: [], roster: unb64(st.roster), video: st.video, pix: pixOf(st), frames: st.frames });
    if (r.stop === 'unmodelled') emit(st, out, { what: 'unmodelled', why: `loadnext message: ${r.why}` });
  } else scr(st).loadMsg();
  if (st.frames && st.video) st.frames.push({ units: SLIDE_UNITS, via: 'load', planes: grabPlanes(st.video) });
  enter(st, scr0, out);
  resfrinn(st, out);
}
/** how long a chained arrival's picture is held, in `machdelay` units of the reference machine: the run time of the next square's `draw` on a PC/XT (pass 6,
 *  delay-clock.ts `SLIDE_UNITS`, bounded hyp; round 5 used 60 picked by eye) */
export { SLIDE_UNITS };
const pixOf = (st: Mm1State) => ({ wallpix: st.world.files.wallpix, monpix: st.world.files.monpix });
/** pass 6: `loadmaze`'s file layer for the image runs (`readmaze_` / `ovloader_`) */
const filesOf = (st: Mm1State) => ({ maze: st.world.files.maze, ovr: st.world.files.ovr });

/** `draw` (the engine's arrival on a square, after a step, a screen change, a battle, a shop exit, a handler's `jmp draw`): the verified cell
 *  loader (harness), the dispatcher decision as an event (harness), then the game's own `stclr` run from the image: a special cell runs the
 *  overlay dispatcher and its handler, else the wandering-encounter flag DS:3C18 goes to `encountr`, else the main loop. */
/** `pre`: instructions a port ran just before (`resfrinn`'s, which jumps to `draw`), counted with draw's on the sound clock of the run from `stclr` */
function arrive(st: Mm1State, out: Mm1Event[], pre = 0, preTexts: RtText[] = []) {
  const m = st.mem;
  st.chain = (st.chain ?? 0) + 1;
  // round 5: an arrival chained inside one command (a slide, a spinning floor, a teleport that redraws) shows the picture it left for a moment (hyp)
  if (st.chain > 1 && st.frames) st.frames.push({ units: SLIDE_UNITS, via: 'slide', planes: grabPlanes(st.video) });
  if (st.chain > 128) {
    // the ported `resfrinn` before this arrival ran on the game's CPU all the same (from the image it ran inside its own run)
    if (pre) soundAdvance(st, pre * INSN_CLOCKS);
    emit(st, out, { what: 'unmodelled', why: 'arrival loop (128 chained redraws in one command)' }); return;
  }   // CAVE2's slide runs 25 squares
  // the verified cell loader on a copy names the square for the event log; the game's own `draw` (cell loader + view + `setgraph`) then runs
  // from the image on the real memory (round 3) and goes on into `stclr`
  const c = m.clone();
  const r = cellLoad(c);
  emit(st, out, { what: 'moved', screen: st.screen, x: c.r8(X), y: c.r8(Y), facing: facingOf(c), dark: r.stop !== 0xfa3 });
  if (c.r8(0x3c10) & 0x80) {
    const o = st.world.ovr.get(st.screen) ?? parseOvr('x', st.world.files.ovr(st.world.files.slugs[st.screen].toUpperCase() + '.OVR')!);
    const lay = tableLayout(o);
    const cell = c.r8(0x3c3a);
    emit(st, out, { what: 'special', cell, handler: lay ? dispatch(o, lay, cell, c.r8(0x3c3d)) : 'custom' });
    // DEMON's table-less handler (a typed-word gate, game-rules 5.1) runs from the image like every other handler (round 4): the player types, the
    // game's own code compares, against the user's own overlay; nothing about the word is recorded anywhere (no vector, no test answer, no doc)
  }
  if (mm1Oracle.image) { script(st, out, RT.DRAW, {}, 'cell', true, st.chain > 1 ? 0 : undefined); return; }
  // `draw` up to `stclr` as a port (P2, 2026-12-08), then `stclr` 0x11D3 as TypeScript (P4 sixth piece, arrival.ts) with draw's registers: a special cell hands
  // the image `special` 0xD2E (X1), the wandering flag goes to `encountr` and the battle driver, else the main loop's key wait
  const texts = [...preTexts];
  const undo = useDriver() ? undoOf(st) : undefined;
  const s = scr(st, texts);
  const regs = s.draw() as Regs;
  // the oracle paths (the image's player, the image's runs) keep `stclr` from the image, as before the port
  if (!useDriver()) { script(st, out, RT.STCLR, { ...regs }, 'cell', false, st.chain > 1 ? 0 : undefined, undefined, { pre: pre + s.n, texts }); return; }
  soundAdvance(st, (pre + s.n) * INSN_CLOCKS);
  const r0: MlRegs = { ax: regs.ax ?? 0, bx: regs.bx ?? 0, cx: regs.cx ?? 0, dx: regs.dx ?? 0, si: regs.si ?? 0, di: regs.di ?? 0, bp: regs.bp ?? 0 };
  mlRun(st, out, h => stclr(h, r0, 'cell'), { kbk: st.chain > 1 ? 0 : undefined, texts, undo });
}

/** start an event run from the image at `entry` (snapshot now, keys from the player as the run asks for them) */
function script(st: Mm1State, out: Mm1Event[], entry: number, regs: Record<string, number>, kind: Mm1EventKind, enter = false, kbk?: number, first?: { key: number; polls?: number }, port?: { pre: number; texts: RtText[]; marks?: string[]; phase0?: RtPhase; cpu?: CpuState; kn?: number }) {
  const pre = port?.pre, preTexts = port?.texts.length ? port.texts : undefined, preMarks = port?.marks?.length ? port.marks : undefined;
  st.event = { snap: diffRuns(st.mem, st.world.base), keys: first ? [first.key] : [], polls: first ? [first.polls ?? 0] : [], entry, regs, roster0: st.roster, kind, shown: 0, vsnap: st.video.save(), enter, kbk, set: 6, snd: true, ...(pre ? { pre } : {}), ...(preTexts ? { preTexts } : {}), ...(preMarks ? { preMarks } : {}), ...(port?.phase0 ? { phase: port.phase0 } : {}), ...(port?.cpu ? { cpu: port.cpu, kn: port.kn ?? 0, hand: true as const } : {}) };
  st.mode = 'event';
  scriptRun(st, out);
}

/**
 * `mm1-remaster-log-pieces` (audit 2026-12-13): the log holds screen lines, not printed pieces. The game prints a line in pieces (a label, then a number, a
 * name; the echo of each typed character). As the shell's `Mm1LogLines` does with the events, a piece on the row of the line being printed, at or right of
 * its end, joins it (the gap kept as spaces) and rewrites the log's last entry; a piece anywhere else starts a new line. A line with no letter (borders,
 * rules, the battle's order grid of digits, spaces that clear a row) is not logged.
 */
function logRow(st: Mm1State, text: string, row: number, col: number) {
  let p = st.linePend;
  if (p && p.row === row && col >= p.end) { p.text += ' '.repeat(col - p.end) + text; p.end = col + text.length; }
  else st.linePend = p = { text, row, end: col + text.length, shown: false };
  const line = p.text.replace(/\s{3,}/g, '  ').trim();
  if (!/[A-Za-z]/.test(line)) return;
  if (p.shown && st.lines.length) st.lines[st.lines.length - 1] = line;
  else { st.lines.push(line); p.shown = true; }
}

const b64 = (u: Uint8Array): string => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function say(st: Mm1State, out: Mm1Event[], text: string, row: number, col: number) {
  emit(st, out, { what: 'text', text, row, col });
  if (text.includes('\n')) { for (const l of text.split('\n')) if (l.trim()) st.lines.push(l.trim()); st.linePend = undefined; }
  else logRow(st, text, row, col);
  if (st.lines.length > 12) st.lines.splice(0, st.lines.length - 12);
}

/** replay the event run with the keys so far; on a terminal hand over to the engine */
function scriptRun(st: Mm1State, out: Mm1Event[]): void {
  const ev = st.event!;
  const m = applyRuns(st.world.base, ev.snap);
  const video = Mm1Video.restore(ev.vsnap);
  const sink = ev.snd ? sinkOf(st) : undefined;
  if (sink && ev.pre && !ev.cpu) sink.t.clock += ev.pre * INSN_CLOCKS * (sink.kind === 'clips' ? TIMER_OVERHEAD : 1);
  const r = rtRun(m, ev.entry, { sound: sink, keys: ev.keys, regs: ev.regs, roster: unb64(ev.roster0), video, enter: ev.enter, pix: pixOf(st), kbk: ev.kbk, frames: st.frames, files: ev.set === 6 ? filesOf(st) : undefined, set: ev.set === 6 ? 6 : 5, polls: ev.polls,
    // the screen layer's ports stand in for their routines inside the run (P2 / P3 battle screen); the oracle path runs them from the image
    deadStop: useDriver(), menuStop: useDriver(), ports: !mm1Oracle.image || !!mm1Oracle.portsOnly, trace: mm1Oracle.trace, encounterStop: useDriver() || !!mm1Oracle.encStop, stops: ev.back ? BACK_STOPS : undefined, phase0: ev.back ? 'battle' : ev.phase,
    resume: ev.cpu ? { cpu: ev.cpu, kn: ev.kn ?? 0, phase: ev.phase, at: ev.paused ? 'stop' : undefined } : undefined });
  const refusedKey = r.stop === 'unmodelled' || r.stop === RT.CREATE || r.stop === RT.VIEWALL;
  if (refusedKey) {
    const why = r.stop === 'unmodelled' ? r.why! : r.stop === RT.CREATE ? 'character creation screen' : 'view-all screen';
    emit(st, out, { what: 'unmodelled', why });
    // P4: the main loop's key that started this run is refused as a whole: the state goes back to before the key on both paths (the ported part's memory,
    // video, sound clock, frames and sounds undone; the image path's run from `wait1` with that key is dropped), and the game is exploring again
    const first = ev.entry === RT.IDLE && ev.enter && ev.keys.length === 1 && !ev.cpu;
    if (ev.keys.length && !first) { ev.keys.pop(); ev.polls?.pop(); emit(st, out, { what: 'prompt', mode: 'event', kind: ev.kind }); return; }
    const u = st.undo;
    if (u && (!ev.cpu || ev.hand)) {
      st.mem = u.mem; st.video = u.video; st.clip = u.clip;
      if (st.frames && u.frames !== undefined) st.frames.length = u.frames;
      if (st.sndStep) { st.sndStep.plays.length = u.plays; st.sndStep.starts.length = u.starts; st.sndStep.origin = u.origin; }
      // a key at a ported wait (the image path's run resumed there and dropped the key): the game waits there again
      if (u.event) { st.event = u.event; st.mode = u.mode; emit(st, out, { what: 'prompt', mode: 'event', kind: u.event.kind }); return; }
    }
    st.event = undefined; st.mode = 'explore'; return;     // nothing ran: the memory is as it was before the run
  }
  // pieces printed one after another on the same row (a label, then a number) are one line of the log
  const merged: { text: string; row: number; col: number }[] = [];
  const texts = ev.preTexts && (!ev.cpu || ev.hand) ? [...ev.preTexts, ...r.texts] : r.texts;
  for (let i = ev.shown; i < texts.length; i++) {
    const t = texts[i], last = merged[merged.length - 1];
    if (last && !last.text.includes('\n') && !t.text.includes('\n') && last.row === t.row && last.col + last.text.length === t.col) last.text += t.text;
    else merged.push({ text: t.text, row: t.row, col: t.col });
  }
  // pass 6: the screens the run loaded itself (`loadnext`, the inn exit, through `loadmaze` from the image)
  for (const scr of r.loads) { st.screen = scr; emit(st, out, { what: 'screen', screen: scr, slug: st.world.files.slugs[scr] }); }
  for (const t of merged) say(st, out, t.text, t.row, t.col);
  ev.shown = texts.length;
  const marks = ev.preMarks && (!ev.cpu || ev.hand) ? [...ev.preMarks, ...r.marks] : r.marks;
  // a run that stopped at `alldead` for the ported death screen: its 'blocked' marks follow that screen's texts (deadStart), as the image's run logs them
  const toDead = r.stop === RT.ALLDEAD && useDriver(), deadMarks: string[] = [];
  for (let i = ev.marksShown ?? 0; i < marks.length; i++) {
    if (marks[i] === 'blocked') { if (toDead) deadMarks.push('blocked'); else emit(st, out, { what: 'blocked', stop: 0x4fbf }); continue; }
    if (marks[i] !== 'dead') { emit(st, out, { what: 'battle', result: marks[i] as 'won' | 'ran' }); continue; }
    // round 5: `alldead` from the image (in a battle, or a trap / a handler outside one)
    if (ev.kind === 'battle' || ev.kind === 'greeting') emit(st, out, { what: 'battle', result: 'dead' });
    emit(st, out, { what: 'alldead' });
  }
  ev.marksShown = marks.length;
  st.mem = m;
  if (sink) {
    sink.finish?.(m);
    if (mm1Oracle.sound) st.snd = sink.state() as SoundState; else st.clip = sink.state() as ClipState;
    if (st.sndStep) { st.sndStep.writes.push(...(sink.writes ?? [])); st.sndStep.plays.push(...(sink.plays ?? [])); st.sndStep.starts.push(...sink.starts); if (st.sndStep.origin === undefined) st.sndStep.origin = sink.origin; }
  }
  st.video = video;
  st.roster = b64(r.roster);
  st.site = undefined;
  if (r.stop === RT.PAUSE) {
    // the battle won's timed pause: the message stays until a key (the key is not given to the game)
    ev.snap = diffRuns(m, st.world.base); ev.vsnap = video.save(); ev.roster0 = st.roster;
    ev.cpu = r.cpu; ev.kn = r.kn; ev.phase = r.phase; ev.keys = []; ev.polls = []; ev.shown = 0; ev.marksShown = 0; ev.paused = true; ev.hand = undefined;
    ev.kind = 'pause'; st.mode = 'event';
    emit(st, out, { what: 'prompt', mode: 'event', kind: 'pause' }); return;
  }
  if (r.stop === 'key') {
    ev.waitAt = r.waitAt;
    // continue from here next time (round 4): the snapshot moves to this key wait
    ev.snap = diffRuns(m, st.world.base); ev.vsnap = video.save(); ev.roster0 = st.roster;
    ev.cpu = r.cpu; ev.kn = r.kn; ev.phase = r.phase; ev.keys = []; ev.polls = []; ev.shown = 0; ev.marksShown = 0; ev.paused = false; ev.hand = undefined;
    // round 4: the encounter and the battle are image runs too; the mode follows the phase the run is in
    if (r.phase === 'dead' || r.phase === 'menu' || r.phase === 'inn' || r.phase === 'chest') {
      // round 5: the death screen (Enter), then the main menu (C create, V view all, 1..5 a town's inn) and the inn; all the game's screens
      ev.kind = r.phase; st.mode = 'event';
      emit(st, out, { what: 'prompt', mode: 'event', kind: ev.kind }); return;
    }
    if (r.phase === 'greeting' || r.phase === 'battle') {
      if (ev.kind !== r.phase) { if (r.phase === 'battle') emit(st, out, { what: 'encounter', monsters: m.r8(0x3c1d) }); ev.kind = r.phase; }
      st.mode = r.phase;
      st.site = r.phase === 'battle' ? siteOf(r.waitAt) : undefined;
      emit(st, out, { what: 'prompt', mode: st.mode, site: st.site, kind: ev.kind });
      return;
    }
    if (ev.kind === 'greeting' || ev.kind === 'battle' || ev.kind === 'pause' || ev.kind === 'dead' || ev.kind === 'menu') ev.kind = ev.kind === 'menu' ? 'inn' : 'cell';
    st.mode = 'event';
    emit(st, out, { what: 'prompt', mode: 'event', kind: ev.kind }); return;
  }
  // P4 eighth piece: an image run that reaches the inn (an inn cell's `retfmaze`) or `gostart` hands it to the TypeScript inn / main menu with its registers
  // P4 eleventh piece: a special cell's handler called a town service: services.ts from its first instruction (it leaves through `draw`)
  if (typeof r.stop === 'number' && SERVICES.includes(r.stop) && useDriver() && r.regs) {
    const regs: MlRegs = { ...r.regs }, entry = r.stop, kind = ev.kind === 'explore' ? 'explore' : 'cell';
    st.event = undefined;
    mlRun(st, out, h => service(h, entry, regs, kind));
    return;
  }
  if ((r.stop === RT.TOWN || r.stop === RT.GOSTART0) && useDriver() && r.regs) {
    const regs: MlRegs = { ...r.regs };
    st.event = undefined;
    mlRun(st, out, h => (r.stop === RT.TOWN ? innTown(h, regs) : gostart(h, regs)));
    return;
  }
  if (r.stop === RT.ALLDEAD && useDriver()) { const inBattle = ev.kind === 'battle' || ev.kind === 'greeting'; const kbk = ev.kbk; st.event = undefined; deadStart(st, out, inBattle, { kbk, kn: r.kn, marks: deadMarks }); return; }
  if (ev.back && typeof r.stop === 'number' && BACK_STOPS.includes(r.stop)) { st.event = undefined; st.mode = 'battle'; drvResume(st, out, r.stop); return; }
  st.event = undefined;
  st.mode = 'explore';
  terminal(st, out, r);
}

/** a run's terminal: the engine continues with its own verified ports */
function terminal(st: Mm1State, out: Mm1Event[], r: RtOut) {
  const m = st.mem;
  switch (r.stop) {
    case RT.DRAW: arrive(st, out); return;
    case RT.LOADNEXT: loadNext(st, out, screenFor(m, r.ax & 0xff, r.bx & 0xff, r.bp)); return;
    // the inn exit: loadmaze (the engine's), then the game's own `loadtype` + `resfrinn` (clear, command list, party names, `draw`)
    case RT.INNEXIT: {
      const scr = screenFor(m, r.ax & 0xff, r.bx & 0xff, 1);
      loadScreen(m, st.world.files, scr); st.screen = scr;
      emit(st, out, { what: 'screen', screen: scr, slug: st.world.files.slugs[scr] }); script(st, out, INNOUT, {}, 'cell'); return;
    }
    case RT.ENCOUNTER: startEncounter(st, out); return;
    case RT.HANG: st.mode = 'over'; st.over = 'an aged stat reached 0 (the game hangs here)'; emit(st, out, { what: 'over', why: st.over }); return;
    case RT.ALLDEAD:
      if (r.phase === 'battle') emit(st, out, { what: 'battle', result: 'dead' });
      st.mode = 'over'; st.over = 'party dead'; emit(st, out, { what: 'over', why: st.over }); return;
    case RT.INWAIT: {   // a key a handler read goes to the main loop's dispatch: the engine applies the movement / rest / search / bash keys
      const k = r.ax & 0xff;
      const cmd: Mm1Cmd | undefined = k === 0x0d || k === 0xc8 ? { kind: 'move', dir: 'forward' } : k === 0xd0 ? { kind: 'move', dir: 'back' }
        : k === 0x08 || k === 0xcb ? { kind: 'turn', dir: 'left' } : k === 0xcd ? { kind: 'turn', dir: 'right' }
        : k === 0x52 || k === 0x53 || k === 0xd3 || k === 0x42 ? { kind: 'key', key: k === 0xd3 ? 0x53 : k } : undefined;
      if (cmd) explore(st, out, cmd);
      return;
    }
    default: return;    // IDLE / 'return': the main loop waits for the next command
  }
}

/** the log's text pieces printed one after another on a row are one line */
function sayMerged(st: Mm1State, out: Mm1Event[], texts: RtText[]) {
  const merged: { text: string; row: number; col: number }[] = [];
  for (const t of texts) {
    const last = merged[merged.length - 1];
    if (last && !last.text.includes('\n') && !t.text.includes('\n') && last.row === t.row && last.col + last.text.length === t.col) last.text += t.text;
    else merged.push({ text: t.text, row: t.row, col: t.col });
  }
  for (const t of merged) say(st, out, t.text, t.row, t.col);
}
/** the sound, frames and clock of a TypeScript run (dead.ts) go to the state as a run's would */
function adoptHost(st: Mm1State, h: Host, sink: ClipSink, playsFrom = 0) {
  sink.finish(st.mem);
  st.clip = sink.state();
  if (st.frames) st.frames.push(...h.frames);
  if (st.sndStep) { st.sndStep.plays.push(...sink.plays.slice(playsFrom)); st.sndStep.starts.push(...sink.starts); }
}
/** the step's sound origin is the first key read (`mygetch` in `wait_`), as the image run's sink takes it */
function mlOrigin(st: Mm1State, h: Host) { if (st.sndStep && st.sndStep.origin === undefined) st.sndStep.origin = h.sink.t.clock; }
/** run ported main-loop code (mainloop.ts) on the engine's memory, video and clip clock, then go where it stops: `wait1`'s wait (explore), a ported key wait
 *  (the engine's state, `event.ml`), the image from an entry (X1 residue, with the registers the ported code left), or the death screen */
function undoOf(st: Mm1State): Mm1Undo {
  return { event: st.event, mode: st.mode, mem: st.mem.clone(), video: st.video.clone(), clip: clipCopy(clipOf(st)), frames: st.frames?.length, plays: st.sndStep?.plays.length ?? 0, starts: st.sndStep?.starts.length ?? 0, origin: st.sndStep?.origin };
}
function mlRun(st: Mm1State, out: Mm1Event[], f: (h: Host) => MlStop, o: { kbk?: number; kn?: number; texts?: RtText[]; undo?: Mm1Undo } = {}) {
  // the state before the key (or the arrival's `draw`), should the image refuse the run the ported code hands it (scriptRun's refusal)
  const undo: Mm1Undo = o.undo ?? undoOf(st);
  const sink = sinkOf(st) as ClipSink;
  const h = new Host(st.mem, st.video, sink, pixOf(st), []);
  h.files = filesOf(st);
  h.rosterIn = unb64(st.roster);
  // the run's keyboard policy and the `mykbhit` calls it has answered so far (an event's later keys go on from its wait)
  h.kbk = o.kbk; h.kn = o.kn ?? 0;
  if (o.texts) h.texts.push(...o.texts);
  const r = f(h);
  adoptHost(st, h, sink);
  if (h.rosterOut) st.roster = b64(h.rosterOut);
  // P4 (load.ts): the screens a ported `loadmaze` loaded, ahead of the texts (as `scriptRun` reports a run's loads)
  for (const scr of h.loads) { st.screen = scr; emit(st, out, { what: 'screen', screen: scr, slug: st.world.files.slugs[scr] }); }
  // a hand-over to the image: what the ported code printed (and its marks) go ahead of the run's own, as one run from the image would log them
  // (a death: the image run reports its marks after all of its texts, the death screen's included: deadStart)
  if (r.t !== 'image') { sayMerged(st, out, h.texts); if (r.t !== 'dead') for (const k of h.marks) if (k === 'blocked') emit(st, out, { what: 'blocked', stop: 0x4fbf }); }
  st.event = undefined; st.site = undefined; st.waitAt = undefined;
  if (r.t === 'idle') { st.mode = 'explore'; return; }
  if (r.t === 'dead') { deadStart(st, out, false, { kbk: h.kbk, kn: h.kn, marks: h.marks }); return; }
  if (r.t === 'draw') { st.mode = 'explore'; arrive(st, out); return; }
  if (r.t === 'encounter') { st.mode = 'explore'; drvStart(st, out); return; }
  if (r.t === 'hang') { st.mode = 'over'; st.over = 'an aged stat reached 0 (the game hangs here)'; emit(st, out, { what: 'over', why: st.over }); return; }
  if (r.t === 'image') { st.undo = undo; try { script(st, out, r.entry, { ...r.regs }, r.kind, false, r.cpu ? h.kbk : kbkLeft(h), undefined, { pre: 0, texts: h.texts, marks: [...(r.marks ?? []), ...h.marks], phase0: r.kind === 'menu' ? 'menu' : undefined, ...(r.cpu ? { cpu: r.cpu, kn: h.kn } : {}) }); } finally { st.undo = undefined; } return; }
  st.event = { snap: diffRuns(st.mem, st.world.base), keys: [], polls: [], entry: r.at - 3, regs: {}, roster0: st.roster, kind: r.kind ?? 'explore', shown: 0, vsnap: st.video.save(), set: 6, snd: true, ml: { ...r.regs }, waitAt: r.at, ...(r.ret ? { mlRet: [...r.ret] } : {}), ...(h.kbk !== undefined ? { kbk: h.kbk } : {}), ...(h.kn ? { kn: h.kn } : {}) };
  st.mode = 'event';
  emit(st, out, { what: 'prompt', mode: 'event', kind: r.kind ?? 'explore' });
}
/** an image run handed over by ported code: the "no key" answers its keyboard policy has left (the image's run counts its own calls from 0) */
const kbkLeft = (h: Host): number | undefined => (h.kbk === undefined && h.kn === 0 ? undefined : Math.max(0, (h.kbk ?? 1) - h.kn));
/** `alldead` CODE+0x6555 (P4, dead.ts): the death screen, then the Enter wait as the engine's own state (`event.dead`); the main menu that follows is still the image's run */
function deadStart(st: Mm1State, out: Mm1Event[], inBattle: boolean, run: { kbk?: number; kn?: number; marks?: string[] } = {}) {
  const sink = sinkOf(st) as ClipSink;
  const h = new Host(st.mem, st.video, sink, pixOf(st), []);
  h.kbk = run.kbk; h.kn = run.kn ?? 0;
  deadScreen(h, unb64(st.roster));
  adoptHost(st, h, sink);
  sayMerged(st, out, h.texts);
  // the marks of the ported run that died (a refused step's 'blocked'): the image run reports them after its texts, ahead of the death
  for (const k of run.marks ?? []) if (k === 'blocked') emit(st, out, { what: 'blocked', stop: 0x4fbf });
  if (inBattle) emit(st, out, { what: 'battle', result: 'dead' });
  emit(st, out, { what: 'alldead' });
  st.site = undefined; st.waitAt = undefined;
  st.event = { snap: diffRuns(st.mem, st.world.base), keys: [], polls: [], entry: 0x6619, regs: {}, roster0: st.roster, kind: 'dead', shown: 0, vsnap: st.video.save(), set: 6, snd: true, dead: true, waitAt: DEAD_WAIT };
  st.mode = 'event';
  emit(st, out, { what: 'prompt', mode: 'event', kind: 'dead' });
}
/** a key at the death screen's wait: Enter leaves it for the main menu, any other key goes round the game's loop */
function deadKeyStep(st: Mm1State, out: Mm1Event[], key: number) {
  const sink = sinkOf(st) as ClipSink;
  const h = new Host(st.mem, st.video, sink, pixOf(st), []);
  const left = deadKey(h, key);
  adoptHost(st, h, sink);
  if (!left) { emit(st, out, { what: 'prompt', mode: 'event', kind: 'dead' }); return; }
  st.event = undefined;
  // P4 seventh piece (menu.ts): the main menu as TypeScript (its `jmp gostart` is in the tail's count)
  mlRun(st, out, h => menuBody(h, zeroRegs()));
}

/** `encounter` CODE+0x2F87 from the image (round 4): the group, the monster picture (`monstpix`), the greeting menu, `combat` and the round
 *  driver, `victory` / `runcomb`, `resorlp2` and `draw`, with the game's own display routines; the keys are the player's (an event run) */
function startEncounter(st: Mm1State, out: Mm1Event[], entry: number = RT.ENCOUNTER) {
  if ((useDriver() || mm1Oracle.encStop) && entry === RT.ENCOUNTER) { drvStart(st, out); return; }
  script(st, out, entry, {}, 'greeting');
}

/** rounds 1-3: the encounter through the verified ports (`encGen`, `Surprise`, `combatInit` + `CombatLoop`), which draw nothing; kept for saves
 *  made inside a ported greeting / battle (version 3) */
export function startEncounterPorts(st: Mm1State, out: Mm1Event[]) {
  const m = st.mem;
  const g = encGen(m);
  emit(st, out, { what: 'calls', calls: g.calls });
  emit(st, out, { what: 'encounter', monsters: m.r8(0x3c1d) });
  st.greet = { snap: diffRuns(m, st.world.base), keys: [] };
  st.mode = 'greeting';
  greetRun(st, out);
}

/** replay the greeting with the keys so far. Surprise's exhausted script cycles N, A; a run that asked for more keys than given is still waiting. */
function greetRun(st: Mm1State, out: Mm1Event[]) {
  const g = st.greet!;
  const m = applyRuns(st.world.base, g.snap);
  const s = new Surprise(m, g.keys);
  const r = s.run();
  const waits = r.calls.filter(c => c[0] === 'wait_').length;
  if (waits > g.keys.length) { emit(st, out, { what: 'prompt', mode: 'greeting' }); return; }
  st.mem = m;
  st.greet = undefined;
  emit(st, out, { what: 'calls', calls: r.calls });
  if (r.stop === 0x4fef) return startBattle(st, out);
  st.mode = 'explore';
  if (r.stop === 0x6555) { st.mode = 'over'; st.over = 'party dead'; emit(st, out, { what: 'over', why: st.over }); return; }
  arrive(st, out);
}

/** `combat` CODE+0x9736 (harness `combatInit`), then the round driver up to the first key it needs */
function startBattle(st: Mm1State, out: Mm1Event[]) {
  const m = st.mem;
  emit(st, out, { what: 'calls', calls: combatInit(m).calls });
  st.battle = { snap: diffRuns(m, st.world.base), keys: [] };
  st.mode = 'battle';
  battleRun(st, out);
}


/** a battle site as the image's `wait_` return address */
const SITE_WAIT: Record<Site, number> = { command: 0x980c, exchange: 0x9974, fightTarget: 0xa2e2, shootTarget: 0xa35a, delay: 0xb6b7, view: 0xc1f1, use: 0xc651, cast: 0xc7c7 };
/** the key wait the game is at, as the return address of its `wait_` call (the image run's, or the driver's) */
export const waitOf = (st: Mm1State): number | undefined => st.event?.waitAt ?? st.waitAt;
/** the round's entries a game-code run started inside a battle hands back at: topround 0x9799, the next command's wait 0x9809, `retfvqr` 0xC5E1 (the screens' return) */
const BACK_STOPS = [0x9799, 0x9809, 0xc5e1, 0xc7c4];
const clipCopy = (c: ClipState): ClipState => ({ clock: c.clock, id: c.id, t1: c.t1 });

/** `encounter` CODE+0x2F87 as the battle driver (P3 control flow): the unit's snapshot is here, the group and the greeting run live */
function drvStart(st: Mm1State, out: Mm1Event[]) {
  st.drv = { phase: 'greet', snap: diffRuns(st.mem, st.world.base), vsnap: st.video.save(), clip: clipCopy(clipOf(st)), keys: [], polls: [], label: 'topround' };
  st.mode = 'greeting';
  drvRun(st, out);
}
/** the game's own code returned to the round (the screens of a command key): the driver goes on from the entry it reached */
function drvResume(st: Mm1State, out: Mm1Event[], at: number) {
  const label = at === 0x9809 ? 'getcharg' : at === 0x9799 || at === 0xc7c4 ? 'topround' : at === BSUB_BACK.useTail ? 'useTail' : at === BSUB_BACK.useDone ? 'useDone' : 'retfvqr';
  st.drv = { phase: 'battle', snap: diffRuns(st.mem, st.world.base), vsnap: st.video.save(), clip: clipCopy(clipOf(st)), keys: [], polls: [], label };
  drvRun(st, out);
}
/** P4 fifth piece: the battle's sub-run (battle-sub.ts) on the engine's memory, video and clip clock: a key wait held as engine state, or back into the round (the driver) */
function bsubRun(st: Mm1State, out: Mm1Event[], f: (h: Host) => BStop) {
  const sink = sinkOf(st) as ClipSink;
  const h = new Host(st.mem, st.video, sink, pixOf(st), []);
  const r = f(h);
  adoptHost(st, h, sink);
  sayMerged(st, out, h.texts);
  st.event = undefined; st.site = undefined; st.waitAt = undefined; st.mode = 'battle';
  if (r.t === 'back') { drvResume(st, out, r.at); return; }
  st.event = { snap: diffRuns(st.mem, st.world.base), keys: [], polls: [], entry: r.at - 3, regs: {}, roster0: st.roster, kind: 'battle', shown: 0, vsnap: st.video.save(), set: 6, snd: true, ml: { ...r.regs }, waitAt: r.at, back: true, bsub: true, ...(r.ret ? { mlRet: [...r.ret] } : {}) };
  st.site = siteOf(r.at);
  emit(st, out, { what: 'prompt', mode: 'battle', site: st.site, kind: 'battle' });
}
/** run the unit with the keys so far; adopt its memory, video and sound; its texts, frames and sounds since the last key are the step's */
function drvRun(st: Mm1State, out: Mm1Event[]) {
  const d = st.drv!;
  let r: DrvOut;
  try { r = runDrv({ base: st.world.base, pix: pixOf(st) }, d); } catch (e) {
    if (e instanceof Unmodelled) { d.keys.pop(); d.polls.pop(); emit(st, out, { what: 'refused', why: e.message }); return; }
    throw e;
  }
  const merged: { text: string; row: number; col: number }[] = [];
  for (const t of r.texts) {
    const last = merged[merged.length - 1];
    if (last && !last.text.includes('\n') && !t.text.includes('\n') && last.row === t.row && last.col + last.text.length === t.col) last.text += t.text;
    else merged.push({ text: t.text, row: t.row, col: t.col });
  }
  const wasGreeting = st.mode === 'greeting';
  st.mem = r.mem; st.video = r.video;
  st.clip = r.sink.state();
  if (st.frames) st.frames.push(...r.frames);
  if (st.sndStep) { st.sndStep.plays.push(...r.sink.plays.slice(r.playsFrom)); st.sndStep.starts.push(...r.sink.starts); if (st.sndStep.origin === undefined) st.sndStep.origin = r.origin; }
  for (const t of merged) say(st, out, t.text, t.row, t.col);
  for (const k of r.marks) emit(st, out, { what: 'battle', result: k as 'won' | 'ran' });
  st.site = undefined; st.waitAt = undefined;
  const s = r.stop;
  if (s.t === 'key') {
    if (s.phase === 'battle') {
      if (wasGreeting) emit(st, out, { what: 'encounter', monsters: st.mem.r8(0x3c1d) });
      st.mode = 'battle'; st.site = s.site; st.waitAt = s.at ?? SITE_WAIT[s.site];
      // a new member's command: the next replay begins here
      if (s.unit) st.drv = { phase: 'battle', snap: diffRuns(st.mem, st.world.base), vsnap: st.video.save(), clip: clipCopy(st.clip), keys: [], polls: [], label: 'getcharg' };
    } else { st.mode = 'greeting'; st.waitAt = 0x32e9; }
    // the key wait's first `inc [3C06]` has run when the game stops to ask (the next key's polls go on from there): on the live memory only, never in a snapshot
    st.mem.w8(0x3c06, st.mem.r8(0x3c06) + 1);
    emit(st, out, { what: 'prompt', mode: st.mode, site: st.site, kind: st.mode === 'battle' ? 'battle' : 'greeting' });
    return;
  }
  st.drv = undefined;
  if (s.t === 'draw') { st.mode = 'explore'; arrive(st, out); return; }
  if (s.t === 'dead') { if (useDriver()) deadStart(st, out, true); else script(st, out, RT.ALLDEAD, {}, 'battle'); return; }
  if (s.t === 'handover') {
    // P4 fifth piece: the key's screens (character sheets, protect, quick reference, use item) from getcharg's dispatch 0x980C as TypeScript (battle-sub.ts)
    if (!mm1Oracle.battleImage) { bsubRun(st, out, h => bsubStart(h, s.key)); return; }
    // tests only (and older saves made inside such a run): the game's own code takes the key; it hands the round back at BACK_STOPS
    st.event = { snap: diffRuns(st.mem, st.world.base), keys: [], polls: [], entry: 0x980c, regs: { ax: s.key }, roster0: st.roster, kind: 'battle', shown: 0, vsnap: st.video.save(), enter: true, set: 6, snd: true, back: true };
    st.mode = 'event';
    scriptRun(st, out);
    return;
  }
  st.mode = 'over'; st.over = `battle driver: ${s.why}`; emit(st, out, { what: 'over', why: st.over });
}

function battleRun(st: Mm1State, out: Mm1Event[]): boolean {
  const b = st.battle!;
  const m = applyRuns(st.world.base, b.snap);
  let r;
  try { r = new CombatLoop(m, b.keys).run(); } catch (e) {
    if (e instanceof Unmodelled) { b.keys.pop(); emit(st, out, { what: 'refused', why: e.message }); return false; }
    throw e;
  }
  st.mem = m;
  if (r.stop === NEEDKEY) { b.site = r.site; emit(st, out, { what: 'prompt', mode: 'battle', site: r.site }); return true; }
  st.battle = undefined;
  emit(st, out, { what: 'calls', calls: r.calls });
  if (r.stop === WON) {
    emit(st, out, { what: 'calls', calls: victory(m).calls });
    resorlp2(m);
    emit(st, out, { what: 'battle', result: 'won' });
  } else if (r.stop === RAN) {
    for (let i = 0; i < 8; i++) m.w8(0x3c78 + i, 0);    // runcomb CODE+0xA242 (code)
    resOut(m);
    resorlp2(m);
    emit(st, out, { what: 'battle', result: 'ran' });
  } else if (r.stop === ALLDEAD) {
    st.mode = 'over'; st.over = 'party dead';
    emit(st, out, { what: 'battle', result: 'dead' }); emit(st, out, { what: 'over', why: st.over });
    return true;
  }
  st.mode = 'explore';
  arrive(st, out);
  return true;
}
/** `resorlp2` CODE+0xA255 (code): party effects 3CA2..3CA5 end, the party order before the battle comes back */
function resorlp2(m: Mm1Mem) {
  for (const a of [0x3ca2, 0x3ca3, 0x3ca4, 0x3ca5]) m.w8(a, 0);
  for (let bl = 0; bl < 0xc; bl++) m.w8(0x3ca8 + bl, m.r8(0x3848 + bl));
}

/** search CODE+0x4A28 (harness `Door`): a chest left by a battle (DS:3C7A..3C7F non-zero) goes to the chest flow 0x3740 run from the image
 *  (the flow is harness-replayed alone, game-rules 6.1); nothing found -> the key wait 0x4A19 and `inwait`. Bash 0x4BE4 likewise (a trap -> 0x3749). */
export function doorCmd(st: Mm1State, out: Mm1Event[], which: 'search' | 'bash') {
  const m = st.mem;
  const r = new Door(m, []).run(which);
  emit(st, out, { what: 'calls', calls: r.calls });
  for (const c of r.calls) if (c[0] === 'ph2') say(st, out, ascii(m, c[1][0], 80), c[1][1], c[1][2]);
  if (r.stop === RT.SEARCH) script(st, out, RT.SEARCH, {}, 'chest');
  else if (r.stop === RT.TRAP) script(st, out, RT.TRAP, {}, 'cell');
  else if (r.stop === 0x4a19) script(st, out, 0x4a19, {}, 'cell');
}

/** the main loop's explore commands. Pass 6 (`mm1-remake-image-explore`, game-rules 13): every one goes to the game's own command dispatch `inwait`
 *  0x4CDC with AL = the key, run from the image: the arrows (forward 0xC8, back 0xD0, left 0xCB, right 0xCD) reach `mforward` / back / the turns, the
 *  edge loaders and `loadnext`; R `rest` (its Y / N question is the player's); S `searchit` (a chest -> 0x3740); B `bash`; and the rest as in round 3.
 *  Rounds 1-5 ran movement, rest, search and bash through the verified ports (`Step`, `Rest`, `Door`), which print nothing: a refused step's message
 *  (`pblanks`) and the `stclr` that follows it (a special cell's handler runs again) were missing; the image run equals the ports on every vector
 *  (`__tests__/world-image.test.ts`). */
function explore(st: Mm1State, out: Mm1Event[], c: Mm1Cmd) {
  const m = st.mem;
  // the main loop's own key wait `wait1` 0x4CD9 (`call wait_`) with the key: `wait_` runs from the image (its polls reseed the RNG), then `inwait`
  const idle = (key: number, polls?: number) => {
    const p = polls ?? standInPolls(st);
    // P4: `wait_` and `inwait`'s ported part as TypeScript (mainloop.ts); the oracle path runs them from the image
    if (useDriver()) { mlRun(st, out, h => idleKey(h, key, p, () => mlOrigin(st, h))); return; }
    script(st, out, RT.IDLE, {}, 'explore', true, undefined, { key, polls: p });
  };
  if (c.kind === 'key') { idle(c.key & 0xff, c.polls); return; }
  if (c.kind === 'move' || c.kind === 'turn') { idle(ARROW[c.dir], c.polls); return; }
  if (c.kind === 'rest') { idle(0x52, c.polls); return; }
  if (c.kind === 'encounter') { startEncounter(st, out); return; }
  if (c.kind === 'inn') { innCmd(st, out); return; }
  if (c.kind === 'goto') { m.w8(X, c.x & 15); m.w8(Y, c.y & 15); setFacing(m, c.facing); arrive(st, out); return; }
}

/** rounds 1-5: movement through the verified port `Step` (kept for reference; the engine now runs `inwait` from the image) */
export function stepPort(st: Mm1State, out: Mm1Event[], dir: keyof typeof STEP_ENTRY) {
  const m = st.mem;
  const r = new Step(m).run(STEP_ENTRY[dir]);
  if (r.stop === DRAW) { arrive(st, out); return; }
  const edge = EDGES[r.stop];
  if (edge) {
    m.w8(edge.set[0], edge.set[1]);
    loadNext(st, out, screenFor(m, getod(m, edge.al), getod(m, edge.bl), getod(m, edge.bp)));
    return;
  }
  emit(st, out, { what: 'blocked', stop: r.stop });
}

/** what the five inn cells' handlers do (SORPIGAL.OVR and the other towns, code-read): `loadgo` (ROSTER.DTA -> DS:0x3CFA) then `retfmaze`
 *  0x5123 with AL = the town digit: the party copies go back into their roster records, `saveros`, then the inn screen `town` 0x6036 */
function innCmd(st: Mm1State, out: Mm1Event[]) {
  const m = st.mem;
  const roster = unb64(st.roster);
  for (let i = 0; i < roster.length; i++) m.w8(0x3cfa + i, roster[i]);
  const t = m.r8(0x3bbc);
  script(st, out, 0x5123, { ax: 0x30 + (t >= 1 && t <= 5 ? t : 1) }, 'inn');
}

/** `rest` CODE+0x6EE5 (harness `Rest`; its confirmation is answered Y): an ambush goes to the encounter, the deliberate age hang ends the game */
export function restCmd(st: Mm1State, out: Mm1Event[]) {
  const r = new Rest(st.mem, []).run();
  emit(st, out, { what: 'calls', calls: r.calls });
  if (r.stop === 0x7100) { st.mode = 'over'; st.over = 'an aged stat reached 0 (the game hangs here)'; emit(st, out, { what: 'over', why: st.over }); }
  else if (r.stop === 0x45fd) startEncounter(st, out, 0x45fd);   // the ambush text 0x45FD, then `encounter` (from the image)
}

/** `inn`: start at the inn of `town` (the game's own inn screen: pick the party with the game's keys, X leaves) instead of a formed party */
export interface Mm1NewGame {
  town?: number; party?: number[]; inn?: boolean;
  /** round 5: start at the game's main menu (as after the title), with nobody in the party */
  menu?: boolean;
  /** `mm1-remake-title-intro`: with `menu`, the game's title sequence first (title.ts; skipped without the SCREEN files) */
  title?: boolean;
  /** round 5 (`mm1-start-nontown`, debug / walker): start on this MAZEDATA screen instead of the town (a town screen keeps the inn exit's square; another
   *  screen its teleport / stairs arrival from `MM1_STARTS`, else its first open square), facing `facing` (default north) */
  screen?: number; facing?: number;
}

export const Mm1Engine: Engine<Mm1World, Mm1State, Mm1Cmd, Mm1Event, Mm1View> = {
  id: 'mm1',
  timing: { tickMs: 100, mode: 'turn' },
  detect(files: FileSet): Detection | null {
    for (const [n, size] of Object.entries(REQUIRED)) if (files.size(n) !== size) return null;
    if (!files.has('SORPIGAL.OVR')) return null;
    return { engine: 'mm1', variant: 'dosega', title: 'Might and Magic I (DOS)', evidence: [...Object.entries(REQUIRED).map(([n, s]) => `${n} ${s} bytes`), 'SORPIGAL.OVR'] };
  },
  load(fs: FileSet): Mm1World {
    const files = filesFrom(fs);
    const base = Mm1Mem.fromImage(image(files.exe));
    egaSetup(base);
    startUp(base);
    const ovr = new Map<number, Ovr>();
    files.slugs.forEach((s, i) => { const b = files.ovr(s.toUpperCase() + '.OVR'); if (b) ovr.set(i, parseOvr(s, b)); });
    return { files, base, ovr };
  },
  newGame(world: Mm1World, seed: number, opts?: unknown): Mm1State {
    const o = (opts ?? {}) as Mm1NewGame;
    const m = world.base.clone();
    loadRoster(m, world.files.roster);
    const town = Math.min(5, Math.max(1, o.town ?? 1));
    // default party: the first six roster records whose town byte (DS:0x45E8 + slot) is this town, else the first six
    let party = o.party;
    if (!party) { party = []; for (let s = 0; s < 18 && party.length < 6; s++) if (m.r8(0x45e8 + s) === town) party.push(s); }
    if (!party.length) party = [0, 1, 2, 3, 4, 5];
    formParty(m, party.slice(0, 6));
    for (let i = 0; i < 4; i++) m.w8(RNG_STATE + i, (seed >>> (8 * i)) & 0xff);
    if (m.r8(RNG_STATE) === 0 && m.r8(RNG_STATE + 1) === 0) m.w8(RNG_STATE, 1);
    m.w8(0x3bbc, town);
    const t = TOWN_STARTS[town - 1];
    setFacing(m, t.facing);
    m.w8(X, t.x); m.w8(Y, t.y);
    const st: Mm1State = { world, mem: m, mode: 'explore', screen: 0, tick: 0, roster: b64(world.files.roster.subarray(0, 0x900)), lines: [], video: new Mm1Video(), pollRng: (seed ^ 0x5eed) >>> 0, ...(mm1Oracle.sound ? { snd: mm1Oracle.sound.newState() } : { clip: newClipState() }) };
    const out: Mm1Event[] = [];
    if (o.menu && o.title && o.screen === undefined && !o.inn && world.files.screens && hasTitle(world.files.screens)) {
      // the title before the main menu, as the game starts (`start_` 0x1982): stopped before its tune (title.ts)
      st.mode = 'event'; st.title = { phase: 'start', town };
      titleRun(st, c => titleBegin(c));
      return st;
    }
    if (o.screen !== undefined && !o.inn && o.screen >= 0 && o.screen < world.files.slugs.length) {
      const scr = o.screen, town0 = TOWN_STARTS.findIndex(q => screenFor(m, q.al, q.bl, 1) === scr);
      enter(st, scr, out);
      const at = town0 >= 0 ? TOWN_STARTS[town0] : MM1_STARTS[scr] ?? (() => { const [x, y] = findEntry(m.ds.subarray(MAZE1, MAZE1 + 256)); return { x, y }; })();
      m.w8(X, at.x); m.w8(Y, at.y); setFacing(m, o.facing ?? (town0 >= 0 ? TOWN_STARTS[town0].facing : 0));
    } else enter(st, screenFor(m, t.al, t.bl, 1), out);
    if (!o.inn && !o.menu) {
      // the inn exit's tail: `resfrinn` (clrp2, pcomand, pnames2) then `draw` (the engine's arrival)
      resfrinn(st, out);
    } else {
      // the inn as the game enters it from the main menu: roster in DS:0x3CFA, nobody in the party
      loadRoster(m, world.files.roster);
      for (let i = 0; i < 6; i++) m.w8(0x2395 + i, 0xff);
      m.w8(NPARTY, 0);
      // round 5: `menu` = the game's main menu (`gostart` 0x5202, where the title hands over): C create, V view all, 1..5 a town's inn
      if (o.menu) { if (useDriver()) mlRun(st, out, h => menuBody(h, zeroRegs())); else script(st, out, RT.GOSTART, {}, 'menu'); }
      // P4 eighth piece (inn.ts): the inn as TypeScript
      else if (useDriver()) mlRun(st, out, h => innTown(h, { ...zeroRegs(), ax: 0x30 + town }));
      else script(st, out, RT.TOWN, { ax: 0x30 + town }, 'inn');
    }
    st.tick = 0;
    return st;
  },
  step(st: Mm1State, cmds: Mm1Cmd[]): Mm1Event[] {
    const out: Mm1Event[] = [];
    // round 5: the frames of this call's commands (the shell plays them, then the picture as it stands)
    st.frames = []; st.frameTick = st.tick + cmds.length;
    st.sndStep = { writes: [], plays: [], start: mm1Oracle.sound ? (st.snd ?? mm1Oracle.sound.newState()).clock : clipOf(st).clock, starts: [] };
    for (const c of cmds) {
      st.tick++;
      st.chain = 0;
      const refuse = (why: string) => emit(st, out, { what: 'refused', why });
      if (st.mode === 'over') { refuse('game over'); continue; }
      if (st.title) { titleCmd(st, out, c); continue; }
      if (c.kind === 'wait') continue;
      if (st.event?.dead && st.mode === 'event' && (c.kind === 'key' || c.kind === 'move' || c.kind === 'turn')) { if (c.polls === undefined) standInPolls(st); deadKeyStep(st, out, c.kind === 'key' ? c.key & 0xff : ARROW[c.dir]); continue; }
      if (st.event?.ml && st.mode === 'event' && (c.kind === 'key' || c.kind === 'move' || c.kind === 'turn')) {
        const ev = st.event, regs = { ...ev.ml! }, p = c.polls ?? standInPolls(st);
        let key = c.kind === 'key' ? c.key & 0xff : ARROW[c.dir];
        // the inn's roster wait (inn.ts) reads Ctrl+letter (1..n); a digit 1..9 stands for Ctrl+A..Ctrl+I there, as on the image path below
        if (ev.waitAt === INN_WAIT && key >= 0x31 && key <= 0x39) key -= 0x30;
        mlRun(st, out, h => isMenuWait(ev.waitAt!) ? menuWaitKey(h, ev.waitAt!, regs, key, p, () => mlOrigin(st, h), ev.kind === 'menu' ? 'menu' : 'inn') : mlKey(h, ev.waitAt!, regs, key, p, () => mlOrigin(st, h), ev.mlRet, ev.kind), { kbk: ev.kbk, kn: ev.kn });
        continue;
      }
      if (st.event?.bsub && st.mode === 'battle' && c.kind === 'key') {
        const ev = st.event, regs = { ...ev.ml! }, p = c.polls ?? standInPolls(st);
        bsubRun(st, out, h => bsubKey(h, ev.waitAt!, regs, c.key & 0xff, p, () => mlOrigin(st, h)));
        continue;
      }
      if (c.kind === 'key') {
        if (st.drv && (st.mode === 'greeting' || st.mode === 'battle')) { st.drv.keys.push(c.key & 0xff); st.drv.polls.push(c.polls ?? standInPolls(st)); drvRun(st, out); continue; }
        if (st.mode === 'greeting' && st.greet) { st.greet.keys.push(c.key & 0xff); greetRun(st, out); continue; }
        if (st.mode === 'battle' && st.battle) { st.battle.keys.push(c.key & 0xff); battleRun(st, out); continue; }
        if (st.mode === 'event' || st.mode === 'greeting' || st.mode === 'battle') {
          let k = c.key & 0xff;
          // the shell sends no Ctrl+letter: at the inn's roster wait the digits 1..9 stand for Ctrl+A..Ctrl+I (add / drop member 1..9)
          if (st.event!.waitAt === INN_WAIT && k >= 0x31 && k <= 0x39) k -= 0x30;
          if (!st.event!.paused) { st.event!.keys.push(k); st.event!.polls?.push(c.polls ?? standInPolls(st)); }     // a pause takes any key and gives it to nobody
          scriptRun(st, out); continue;
        }
        explore(st, out, c); continue;
      }
      if (st.mode === 'event' && (c.kind === 'move' || c.kind === 'turn')) {
        // an event's key wait reads the arrows as the game's own codes (forward 0xC8, back 0xD0, left 0xCB, right 0xCD); `inwait` applies them
        if (!st.event!.paused) { st.event!.keys.push(ARROW[c.dir]); st.event!.polls?.push(c.polls ?? standInPolls(st)); }
        scriptRun(st, out); continue;
      }
      if (st.mode !== 'explore') { refuse(`${c.kind} in ${st.mode}`); continue; }
      explore(st, out, c);
    }
    // the sound of this call: from its first key (a key read by `wait_` silences the speaker) on, then the tail the sound plays on after the run stops
    const ss = st.sndStep!;
    const origin = ss.origin ?? ss.start;
    const so = mm1Oracle.sound;
    if (so) {
      if (st.snd) ss.writes.push(...so.tail(st.mem, st.snd));
      st.sound = so.streamOf(ss.writes, origin, ss.starts);
    } else st.clips = clipStreamOf(ss.plays, origin, ss.origin !== undefined);       // a sound still playing plays on in full (a key silences it: the shell's next load)
    // the 'sound' frames' new sounds in the stream's ms (the shell drops one when a key ends its wait)
    for (const f of st.frames ?? []) if (f.soundAt !== undefined) f.soundMs = (f.soundAt - origin) / CLOCKS_PER_MS;
    st.sndStep = undefined;
    return out;
  },
  view(st: Mm1State): Mm1View {
    const m = st.mem;
    const party = [];
    for (let i = 0; i < m.r8(NPARTY); i++) {
      const c = member(m, i);
      const six = (o: number) => [0, 1, 2, 3, 4, 5].map(k => m.r8(c + o + k));
      party.push({ name: ascii(m, c, 15), level: m.r8(c + 0x24), hp: m.r16(c + 0x33), maxHp: m.r16(c + 0x35), sp: m.r16(c + 0x2b), maxSp: m.r16(c + 0x2d),
        cond: m.r8(c + 0x3f), speed: m.r8(c + 0x1e), sex: m.r8(c + 0x10), align: m.r8(c + 0x12), race: m.r8(c + 0x13), cls: m.r8(c + 0x14), age: m.r8(c + 0x25),
        xp: (m.r16(c + 0x27) | (m.r16(c + 0x29) << 16)) >>> 0, spellLevel: m.r8(c + 0x30),
        stats: [0, 1, 2, 3, 4, 5, 6].map(k => m.r8(c + 0x16 + 2 * k)), base: [0, 1, 2, 3, 4, 5, 6].map(k => m.r8(c + 0x15 + 2 * k)),
        gold: m.r16(c + 0x39) | (m.r8(c + 0x3b) << 16), gems: m.r16(c + 0x31), food: m.r8(c + 0x3e), ac: m.r8(c + 0x3d),
        equipped: six(0x40), pack: six(0x46), eqCharges: six(0x4c), packCharges: six(0x52) });
    }
    const monsters = [];
    if (st.mode === 'battle') for (let k = 0; k < m.r8(0x3c1d); k++) {
      const slot = (m.r16(0x3c58 + 2 * k) - 0x2e80) >> 5;
      monsters.push({ slot, hp: m.r8(0x3888 + slot), cond: m.r8(0x3879 + slot), level: m.r8(0x3c29 + slot) });
    }
    return {
      mode: st.mode,
      pose: { screen: st.screen, slug: st.world.files.slugs[st.screen], x: m.r8(X), y: m.r8(Y), facing: facingOf(m) },
      party, monsters, site: st.site ?? st.battle?.site, over: st.over, kind: st.title ? 'title' : st.event?.kind ?? (st.drv ? (st.mode === 'greeting' ? 'greeting' : 'battle') : undefined), lines: st.lines.slice(-8),
      ...(st.title ? { timed: titleTimeout(st.title.phase) } : {}),
    };
  },
  save(st: Mm1State): Uint8Array {
    const o = { v: 4, mode: st.mode, site: st.site, waitAt: st.waitAt, screen: st.screen, tick: st.tick, mem: diffRuns(st.mem, st.world.base), greet: st.greet, battle: st.battle, drv: st.drv, event: st.event, roster: st.roster, lines: st.lines, linePend: st.linePend, over: st.over, title: st.title, video: st.video.save(), pollRng: st.pollRng, snd: st.snd, clip: st.clip };
    return new TextEncoder().encode(JSON.stringify(o));
  },
  restore(world: Mm1World, bytes: Uint8Array): Mm1State {
    const o = JSON.parse(new TextDecoder().decode(bytes));
    if (![1, 2, 3, 4].includes(o.v)) throw new Error('MM1 save: unknown version');
    return { world, mem: applyRuns(world.base, o.mem), mode: o.mode, site: o.site, waitAt: o.waitAt, screen: o.screen, tick: o.tick, greet: o.greet, battle: o.battle, drv: o.drv, event: o.event,
      roster: o.roster ?? b64(world.files.roster.subarray(0, 0x900)), lines: o.lines ?? [], linePend: o.linePend, over: o.over, title: o.title, video: Mm1Video.restore(o.video), pollRng: o.pollRng, snd: o.snd, clip: o.clip };
  },
  coverage(): CoverageRow[] { return COVERAGE; },
};

export const COVERAGE: CoverageRow[] = [
  { area: 'movement, walls, doors, edge exits, wandering-encounter roll: the main loop\'s key wait 0x4CD9 -> inwait -> mforward / back / turns from the image (pass 6; the Step port is no longer used)', grade: 'harness', note: 'every step vector replays from the image (world-image.test); rtexplore records whole runs with the engine stub set, refused steps (pblanks -> stclr) included' },
  { area: 'cell loader, dark rule (cellLoad); screen keys (screenKey)', grade: 'harness' },
  { area: 'edge loaders, loadnext 0x509D, the inn exit 0x64A0: loadmaze 0xD35 -> loadtype -> resfrinn from the image (pass 6), the overlay start-up code included', grade: 'harness', note: 'rtexplore with loads; readmaze_ / ovloader_ (the C file layer) are the engine\'s (code-read; equal to loadScreen on all 55 screens); a disk load is a 60-unit held frame (hyp)' },
  { area: 'encounter (0x2F87 whole: group, monster picture, greeting / surprise / bribe / run) from the image with video', grade: 'harness', note: 'every encgen / surprise vector replays from the image (battle-image.test); rtbattle records whole runs with the engine stub set' },
  { area: 'battle set-up and round driver (attack, fight, shoot, block, run, delay, exchange, cast, use, view; monster turns) from the image, drawn by the game\'s display routines', grade: 'harness', note: 'every combatinit / combatloop vector replays from the image; display scratch census (250 battles); rtbattle with video' },
  { area: 'battle won (victory), resorlp2, runcomb from the image', grade: 'harness', note: 'victory vectors from the image; rtbattle / rtview runs through to draw' },
  { area: 'continuing an event / battle at its key wait (CPU state) instead of replaying it', grade: 'code', note: 'key by key equals one run with the whole script (engine / events tests)' },
  { area: 'the game\'s death screen alldead 0x6555 from the image: its texts, the Enter wait (mykbhit / mygetch), gostart -> the main menu -> a town\'s inn', grade: 'harness', note: 'rtdead vectors (Unicorn, video, the engine stub set with mygetch from the key script); round 5' },
  { area: 'timed delays (machdelay and its callers: battle messages, the victory pause, statues ...) recorded as frames with their poll counts, played back by the shell; chained arrivals held for the time the game\'s draw takes', grade: 'hyp', note: 'what is shown and the counts are the run\'s own (code; per-call rounding kept, pass 6); unit length from mach_set_ on the interpreter (harness) on a reference PC/XT (hyp); slide hold 123 units = the draw\'s bus-cost estimate (hyp, bounded 181-252 ms); the victory pause 0xA1D5 = 0x700 x machdelay(1), any key > 1 ends it (code)' },
  { area: 'sound (mm1-remake-sound): dosound / noises / Sound_ / Noteoff_ and the timer interrupt 0x18ED from the image; the speaker\'s port writes played by a PC-speaker model on the shell stream; the sound-flag waits (dosound\'s, the battle won\'s 0xA1C1) as frames', grade: 'harness', note: 'sound (synthetic tables, strict) / sndretail (the game\'s tables, hashes) replay on the interpreter with its timer; a tick = 262,144 CPU clocks (code + PC hardware); where ticks fall against the code (25 clocks an instruction, a poll 1,795) and the speaker\'s sound (square wave, no cone model) are hyp' },
  { area: 'start on a non-town screen (newGame screen, walker): a teleport / stairs arrival from the harness event table', grade: 'code', note: 'the arrivals are harness (ovr-events); picking one per screen is a convention (tools/mm1/starts.ts)' },
  { area: 'search, bash, unlock from inwait (pass 6) -> searchit 0x4A28 / the chest flow 0x3740 / the door trap 0x3749 from the image', grade: 'harness', note: 'door vectors replay from the image (world-image.test); rtexplore records S / B / U whole with the engine stub set' },
  { area: 'rest 0x6EE5 from inwait (pass 6): the Y / N question is the player\'s, the ambush, recovery, ageing; an aged stat at 0 -> the game\'s hang 0x7100 = game over', grade: 'harness', note: 'rest / okrest vectors replay from the image (world-image.test); rtexplore records R with its answer' },
  { area: 'party formation at the inn exit, roster load, town starts', grade: 'code', note: 'the inn screen itself now runs from the image (rtinn vectors)' },
  { area: 'special cells: stclr + dispatcher + handlers + miss paths run from the image (x86 runtime, mm1-x86-runtime)', grade: 'harness', note: 'image fetch replays every recorded overlay / town vector; rtcell records whole runs with the engine stub set' },
  { area: 'shops, food, temple, tavern, training, statues reached from handlers', grade: 'harness', note: 'each flow harness-replayed alone (game-rules 5.3, 6.3); run here with the engine stub set (code for the composition)' },
  { area: 'inn (retfmaze, town 0x6036, main menu gostart) and ROSTER.DTA in / out', grade: 'harness', note: 'rtinn vectors; file layer stubbed by the engine (code)' },
  { area: 'the screen: puts and the printers, clears, outline, party lines, command list, character sheet, setgraph -> to_ega, and draw (cell loader + view plot) run from the image over the EGA model', grade: 'harness', note: 'rtscreen vectors (Unicorn with video memory mapped); the EGA plane store behind the map mask is the documented hardware behaviour (code)' },
  { area: 'the view and monster pictures: getshape / monstpix / uncomp from the image; readpix_ (the WALLPIX / MONPIX file layer) by the engine', grade: 'code', note: 'readpix_ is code-read; draw with synthetic shapes (rtscreen) and uncomp + monstpix with synthetic picture bytes (rtbattle) are harness' },
  { area: 'start-up state (start_ 0x19C2..0x1A66) and the EGA configuration (scrnset_ branch 0x4D0) run from the image at load', grade: 'code' },
  { area: 'explore keys other than movement / R / S / B: the game\'s inwait 0x4CDC from the image (Q, O, P, V, U, C, digits -> the character sheet and its commands)', grade: 'harness', note: 'rtview records inwait with explore keys and draw (with special cells and wandering encounters) whole, with video and the engine stub set' },
  { area: 'character creation and view all from the main menu (create 0x530C, viewall 0x5CC6) from the image', grade: 'harness', note: 'rtname records create whole with typed names (lower case, punctuation, Backspace, Enter, 15-character limit, Y / N commit) and the engine stub set (pass 6); view all: code' },
  { area: 'the key reader wait_ 0x4582 from the image (pass 6): mykbhit polls counted in DS:0x3C06 / 0x3C07, the RNG reseeded at each key (0x45B9), a..z upper-cased', grade: 'harness', note: 'rtexplore / rtname replay it with their poll counts; the poll count of a key is the shell\'s (the player\'s wait) or a seeded stand-in 0..1023 (hyp); runs of older saves keep the old stub (set 5)' },
  { area: 'the main loop\'s key wait as TypeScript (P4, mainloop.ts, explore-keys.ts, sheet.ts): wait_ + reseed, chkall, the inwait dispatch, volume, search (to the chest flow), quick reference and its key loop, movement (mforward / back / turns, refusals, edges; the arrival\'s stclr and pblanks: arrival.ts), rest (question, ambush -> encountr: arrival.ts, recovery, ageing, the hang), bash and unlock (door trap: arrival.ts), order, protect, the character sheet viewmo / viewch with its key wait (its item commands from the image); other keys start the image with the ported code\'s registers', grade: 'harness', note: 'mainloop.test: equal to the image path command by command (memory, video, frames, view, events, the sound clock offset under one clock); instruction counts from the listing; a run the image refuses puts both paths back to the state before the key' },
  { area: 'P4 fifth to seventh pieces as TypeScript: the battle\'s sub-run from 0x980C (battle-sub.ts: sheets, quick reference, protect, use, the music restore; Ctrl+A in the round driver), stclr outside a special cell, encountr 0x45FD and the door trap 0x3749 / 0x3D65 (arrival.ts), the main menu gostart 0x5202 and view all 0x5CC6 with rename / delete (menu.ts)', grade: 'harness', note: 'battle-sub.test / arrival.test / menu.test: equal to the image run command by command (memory, video, events, sounds, the clock offset under one instruction; the use tails and Ctrl+A within the battle driver\'s bounds); saves at each wait both ways; null controls; branch coverage' },
  { area: 'DEMON\'s table-less handler (typed-word gate) from the image', grade: 'code', note: 'runs like every handler; deliberately not harness-recorded (no vector may hold a typed word)' },
];
