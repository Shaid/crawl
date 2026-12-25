/**
 * The party's drawing calls onto two 320 x 200 pages of palette indices, the screen and the one the program composes
 * on. Blits, shapes and positions are the program's; the shape of frames, lines and letters is ours, and the program's
 * tints (poisoned, stone, magic) are not shown.
 */
import type { DrawCall, ShapeRef } from '../party-draw.ts';

export interface PartyArt { pages: Record<string, Uint8Array>; font: Uint8Array | undefined; portraits: number[] }
const W = 320, H = 200;

/** page, column and row in pixels, size of a shape the program cuts from a picture */
function cut(art: PartyArt, s: ShapeRef): [string, number, number, number, number] | null {
  if (s.kind === 'icon') return ['ITEMICN', (s.icon % 20) * 16, Math.floor(s.icon / 20) * 16, 16, 16];
  if (s.kind === 'portrait') {
    const n = art.portraits[s.member] ?? 0;
    return n >= 0 ? ['CHARGENA', (n % 10) * 32, Math.floor(n / 10) * 32, 32, 32] : ['OUTPORTS', (-n - 1) * 32, 0, 32, 32];
  }
  if (s.kind === 'skull') return ['DECORATE', 0, 88, 32, 32];
  if (s.kind === 'down') return ['DECORATE', 32, 88, 32, 32];
  if (s.kind === 'disabled') return ['DECORATE', 64, 88, 32, 16];
  return null;                                                    // the mark of a blow: there is no combat
}

/** `work` is the page the program keeps INVENT.CPS on: the backgrounds of the boxes lie in its bottom rows and the
 * inventory picture at column 22 */
export function paintParty(screen: Uint8Array, work: Uint8Array, art: PartyArt, calls: DrawCall[]): void {
  const rect = (x1: number, y1: number, x2: number, y2: number, c: number) => {
    for (let y = Math.max(0, y1); y <= Math.min(H - 1, y2); y++) for (let x = Math.max(0, x1); x <= Math.min(W - 1, x2); x++) work[W * y + x] = c;
  };
  const write = (s: string, x: number, y: number, color: number, bg: number, shadow: boolean) => {
    const font = art.font;
    if (!font) return;
    const height = font[258]!, width = font[259]!;
    if (bg && !shadow) rect(x, y, x + width * s.length - 1, y + height - 1, bg);
    const put = (dx: number, dy: number, c: number) => {
      for (let i = 0; i < s.length; i++) {
        const at = font[2 + 2 * (s.charCodeAt(i) & 127)]! | (font[3 + 2 * (s.charCodeAt(i) & 127)]! << 8);
        for (let r = 0; r < height; r++) for (let k = 0; k < width; k++) {
          const px = x + dx + i * width + k, py = y + dy + r;
          if (font[at + r]! & (128 >> k) && px >= 0 && px < W && py >= 0 && py < H) work[W * py + px] = c;
        }
      }
    };
    if (shadow) put(-1, 1, 12);
    put(0, 0, color);
  };
  for (const o of calls) {
    if (o.op === 'blit') {
      const [sc, sy, dc, dy, w, h, from, to] = o.args as [number, number, number, number, number, number, number, number];
      const src = (from ? work : screen).slice(), dst = to ? work : screen;
      for (let y = 0; y < h && sy + y < H && dy + y < H; y++) dst.set(src.subarray(W * (sy + y) + 8 * sc, W * (sy + y) + 8 * (sc + w)), W * (dy + y) + 8 * dc);
    } else if (o.op === 'shape') {
      const c = cut(art, o.shape), sheet = c && art.pages[c[0]];
      if (!c || !sheet) continue;
      const [, sx, sy, w, h] = c;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = sheet[W * (sy + y) + sx + x]!;
        if (v && o.x + x < W && o.y + y < H) work[W * (o.y + y) + o.x + x] = v;
      }
    } else if (o.op === 'text') write(o.text, o.x, o.y, o.color, o.bg, !!o.shadow);
    else if (o.op === 'num') write(String(o.value), o.x, o.y, o.color, o.bg, false);
    else if (o.op === 'fill') rect(o.x1, o.y1, o.x2, o.y2, o.color);
    else if (o.op === 'line') rect(o.x1, o.y1, o.x2, o.y2, o.color);
    else if (o.op === 'box') {
      for (const [a, b, c, d] of [[o.x1, o.y1, o.x2, o.y1], [o.x1, o.y2, o.x2, o.y2], [o.x1, o.y1, o.x1, o.y2], [o.x2, o.y1, o.x2, o.y2]] as const) rect(a, b, c, d, o.color);
    } else if (o.op === 'frame') {
      if (o.fill !== 0xffff) rect(o.x1, o.y1, o.x2, o.y2, o.fill);
      rect(o.x1, o.y1, o.x2, o.y1, o.top);
      rect(o.x1, o.y1, o.x1, o.y2, o.top);
      rect(o.x1, o.y2, o.x2, o.y2, o.bottom);
      rect(o.x2, o.y1, o.x2, o.y2, o.bottom);
    }
  }
}
