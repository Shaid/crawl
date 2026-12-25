/**
 * The creation screens' drawing calls (`../create-draw.ts`) carried out on the user's pictures: page 0 starts as
 * CHARGEN.CPS, page 2 as CHARGENB.CPS with the empty panel copied into its corner. The calls and places are the
 * program's; the shadow of the letters is ours (as in the first game's remake).
 */
import { words } from '../../eotb/remake/create-render.ts';
import type { CreateTables, Op } from '../create-draw.ts';
import type { CreateView } from './creation.ts';

const W = 320, H = 200;

/** the three creation tables of the program, read with `farReader` (their segments as the file has them) */
export function createTables(far: (segment: number, offset: number) => number): CreateTables {
  const rows = (segment: number, count: number, size: number, stride = size) => Array.from({ length: count }, (_, i) => Array.from({ length: size }, (_, k) => far(segment, stride * i + k)));
  return { buttons: rows(0x242c, 17, 9), rects: rows(0x2428, 16, 4), hits: rows(0x2413, 42, 5, 8) };
}

export interface CreateArt { pages: Record<string, Uint8Array>; font: Uint8Array; small: Uint8Array }

/** the screen as palette indices; `frame` turns the stars */
export function drawCreation(art: CreateArt, t: CreateTables, v: CreateView, frame: number): Uint8Array | null {
  const { CHARGEN: back, CHARGENA: faces, CHARGENB: parts } = art.pages;
  if (!back || !faces || !parts) return null;
  const pages: Record<number, Uint8Array> = { 0: back.slice(0, W * H), 2: parts.slice(0, W * H) };
  const copy = (sx: number, sy: number, dx: number, dy: number, w: number, h: number, from: number, to: number) => {
    const src = pages[from]?.slice(), dst = pages[to];
    if (!src || !dst) return;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (sx + i < W && dx + i < W && sy + j >= 0 && sy + j < H && dy + j >= 0 && dy + j < H) dst[(dy + j) * W + dx + i] = src[(sy + j) * W + sx + i]!;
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
  const face = (page: number, n: number, x: number, y: number) => { if (n >= 0) shape(page, faces, (n % 10) * 32, Math.floor(n / 10) * 32, 32, 32, x, y); };
  let font = art.font;
  const draw = (op: Op) => {
    if (op[0] === 'copy') { const [, sx, sy, dx, dy, w, h, from, to] = op; copy(sx * 8, sy, dx * 8, dy, w * 8, h, from, to); }
    else if (op[0] === 'shape') {
      const [, page, kind, id, x, y] = op;
      if (kind === 'button') { const b = t.buttons[id]!; shape(page, parts, b[0]! * 8, b[1]!, b[2]! * 8, b[3]!, x, y); }
      else if (kind === 'face') face(page, id, x, y);
      else if (kind === 'anim') shape(page, parts, id * 32, 0, 32, 32, x, y);
      else face(page, v.portraits[id] ?? 0, x, y);
    } else if (op[0] === 'fill') { const [, x1, y1, x2, y2, c] = op; for (let y = y1; y <= y2 && y < H; y++) pages[0]!.fill(c, y * W + x1, y * W + Math.min(W, x2 + 1)); }
    else if (op[0] === 'font') font = op[1] ? art.small : art.font;
    else { const [kind, page, s, x, y, fg, bg] = op; if (pages[page]) words(pages[page], font, s, x, y, fg, bg, kind === 'text'); }
  };
  v.ops.forEach(draw);
  const screen = pages[0]!;
  if (v.stars) shape(0, parts, (frame % 10) * 32, 0, 32, 32, v.stars[0], v.stars[1]);
  if (v.mark) {                                                // the remake's mark for the keys
    const [x, y, w, h] = v.mark;
    for (let i = 0; i < w; i++) for (const j of [0, h - 1]) if (x + i < W && y + j < H) screen[(y + j) * W + x + i] = 15;
    for (let j = 0; j < h; j++) for (const i of [0, w - 1]) if (x + i < W && y + j < H) screen[(y + j) * W + x + i] = 15;
  }
  for (const l of v.lines) words(screen, art.font, l.text, l.x, l.y, l.lit ? 9 : 15, 0, true);
  return screen;
}
