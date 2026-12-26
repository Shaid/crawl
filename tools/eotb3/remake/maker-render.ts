/**
 * The maker's drawing calls (`maker-draw.ts`) carried out on the user's pictures: page 0 starts as CHARGEN.CPS, page 2
 * as CHARGENB.CPS with the empty panel copied into its corner, the faces come from CHARPICS.BMP. The calls and places
 * are the program's; the shadow of the letters is ours.
 */
import { words } from '../../eotb/remake/create-render.ts';
import type { Op } from './maker-draw.ts';
import type { MakerScreen } from './maker-flow.ts';
import type { MakerData } from './maker.ts';
import { farOf } from './maker.ts';

const W = 320, H = 200;
export interface MakerArt { back: Uint8Array; parts: Uint8Array; faces: Uint8Array; font: Uint8Array; small: Uint8Array; palette: Uint8Array }

/** face `n` of the shape file: a height and width, then rows of runs; a skipped pixel stays */
function face(file: Uint8Array, n: number, put: (x: number, y: number, c: number) => void): void {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (n < 0 || n >= v.getUint16(4, true)) return;
  let p = v.getUint32(6 + 4 * n, true) + 4;
  while (p < file.length) {
    const y = file[p++]!;
    if (y === 0xff) return;
    for (let last = false; !last;) {
      const x = v.getUint16(p, true), bytes = file[p + 3]!;
      last = x >= 0x8000;
      p += 4;
      let at = x & 0x7fff;
      for (const end = p + bytes; p < end;) {
        const c = file[p++]!, count = (c >> 1) + 1;
        if (c & 1) { const colour = file[p++]!; for (let i = 0; i < count; i++) put(at++, y, colour); }
        else for (let i = 0; i < count; i++) put(at++, y, file[p++]!);
      }
    }
  }
}

export function drawMaker(art: MakerArt, data: MakerData, v: MakerScreen, frame: number): Uint8Array {
  const far = farOf(data);
  const button = (n: number) => Array.from({ length: 4 }, (_, k) => far(0x2367, 9 * n + k));
  const pages: Record<number, Uint8Array> = { 0: art.back.slice(0, W * H), 2: art.parts.slice(0, W * H) };
  const copy = (sx: number, sy: number, dx: number, dy: number, w: number, h: number, from: number, to: number) => {
    const src = pages[from]?.slice(), dst = pages[to];
    if (!src || !dst) return;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (sx + i < W && dx + i < W && sy + j >= 0 && sy + j < H && dy + j >= 0 && dy + j < H) dst[(dy + j) * W + dx + i] = src[(sy + j) * W + sx + i]!;
    }
  };
  copy(18 * 8, 64, 0, 0, 20 * 8, 128, 0, 2);
  const set = (page: number, x: number, y: number, c: number) => { const d = pages[page]; if (d && x >= 0 && x < W && y >= 0 && y < H) d[y * W + x] = c; };
  const shape = (page: number, sx: number, sy: number, w: number, h: number, x: number, y: number) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const c = art.parts[(sy + j) * W + sx + i] ?? 0;
      if (c) set(page, x + i, y + j, c);
    }
  };
  let font = art.font;
  const draw = (op: Op) => {
    if (op[0] === 'copy') { const [, sx, sy, dx, dy, w, h, from, to] = op; copy(sx * 8, sy, dx * 8, dy, w * 8, h, from, to); }
    else if (op[0] === 'shape') {
      const [, page, kind, id, x, y] = op;
      if (kind === 'button') { const b = button(id); shape(page, b[0]! * 8, b[1]!, b[2]! * 8, b[3]!, x, y); }
      else shape(page, id * 32, 0, 32, 32, x, y);
    } else if (op[0] === 'face') { const [, page, n, x, y] = op; face(art.faces, n, (i, j, c) => set(page, x + i, y + j, c)); }
    else if (op[0] === 'fill') { const [, x1, y1, x2, y2, c] = op; for (let y = y1; y <= y2 && y < H; y++) pages[0]!.fill(c, y * W + x1, y * W + Math.min(W, x2 + 1)); }
    else if (op[0] === 'font') font = op[1] ? art.small : art.font;
    else { const [kind, page, s, x, y, fg, bg] = op; if (pages[page]) words(pages[page], font, s, x, y, fg, bg, kind === 'text'); }
  };
  v.ops.forEach(draw);
  const screen = pages[0]!;
  if (v.stars) shape(0, (frame % 10) * 32, 0, 32, 32, v.stars[0], v.stars[1]);
  if (v.mark) {
    const [x, y, w, h] = v.mark;
    for (let i = 0; i < w; i++) for (const j of [0, h - 1]) set(0, x + i, y + j, 15);
    for (let j = 0; j < h; j++) for (const i of [0, w - 1]) set(0, x + i, y + j, 15);
  }
  for (const l of v.lines) words(screen, art.font, l.text, l.x, l.y, 15, 0, true);
  return screen;
}
