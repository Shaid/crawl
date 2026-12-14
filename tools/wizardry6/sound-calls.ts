/**
 * Wizardry 6 (Amiga): the combat round's presentation calls as the ported rules make them (game-rules 28, w6-sound-combat-calls). The round ports were harnessed
 * with the sound player and the delays stubbed, so their footprints do not include them; the call points are marked here at the place the game's code calls:
 *  - the sound player JT -32634 = CODE+0xc86 (`soundCall(n)`, effect ['jt-32634', n]);
 *  - the delay LAB_0E21(n) (CODE+0x22afa: n x 10 steps of the round's scene, ended early by a click or Return) (`delayCall(n)`, ['LAB_0E21', n]);
 *  - LAB_0E27(n) (CODE+0x22b52: a window line, then LAB_0E21(1)) (`delay27(n)`, ['LAB_0E27', n]).
 * While a sink is set (`withPresentation`) the ports also pass their logged effects through `note`, so the sink holds the whole call stream in the game's
 * order (the shape of `oracle/combat_sound.py`'s vectors). Without a sink the calls do nothing and the ports read nothing more, so their footprints and
 * effect lists are unchanged.
 */
import type { Effect } from './combat.ts';

let sink: Effect[] | null = null;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** true while a sink is set: the ports read the words their presentation calls need only then */
export const presenting = (): boolean => sink !== null;
/** a logged effect of a port (attack, set_status, weapon_proc, ...) in call order */
export function note(e: Effect): void { sink?.push(e); }
/** JT -32634(n) */
export function soundCall(n: number): void { sink?.push(['jt-32634', hex16(n)]); }
/** LAB_0E21(n) */
export function delayCall(n: number): void { sink?.push(['LAB_0E21', hex16(n)]); }
/** LAB_0E27(n): its window line, then LAB_0E21(1) */
export function delay27(n: number): void { sink?.push(['LAB_0E27', hex16(n)]); }

/** run `f` with `out` receiving the calls (nested calls keep the outer sink afterwards) */
export function withPresentation<T>(out: Effect[], f: () => T): T {
  const was = sink; sink = out;
  try { return f(); } finally { sink = was; }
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
