/**
 * The treasure module's time (victory lines, chest, hand-out) for the shell view (game-rules 40, 41): which point of the replay (chest-run.ts) is on screen. The engine runs the
 * game's pauses LAB_1B62 at once; here each new one is played, a pass every `PASS_MS` (two 10 ms timer requests, as the other wait loops),
 * with the sounds made before it. At an input wait the idle passes move the chest picture. Display only: nothing here reaches the engine.
 * Pure (no DOM).
 */
import { chestDeps, type W6State } from './engine';
import { runChest, type ChestPreview, type ChestRun, type ChestScreenInfo } from './chest-run';
import type { Mem } from '../combat';
import { UndoMem } from './npc-view';

export const PASS_MS = 20;
/** the passes between two pictures of an input wait (the game draws on every tenth) and the pictures after which they repeat (6 of the chest, 4 of the page mark) */
const FRAME_PASSES = 10, CYCLE = 12;

export interface ChestReplay { info: ChestScreenInfo; undo: [number, number][] }

/** the engine state as it was before the screen's commit, for the replay of its last command */
function stateBefore(st: W6State, r: ChestReplay): W6State {
  const m = new UndoMem(st.m);
  for (const [a, v] of r.undo) m.w8(a, v);
  return { ...st, m: m as unknown as Mem, mode: 'chest', chest: { screen: r.info, treasure: 0 } };
}

export class W6ChestScene {
  /** after the screen returned: the state its last pauses are replayed on */
  ending: W6State | null = null;
  onSound: ((n: number) => void) | null = null;
  private run: ChestRun | null = null;
  private played = 0;
  private heard = 0;
  private pass = 0;
  private ms = 0;
  private sig = '';

  /** after a command: the replay again; `quiet` (a view made in the middle) plays nothing that came before */
  update(st: W6State, quiet = false): void {
    const info = st.chest!.screen, sig = `${info.rng0.join(',')}:${info.inputs.length}`;
    if (sig === this.sig) return;
    this.sig = sig; this.pass = 0; this.ms = 0;
    this.run = runChest(st.m, info, chestDeps(st));
    if (quiet) { this.played = this.run.pauses.length; this.heard = this.run.fx.length; }
    this.sound();
  }

  finish(st: W6State, r: ChestReplay): void {
    this.ending = stateBefore(st, r);
    this.sig = '';
    this.update(this.ending);
  }

  /** a pause is playing */
  busy(): boolean { return !!this.run && this.played < this.run.pauses.length; }

  /** a click or Return ends the pause (LAB_1B62) */
  skip(): void { if (this.busy()) { this.played++; this.pass = 0; this.sound(); } }

  /** where the screen's replay stops now */
  preview(): ChestPreview {
    if (this.busy()) return { pause: this.played, passes: this.pass + 1 };
    const j = Math.floor(this.pass / FRAME_PASSES);
    return { passes: 1 + FRAME_PASSES * (j < 2 ? j : 2 + ((j - 2) % CYCLE)) };
  }

  /** advance; true when the picture may have changed */
  tick(dtMs: number): boolean {
    this.ms = Math.min(this.ms + dtMs, 200);
    let changed = false;
    while (this.ms >= PASS_MS) {
      this.ms -= PASS_MS;
      this.pass++;
      if (this.busy()) {
        changed = true;
        if (this.pass >= this.run!.pauses[this.played]!.n) { this.played++; this.pass = 0; this.sound(); }
      } else if (this.pass % FRAME_PASSES === 0) changed = true;
    }
    return changed;
  }

  /** the sounds up to the pause now playing (all of them when none is) */
  private sound(): void {
    const r = this.run!;
    const to = this.busy() ? r.pauses[this.played]!.at : r.fx.length;
    for (; this.heard < to; this.heard++) {
      const [name, hex] = r.fx[this.heard]!;
      if (name === 'jt-32634') this.onSound?.(parseInt(hex.slice(0, 4), 16));
    }
  }
}
