/**
 * A spell's picture, played from the program's drawing calls (`../spell-picture.ts`) on screen pages of our own: page 0
 * is what is seen, page 2 the one drawn on. The caller gives the screen as it last stood and the view as it stands now.
 */
import { drawShape, SCREEN_H, SCREEN_W, type BlitShape, type Window } from '../blit';
import { blitFrame, tintRect, tintTable, type PicCall } from '../spell-picture';
import type { Wsa } from '../wsa';
import type { LolView } from './engine';

export interface SpellArt { sparks: [Wsa, Wsa]; heal: BlitShape[]; small: BlitShape[]; /** the third spell's */ balls?: BlitShape[]; /** by file name, as a `load` call says it */ file?(name: string): Wsa | null | undefined }
export interface SpellFrame { screen: Uint8Array; ticks: number; /** how far the view's colours are turned to blue, 0 to 1 */ tone?: number; /** a flash: the red, green and blue bits brightened */ flash?: number }
export interface SpellStage {
  /** the screen before the cast, as colour numbers (not changed) */
  before: Uint8Array;
  /** draws the view as it stands now into page 0 (the program's redraw) */
  view(screen: Uint8Array): void;
  /** draws one member's panel */
  panel(screen: Uint8Array, p: LolView['panels'][number]): void;
  /** the level's tables for see-through colours, and the screen's 256 colours as the VGA has them */
  tlc: Uint8Array | null; palette: ArrayLike<number>;
}

const WHOLE: Window = { x: 0, y: 0, w: SCREEN_W / 8, h: SCREEN_H };

/** the pictures of the list: the screen at every wait and the ticks (of 60 a second) it stays; the last is the end */
export function spellFrames(spell: NonNullable<LolView['spell']>, art: SpellArt, stage: SpellStage): SpellFrame[] {
  const front = stage.before.slice(), back = stage.before.slice(), kept = stage.before.slice();
  const page = (n: number) => (n === 0 ? front : back);
  const tint = tintTable(stage.palette, spell.tint.mul, spell.tint.add);
  const ghost = { rows: stage.tlc, zero: false };
  const out: SpellFrame[] = [];
  let loaded: Wsa | null | undefined, tone = 0, toneTo = 0;
  // what an animation's frames are drawn over: the screen before the first of them (not the frame before)
  let clean: Uint8Array | null = null;
  let current = front;
  const rect = (from: Uint8Array, x: number, y: number, w: number, h: number) => {
    const r = new Uint8Array(w * h);
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) r[row * w + col] = from[(y + row) * SCREEN_W + x + col] ?? 0;
    return r;
  };
  // the program draws into a hidden page and copies one rectangle to the screen: the picture's own size at the place
  // given, not moved by the file's offset (`0845:0d5e`, code). It does not cut at the view's edge
  const shown = (front: Uint8Array, under: Uint8Array, x: number, y: number, w: number, h: number): void => {
    for (let i = 0; i < front.length; i++) {
      const px = i % SCREEN_W, py = (i - px) / SCREEN_W;
      if (px < x || px >= x + w || py < y || py >= y + h) front[i] = under[i]!;
    }
  };
  spell.calls.forEach((call: PicCall, at) => {
    const [op, ...a] = call as [string, ...number[]];
    if (op === 'keep') { kept.set(front); back.set(front); }
    else if (op === 'back') { page(a[0]!).set(kept); clean = null; }
    else if (op === 'page') current = page(a[0]!);
    else if (op === 'view') { stage.view(front); clean = null; }
    else if (op === 'ball') {                           // one falling ball of spell 3 on the screen as it was
      const [n, x, y, flags, sw, sh] = a as [number, number, number, number, number, number];
      const s = art.balls?.[n];
      if (s) drawShape(back, s, x, y, WHOLE, false, null, sw, sh, null, flags & 0x1000 ? ghost : null);
    } else if (op === 'flip') { out.push({ screen: back.slice(), ticks: 1, tone }); back.set(kept); }
    else if (op === 'wait') out.push({ screen: front.slice(), ticks: a[0]!, tone });
    else if (op === 'frame') {                          // one frame over the clean view, three ticks (spells 8 and 9)
      const w = loaded, under: Uint8Array = (clean ??= front.slice()), frame = w?.frames[a[0]! % w.frames.length];
      front.set(under);
      if (w && frame) blitFrame(front, frame, w.width, w.height, a[1]! + w.x, w.y, stage.tlc);
      shown(front, under, 0x70, 0, 0xb0, 0x78);        // the program copies the view's rectangle
      out.push({ screen: front.slice(), ticks: 3, tone });
    } else if (op === 'flash') out.push({ screen: front.slice(), ticks: 4, tone, flash: a[0]! });
    else if (op === 'load') loaded = art.file?.(String(a[0]));
    else if (op === 'tone') toneTo = String(a[0]) === 'blue' ? 1 : 0;
    else if (op === 'fade') {
      // the palette goes over in steps (the program's `2d1b:06f9`, by the timer)
      const from = tone, ticks = a[0]!;
      for (let t = 4; t <= ticks; t += 4) out.push({ screen: front.slice(), ticks: 4, tone: from + (toneTo - from) * (t / ticks) });
      tone = toneTo;
    } else if (op === 'anim') {
      const [from, to, ticks, x, y, restore] = a as [number, number, number, number, number, number];
      const w = loaded, under: Uint8Array = (clean ??= front.slice());
      // (`0845:0d5e`: the first frame always; `to` is left out going up and is the last going down)
      for (let f = from, up = from <= to; w;) {
        const frame = w.frames[f % w.frames.length];
        if (frame) {
          front.set(under);
          blitFrame(front, frame, w.width, w.height, x + w.x, y + w.y, stage.tlc);
          shown(front, under, x, y, w.width, w.height);
          out.push({ screen: front.slice(), ticks: Math.max(1, ticks), tone });
        }
        if (up ? ++f >= to : --f < to) break;
      }
      if (restore) front.set(under);
    }
    else if (op === 'copy') {
      const [x, y, dx, dy, w, h, src, dst] = a as [number, number, number, number, number, number, number, number];
      const from = rect(page(src), x, y, w, h), to = page(dst);
      for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
        const px = dx + col, py = dy + row;
        if (px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) to[py * SCREEN_W + px] = from[row * w + col]!;
      }
    } else if (op === 'wsa') {
      const w = art.sparks[a[0]! - 1], frame = w?.frames[a[1]!];
      if (w && frame) blitFrame(back, frame, w.width, w.height, a[2]! + w.x, a[3]! + w.y, stage.tlc);
    } else if (op === 'shape') {
      const s = art.heal[a[0]!];
      if (s) drawShape(back, s, a[1]!, a[2]!, WHOLE, false, null, 0x100, 0x100, null, ghost);
    } else if (op === 'fill') {
      for (let y = 0; y < 32; y++) back.fill(0, y * SCREEN_W, y * SCREEN_W + 32);
    } else if (op === 'small') {
      const s = art.small[a[0]!];
      if (s) drawShape(back, s, 0, 0, WHOLE, false, null, 0x100, 0x100);
    } else if (op === 'tint') tintRect(back, rect(back, 0, 0, a[2]!, a[3]!), a[0]!, a[1]!, a[2]!, a[3]!, tint);
    else if (op === 'panel') { const p = spell.panels[at]; if (p) stage.panel(current, p); }
  });
  out.push({ screen: front.slice(), ticks: 0, tone });
  return out;
}
