/**
 * The remaster's Node back end: draws a `Scene` into an RGBA buffer with no DOM (tests and screenshots). Polygons are filled at pixel centres (even-odd), lines
 * are thick quads, circles are polygons, pictures are nearest-neighbour scaled. Text uses a cell font the caller supplies (the MM2 view passes the user's own
 * `fonts/mm2/8` at run time), stretched to the monospaced cell `charW(size) x size` the browser font uses, so layouts match; the browser draws real fonts.
 */
import { ICONS, type Shape } from './icons';
import { charW, type DrawOp, type Scene } from './scene';

export interface RgbaImage { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
/** an 8 x 8 (or `w` x `h`) cell glyph: rows of bits, bit 7 - x of byte x >> 3 */
export interface CellFont { w: number; h: number; glyph(code: number): Uint8Array | null }

function parse(c: string): [number, number, number, number] {
  const h = c.replace('#', '');
  const v = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return [v(0), v(2), v(4), h.length >= 8 ? v(6) : 255];
}

export class Raster {
  readonly data: Uint8ClampedArray;
  readonly width: number; readonly height: number;
  private images: (src: string) => RgbaImage | null;
  private font: CellFont | null;
  constructor(width: number, height: number, images: (src: string) => RgbaImage | null = () => null, font: CellFont | null = null) {
    this.width = width; this.height = height; this.images = images; this.font = font;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  private plot(x: number, y: number, c: [number, number, number, number]) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const o = (y * this.width + x) * 4, a = c[3] / 255, d = this.data;
    if (a >= 1) { d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; return; }
    d[o] = d[o] * (1 - a) + c[0] * a; d[o + 1] = d[o + 1] * (1 - a) + c[1] * a; d[o + 2] = d[o + 2] * (1 - a) + c[2] * a; d[o + 3] = Math.max(d[o + 3], c[3]);
  }
  fillRect(x: number, y: number, w: number, h: number, color: string) {
    const c = parse(color), x0 = Math.round(x), y0 = Math.round(y), x1 = Math.round(x + w), y1 = Math.round(y + h);
    for (let j = Math.max(0, y0); j < Math.min(this.height, y1); j++) for (let i = Math.max(0, x0); i < Math.min(this.width, x1); i++) this.plot(i, j, c);
  }
  strokeRect(x: number, y: number, w: number, h: number, color: string, lw = 1) {
    this.fillRect(x, y, w, lw, color); this.fillRect(x, y + h - lw, w, lw, color);
    this.fillRect(x, y + lw, lw, h - 2 * lw, color); this.fillRect(x + w - lw, y + lw, lw, h - 2 * lw, color);
  }
  /** a filled polygon, points in pixels */
  fillPoly(p: number[], color: string) {
    const c = parse(color), n = p.length / 2;
    if (n < 3) return;
    let ymin = Infinity, ymax = -Infinity;
    for (let i = 1; i < p.length; i += 2) { ymin = Math.min(ymin, p[i]); ymax = Math.max(ymax, p[i]); }
    for (let y = Math.max(0, Math.floor(ymin)); y <= Math.min(this.height - 1, Math.ceil(ymax)); y++) {
      const yc = y + 0.5, xs: number[] = [];
      for (let i = 0; i < n; i++) {
        const x1 = p[2 * i], y1 = p[2 * i + 1], x2 = p[(2 * i + 2) % p.length], y2 = p[(2 * i + 3) % p.length];
        if ((y1 <= yc && y2 > yc) || (y2 <= yc && y1 > yc)) xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.round(xs[k])); x < Math.min(this.width, Math.round(xs[k + 1])); x++) this.plot(x, y, c);
    }
  }
  /** a thick polyline: one quad per segment and a disc at each joint */
  line(p: number[], w: number, color: string) {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [x1, y1, x2, y2] = [p[i], p[i + 1], p[i + 2], p[i + 3]], dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1;
      const nx = (-dy / l) * (w / 2), ny = (dx / l) * (w / 2);
      this.fillPoly([x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny], color);
    }
    if (w >= 2.5) for (let i = 2; i + 3 < p.length; i += 2) this.fillPoly(circle(p[i], p[i + 1], w / 2), color);
  }
  icon(id: string, x: number, y: number, size: number, color: string) {
    const s = size / 16, T = (q: number[]) => q.map((v, i) => (i % 2 ? y : x) + v * s);
    for (const sh of ICONS[id] ?? []) drawShape(this, sh, T, s, color);
  }
  text(op: Extract<DrawOp, { op: 'text' }>) {
    if (!this.font) return;
    const cw = charW(op.size), h = op.size, c = parse(op.color), f = this.font, bpr = (f.w + 7) >> 3;
    const total = op.text.length * cw;
    let x0 = Math.round(op.align === 'center' ? op.x - total / 2 : op.align === 'right' ? op.x - total : op.x);
    const y0 = Math.round(op.y);
    for (const ch of op.text) {
      const g = f.glyph(ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 0x3f);
      if (g) for (let y = 0; y < h; y++) for (let x = 0; x < cw; x++) {
        const gx = Math.floor((x * f.w) / cw), gy = Math.floor((y * f.h) / h);
        if (g[gy * bpr + (gx >> 3)] & (0x80 >> (gx & 7))) { this.plot(x0 + x, y0 + y, c); if (op.bold) this.plot(x0 + x + 1, y0 + y, c); }
      }
      x0 += cw;
    }
  }
  image(op: Extract<DrawOp, { op: 'image' }>) {
    const img = this.images(op.src);
    if (!img) return;
    for (let j = 0; j < op.dh; j++) {
      const sy = Math.floor(op.sy + (j * op.sh) / op.dh), y = Math.round(op.dy) + j;
      if (sy < 0 || sy >= img.height || y < 0 || y >= this.height) continue;
      for (let i = 0; i < op.dw; i++) {
        const sx = Math.floor(op.sx + (i * op.sw) / op.dw), x = Math.round(op.dx) + i;
        if (sx < 0 || sx >= img.width || x < 0 || x >= this.width) continue;
        const s = (sy * img.width + sx) * 4;
        if (!img.data[s + 3]) continue;
        const o = (y * this.width + x) * 4;
        this.data[o] = img.data[s]; this.data[o + 1] = img.data[s + 1]; this.data[o + 2] = img.data[s + 2]; this.data[o + 3] = 255;
      }
    }
  }
  draw(scene: Scene) {
    for (const op of scene.ops) {
      if (op.op === 'rect') { if (op.fill) this.fillRect(op.x, op.y, op.w, op.h, op.fill); if (op.stroke) this.strokeRect(op.x, op.y, op.w, op.h, op.stroke, op.lw ?? 1); }
      else if (op.op === 'text') this.text(op);
      else if (op.op === 'icon') this.icon(op.id, op.x, op.y, op.size, op.color);
      else this.image(op);
    }
    return this;
  }
}

function circle(cx: number, cy: number, r: number, n = 28): number[] {
  const p: number[] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  return p;
}
function drawShape(r: Raster, sh: Shape, T: (q: number[]) => number[], s: number, color: string) {
  if (sh.k === 'poly') r.fillPoly(T(sh.p), color);
  else if (sh.k === 'line') r.line(T(sh.p), Math.max(1, sh.w * s), color);
  else if (sh.fill) r.fillPoly(T(circle(sh.x, sh.y, sh.r)), color);
  else { const c = circle(sh.x, sh.y, sh.r); r.line(T([...c, c[0], c[1]]), Math.max(1, (sh.w ?? 1.4) * s), color); }
}
