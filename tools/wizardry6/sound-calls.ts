/**
 * Wizardry 6 (Amiga): the combat round's presentation calls as the ported rules make them (game-rules 28, w6-sound-combat-calls). The round ports were harnessed
 * with the sound player and the delays stubbed, so their footprints do not include them; the call points are marked here at the place the game's code calls:
 *  - the sound player JT -32634 = CODE+0xc86 (`soundCall(n)`, effect ['jt-32634', n]);
 *  - the delay LAB_0E21(n) (CODE+0x22afa: n x 10 steps of the round's scene, ended early by a click or Return) (`delayCall(n)`, ['LAB_0E21', n]);
 *  - LAB_0E27(n) (CODE+0x22b52: a window line, then LAB_0E21(1)) (`delay27(n)`, ['LAB_0E27', n]).
 * While a sink is set (`withPresentation`) the ports also pass their logged effects through `note`, so the sink holds the whole call stream in the game's
 * order (the shape of `oracle/combat_sound.py`'s vectors). With a {@link SceneClock} the stream also has the scene's frames, its sound 5 and the calls the
 * pass-23 harness had stubbed (the shape of `oracle/combat_sound2.py`'s vectors), and the clock counts the scene steps before each sound (pass 37, game-rules 45). Without a sink the calls do nothing and the ports read nothing more, so their footprints and
 * effect lists are unchanged.
 */
import type { Effect } from './combat.ts';
import { roundStep, type W6SceneCtx } from './combat-screen.ts';
import type { W6RoundText } from './round-text.ts';

let sink: Effect[] | null = null;
let clock: SceneClock | null = null;
/** A4-10480: a delay ran since the word was last cleared (LAB_0E21 sets it; the spell dispatcher, the breath and the summon clear it and add their own delay when it stayed 0) */
let delayed = false;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** true while a sink is set: the ports read the words their presentation calls need only then */
export const presenting = (): boolean => sink !== null;
/** a logged effect of a port (attack, set_status, weapon_proc, ...) in call order */
export function note(e: Effect): void { sink?.push(e); }
/** JT -32634(n) */
export function soundCall(n: number): void { sink?.push(['jt-32634', hex16(n)]); clock?.heard(n); }
/** LAB_0E21(n) */
export function delayCall(n: number): void { sink?.push(['LAB_0E21', hex16(n)]); delayed = true; clock?.delay(n); }
/** LAB_0E27(n): its window line, then LAB_0E21(1) */
export function delay27(n: number): void { sink?.push(['LAB_0E27', hex16(n)]); delayed = true; clock?.text?.e27(n); clock?.delay(1); }
/** LAB_0E1F: the scene to the end of its frame (recorded only with a clock) */
export function sceneFrame(): void { if (clock) { sink?.push(['LAB_0E1F', '']); clock.frame(); } }
/** A4-10480 = 0, and its test */
export function clearDelayed(): void { delayed = false; }
export const wasDelayed = (): boolean => delayed;
/** the clock of a full recording (null: the call set of pass 23, without the scene, the round's message lines, the clouds' lines and the equip line) */
export const sceneClock = (): SceneClock | null => clock;

/** the round's message lines and member boxes (round-text.ts), while a view records the round; null otherwise. Text changes no rules memory and draws no random number */
export const say = (): W6RoundText | null => clock?.text ?? null;

/** run `f` with `out` receiving the calls (nested calls keep the outer sink afterwards); `scene`: also run the round's scene clock over them */
export function withPresentation<T>(out: Effect[], f: () => T, scene: SceneClock | null = null): T {
  const was = sink, wasClock = clock; sink = out; clock = scene;
  try { return f(); } finally { sink = was; clock = wasClock; }
}

interface Words { u16(a: number): number; w16(a: number, v: number): void }
/** A4 displacements of the scene's words: the burst per formation cell (2 rows of 5; -1 none), 'play sound 5', the torch frame, the burst counter, the phase */
const SC = { burst: -10478, vanish: -10458, torch: -11736, count: -11734, phase: -15132 } as const;
const S16 = (v: number): number => ((v & 0xffff) ^ 0x8000) - 0x8000;

/**
 * With a `scene` (the engine and the view, game-rules 46) every step is the game's own: the view redraw, the monsters' cels (which draw on the rules'
 * generator), bursts, missiles and the present; `text` receives the round's message lines. Without one (the pass-37 vectors) only the clock and the burst
 * words run.
 *
 * The round's scene as a clock: LAB_0E13 (CODE+0x229e4) is one step, fifteen steps are a frame (phases -3 .. 11). What it does besides drawing is kept in
 * the game's words: the end of a frame (phase -3) plays sound 5 when a burst asked for it, flips the torch frame and counts the burst counter mod 3;
 * phase -1 runs LAB_0D90 for each formation cell: a burst (a monster that vanished, a spell's hit) moves on one picture every third frame and asks for
 * sound 5 at its second. The pictures are not drawn here and no random number is taken.
 */
export class SceneClock {
  steps = 0;
  /** every sound with the steps run before it */
  readonly sounds: { n: number; step: number }[] = [];
  /** the delays run, as [first step, step after the last]: a click or Return ends the one it falls in */
  readonly delays: [number, number][] = [];
  private readonly m: Words;
  private readonly a4: number;
  readonly scene: W6SceneCtx | null;
  text: W6RoundText | null = null;
  constructor(m: Words, a4: number, scene: W6SceneCtx | null = null) { this.m = m; this.a4 = a4; this.scene = scene; }
  private w(d: number): number { return S16(this.m.u16(this.a4 + d)); }
  private set(d: number, v: number): void { this.m.w16(this.a4 + d, v); }
  heard(n: number): void { this.sounds.push({ n, step: this.steps }); }

  /** LAB_0E13 */
  step(): void {
    this.steps++;
    if (this.scene) { roundStep(this.scene, soundCall); return; }
    const phase = this.w(SC.phase);
    if (phase === -3) {
      if (this.w(SC.vanish) === 1) soundCall(5);
      this.set(SC.vanish, 0);
      this.set(SC.torch, (this.w(SC.torch) + 1) % 2);
      this.set(SC.count, (this.w(SC.count) + 1) % 3);
    } else if (phase === -1) {
      for (let row = 0; row < 2; row++) for (let col = 0; col < 5; col++) this.burst(row, col);
    }
    this.set(SC.phase, phase + 1 === 12 ? -3 : phase + 1);
  }
  /** LAB_0D90(row, col); the back row's burst has five pictures, the front row's seven */
  private burst(row: number, col: number): void {
    const at = SC.burst + row * 10 + col * 2, v = this.w(at);
    if (v === -1) return;
    if (this.w(SC.count) === 1 && v === 1) this.set(SC.vanish, 1);
    if (v + row * 10 === 7 || v + row * 10 === 15) { this.set(at, -1); return; }
    if (this.w(SC.count) === 0) this.set(at, v + 1);
  }
  /** LAB_0E1F */
  frame(): void { this.set(SC.phase, -2); do this.step(); while (this.w(SC.phase) !== -2); }
  /** LAB_0E21's n x 10 steps (no key, no click) */
  delay(n: number): void { const from = this.steps; for (let k = S16(n) * 10; k > 0; k--) this.step(); if (this.steps > from) this.delays.push([from, this.steps]); }
  /** a burst starts at a cell (`v` 0; -1 clears it) */
  startBurst(row: number, col: number, v: number): void { this.set(SC.burst + row * 10 + col * 2, v); this.set(SC.count, 0); }
}

/** a delay argument the game computes as A4-18602 (the options' delay word) / k, signed DIVS */
export const delayOf = (w: number, k: number): number => Math.trunc((((w & 0xffff) ^ 0x8000) - 0x8000) / k);

/** the 20 ms tick a delay unit is counted in (hyp: each of LAB_0E21's n x 10 scene steps as one 20 ms tick, as an empty entry of the NPC copy, game-rules 26.4) */
export const DELAY_STEP_MS = 20;
/** the time the calls of a stream take before each sound: [sound, ms from the stream's start] (LAB_0E27 = its LAB_0E21(1)) */
export function soundTimes(stream: readonly Effect[], stepMs = DELAY_STEP_MS): { n: number; atMs: number }[] {
  let t = 0;
  const out: { n: number; atMs: number }[] = [];
  for (const [name, hex] of stream) {
    if (name === 'jt-32634') out.push({ n: parseInt(hex.slice(0, 4), 16), atMs: t });
    else if (name === 'LAB_0E21') t += Math.max(0, (((parseInt(hex.slice(0, 4), 16)) ^ 0x8000) - 0x8000)) * 10 * stepMs;
    else if (name === 'LAB_0E27') t += 10 * stepMs;
  }
  return out;
}
