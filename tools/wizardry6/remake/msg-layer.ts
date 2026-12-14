/**
 * The W6 remake's message layer: the engine's text events played through the game's own printers (msgwin.ts, harness-checked) on the live play screen.
 *  - 'message' with routine 'box' (entity kind 8 and the like): the message box LAB_05B1, page by page; a key wait blinks the corner mark and ends on a click,
 *    Return or Space; a timed pause (`%`, mode 1's end) runs `n` x 5 ticks. Input is held while a box is up (the game waits inside the routine).
 *  - 'message' with routine 'strip' (the zone indicator, LAB_078D): the row-18 line; it stays until a step with no zone message refills the divider
 *    (the leaving branch at CODE+0x13fc4).
 *  - 'bump' / 'locked' / 'bounce': LAB_07A9's row-18 line for `delay` x 5 ticks (bump and bounce: 2; locked: the delay setting / 2), then the divider.
 * A tick is 20 ms (two 10,000 us timer requests, code; the view-redraw ticks are taken as the same length: hyp). The box's `~` sounds and sample loads and
 * LAB_07A9's sound go to `onSound` (the shell's player, remake/sound.ts).
 * Pure (no DOM): the shell view drives it and draws `live`.
 */
import { messageBox, PageWait, stripMessage, stripClear, type W6BoxStep, type W6Ticker } from '../msgwin';
import type { W6Screen, W6PlayWindows } from '../screen';
import { A4 } from './image';
import { stripSound } from './sound';
import type { W6State, W6Event } from './engine';

export const TICK_MS = 20;
export interface W6Live { screen: W6Screen; windows: W6PlayWindows }

interface Box { gen: Generator<W6BoxStep, void, void>; wait?: PageWait; delayTicks?: number }

export class W6MessageLayer {
  private queue: { id: number; mode: number }[] = [];
  private box: Box | null = null;
  private strip: { ticks: number } | null = null;
  private zone: number | null = null;
  private acc = 0;
  readonly ticker: W6Ticker = { tick: 0 };
  /** bumped on every change of the live picture */
  version = 0;
  /** the sound calls of the box (`~` codes: a sample load, then the sound) and of LAB_07A9's lines; `slot` = A4-15098, the sample in slot 14 */
  onSound: ((s: { kind: 'sound' | 'load'; n: number }) => void) | null = null;
  sampleSlot: () => number = () => -1;

  /** a box is up or waiting: the game is inside LAB_05B1 and takes no commands */
  busy(): boolean { return this.box !== null || this.queue.length > 0; }

  /** the engine's events of one frame, in order */
  events(st: W6State, evs: readonly W6Event[], live: W6Live | null): void {
    let zoneSeen = false, stepped = false;
    for (const e of evs) {
      if (e.what === 'message' && e.routine === 'box') this.queue.push({ id: Number(e.id), mode: Number(e.mode ?? 0) });
      else if (e.what === 'message' && e.routine === 'strip') { this.zone = Number(e.id); zoneSeen = true; if (live) { stripMessage(live.screen, live.windows, this.zone, id => st.world.msg?.(id)); this.version++; } }
      else if ((e.what === 'bump' || e.what === 'locked' || e.what === 'bounce') && Number(e.message) > 0 && live) {
        this.onSound?.({ kind: 'sound', n: stripSound(e.what, Number(e.message)) });   // LAB_07A9: the line, then its sound
        stripMessage(live.screen, live.windows, Number(e.message), id => st.world.msg?.(id));
        const delay = e.what === 'locked' ? Math.trunc(st.m.s16(A4 - 18604) / 2) : 2;
        this.strip = { ticks: delay * 5 };
        if (this.strip.ticks <= 0) { this.strip = null; stripClear(live.screen, live.windows); }   // LAB_0784(0) does not wait: the line is refilled at once
        this.version++;
      } else if (e.what === 'step') stepped = true;
    }
    if (stepped && !zoneSeen && this.zone !== null) { this.zone = null; if (live) { stripClear(live.screen, live.windows); this.version++; } }
    if (live) this.start(st, live);
  }

  /** the screen was rebuilt from the engine state: put the zone line back */
  rebuilt(st: W6State, live: W6Live): void {
    if (this.zone !== null) stripMessage(live.screen, live.windows, this.zone, id => st.world.msg?.(id));
    this.version++;
  }

  private start(st: W6State, live: W6Live): void {
    if (this.box || !this.queue.length) return;
    const q = this.queue.shift()!;
    const sound = { slot: this.sampleSlot() };
    this.box = { gen: messageBox(live.screen, live.windows, q.id, q.mode, id => st.world.msg?.(id), { delaySetting: st.m.s16(A4 - 18604), sound }) };
    this.advance(st, live);
  }

  /** run the box routine to its next wait or pause */
  private advance(st: W6State, live: W6Live): void {
    const b = this.box!;
    b.wait = undefined; b.delayTicks = undefined;
    for (;;) {
      const r = b.gen.next();
      this.version++;
      if (r.done) { this.box = null; live.screen.flush(); this.start(st, live); return; }   // the next flush the game does gives the windows back their cells
      if (r.value.kind === 'sound' || r.value.kind === 'load') { this.onSound?.(r.value); continue; }
      if (r.value.kind === 'wait') { b.wait = new PageWait(live.screen, r.value.box, this.ticker); return; }
      if (r.value.kind === 'delay') { b.delayTicks = r.value.n * 5; if (b.delayTicks > 0) return; }
    }
  }

  /** Return, Space or a click: ends a key wait (LAB_0595 takes Return or a mouse click) */
  press(st: W6State, live: W6Live | null): boolean {
    if (!this.box || !live) return this.busy();
    if (this.box.wait) this.advance(st, live);
    return true;
  }

  /** advance the timers by `dtMs` */
  tick(st: W6State, live: W6Live | null, dtMs: number): void {
    if (!live) return;
    this.start(st, live);
    this.acc += Math.min(dtMs, 500);
    while (this.acc >= TICK_MS) {
      this.acc -= TICK_MS;
      if (this.box?.wait) { if (this.box.wait.tick()) this.version++; }
      else if (this.box?.delayTicks !== undefined) { if (--this.box.delayTicks <= 0) this.advance(st, live); }
      else this.ticker.tick = (this.ticker.tick + 1) % 10;
      if (this.strip && --this.strip.ticks <= 0) { this.strip = null; stripClear(live.screen, live.windows); if (this.zone !== null) stripMessage(live.screen, live.windows, this.zone, id => st.world.msg?.(id)); this.version++; }
    }
  }
}
