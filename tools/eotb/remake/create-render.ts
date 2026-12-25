/**
 * The creation screens' drawing calls (`../create-draw.ts`) carried out on the user's pictures: page 0 starts as
 * CHARGEN.CPS, page 2 as CHARGENB.CPS with the empty panel copied into its corner, as the game sets them up.
 */
import type { Op } from '../create-draw.ts';
import type { Image, WallSet } from './draw.ts';
import type { Gfx } from './levels.ts';
import type { CreateView } from './create-screen.ts';

const W = 320, H = 200;

/** text in the game's fonts with their drop shadow (182c:0898); `\r` begins a new line */
export function words(page: Uint8Array, font: Uint8Array, s: string, x: number, y: number, fg: number, bg: number, shadow: boolean): void {
  const height = font[258]!, width = font[259]!;
  const lines = s.split('\r');
  lines.forEach((line, n) => {
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i) & 127, at = font[2 + 2 * c]! | (font[3 + 2 * c]! << 8);
      const put = (dx: number, dy: number, colour: number) => {
        for (let j = 0; j < height; j++) for (let k = 0; k < width; k++) {
          if (!(font[at + j]! & (128 >> k))) continue;
          const px = x + i * width + k + dx, py = y + n * height + j + dy;
          if (px >= 0 && px < W && py >= 0 && py < H) page[py * W + px] = colour;
        }
      };
      if (bg) for (let j = 0; j < height; j++) page.fill(bg, (y + n * height + j) * W + x + i * width, (y + n * height + j) * W + x + (i + 1) * width);
      if (shadow) { put(-1, 0, 12); put(0, 1, 12); put(-1, 1, 12); }
      put(0, 0, fg);
    }
  });
}

/** false when the data was extracted without the creation's pictures */
export function drawCreation(out: Image, set: WallSet, gfx: Gfx, v: CreateView & { frame?: number }): boolean {
  const { CHARGEN: back, CHARGENA: faces, CHARGENB: parts } = gfx.pages, t = gfx.create;
  if (!back || !faces || !parts || !t || !gfx.font || !gfx.font8 || !v.ops.length) return false;
  const pages: Record<number, Uint8Array> = { 0: back.slice(0, W * H), 2: parts.slice(0, W * H) };
  const copy = (sx: number, sy: number, dx: number, dy: number, w: number, h: number, from: number, to: number) => {
    const src = pages[from], dst = pages[to];
    if (!src || !dst) return;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const a = (sy + j) * W + sx + i, b = (dy + j) * W + dx + i;
      if (sx + i < W && dx + i < W && a >= 0 && a < W * H && b >= 0 && b < W * H) dst[b] = src[a]!;
    }
  };
  copy(18 * 8, 64, 0, 0, 20 * 8, 128, 0, 2);
  const shape = (page: number, src: Uint8Array, sx: number, sy: number, w: number, h: number, x: number, y: number) => {
    const dst = pages[page];
    if (!dst) return;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const c = src[(sy + j) * W + sx + i] ?? 0, px = x + i, py = y + j;
      if (c && px >= 0 && px < W && py >= 0 && py < H) dst[py * W + px] = c;
    }
  };
  const face = (page: number, n: number, x: number, y: number) => shape(page, faces, (n % 10) * 32, Math.floor(n / 10) * 32, 32, 32, x, y);
  let font = gfx.font8;
  const draw = (op: Op) => {
    if (op[0] === 'copy') { const [, sx, sy, dx, dy, w, h, from, to] = op; copy(sx * 8, sy, dx * 8, dy, w * 8, h, from, to); }
    else if (op[0] === 'shape') {
      const [, page, kind, id, x, y] = op;
      if (kind === 'button') { const b = t.buttons[id]!; shape(page, parts, b[0]! * 8, b[1]!, b[2]! * 8, b[3]!, x, y); }
      else if (kind === 'face') face(page, id, x, y);
      else if (kind === 'anim') shape(page, parts, id * 32, 0, 32, 32, x, y);
      else face(page, v.portraits[id] ?? 0, x, y);
    } else if (op[0] === 'fill') { const [, x1, y1, x2, y2, c] = op; for (let y = y1; y <= y2 && y < H; y++) pages[0]!.fill(c, y * W + x1, y * W + Math.min(W, x2 + 1)); }
    else if (op[0] === 'font') font = op[1] ? gfx.font! : gfx.font8!;
    else { const [kind, page, s, x, y, fg, bg] = op; if (pages[page]) words(pages[page], font, s, x, y, fg, bg, kind === 'text'); }
  };
  v.ops.forEach(draw);
  const screen = pages[0]!;
  // the turning stars over the box of the member being made (6000:1224; the remake times them by the browser)
  if (v.stars) shape(0, parts, (v.frame ?? 0) * 32, 0, 32, 32, v.stars[0], v.stars[1]);
  if (v.mark) {                                                // the remake's mark for the keys
    const [x, y, w, h] = v.mark;
    for (let i = 0; i < w; i++) for (const j of [0, h - 1]) if (x + i < W && y + j < H) screen[(y + j) * W + x + i] = 15;
    for (let j = 0; j < h; j++) for (const i of [0, w - 1]) if (x + i < W && y + j < H) screen[(y + j) * W + x + i] = 15;
  }
  if (v.at === 'pick' && v.lines.length === 5 && v.lines[4]!.text !== 'PLAY') words(screen, gfx.font, v.lines[4]!.text, 148, 188, 15, 12, true);   // the remake's line
  for (let i = 0; i < W * H; i++) out.data.set([...(set.palette[screen[i]!] ?? [0, 0, 0]), 255], i * 4);
  return true;
}
