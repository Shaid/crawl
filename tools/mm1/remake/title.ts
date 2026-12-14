/**
 * MM1's title sequence (`mm1-remake-title-intro`, game-rules section 16): `start_` CODE+0x1982 up to the start-up state 0x19C2, as the remake runs it before
 * the main menu of a new game. Control flow here, the screen routines are ports in tools/mm1/screen.ts (`gettitle` 0xDC8C, `titlescr` 0xDCE3, `demo` 0xDE8F,
 * checked against the image on the interpreter in `title.test.ts`):
 *
 *   start_: machtype DS:0xD10 = 0, DS:0x3BEA = 1, `gettitle`, `dosound(0)` (the title tune), `titlescr`, the copy protection (not run by the remake), then
 *   0x19A0: `titlescr` while `mykbhit` finds no key; `mygetch`; Esc -> `Noteoff_` 0x19BF and on to the start-up state 0x19C2 (the engine's main menu);
 *   any other key -> `demo` (SCREEN2..9, each held by `machdelay(1000)`; a key ends a page's delay, Esc the demo); Esc from the demo -> 0x19BF as well,
 *   otherwise `gettitle` again and back to 0x19A0.
 *
 * The engine stops where the game polls: after each `titlescr` (phase 'title': the poll is one `mykbhit`, so no key means the next `titlescr` at once) and at
 * each demo page's `machdelay` (phase 'demo': no key for 1000 units means the next page). A command `wait` is "no key there"; the shell sends it when the
 * playback of the screen is over (title) or the delay has run out (demo). `newGame` stops before `dosound` (phase 'start'): the first command plays the
 * tune and draws the first `titlescr`, so the tune starts inside a step's sound stream. `titlescr` has no delay: the game draws its rings as fast as the CPU
 * goes; the remake shows each ring for its instruction count x 25 clocks of the reference PC/XT (`INSN_CLOCKS`, **hyp**, game-rules 14.5) as 'title' frames.
 * No game data here: every byte drawn is decoded from the user's SCREEN files by the ported routines.
 */
import { Scr } from '../screen.ts';
import type { Mm1Mem } from './image.ts';
import { PLANE, type Mm1Video } from './video.ts';
import type { RtFrame } from './runtime.ts';
import { clocksToPolls, SOUND, type ClipSink } from './sound.ts';
import { REF } from './delay-clock.ts';

export type TitlePhase = 'start' | 'title' | 'demo';
/** the title's place (saved with the game): its phase, and the town the main menu's start loads after it (the engine's `newGame` town) */
export interface TitleState { phase: TitlePhase; town: number }
/** the files `readscr_` reads: the two title pictures and the eight demo pages */
export const TITLE_FILES = Array.from({ length: 10 }, (_, i) => `SCREEN${i}`);
/** `demo`'s page delay: `machdelay(1000)` (0xDEB8) */
export const DEMO_UNITS = 1000;
/** where the game's code goes on without a key, in `machdelay` units (the view's `timed`): the title's poll at once, a demo page after its delay */
export const titleTimeout = (p: TitlePhase): number => (p === 'demo' ? DEMO_UNITS : 0);

export interface TitleCtx {
  m: Mm1Mem; video: Mm1Video; sink: ClipSink; frames: RtFrame[];
  screens(name: string): Uint8Array | undefined;
}

function grab(v: Mm1Video): Uint8Array {
  const out = new Uint8Array(4 * PLANE);
  for (let p = 0; p < 4; p++) out.set(v.planes[p].subarray(0, PLANE), p * PLANE);
  return out;
}
/** instructions of the game's CPU on the sound clock */
function charge(c: TitleCtx, n: number) { c.sink.t.steps += n; c.sink.t.clock += n * c.sink.t.insn; }
/** a hold frame of `n` instructions: the screen as it stood (the game does not poll the keyboard while it draws) */
function hold(c: TitleCtx, planes: Uint8Array, n: number) {
  const polls = clocksToPolls(n * c.sink.t.insn);
  if (polls > 0) c.frames.push({ units: polls / REF.pollsPerUnit, via: 'title', planes, polls });
}
/** a ported routine on the engine's memory and video, its instructions charged; `rings`: `titlescr`'s rings become frames, anything else one frame of the
 *  screen as it stood while the routine ran (a demo page's load and decode) */
function port(c: TitleCtx, f: (s: Scr) => void, rings = false) {
  const marks: { planes: Uint8Array; n: number }[] = [{ planes: grab(c.video), n: 0 }];
  const s: Scr = new Scr({ m: c.m, seg: c.video.seg, out: c.video.out, calls: [], screen: c.screens, ring: rings ? () => marks.push({ planes: grab(c.video), n: s.n }) : undefined });
  f(s);
  for (let i = 0; i < marks.length; i++) hold(c, marks[i].planes, (i + 1 < marks.length ? marks[i + 1].n : s.n) - marks[i].n);
  charge(c, s.n);
}

/** can the title run: every SCREEN file there */
export const hasTitle = (screens: (name: string) => Uint8Array | undefined): boolean => TITLE_FILES.every(n => !!screens(n));

/** `start_` 0x1982 .. `gettitle`'s return: machtype 0, DS:0x3BEA = 1, the two title pictures into the shape buffer (newGame stops here: phase 'start') */
export function titleBegin(c: TitleCtx) {
  c.m.w8(0xd10, 0); c.m.w8(0x3bea, 1);
  charge(c, 4);
  port(c, s => s.gettitle());
}

/**
 * One command at the title: `key` = the key the game reads (null: none at this poll / the delay ran out). Returns where the game is next: still the title
 * (its next poll), a demo page's delay, or past the title (`Noteoff_` done, the playing flag cleared as 0x19C2 does: the engine starts its main menu).
 */
export function titleStep(c: TitleCtx, phase: TitlePhase, key: number | null): TitlePhase | 'exit' {
  if (phase === 'start') {
    // 0x1991: mov ax, 0 / call dosound / call titlescr / (the copy protection: not run) / jmp 0x19A3
    charge(c, 2); c.sink.dosound(c.m, 0);
    charge(c, 1); port(c, s => s.titlescr(), true);
    charge(c, 1);
    if (key === null) { poll(c, false); return 'title'; }
    phase = 'title';
  }
  if (phase === 'title') {
    // 0x19A3: call mykbhit / or al, al / jns 0x19A0
    poll(c, key !== null);
    if (key === null) { charge(c, 1); port(c, s => s.titlescr(), true); return 'title'; }
    // mov al, 0 / call mygetch / cmp al, 1Bh / je 0x19BF
    charge(c, 4);
    if ((key & 0xff) === 0x1b) return exit(c);
    charge(c, 1);
    port(c, s => { s.demoHead(); s.demoPage(); });
    return 'demo';
  }
  // a page's `machdelay(1000)`: no key = the whole delay; a key ends it (`mygetch`, then `clearkey`) and is the routine's AL
  if (key === null) c.sink.units(DEMO_UNITS); else c.sink.polls(1);
  let r: 'page' | 'esc' | 'end' = 'page';
  port(c, s => { r = s.demoNext(key ?? 0); });
  if (r === 'page') return 'demo';
  // 0x19B6: cmp al, 1Bh / je 0x19BF; else call gettitle / jmp 0x19A0 / call titlescr
  charge(c, 2);
  if (r === 'esc') return exit(c);
  charge(c, 1); port(c, s => s.gettitle());
  charge(c, 2); port(c, s => s.titlescr(), true);
  return 'title';
}
/** `mykbhit` 0x306 called from 0x19A3 (one poll) and its test */
function poll(c: TitleCtx, _key: boolean) { charge(c, 1); c.sink.polls(1); charge(c, 2); }
/** 0x19BF `Noteoff_` (the speaker off: the tune is cut) and 0x19C2 `mov byte cs:[1878], 0` (the playing flag), where the start-up state begins */
function exit(c: TitleCtx): 'exit' {
  charge(c, 1); c.sink.noteoff();
  c.m.w8(0x10000 + SOUND.FLAG, 0); c.sink.stop();
  return 'exit';
}
