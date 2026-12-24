/**
 * The remaster presentation's drawing model (docs/mm-classic-ui-design.md section 4, phase A2): a screen is a list of draw operations plus the hit regions the
 * same composer laid out, so the painter and the hit test can never disagree (as BC's `panel.ts` / `ui.ts`). Two back ends draw it: `canvas.ts` (the browser) and
 * `raster.ts` (Node, for tests and screenshots). Pure data, no DOM.
 *
 * Region ids: `action:<id>` = one action of the adapter's list (docs 2.2: a click sends exactly what the key sends); `seq:<id>|<id>...` = actions played one after
 * another, each checked against the list current at its turn (a drag in the sheet: the game's own key, then the slot's key); `ui:<name>` = presentation state only
 * (never an engine command); `drop:<name>` = a drop target for a drag, nothing on a click.
 */
import type { IconId } from './icons';

/** '#rrggbb' or '#rrggbbaa' */
export type Color = string;

export type DrawOp =
  | { op: 'rect'; x: number; y: number; w: number; h: number; fill?: Color; stroke?: Color; lw?: number }
  /** `y` is the text's top; one line, no wrapping (the composer wraps) */
  | { op: 'text'; x: number; y: number; text: string; size: number; color: Color; align?: 'left' | 'center' | 'right'; bold?: boolean; /** already sized for the text-size setting: `scaleText` leaves it */ fixed?: boolean }
  | { op: 'icon'; id: IconId; x: number; y: number; size: number; color: Color }
  /** a picture the back end resolves by name (`original`: the original-mode frame, 320 x 200), nearest-neighbour scaled */
  | { op: 'image'; src: string; sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number };

export interface Region { id: string; x: number; y: number; w: number; h: number; tip?: string; /** a drag starts here carrying this payload */ drag?: string; /** the action id the right button sends here */ alt?: string; /** the one it sends with Shift held */ altShift?: string }

/** the remaster's backing store: 3 x the game's 320 x 200, the same 16:10 shape, so the shell's layout and pointer mapping need no change */
export const SW = 960, SH = 600;

/** monospaced text metrics shared by both back ends (the browser font stack is monospaced, Node uses a cell font) */
export const charW = (size: number) => Math.round(size * 0.6);
export const textW = (text: string, size: number) => text.length * charW(size);
/** cut `text` to `w` pixels */
export function fitText(text: string, w: number, size: number): string {
  const n = Math.max(0, Math.floor(w / charW(size)));
  return text.length <= n ? text : n <= 2 ? text.slice(0, n) : text.slice(0, n - 2) + '..';
}
/** word-wrap to `w` pixels */
export function wrapText(text: string, w: number, size: number): string[] {
  const n = Math.max(4, Math.floor(w / charW(size))), out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word.slice(0, n);
      else if (line.length + 1 + word.length <= n) line += ' ' + word;
      else { out.push(line); line = word.slice(0, n); }
    }
    if (line) out.push(line);
  }
  return out;
}

export const THEME = {
  bg: '#12141a', panel: '#1d212b', panel2: '#262b37', border: '#3b4252', borderHi: '#d9a441',
  text: '#e8e6e1', dim: '#9aa3b2', faint: '#5d6575', accent: '#d9a441', good: '#5cb85c', hp: '#c9463d', sp: '#4a86d9', warn: '#e0a030', bad: '#d9534f',
  button: '#2c3240', buttonHi: '#3a4254', disabled: '#4a4f5a', tipBg: '#0b0c10ee',
};

export class Scene {
  readonly ops: DrawOp[] = [];
  readonly regions: Region[] = [];
  /** the scene's size (the MM remasters' 960 x 600 unless a title needs another) */
  readonly w: number; readonly h: number;
  constructor(w = SW, h = SH) { this.w = w; this.h = h; }
  rect(x: number, y: number, w: number, h: number, fill?: Color, stroke?: Color, lw = 1) { this.ops.push({ op: 'rect', x, y, w, h, fill, stroke, lw }); }
  text(x: number, y: number, text: string, size: number, color: Color = THEME.text, o: { align?: 'left' | 'center' | 'right'; bold?: boolean; w?: number; fixed?: boolean } = {}) {
    const t = o.w !== undefined ? fitText(text, o.w, size) : text;
    if (t) this.ops.push({ op: 'text', x, y, text: t, size, color, align: o.align, bold: o.bold, ...(o.fixed ? { fixed: true } : {}) });
  }
  icon(id: IconId, x: number, y: number, size: number, color: Color = THEME.text) { this.ops.push({ op: 'icon', id, x, y, size, color }); }
  image(src: string, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) { this.ops.push({ op: 'image', src, sx, sy, sw, sh, dx, dy, dw, dh }); }
  /**
   * The UI text-size setting: enlarge each line of text towards `size x scale` as far as the layout allows. A line grows only while it stays inside the rectangle
   * that holds it and reaches no other text, icon, picture or rectangle it did not already touch, so nothing is clipped or covered; lines in each other's way
   * shrink back together. `scale` 1 changes nothing.
   */
  scaleText(scale: number) {
    if (!(scale > 1)) return;
    type Box = { x0: number; y0: number; x1: number; y1: number };
    type TextOp = Extract<DrawOp, { op: 'text' }>;
    const textBox = (t: TextOp, size: number): Box => {
      const w = textW(t.text, size), x0 = t.align === 'center' ? t.x - w / 2 : t.align === 'right' ? t.x - w : t.x, y0 = t.y - Math.floor((size - t.size) / 2);
      return { x0, y0, x1: x0 + w, y1: y0 + size };
    };
    const hits = (a: Box, b: Box, gap = 0) => a.x0 - gap < b.x1 && b.x0 < a.x1 + gap && a.y0 < b.y1 && b.y0 < a.y1;
    const holds = (a: Box, b: Box) => b.x0 >= a.x0 && b.y0 >= a.y0 && b.x1 <= a.x1 && b.y1 <= a.y1;
    const solid: Box[] = [], rects: Box[] = [];
    for (const o of this.ops) {
      if (o.op === 'rect') rects.push({ x0: o.x, y0: o.y, x1: o.x + o.w, y1: o.y + o.h });
      else if (o.op === 'icon') solid.push({ x0: o.x, y0: o.y, x1: o.x + o.size, y1: o.y + o.size });
      else if (o.op === 'image') solid.push({ x0: o.dx, y0: o.dy, x1: o.dx + o.dw, y1: o.dy + o.dh });
    }
    const texts = this.ops.flatMap((op, i) => (op.op === 'text' ? [{ op, i, size: op.fixed ? op.size : Math.round(op.size * scale) }] : []));
    const info = texts.map(t => {
      const orig = textBox(t.op, t.op.size);
      let inside: Box = { x0: 0, y0: 0, x1: this.w, y1: this.h };
      const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);
      for (const r of rects) if (holds(r, orig) && area(r) < area(inside)) inside = r;
      const bounds = { x0: Math.min(orig.x0, inside.x0 + 1), y0: Math.min(orig.y0, inside.y0 + 1), x1: Math.max(orig.x1, inside.x1 - 1), y1: Math.max(orig.y1, inside.y1 - 1) };
      const near = [...solid, ...rects.filter(r => !holds(r, orig))].filter(b => !hits(orig, b));
      return { orig, bounds, near };
    });
    for (;;) {
      const boxes = texts.map(t => textBox(t.op, t.size));
      const shrink = texts.filter((t, k) => {
        if (t.size <= t.op.size) return false;
        const b = boxes[k], q = info[k];
        return !holds(q.bounds, b) || q.near.some(n => hits(b, n)) || boxes.some((n, j) => j !== k && hits(b, n, 2) && !hits(q.orig, info[j].orig, 2));
      });
      if (!shrink.length) break;
      for (const t of shrink) t.size--;
    }
    for (const t of texts) if (t.size > t.op.size) this.ops[t.i] = { ...t.op, y: textBox(t.op, t.size).y0, size: t.size };
  }
  /** a bar filled to `v / max` */
  bar(x: number, y: number, w: number, h: number, v: number, max: number, color: Color) {
    this.rect(x, y, w, h, '#0c0e12', THEME.border);
    const f = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
    if (f > 0) this.rect(x + 1, y + 1, Math.max(1, Math.round((w - 2) * f)), h - 2, color);
  }
  region(id: string, x: number, y: number, w: number, h: number, tip?: string, drag?: string, alt?: string) { this.regions.push({ id, x, y, w, h, tip, drag, ...(alt ? { alt } : {}) }); }
  /** the topmost region at (x, y) (regions laid out later win), optionally only those with a given prefix */
  at(x: number, y: number, prefix?: string): Region | null {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h && (!prefix || r.id.startsWith(prefix))) return r;
    }
    return null;
  }
}
