/**
 * Plays the game's blocking feedback animations (rules-feedback.ts, game-rules 25) in the remake: the gem slide on the options toggle and the flight of a shot or thrown item.
 * The port gives the game's calls with a flip (`present`) after each frame; the game's flip waits for the next vertical blank, so one frame lasts one blank here
 * (20 ms PAL, 1000 / 60 ms NTSC; hyp that each frame is drawn within one blank). Pure apart from the clock the caller passes in.
 *
 * The game draws into a screen it does not clear, so a frame shows what earlier frames left: the gem slide's last frame redraws only the gem and the skull over the
 * panel of the frame before. The remake repaints the whole picture every frame, so `frames()` carries the last panel blit forward into a frame that has none.
 */
import { gemSlide, flight, type FeedbackTables, type FxCall } from '../rules-feedback';
import type { DrawOp } from './panel';

/** split a call list at its flips: frame i = the calls before flip i (buffer copies dropped) */
export function framesOf(calls: readonly FxCall[]): FxCall[][] {
  const out: FxCall[][] = []; let cur: FxCall[] = [];
  for (const c of calls) {
    if (c.f === 'present') { out.push(cur); cur = []; }
    else if (c.f !== 'copy') cur.push(c);
  }
  return out;
}

export class FxPlayer {
  readonly frames: FxCall[][];
  readonly frameMs: number;
  private t = 0;
  constructor(frames: FxCall[][], frameMs = 20) { this.frames = frames; this.frameMs = frameMs; }
  /** advance by `dtMs`; returns the frame now shown, or null once the animation is over */
  advance(dtMs: number): FxCall[] | null { this.t += dtMs; return this.current; }
  get current(): FxCall[] | null { const i = Math.floor(this.t / this.frameMs); return i < this.frames.length ? this.frames[i] : null; }
  get done() { return this.current === null; }
}

/** the gem slide's frames with the panel carried forward (see the header) */
export function gemFrames(T: FeedbackTables, arg: number, skull: number): FxCall[][] {
  const panels = new Set(T.gem.panels.flatMap(p => [p.full, p.tail]));
  let last: FxCall | null = null;
  return framesOf(gemSlide(T, arg, skull)).map(fr => {
    const p = fr.find(c => c.f === 'blit' && panels.has(c.d));
    if (p) { last = p; return fr; }
    return last ? [last, ...fr] : fr;
  });
}

/** the flight's frames: one sprite each, the last one empty (the item gone) */
export const flightFrames = (T: FeedbackTables, item: { kind: 0 | 1 } | { gfx: number }, depth: number, side: number) => framesOf(flight(T, item, depth, side));

const DEPTH = ['near', 'mid', 'far'];
/** a flight frame as draw operations on the throwing-item and floor-item sheets (both generated from the user's bcdfa: sprites/throwing-items, sprites/floor-items) */
export function flightOps(T: FeedbackTables, frame: readonly FxCall[]): DrawOp[] {
  const ops: DrawOp[] = [];
  for (const c of frame) {
    if (c.f === 'blit') {
      const f = T.flight.throwDesc[0] <= c.d && c.d < T.flight.throwDesc[0] + 0xa8 ? 0 : 1;
      const i = (c.d - T.flight.throwDesc[f]) / 28; if (i < 0 || i >= 6 || i % 1) continue;
      ops.push({ k: 'sprite', atlas: 'throw', frame: `${i < 3 ? 'arrow' : 'dagger'}_${DEPTH[i % 3]}_facing${f}`, x: c.x, y: c.y });
    } else if (c.f === 'floor') {
      const i = (c.d - T.flight.floorDesc) / 10; if (i < 0 || i >= 147 || i % 1) continue;   // gfx without a floor graphic (LUT 0xFF): the game blits garbage, the remake nothing
      ops.push({ k: 'sprite', atlas: 'floor', frame: `floor${String(Math.floor(i / 3)).padStart(2, '0')}-d${i % 3}`, x: c.x, y: c.y });
    }
  }
  return ops;
}

/** the item a `flight` UI note names (rules-missile.ts: `kind` for an arrow / dagger, else `gfx`) */
export const flightItem = (e: { kind?: unknown; gfx?: unknown }): { kind: 0 | 1 } | { gfx: number } => (e.kind === 0 || e.kind === 1 ? { kind: e.kind } : { gfx: Number(e.gfx ?? 0) });

/** BCSPEED.EFF as the asset pipeline exports it (`data/bcspeed-effects.json`, from the user's bcdfa): each effect's groups of 6-byte records */
export interface EffectsJson { effects: { index: number; groups: { gfkRecord: number; gfkFrame: number; x: number; y: number }[][] }[] }
/** the glyph's rune (game-rules 27): PlayEffect +0x2558C draws group `group` of effect `effect` statically, every record a 16 x 16 GFK sprite at (x, y) of the screen, in
 *  record order (rules-rune.ts effectGroup, harness; the exported groups are the same runs). A group past the effect's last (the code walks on into the next bytes;
 *  no shipped glyph has one) draws nothing here. */
export function runeOps(E: EffectsJson | null, runes: readonly { effect: number; group: number }[]): DrawOp[] {
  const ops: DrawOp[] = [];
  for (const r of runes) {
    const g = E?.effects.find(e => e.index === r.effect)?.groups[r.group]; if (!g) continue;
    for (const p of g) ops.push({ k: 'sprite', atlas: 'bcspeed', frame: `gfk${String(p.gfkRecord).padStart(2, '0')}_f${p.gfkFrame}`, x: p.x & 0xff, y: p.y & 0xff });
  }
  return ops;
}

