/**
 * Windows, pictures, palette and text of AESOP/32 for Eye of the Beholder III: the drawing natives of INTERP.EXE and
 * the VFX routines they call, on plain byte arrays. Compared with the program's own code by
 * tools/eotb3/vm_oracle/gfx.py (made-up shapes, fonts, palettes and calls). Addresses name the routine followed.
 *
 * All state is plain data (`GfxState`), so a save keeps the picture.
 */

export const SCREEN_W = 320, SCREEN_H = 200;
/** pane numbers below this own a pixel buffer (`assign_window`); from here on they are parts of one (`assign_subwindow`) */
const WINDOWS = 50, PANES = 300, TEXTS = 32;
/** first colour of a palette region (word table at 0x30fb8, indexed by region) */
const FIRST_COLOR = [0x00, 0xb0, 0xc0, 0xe0, 0xb0];
/** how many colours a region's effect tables cover (0x30fc2) */
const EFFECT_COLORS = [256, 16, 32, 32];
/** the program's fade and tint tables live in one stretch of its data: kept at the same addresses, since a lookup may run past one table into the next */
export const TABLES_AT = 0x3bf00, TABLES_END = 0x3fa00;
const FADE_TABLES: number[][] = [
  [0x3c860, 0x3c960, 0x3ca60, 0x3cb60, 0x3cc60, 0x3cd60, 0x3ce60, 0x3cf60, 0x3d060, 0x3d160, 0x3d260, 0x3bfd0, 0x3c250, 0x3c110, 0x3c390],
  [0x3c7b0, 0x3c7c0, 0x3c7d0, 0x3c7e0, 0x3c7f0, 0x3c800, 0x3c810, 0x3c820, 0x3c830, 0x3c840, 0x3c850],
  [0x3c650, 0x3c670, 0x3c690, 0x3c6b0, 0x3c6d0, 0x3c6f0, 0x3c710, 0x3c730, 0x3c750, 0x3c770, 0x3c790, 0x3f860, 0x3c4d0, 0x3c370, 0x3c0f0, 0x3c230],
  [0x3c4f0, 0x3c510, 0x3c530, 0x3c550, 0x3c570, 0x3c590, 0x3c5b0, 0x3c5d0, 0x3c5f0, 0x3c610, 0x3c630, 0x3c490, 0x3c4b0, 0x3c350, 0x3c0d0, 0x3c210],
];
/** colours of region 0 whose brightness the tints are matched against: [first, count] */
const RAMP = { a: [0x55, 11], b: [0x22, 9], c: [0x70, 11], d: [0x67, 9], e: [0x96, 7] } as const;

export interface Rect { x0: number; y0: number; x1: number; y1: number }
/** a rectangle of one window; `win` is the window's number */
export interface Pane extends Rect { win: number; owner: number }
export interface Window extends Rect { pixels: Uint8Array }
export interface TextWin { pane: number; x: number; y: number; font: number; style: number; refresh: number; lookup: Uint8Array }

export interface GfxState {
  windows: (Window | null)[];
  panes: (Pane | null)[];
  texts: TextWin[];
  /** 6 bits per channel, as the VGA takes them */
  dac: Uint8Array;
  tables: Uint8Array;
  /** the brightness ramps of region 0 the tints are matched against, from when it was last loaded */
  ramps: Record<keyof typeof RAMP, { from: number; sums: number[] }> | null;
}

export const newGfx = (): GfxState => {
  const s: GfxState = {
    windows: new Array<Window | null>(WINDOWS).fill(null),
    panes: new Array<Pane | null>(PANES).fill(null),
    texts: Array.from({ length: TEXTS }, () => ({
      pane: 0, x: 0, y: 0, font: -1, style: 0, refresh: -1, lookup: Uint8Array.from({ length: 256 }, (_, i) => i),
    })),
    dac: new Uint8Array(768),
    tables: new Uint8Array(TABLES_END - TABLES_AT),
    ramps: null,
  };
  // init_graphics (0x140c0): window 0 is the screen, window 1 the hidden page of the same size
  for (const i of [0, 1]) {
    s.windows[i] = { x0: 0, y0: 0, x1: SCREEN_W - 1, y1: SCREEN_H - 1, pixels: new Uint8Array(SCREEN_W * SCREEN_H) };
    s.panes[i] = { win: i, owner: -1, x0: 0, y0: 0, x1: SCREEN_W - 1, y1: SCREEN_H - 1 };
  }
  return s;
};

const u16 = (b: Uint8Array, p: number): number => b[p]! | (b[p + 1]! << 8);
const u32 = (b: Uint8Array, p: number): number => (u16(b, p) | (u16(b, p + 2) << 16)) >>> 0;

/** a decoded shape: hotspot at its left top (all the game's shapes are so) */
export interface Shape { w: number; h: number; pixels: Uint8Array; mask: Uint8Array }

export function decodeShape(table: Uint8Array, index: number): Shape | null {
  if (index < 0 || index >= u32(table, 4)) return null;
  const off = u32(table, 8 + index * 8);
  const h = u16(table, off) + 1, w = u16(table, off + 2) + 1;
  const pixels = new Uint8Array(w * h), mask = new Uint8Array(w * h);
  let pos = off + 24;
  for (let y = 0; y < h && pos < table.length; y++) {
    let x = 0;
    while (pos < table.length) {
      const m = table[pos++]!;
      if (m === 0) break;
      if (m === 1) { x += table[pos++]!; continue; }
      const n = m >> 1, run = m & 1;
      const px = run ? 0 : table[pos++]!;
      for (let i = 0; i < n; i++, x++) {
        const v = run ? table[pos++]! : px;
        if (x < w) { pixels[y * w + x] = v; mask[y * w + x] = 1; }
      }
    }
  }
  return { w, h, pixels, mask };
}

/** the glyphs of a VFX font resource */
const fontHeight = (f: Uint8Array): number => u32(f, 8);
const fontBack = (f: Uint8Array): number => u32(f, 12);
export const charWidth = (f: Uint8Array, c: number): number => u32(f, u32(f, 16 + 4 * c));

/** the pane's rectangle within its window */
function clip(s: GfxState, p: Pane): (Rect & { win: Window }) | null {
  const win = s.windows[p.win];
  if (!win) return null;
  const r = { win, x0: Math.max(p.x0, win.x0), y0: Math.max(p.y0, win.y0), x1: Math.min(p.x1, win.x1), y1: Math.min(p.y1, win.y1) };
  return r.x1 < r.x0 || r.y1 < r.y0 ? null : r;
}

export class Gfx {
  s: GfxState;
  /** resource bytes by number */
  private readonly res: (id: number) => Uint8Array;
  /** the colour codes `%0`..`%9` of the text routines (ten bytes of the program, extracted with the rest) */
  private readonly codes: Uint8Array;
  private readonly shapes = new Map<string, Shape | null>();

  constructor(res: (id: number) => Uint8Array, codes: Uint8Array, state: GfxState = newGfx()) {
    this.res = res;
    this.codes = codes;
    this.s = state;
  }

  private shape(table: number, n: number): Shape | null {
    const key = `${table}:${n}`;
    let s = this.shapes.get(key);
    if (s === undefined) this.shapes.set(key, (s = decodeShape(this.res(table), n)));
    return s;
  }

  // -- windows -------------------------------------------------------------

  /** 0x13ff0: a new window with its own buffer; its number is also its pane number */
  assignWindow(owner: number, x0: number, y0: number, x1: number, y1: number): number {
    for (let i = 0; i < WINDOWS; i++) {
      if (this.s.windows[i]) continue;
      this.s.windows[i] = { x0, y0, x1, y1, pixels: new Uint8Array(Math.max(0, (x1 - x0 + 1) * (y1 - y0 + 1))) };
      this.s.panes[i] = { win: i, owner, x0, y0, x1, y1 };
      return i;
    }
    return -1;
  }

  /** 0x14260 */
  assignSubwindow(owner: number, parent: number, x0: number, y0: number, x1: number, y1: number): number {
    for (let i = WINDOWS; i < PANES; i++) {
      if (this.s.panes[i]) continue;
      this.s.panes[i] = { win: this.s.panes[parent]?.win ?? -1, owner, x0, y0, x1, y1 };
      return i;
    }
    return -1;
  }

  /** 0x14210 */
  releaseWindow(i: number): void {
    if (i < 0 || i >= PANES) return;
    if (i < WINDOWS) this.s.windows[i] = null;
    this.s.panes[i] = null;
  }

  /** 0x165d0: the windows an object made go with it; -1: those of every object below the programs (2000) */
  releaseOwned(owner: number): void {
    this.s.panes.forEach((p, i) => {
      if (p && (owner === -1 ? p.owner >= 0 && p.owner < 2000 : p.owner === owner)) this.releaseWindow(i);
    });
  }

  /** 0x146c0..: an edge of a pane, 0 when there is no such pane */
  edge(i: number, e: keyof Rect): number { return this.s.panes[i]?.[e] ?? 0; }
  setEdge(i: number, e: keyof Rect, v: number): void { const p = this.s.panes[i]; if (p) p[e] = v; }

  // -- filling and lines ---------------------------------------------------

  /** VFX_pane_wipe */
  wipe(pane: number, color: number): void {
    const p = this.s.panes[pane];
    if (p) this.fill(p, color);
  }

  private fill(p: Pane, color: number): void {
    const c = clip(this.s, p);
    if (!c) return;
    const stride = c.win.x1 - c.win.x0 + 1;
    for (let y = c.y0; y <= c.y1; y++) c.win.pixels.fill(color, y * stride + c.x0, y * stride + c.x1 + 1);
  }

  /** 0x14a00: the program narrows a copy of the pane to the rectangle and wipes that */
  fillRect(pane: number, x0: number, y0: number, x1: number, y1: number, color: number): void {
    const p = this.s.panes[pane];
    if (p) this.fill({ ...p, x0, y0, x1, y1 }, color);
  }

  private dot(p: Pane, x: number, y: number, color: number): void {
    const c = clip(this.s, p);
    if (!c || x < c.x0 || x > c.x1 || y < c.y0 || y > c.y1) return;
    c.win.pixels[y * (c.win.x1 - c.win.x0 + 1) + x] = color;
  }

  drawDot(pane: number, x: number, y: number, color: number): void {
    const p = this.s.panes[pane];
    if (p) this.dot(p, x, y, color);
  }

  /** 0x1e7e1: the short side steps by a 32-bit fraction of the long one, rounded at each dot */
  drawLine(pane: number, x0: number, y0: number, x1: number, y1: number, color: number): void {
    const p = this.s.panes[pane];
    if (!p) return;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x1 < x0 ? -1 : 1, sy = y1 < y0 ? -1 : 1;
    const long = Math.max(dx, dy), short = Math.min(dx, dy);
    const slope = long === 0 ? 0 : short === long ? 0xffffffff : Math.floor((short * 0x100000000) / long);
    for (let k = 0; k <= long; k++) {
      const m = Math.floor((k * slope + 0x80000000) / 0x100000000);
      if (dx >= dy) this.dot(p, x0 + sx * k, y0 + sy * m, color);
      else this.dot(p, x0 + sx * m, y0 + sy * k, color);
    }
  }

  /** 0x14930 */
  drawRect(pane: number, x0: number, y0: number, x1: number, y1: number, color: number): void {
    this.drawLine(pane, x0, y0, x1, y0, color);
    this.drawLine(pane, x0, y1, x1, y1, color);
    this.drawLine(pane, x0, y0, x0, y1, color);
    this.drawLine(pane, x1, y0, x1, y1, color);
  }

  /**
   * 0x17720 `solid_bar_graph`, always on pane 1: a bevelled frame from (x0, y0) to (x1, y1) and inside it `value`
   * between `min` and `max`; the colour says whether it is at most `crit`, under a third, or more.
   */
  barGraph(a: number[]): void {
    const [x0, y0, x1, y1, dark, light, empty, high, mid, low, raw, min, crit, max] = a as [number, number, number, number,
      number, number, number, number, number, number, number, number, number, number];
    this.drawLine(1, x0, y0, x0, y1, dark);
    this.drawLine(1, x0, y1, x1, y1, dark);
    this.drawLine(1, x1, y1 - 1, x1, y0, light);
    this.drawLine(1, x1, y0, x0 + 1, y0, light);
    const value = raw > max ? max : raw < min ? min : raw;
    const left = x0 + 1, right = x1 - 1;
    let end = left + Math.trunc(Math.imul(value - min, right - left) / (max - min));
    if (end !== right) this.fillRect(1, end, y0 + 1, right, y1 - 1, empty);
    const color = value <= crit ? low : value * 3 < max ? mid : high;
    if (value !== min && end === left) end = left + 1;
    if (end !== left) this.fillRect(1, left, y0 + 1, end, y1 - 1, color);
  }

  /** 0x1f1f0: every other dot, counted from the bottom row of the clipped rectangle, which itself is left undone */
  /** 0x17ca0: the frame of a spell's field about a character's portrait, on the hidden page */
  magicField(slot: number, red: number, yellow: number, sparkle: number): void {
    const x = 176 + [8, 80][slot & 1]!, y = [2, 54, 106][slot >>> 1]!, shift = sparkle === -1 ? 0 : sparkle;
    const a = 0x23 + shift, b = 0x37 + shift;
    if (!red !== !yellow) { this.drawRect(1, x, y, x + 63, y + 49, red ? a : b); return; }
    const line = (x0: number, y0: number, x1: number, y1: number, c: number): void => this.drawLine(1, x0, y0, x1, y1, c);
    for (let i = x; i < x + 64; i += 16) {
      if (red) { line(i, y, i + 7, y, a); line(i + 8, y + 49, i + 15, y + 49, a); }
      if (yellow) { line(i + 8, y, i + 15, y, b); line(i, y + 49, i + 7, y + 49, b); }
    }
    for (let j = y; j < y + 48; j += 12) {
      if (yellow) { line(x, j + 1, x, j + 6, b); line(x + 63, j + 7, x + 63, j + 12, b); }
      if (red) { line(x, j + 7, x, j + 12, a); line(x + 63, j + 1, x + 63, j + 6, a); }
    }
  }

  hashRect(pane: number, x0: number, y0: number, x1: number, y1: number, color: number): void {
    const p = this.s.panes[pane];
    const c = p && clip(this.s, p);
    if (!c) return;
    const left = Math.max(x0, c.x0), right = Math.min(x1, c.x1), top = Math.max(y0, c.y0), bottom = Math.min(y1, c.y1);
    if (right < left || bottom < top) return;
    const stride = c.win.x1 - c.win.x0 + 1;
    for (let y = top; y <= Math.max(top, bottom - 1); y++) {
      let x = left + ((bottom - y) & 1);
      do { c.win.pixels[y * stride + x] = color; x += 2; } while (x <= right);
    }
  }

  /** VFX_pane_copy, from the left top of one pane to that of another (`refresh_window`, the fades' end state) */
  copy(from: number, to: number): void {
    const a = this.s.panes[from], b = this.s.panes[to];
    if (!a || !b) return;
    const ca = clip(this.s, a), cb = clip(this.s, b);
    if (!ca || !cb) return;
    const sa = ca.win.x1 - ca.win.x0 + 1, sb = cb.win.x1 - cb.win.x0 + 1;
    const dx = b.x0 - a.x0, dy = b.y0 - a.y0;
    const x0 = Math.max(ca.x0, cb.x0 - dx), x1 = Math.min(ca.x1, cb.x1 - dx);
    const y0 = Math.max(ca.y0, cb.y0 - dy), y1 = Math.min(ca.y1, cb.y1 - dy);
    if (x1 < x0) return;
    const rows: Uint8Array[] = [];
    for (let y = y0; y <= y1; y++) rows.push(ca.win.pixels.slice(y * sa + x0, y * sa + x1 + 1));
    rows.forEach((r, i) => cb.win.pixels.set(r, (y0 + i + dy) * sb + x0 + dx));
  }

  /** VFX_pane_scroll upwards by `dy` rows, the rows that appear filled (a text window moving on) */
  private scrollUp(pane: number, dy: number, color: number): void {
    const p = this.s.panes[pane];
    if (!p) return;
    const c = clip(this.s, p);
    if (!c) return;
    const stride = c.win.x1 - c.win.x0 + 1;
    for (let y = c.y0; y <= c.y1; y++) {
      const at = y * stride + c.x0;
      if (y + dy <= c.y1) c.win.pixels.copyWithin(at, at + dy * stride, at + dy * stride + c.x1 - c.x0 + 1);
      else c.win.pixels.fill(color, at, at + c.x1 - c.x0 + 1);
    }
  }

  // -- pictures ------------------------------------------------------------

  /** 0x16820 `draw_bitmap` with 0x144a0 and the transform 0x1fe66 */
  drawBitmap(pane: number, table: number, n: number, x: number, y: number, scale: number, flip: number, region: number, level: number): void {
    const p = this.s.panes[pane], shape = this.shape(table, n);
    if (!p || !shape) return;
    const c = clip(this.s, p);
    if (!c) return;
    // screen coordinates in, as everywhere: the program takes the pane's origin off and VFX puts it back
    x -= p.x0;
    y -= p.y0;
    if (level >>> 0 > 10 && scale === 0) scale = 256;
    const stride = c.win.x1 - c.win.x0 + 1;
    const put = (px: number, py: number, v: number): void => {
      const ax = px + p.x0, ay = py + p.y0;
      if (ax >= c.x0 && ax <= c.x1 && ay >= c.y0 && ay <= c.y1) c.win.pixels[ay * stride + ax] = v;
    };
    const plain = (ox: number, oy: number, map: ((v: number) => number) | null): void => {
      for (let sy = 0, i = 0; sy < shape.h; sy++) {
        for (let sx = 0; sx < shape.w; sx++, i++) if (shape.mask[i]) put(ox + sx, oy + sy, map ? map(shape.pixels[i]!) : shape.pixels[i]!);
      }
    };
    if (scale === 0 && flip === 0) { plain(x, y, null); return; }
    let fade: ((v: number) => number) | null = null;
    if (scale !== 0) {
      const base = (FADE_TABLES[region]?.[level] ?? 0) - (FIRST_COLOR[region] ?? 0);
      fade = v => this.s.tables[base + v - TABLES_AT] ?? 0;
    }
    let sx = scale === 0 ? 0x10000 : scale * 256, sy = sx;
    // a shrunk picture stays centred on where the whole one would be
    if (sx !== 0x10000) {
      let dx = fixMul((shape.w - 1) << 16, 0x10000 - sx), dy = fixMul((shape.h - 1) << 16, 0x10000 - sy);
      if (flip & 1) dx = -dx;
      if (flip & 2) dy = -dy;
      x += dx >> 17;
      y += dy >> 17;
    }
    if (flip === 1) { sx = -sx; x += shape.w - 1; }
    else if (flip === 2) { sy = -sy; y += shape.h - 1; }
    else if (flip === 3) { sx = -sx; sy = -sy; x += shape.w - 2; y += shape.h - 2; }
    if (sx === 0x10000 && sy === 0x10000) { plain(x, y, fade); return; }
    // the transform counts from the clipped origin, not the pane's: a pane starting off the window shifts it
    this.transform(c, shape, x, y, sx, sy, fade, (px, py, v) => put(px + c.x0 - p.x0, py + c.y0 - p.y0, v));
  }

  /**
   * 0x1fe66 without rotation: the shape, drawn into a scratch picture with 255 for "nothing", stretched over the
   * rectangle from (x, y) to (x + (w-1)*sx, y + (h-1)*sy) by 16.16 steps.
   */
  private transform(c: Rect, shape: Shape, x: number, y: number, sx: number, sy: number,
    fade: ((v: number) => number) | null, put: (x: number, y: number, v: number) => void): void {
    const { w, h } = shape;
    const xa = x, xb = x + Math.floor(((w - 1) * sx) / 0x10000);
    const ya = y, yb = y + Math.floor(((h - 1) * sy) / 0x10000);
    const top = Math.min(ya, yb), bottom = Math.max(ya, yb), height = bottom - top;
    const width = c.x1 - c.x0;
    const paneH = c.y1 - c.y0;
    if (height === 0 || top > paneH || bottom < 0) return;
    const left = Math.min(xa, xb), right = Math.max(xa, xb);
    if (left > width || right < 0) return;
    // u at the left and right end, v at the top and bottom line
    const uAtXa = 0, uAtXb = w - 1;
    const uL = (xa <= xb ? uAtXa : uAtXb) * 0x10000 + 0x8000, uR = (xa <= xb ? uAtXb : uAtXa) * 0x10000 + 0x8000;
    const vTop = ya <= yb ? 0 : h - 1, vBottom = ya <= yb ? h - 1 : 0;
    const du = right === left ? 0 : Math.trunc((uR - uL) / (right - left));
    const dv = Math.trunc(((vBottom - vTop) * 0x10000) / height);
    for (let line = Math.max(top, 0); line <= Math.min(bottom, paneH); line++) {
      const v = Math.floor((vTop * 0x10000 + 0x8000 + (line - top) * dv) / 0x10000);
      for (let px = Math.max(left, 0); px <= Math.min(right, width); px++) {
        // a one-column rectangle takes its texel from the second edge, which is the other one when upside down
        const u = right === left ? (ya <= yb ? w - 1 : 0) : Math.floor((uL + (px - left) * du) / 0x10000);
        const i = v * w + u;
        if (i < 0 || i >= w * h || !shape.mask[i]) continue;
        const value = fade ? fade(shape.pixels[i]!) : shape.pixels[i]!;
        if (value !== 0xff) put(px, line, value);
      }
    }
  }

  /** the mouse pointer over a copy of the screen (the program draws it there on a refresh) */
  drawPointer(screen: Uint8Array, table: number, n: number, x: number, y: number): void {
    const shape = this.shape(table, n);
    if (!shape) return;
    for (let sy = 0; sy < shape.h; sy++) {
      for (let sx = 0; sx < shape.w; sx++) {
        const i = sy * shape.w + sx, px = x + sx, py = y + sy;
        if (shape.mask[i] && px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) screen[py * SCREEN_W + px] = shape.pixels[i]!;
      }
    }
  }

  bitmapSize(table: number, n: number): { w: number; h: number } | null { return this.shape(table, n); }

  /** 0x167d0 */
  bitmapHeight(table: number, n: number): number { return (this.shape(table, n)?.h ?? 1) - 1; }

  // -- palette -------------------------------------------------------------

  /** 0x16980: the colours of a palette resource go into its region, with the region's fade and tint tables */
  setPalette(region: number, id: number): void {
    const r = this.res(id), count = u16(r, 0), rgb = u16(r, 2), first = FIRST_COLOR[region] ?? 0;
    const put = (at: number, v: number): void => { this.s.tables[at - TABLES_AT] = v; };
    if (region >>> 0 <= 3) {
      for (let level = 0; level < 11; level++) {
        const list = u16(r, 4 + 2 * level);
        for (let i = 0; i < count; i++) put(FADE_TABLES[region]![level]! + i, (r[list + i]! + first) & 0xff);
      }
    }
    for (let i = 0; i < count; i++) {
      const at = (first + i) * 3;
      if (at + 2 < 768) for (let k = 0; k < 3; k++) this.s.dac[at + k] = r[rgb + 3 * i + k]! & 63;
    }
    if (region !== 0 && region !== 2 && region !== 3) return;
    const sum = (i: number): number => { const o = rgb + 3 * i; return ((r[o]! << 24) >> 24) + ((r[o + 1]! << 24) >> 24) + ((r[o + 2]! << 24) >> 24); };
    const ramps = Object.fromEntries(Object.entries(RAMP).map(([k, [from, n]]) =>
      [k, { from, sums: Array.from({ length: n }, (_, i) => sum(from + i) & 0xff) }])) as Record<keyof typeof RAMP, { from: number; sums: number[] }>;
    // the reference brightnesses are taken from region 0 as it was last loaded
    if (region === 0) this.s.ramps = ramps;
    const ref = this.s.ramps;
    if (!ref) return;
    const nearest = (k: keyof typeof RAMP, v: number): number => {
      let best = 0, d = 0x7fff;
      ref[k].sums.forEach((s, i) => { if (Math.abs(v - s) < d) { d = Math.abs(v - s); best = i; } });
      return ref[k].from + best;
    };
    const t = FADE_TABLES[region]!;
    for (let i = 0; i < EFFECT_COLORS[region]!; i++) {
      const v = sum(i);
      if (region === 0) {
        put(t[11]! + i, nearest('a', v));
        put(t[12]! + i, nearest('c', v));
        put(t[13]! + i, nearest('b', v));
        put(t[14]! + i, nearest('d', v));
      } else {
        put(t[15]! + i, nearest('e', v));
        put(t[11]! + i, nearest('d', v));
        put(t[13]! + i, nearest('c', v));
        put(t[14]! + i, nearest('a', v));
        put(t[12]! + i, 0x0b);
      }
    }
  }

  // -- formatted printing --------------------------------------------------

  /**
   * 0x17240 then 0x14ef0: build the text of `format` (%d %u %x %c %a, %s for a string resource, %0..%9 for the
   * colour of ink 15) and print it in text window `i`. `text` reads a string argument given by address.
   */
  format(i: number, format: Uint8Array, args: number[], text: (addr: number) => Uint8Array): void {
    const out: number[] = [];
    let k = 0;
    const add = (b: Uint8Array | string): void => {
      for (const c of typeof b === 'string' ? Array.from(b, ch => ch.charCodeAt(0)) : b) { if (c === 0) break; out.push(c); }
    };
    for (let at = 0; at < format.length && format[at]; at++) {
      if (format[at] !== 37) { out.push(format[at]!); continue; }
      const spec = String.fromCharCode(format[++at] ?? 0);
      if (spec >= '0' && spec <= '9') this.textColor(i, 15, this.codes[spec.charCodeAt(0) - 48]!);
      else if (spec === 'd') add(String(args[k++]! | 0));
      else if (spec === 'u') add(String(args[k++]! >>> 0));
      else if (spec === 'x' || spec === 'X') add((args[k++]! >>> 0).toString(16));
      else if (spec === 'c') { const c = args[k++]! & 0xff; if (c) out.push(c); }
      else if (spec === 'a') add(text(args[k++]!));
      else if (spec === 's') add(this.stringResource(args[k++]!));
    }
    this.print(i, Uint8Array.from(out));
  }

  resource(id: number): Uint8Array { return this.res(id); }

  /** the text of a string resource (marked "S:") */
  stringResource(id: number): Uint8Array {
    const r = this.res(id);
    if (r[0] !== 0x53 || r[1] !== 0x3a) throw new Error(`resource ${id} is not a string`);
    const end = r.indexOf(0, 2);
    return r.subarray(2, end < 0 ? r.length : end);
  }

  /** `light_fade`: the colours a window shows all become colour `color` (the end of the program's fade) */
  lightFade(pane: number, color: number): void {
    const p = this.s.panes[pane];
    const c = p && clip(this.s, p);
    if (!c) return;
    const stride = c.win.x1 - c.win.x0 + 1, to = this.s.dac.slice(3 * color, 3 * color + 3);
    const used = new Set<number>();
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) used.add(c.win.pixels[y * stride + x]!);
    for (const i of used) this.s.dac.set(to, 3 * i);
  }

  // -- text ----------------------------------------------------------------

  textWindow(i: number, pane: number): void { this.s.texts[i]!.pane = pane; }

  /** 0x17080 */
  textStyle(i: number, font: number, style: number): void {
    const t = this.s.texts[i]!;
    t.font = font;
    t.style = style;
    t.lookup[fontBack(this.res(font)) & 0xff] = 0xff;
  }

  textXY(i: number, x: number, y: number): void { this.s.texts[i]!.x = x; this.s.texts[i]!.y = y; }
  textColor(i: number, from: number, to: number): void { this.s.texts[i]!.lookup[from & 0xff] = to; }
  textX(i: number): number { return this.s.texts[i]!.x; }
  textY(i: number): number { return this.s.texts[i]!.y; }
  textRefresh(i: number, pane: number): void { this.s.texts[i]!.refresh = pane; }
  fontHeightOf(i: number): number { return fontHeight(this.res(this.s.texts[i]!.font)); }
  charWidthOf(i: number, c: number): number { return charWidth(this.res(this.s.texts[i]!.font), c); }

  /** `home`: wipe the window with the font's background and go to its left top */
  home(i: number): void {
    const t = this.s.texts[i]!, p = this.s.panes[t.pane];
    if (!p) return;
    this.wipe(t.pane, fontBack(this.res(t.font)) & 0xff);
    t.x = p.x0;
    t.y = p.y0;
  }

  /** the value of a colour code `%0`..`%9` */
  colorCode(digit: number): number { return this.codes[digit]!; }

  /** 0x22d03: one glyph at the text position; returns its width */
  private glyph(t: TextWin, p: Pane, font: Uint8Array, ch: number): number {
    const off = u32(font, 16 + 4 * ch), w = u32(font, off), h = fontHeight(font);
    const c = clip(this.s, p);
    if (c) {
      const stride = c.win.x1 - c.win.x0 + 1;
      for (let y = 0; y < h; y++) {
        const ay = t.y + y;
        if (ay < c.y0 || ay > c.y1) continue;
        for (let x = 0; x < w; x++) {
          const ax = t.x + x, v = t.lookup[font[off + 4 + y * w + x]!]!;
          if (ax >= c.x0 && ax <= c.x1 && v !== 0xff) c.win.pixels[ay * stride + ax] = v;
        }
      }
    }
    return w;
  }

  /** 0x14f20: a character, with line feed, carriage return and the window moving on */
  private putChar(t: TextWin, p: Pane, font: Uint8Array, ch: number): void {
    if (ch === 10) {
      const h = fontHeight(font);
      if (t.y - p.y0 + 2 * h > p.y1 - p.y0) {
        t.x = p.x0;
        this.scrollUp(t.pane, h, fontBack(font) & 0xff);
      } else { t.x = p.x0; t.y += h; }
    } else if (ch === 13) t.x = p.x0;
    else t.x += this.glyph(t, p, font, ch);
  }

  /**
   * 0x1b9f2: print with word wrapping. `text` is one code per character; style 2 centres each line, style 0 (and the
   * others here) starts it at the text position. Then the window's refresh target is brought up to date.
   */
  print(i: number, text: Uint8Array): void {
    const t = this.s.texts[i]!, p = this.s.panes[t.pane];
    if (!p || t.font < 0) return;
    const font = this.res(t.font);
    const at = (k: number): number => text[k] ?? 0;
    let pos = 0;
    for (;;) {
      let brk = pos;
      if (at(brk) !== 0) {
        for (;;) {
          const c = at(brk++);
          if (c === 0 || c === 10) break;
          if (c === 32) { brk--; break; }
        }
      }
      let x = t.x, k = pos, over = false;
      while (at(k) !== 0 && at(k) !== 10) {
        const c = at(k);
        if (c === 32) brk = k;
        k++;
        x += charWidth(font, c);
        if (x > p.x1 + 1) { over = true; break; }
      }
      if (!over) brk = k + 1;
      if (t.style === 2) {
        let used = 0;
        for (let j = pos; j < brk; j++) used += charWidth(font, at(j));
        const free = p.x1 - t.x + 1;
        // the program compares without sign: a position already past the right edge is "centred" far off the screen
        if (free >>> 0 > used >>> 0 && at(pos) !== 0) t.x = (t.x + ((free - used + 1) >>> 1)) | 0;
      }
      for (let j = pos; j < brk && at(j) !== 0; j++) this.putChar(t, p, font, at(j));
      pos = brk;
      if (at(brk - 1) === 0) break;
      // a line the text ended itself: its spaces stay; a line we broke: the spaces at the break are dropped
      if (at(brk - 1) === 10) continue;
      this.putChar(t, p, font, 10);
      while (at(pos) === 32) pos++;
    }
    if (t.refresh !== -1) this.copy(t.pane, t.refresh);
  }
}

/** 0x22be3: the product of two 16.16 numbers, rounded */
export function fixMul(a: number, b: number): number {
  return Number((BigInt(a | 0) * BigInt(b | 0) + 0x8000n) >> 16n) | 0;
}
