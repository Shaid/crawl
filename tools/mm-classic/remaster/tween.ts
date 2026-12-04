/**
 * The remaster's view-only step / turn animations, title-blind (docs/mm-classic-ui-design.md 2.4 rule 4), shared by MM2 (phase A2 round 2) and MM1 (C2 polish):
 * a turn slides the old view out and the new one in, a step zooms; drawn from the frame before the change (picture `prev`, the surface keeps it) and the frame now
 * (`original`) with source-rectangle crops (no clip op). A tween never delays, reorders or drops a command: a key or a click cancels it and goes on unchanged.
 * The off switch is the same for both titles: the `anim on/off` button (`ui:tweens`), the title store's `mmtween`, `?tweens=0|1` (`prefs.ts`).
 *
 * Poses: facing 0-3 = N E S W, x grows east and y grows north in both games (MM2: row 0 is the south edge, checked by a step north; MM1: a step north from the
 * Sorpigal start is y + 1, a step east x + 1, checked on the engine).
 */
import type { Scene } from './scene';

export interface Pose { screen: number; x: number; y: number; facing: number }
export type TweenKind = 'turnLeft' | 'turnRight' | 'forward' | 'back';
export interface Tween { kind: TweenKind; t0: number }
export const TWEEN_MS = 180;

/** the step a pose change was, or null (another screen, a jump, a teleport, a half turn: no tween) */
export function poseTween(a: Pose, b: Pose): TweenKind | null {
  if (a.screen !== b.screen) return null;
  if (a.x === b.x && a.y === b.y) { const d = ((b.facing & 3) - (a.facing & 3) + 4) % 4; return d === 1 ? 'turnRight' : d === 3 ? 'turnLeft' : null; }
  if ((a.facing & 3) !== (b.facing & 3)) return null;
  const [dx, dy] = [[0, 1], [1, 0], [0, -1], [-1, 0]][a.facing & 3], mx = b.x - a.x, my = b.y - a.y;
  return mx === dx && my === dy ? 'forward' : mx === -dx && my === -dy ? 'back' : null;
}

/** the tween state of one remaster screen: the setting, the running tween, the pose last seen */
export class Tweens {
  on = true;
  tween: Tween | null = null;
  private last: Pose | null = null;
  /** note the pose before a frame is drawn (null = not exploring: no tween across it); true = a tween starts now (the surface keeps the frame it drew last as `prev`) */
  observe(pose: Pose | null, now: number): boolean {
    const was = this.last;
    this.last = pose ? { ...pose } : null;
    if (!this.last || !was) { this.tween = null; return false; }
    const kind = this.on ? poseTween(was, this.last) : null;
    if (!kind) { if (was.screen !== this.last.screen || was.x !== this.last.x || was.y !== this.last.y || was.facing !== this.last.facing) this.tween = null; return false; }
    this.tween = { kind, t0: now };
    return true;
  }
  cancel() { this.tween = null; }
  /** at compose time: an animation past its time ends (only with a clock; without one no tween is drawn) */
  settle(now: number | undefined) { if (this.tween && (now === undefined || now - this.tween.t0 >= TWEEN_MS) && now !== undefined) this.tween = null; }
  /** flip the setting (the `ui:tweens` button); returns the new value */
  toggle(): boolean { this.on = !this.on; this.tween = null; return this.on; }
}

type Rect = { x: number; y: number; w: number; h: number };
/** the view window `src` of the frame into `R`; during a tween the frame before the change (`prev`) slides or zooms out of it */
export function drawTweenView(s: Scene, t: Tween | null, now: number | undefined, src: Rect, R: Rect) {
  const p = t && now !== undefined ? Math.max(0, Math.min(1, (now - t.t0) / TWEEN_MS)) : 1;
  if (!t || p >= 1) { s.image('original', src.x, src.y, src.w, src.h, R.x, R.y, R.w, R.h); return; }
  const e = p * p * (3 - 2 * p);   // smoothstep
  if (t.kind === 'turnLeft' || t.kind === 'turnRight') {
    // the old view slides out to the side opposite the turn, the new one in behind it; cropped by source rectangles (no clip op)
    const k = Math.round(src.w * e), dk = (k * R.w) / src.w, right = t.kind === 'turnRight';
    if (src.w - k > 0) s.image('prev', src.x + (right ? k : 0), src.y, src.w - k, src.h, right ? R.x : R.x + dk, R.y, R.w - dk, R.h);
    if (k > 0) s.image('original', src.x + (right ? 0 : src.w - k), src.y, k, src.h, right ? R.x + R.w - dk : R.x, R.y, dk, R.h);
    return;
  }
  // a step: forward zooms into the old view, back zooms the new view out from its centre
  const z = t.kind === 'forward' ? 1 + 0.3 * e : 1.3 - 0.3 * e, sw = src.w / z, sh = src.h / z;
  s.image(t.kind === 'forward' ? 'prev' : 'original', src.x + (src.w - sw) / 2, src.y + (src.h - sh) / 2, sw, sh, R.x, R.y, R.w, R.h);
}

/** the tween switch drawn as a small button with its `ui:tweens` region */
export function drawTweenSwitch(s: Scene, on: boolean, x: number, y: number, theme: { button: string; border: string; dim: string; faint: string }) {
  s.rect(x, y, 68, 18, theme.button, theme.border);
  s.text(x + 34, y + 3, on ? 'anim on' : 'anim off', 11, on ? theme.dim : theme.faint, { align: 'center' });
  s.region('ui:tweens', x, y, 68, 18, on ? 'step and turn animations are on (view only); click to turn them off' : 'step and turn animations are off; click to turn them on');
}
