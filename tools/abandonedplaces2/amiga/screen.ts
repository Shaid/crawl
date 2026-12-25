/**
 * Abandoned Places 2 (Amiga): the game's own play screen, composed as 320 x 200 colour indices (0-63,
 * extra half-brite). What is drawn where is `main`'s redraw table (0x145F8: portraits 0x1D7A, hands
 * 0x1DD0, gauges 0x1C18), its coordinate tables (0x150F8, 0x1512C) and the compass sprite (0x3238).
 * Checked pixel for pixel against those routines (`__tests__/screen.test.ts`, vectors from
 * `oracle/screen.py`).
 */
export const W = 320, H = 200;

/** A decoded image: one value a pixel, `mask` 0 where the screen stays. */
export interface Image { w: number; h: number; px: Uint8Array; mask?: Uint8Array;
  /** where the record places the image relative to the point it is drawn at (def words 2, 3) */
  dx?: number; dy?: number }

/** A character: its box cut from the font image, placed by dx, dy; the pen moves `advance`. */
export interface Glyph extends Image { advance: number }

export interface ScreenArt {
  /** `display.bpl`, the frame */
  frame: Image;
  /** `plheads`: 5-plane portraits */
  heads: Image[];
  /** `icons`: 16 x 16, 4 planes */
  icons: Image[];
  /** `pleffect`: 0 and up, overlays on a portrait or hand */
  effects: Image[];
  /** `chrset1.bpl` cut by `chrset1.fnt`, by character code */
  font: Glyph[];
  /** `dispadd`: 1 a worn place, 3 the sheet's ground, 4 the figure, 5 the close mark */
  sheet: Image[];
}

export interface Gauge { now: number; max: number }
export interface ScreenMember {
  /** record word 0 */
  head: number;
  dead: boolean;
  /** icon numbers of the left and right hand (`handIcon`) */
  hands: [number, number];
  /** the hand is still recovering */
  busy: [boolean, boolean];
  /** the four bars, in the game's order: record words 0x126, 0x124, 0x122, 0x11E over 0x110 .. 0x108 */
  gauges: [Gauge, Gauge, Gauge, Gauge];
}
export interface ScreenState {
  /** by marching position */
  members: ScreenMember[];
  /**
   * The position whose portrait is framed (the leader, 0x80F8), or -1. The frame is a line blit, which
   * the harness does not run: its place and colour are read from 0x31DC (code grade).
   */
  leader: number;
  facing: number;
  /** the right panel shows the leader's carried places (mode 0x80F2 = 1): 25 icons in `items.ts` order, null empty */
  pack?: (number | null)[] | null;
}

/** right panel: its ground (`dispadd` 0) and the 25 carried places in `items.ts` order (0x1EB0, five a row) */
const PANEL: [number, number] = [200, 8];
export const packPlace = (i: number): [number, number] => [206 + 21 * (i % 5), 20 + 21 * Math.floor(i / 5)];

export const PORTRAIT: [number, number][] = [[51, 137], [108, 137], [51, 162], [108, 162]];
export const HAND: [number, number][] = [[5, 140], [30, 140], [144, 140], [169, 140], [5, 165], [30, 165], [144, 165], [169, 165]];
const GAUGE: [number, number][] = [[84, 138], [98, 138], [84, 163], [98, 163]];
const COMPASS: [number, number] = [280, 138];
const BARS_ICON = 17, COMPASS_ICON = 7, BARE_HAND_ICON = 15, THING_ICON = 75;
const EFFECT_DEAD = 1, EFFECT_BUSY = 3, LEADER_COLOUR = 0x13;

/** The icon a hand shows: the thing's (description word 2), or the bare hand of that side. */
export const handIcon = (thing: number, descriptionWord2: number, hand: 0 | 1): number => (thing ? descriptionWord2 + THING_ICON : BARE_HAND_ICON + hand);

export type Colouring = (v: number, i: number) => number | null;
/** Draw an image at a point of a picture `width` pixels wide (the height follows from its length). */
export function paint(out: Uint8Array, image: Image | undefined, x: number, y: number, colour: Colouring, width = W): void {
  if (!image) return;
  const height = out.length / width;
  for (let j = 0; j < image.h; j++) {
    const sy = y + (image.dy ?? 0) + j;
    if (sy < 0 || sy >= height) continue;
    for (let i = 0; i < image.w; i++) {
      const sx = x + (image.dx ?? 0) + i, at = j * image.w + i;
      if (sx < 0 || sx >= width) continue;
      const c = colour(image.px[at]!, at);
      if (c !== null) out[sy * width + sx] = c;
    }
  }
}
/** `dispadd` and `pleffect` pictures: the fifth image plane is the half-brite plane, colours 16-31. */
export const half = (image: Image | undefined): Colouring => (v, i) => (image?.mask && !image.mask[i] ? null : 16 + (v & 15) + (v & 16 ? 32 : 0));

export const LINE_HEIGHT = 11, INK = 0x1c;
/** Draw a message at a point: `\l` new line, `\c` and a byte a colour, `\n` the end. */
export function drawText(out: Uint8Array, font: Glyph[], text: string, x: number, y: number, ink = INK, width = W): void {
  let cx = x, cy = y, colour = ink;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\\') {
      const code = text[++i];
      if (code === 'n') return;
      if (code === 'l') { cx = x; cy += LINE_HEIGHT; } else if (code === 'c') colour = text.charCodeAt(++i);
      continue;
    }
    const glyph = font[c.charCodeAt(0) & 127];
    if (!glyph) continue;
    paint(out, glyph, cx, cy, (v) => (v ? colour : null), width);
    cx += glyph.advance;
  }
}
export const textWidth = (font: Glyph[], text: string): number => [...text].reduce((n, c) => n + (font[c.charCodeAt(0) & 127]?.advance ?? 0), 0);
/** Icons and sprites: four planes on colours 16-31, value 0 transparent. */
const sprite = (v: number): number | null => (v ? 16 + v : null);

function fill(out: Uint8Array, x: number, y: number, w: number, h: number, c: number): void {
  for (let j = 0; j < h; j++) out.fill(c, (y + j) * W + x, (y + j) * W + x + w);
}

/** lines of a gauge */
export const GAUGE_LINES = 22;
/** The top line of a bar, -1 for none: the quotient, one less on a remainder under half (0x1C50). */
export function level(g: Gauge): number {
  const max = g.max || 1, scaled = GAUGE_LINES * g.now;
  const q = Math.floor(scaled / max), r = scaled % max;
  return r * 2 >= max ? q : q - 1;
}

export function composeScreen(art: ScreenArt, s: ScreenState): Uint8Array {
  const out = art.frame.px.slice();
  s.members.forEach((m, position) => {
    const [x, y] = PORTRAIT[position]!;
    const head = art.heads[m.head];
    paint(out, head, x, y, half(head));
    if (position === s.leader) {
      // a one-pixel outline just inside the portrait
      fill(out, x + 1, y + 1, 30, 1, LEADER_COLOUR);
      fill(out, x + 1, y + 22, 30, 1, LEADER_COLOUR);
      fill(out, x + 1, y + 1, 1, 22, LEADER_COLOUR);
      fill(out, x + 30, y + 1, 1, 22, LEADER_COLOUR);
    }
    if (m.dead) paint(out, art.effects[EFFECT_DEAD], x, y, half(art.effects[EFFECT_DEAD]));
    for (const hand of [0, 1] as const) {
      const at = HAND[2 * position + hand]!;
      fill(out, at[0], at[1], 16, 16, 0);
      paint(out, art.icons[m.hands[hand]], at[0], at[1], sprite);
      if (m.busy[hand]) paint(out, art.effects[EFFECT_BUSY], at[0], at[1], half(art.effects[EFFECT_BUSY]));
    }
  });
  // the gauges are sprites: each line is a line of one icon, chosen by which bars reach it
  s.members.forEach((m, position) => {
    const [x, y] = GAUGE[position]!;
    const bars = art.icons[BARS_ICON]!;
    const levels = m.gauges.map(level);
    for (let line = 0; line < GAUGE_LINES; line++) {
      const row = levels.reduce((n, l, i) => n | (l >= GAUGE_LINES - 1 - line ? 1 << i : 0), 0);
      for (let i = 0; i < 16; i++) {
        const c = sprite(bars.px[row * 16 + i]!);
        if (c !== null) out[(y + line) * W + x + i] = c;
      }
    }
  });
  if (s.pack) {
    const ground = art.sheet[0]!, box = art.sheet[1]!;
    paint(out, ground, PANEL[0], PANEL[1], half(ground));
    for (let i = 0; i < 25; i++) {
      const [x, y] = packPlace(i);
      paint(out, box, x - 1, y - 1, half(box));
      const icon = s.pack[i];
      fill(out, x, y, 16, 16, 0);
      if (icon !== null && icon !== undefined) paint(out, art.icons[icon], x, y, sprite);
    }
  }
  paint(out, art.icons[COMPASS_ICON + (s.facing & 3)], COMPASS[0], COMPASS[1], sprite);
  return out;
}

/** The art as it is stored in `engine/engine.json`: each image's sizes and its bytes in base64. */
export interface PackedImage { w: number; h: number; dx?: number; dy?: number; advance?: number; px: string; mask?: string }
export type PackedArt = { [K in keyof ScreenArt]: ScreenArt[K] extends Image ? PackedImage : PackedImage[] };
const b64 = (a: Uint8Array): string => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]!); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pack = (i: Image & { advance?: number }): PackedImage => ({ ...i, px: b64(i.px), mask: i.mask && b64(i.mask) });
const unpack = <T extends Image>(p: PackedImage): T => ({ ...p, px: unb64(p.px), mask: p.mask ? unb64(p.mask) : undefined }) as unknown as T;
export const packArt = (a: ScreenArt): PackedArt => ({ frame: pack(a.frame), heads: a.heads.map(pack), icons: a.icons.map(pack), effects: a.effects.map(pack), font: a.font.map(pack), sheet: a.sheet.map(pack) });
export const unpackArt = (a: PackedArt): ScreenArt => ({ frame: unpack(a.frame), heads: a.heads.map((i) => unpack(i)), icons: a.icons.map((i) => unpack(i)), effects: a.effects.map((i) => unpack(i)), font: a.font.map((i) => unpack<Glyph>(i)), sheet: a.sheet.map((i) => unpack(i)) });
