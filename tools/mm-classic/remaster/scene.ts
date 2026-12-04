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
  | { op: 'text'; x: number; y: number; text: string; size: number; color: Color; align?: 'left' | 'center' | 'right'; bold?: boolean }
  | { op: 'icon'; id: IconId; x: number; y: number; size: number; color: Color }
  /** a picture the back end resolves by name (`original`: the original-mode frame, 320 x 200), nearest-neighbour scaled */
  | { op: 'image'; src: string; sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number };

export interface Region { id: string; x: number; y: number; w: number; h: number; tip?: string; /** a drag starts here carrying this payload */ drag?: string }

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
  rect(x: number, y: number, w: number, h: number, fill?: Color, stroke?: Color, lw = 1) { this.ops.push({ op: 'rect', x, y, w, h, fill, stroke, lw }); }
  text(x: number, y: number, text: string, size: number, color: Color = THEME.text, o: { align?: 'left' | 'center' | 'right'; bold?: boolean; w?: number } = {}) {
    const t = o.w !== undefined ? fitText(text, o.w, size) : text;
    if (t) this.ops.push({ op: 'text', x, y, text: t, size, color, align: o.align, bold: o.bold });
  }
  icon(id: IconId, x: number, y: number, size: number, color: Color = THEME.text) { this.ops.push({ op: 'icon', id, x, y, size, color }); }
  image(src: string, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) { this.ops.push({ op: 'image', src, sx, sy, sw, sh, dx, dy, dw, dh }); }
  /** a bar filled to `v / max` */
  bar(x: number, y: number, w: number, h: number, v: number, max: number, color: Color) {
    this.rect(x, y, w, h, '#0c0e12', THEME.border);
    const f = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
    if (f > 0) this.rect(x + 1, y + 1, Math.max(1, Math.round((w - 2) * f)), h - 2, color);
  }
  region(id: string, x: number, y: number, w: number, h: number, tip?: string, drag?: string) { this.regions.push({ id, x, y, w, h, tip, drag }); }
  /** the topmost region at (x, y) (regions laid out later win), optionally only those with a given prefix */
  at(x: number, y: number, prefix?: string): Region | null {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h && (!prefix || r.id.startsWith(prefix))) return r;
    }
    return null;
  }
}
