/**
 * The end of the game on screen: `../finale.ts`'s rows (which are the program's own requests) carried out on pages of
 * palette indices at the program's pace of one tick per 55 ms. The data come from `ending.json`, the user's own.
 * Ours (*code*, not compared with the program): how the screen driver's requests look (the page wipe is a plain copy,
 * the fades are stepped linearly) and that the script does not wait for the music's beat marks, as the program does not
 * with another sound device than AdLib. The program cannot be skipped; Escape here runs to the last screen (ours).
 */
import { words } from '../../eotb/remake/create-render.ts';
import type { EndingData, Pal, Row } from '../finale.ts';

export type Colour = [number, number, number];
export interface EndingAssets { data: EndingData; pictures: Record<string, Uint8Array>; palettes: Colour[][]; own: Record<string, Colour[]> }
export interface EndingJson { data: EndingData; pictures: Record<string, string>; palettes: string[]; own: Record<string, string> }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const vga = (v: number) => ((v & 0x3f) << 2) | (v & 3);
const colours = (s: string): Colour[] => { const p = unb64(s); return Array.from({ length: 256 }, (_, i): Colour => [vga(p[3 * i]!), vga(p[3 * i + 1]!), vga(p[3 * i + 2]!)]); };
export const parseEnding = (j: EndingJson): EndingAssets => ({
  data: j.data,
  pictures: Object.fromEntries(Object.entries(j.pictures).map(([n, s]) => [n, unb64(s)])),
  palettes: j.palettes.map(colours),
  own: Object.fromEntries(Object.entries(j.own).map(([n, s]) => [n, colours(s)])),
});

export interface EndingArt {
  font8: Uint8Array; font6: Uint8Array;
  /** draws the face of the `k`-th member still standing into a 32 x 32 box */
  faces: ((page: Uint8Array, x: number, y: number) => void)[];
}
export interface EndingSound { use(set: string): void; request(sound: number): void }

const W = 320, H = 200;
const s16 = (v: number) => (v << 16) >> 16;

interface Box { x: number; y: number; w: number; h: number; pixels: Uint8Array }

export class EndingPlayer {
  readonly pages = Array.from({ length: 8 }, () => new Uint8Array(W * H));
  /** the colours on screen */
  shown: Colour[];
  done = false;
  private loaded: Colour[];
  private keep: Colour[][];
  /** `loaded` is the program's current palette buffer, `shown` what its uploads put on screen */
  private at = 0;
  private wait = 0;
  private fade: { from: Colour[]; to: Colour[]; t: number; ticks: number } | null = null;
  /** a fade that goes on under the waits: one step of `speed` (of 63) every third tick */
  private drift: { to: Colour[]; speed: number; t: number } | null = null;
  private dim: { index: number; speed: number } | null = null;
  private shapes = new Map<string, Box>();
  private page = 0;
  private font = 8;
  private colour = 15;
  private face = 0;

  private rows: Row[]; private assets: EndingAssets; private art: EndingArt; private sound: EndingSound | null;
  constructor(rows: Row[], assets: EndingAssets, art: EndingArt, palette: Colour[], sound: EndingSound | null = null) {
    this.rows = rows; this.assets = assets; this.art = art; this.sound = sound;
    this.shown = palette.map(c => [...c] as Colour);
    this.loaded = palette.map(c => [...c] as Colour);
    this.keep = assets.palettes.slice();
  }

  /** the screen's palette indices */
  get screen(): Uint8Array { return this.pages[0]!; }

  /** run to the last screen */
  skip(): void {
    for (let i = 0; i < 100000 && !this.done; i++) this.tick(true);
  }

  tick(fast = false): void {
    if (this.dim) {
      const c = this.shown[this.dim.index]!, step = fast ? 255 : this.dim.speed * 4;
      this.shown[this.dim.index] = c.map(v => Math.max(0, v - step)) as Colour;
      if (this.shown[this.dim.index]!.every(v => !v)) this.dim = null;
      return;
    }
    if (this.fade) {
      const f = this.fade;
      f.t = fast ? f.ticks : f.t + 1;
      const k = Math.min(1, f.t / Math.max(1, f.ticks));
      this.shown = f.from.map((c, i) => c.map((v, n) => Math.round(v + (f.to[i]![n]! - v) * k)) as Colour);
      if (k >= 1) this.fade = null;
      return;
    }
    if (this.wait > 0) {
      this.wait = fast ? 0 : this.wait - 1;
      const d = this.drift;
      if (d && ++d.t % 3 === 0) {
        let moved = false;
        const step = d.speed * 4;
        this.shown = this.shown.map((c, i) => c.map((v, n) => {
          const to = d.to[i]![n]!;
          if (v !== to) moved = true;
          return v < to ? Math.min(to, v + step) : Math.max(to, v - step);
        }) as Colour);
        if (!moved) this.drift = null;
      }
      if (this.wait > 0 || fast) return;
    }
    while (this.at < this.rows.length) {
      if (this.run(this.rows[this.at++]!, fast)) return;
    }
    this.done = true;
  }

  private palette(p: Pal): Colour[] {
    return p === 'cur' ? this.loaded : typeof p === 'number' ? this.keep[p]! : this.shown;
  }

  /** carry out one row; true when it takes time */
  private run(r: Row, fast: boolean): boolean {
    switch (r[0]) {
      case 'wait': case 'frame': this.wait = r[1]; return r[1] > 0;
      case 'sound': if (!fast) this.sound?.request(r[1]); return false;
      case 'sounds': this.sound?.use(r[1]); return false;
      case 'load': {
        const picture = this.assets.pictures[r[1]];
        if (picture) { this.pages[r[2] & 7]!.set(picture); this.pages[r[3] & 7]!.set(picture); }
        this.page = r[2] & 7;
        const own = this.assets.own[r[1]];
        if (own) this.loaded = own;
        return false;
      }
      case 'shape.cut': {
        const [, x, y, w, h] = r, src = this.pages[this.page]!;
        const pixels = new Uint8Array(w * 8 * h);
        for (let j = 0; j < h; j++) pixels.set(src.subarray((y + j) * W + x * 8, (y + j) * W + x * 8 + w * 8), j * w * 8);
        this.shapes.set([x, y, w, h].join(), { x, y, w: w * 8, h, pixels });
        return false;
      }
      case 'copy.page': this.pages[r[2] & 7]!.set(this.pages[r[1] & 7]!); return false;
      case 'palette': {
        // 0x71A7B: to the screen (and the program's shadow of it); the program's current buffer stays
        this.shown = this.palette(r[1]).map(c => [...c] as Colour); this.drift = null;
        return false;
      }
      case 'palette.copy': this.loaded = this.palette(r[1]).map(c => [...c] as Colour); return false;   // 'other' is the shadow
      case 'palette.take': this.loaded = this.keep[r[1]]!; return false;
      case 'palette.black': this.keep[r[1]] = this.loaded.map((): Colour => [0, 0, 0]); return false;
      case 'fade': {
        const from = r[1] === 'cur' ? this.shown : this.palette(r[1]);
        this.drift = null;
        this.fade = { from: from.map(c => [...c] as Colour), to: this.palette(r[2]), t: 0, ticks: r[3] };
        return true;
      }
      case 'fade.start': this.loaded = this.palette(r[1]); this.drift = { to: this.loaded, speed: r[2], t: 0 }; return false;
      case 'text.colour': this.colour = r[1]; return false;
      case 'colours': this.shown[r[1]] = [...this.loaded[this.colour]!] as Colour; return false;
      case 'fade.colour': this.dim = { index: r[1], speed: r[2] }; return true;
      case 'clear': {
        const [x, y, w, h] = this.assets.data.windows[r[1]]!;
        for (let j = y; j < Math.min(H, y + h); j++) this.screen.fill(0, j * W + x * 8, j * W + (x + w) * 8);
        return false;
      }
      case 'font': this.font = r[1]; return false;
      case 'print': {
        const [, text, x, y, colour] = r;
        // the narration goes to the screen in colour 255, the credits to their work page
        const scroll = colour !== 0xff;
        words(this.pages[scroll ? 6 : 0]!, scroll && this.font === 6 ? this.art.font6 : this.art.font8, text, s16(x), s16(y), colour, 0, false);
        return false;
      }
      case 'copy': case 'copy.wipe': {
        const a = r.slice(1) as number[];
        if (r[0] === 'copy') this.copy(s16(a[0]!) * 8, s16(a[1]!), s16(a[2]!) * 8, s16(a[3]!), a[4]! * 8, a[5]!, a[6]! & 7, a[7]! & 7);
        else this.copy(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, a[6]! & 7, a[7]! & 7);
        return false;
      }
      case 'draw': this.draw(r.slice(1) as number[]); return false;
      default: return false;                                     // beat: not waited for
    }
  }

  private copy(sx: number, sy: number, dx: number, dy: number, w: number, h: number, from: number, to: number): void {
    const src = from === to ? this.pages[from]!.slice() : this.pages[from]!, dst = this.pages[to]!;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = sx + i, y = sy + j, u = dx + i, v = dy + j;
      if (x >= 0 && x < W && y >= 0 && y < H && u >= 0 && u < W && v >= 0 && v < H) dst[v * W + u] = src[y * W + x]!;
    }
  }

  private draw([page, sx, sy, w, h, x, y, flags]: number[]): void {
    const target = this.pages[page! & 7]!;
    const [wx, wy, ww, wh] = flags ? this.assets.data.windows[flags]! : [0, 0, W / 8, H];
    if (!w) { this.art.faces[this.face++]?.(target, x!, y!); return; }
    const box = this.shapes.get([sx, sy, w, h].join());
    if (!box) return;
    const left = wx * 8 + s16(x!), top = wy + s16(y!);
    for (let j = 0; j < box.h; j++) for (let i = 0; i < box.w; i++) {
      const v = box.pixels[j * box.w + i]!, u = left + i, t = top + j;
      if (v && u >= wx * 8 && u < (wx + ww) * 8 && u < W && t >= wy && t < wy + wh && t < H) target[t * W + u] = v;
    }
  }
}
