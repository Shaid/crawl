/** The window printer with all its codes, the frame and the frame's tiles against the program (rules_oracle/rules28.py). */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { frameOps, newWindow, print, type Op, type PrintContext, type PrintFont, type Win } from '../printer';
import { paintTile } from '../window';

const dir = new URL('../rules_oracle/', import.meta.url);
const file = ['generated/window.json.gz', 'vectors/window.json.gz']
  .filter(f => !(process.env['MM3_COMMITTED'] && f.startsWith('generated')))
  .map(f => new URL(f, dir)).find(existsSync);

interface State { rect: number[]; mode: number; margin: number; ty: number; tx: number; font: number; cells: number[][] }
interface Session {
  win: [number, number, number, number, number, number, boolean]; index: number; widths: number[]; fonts: [number, number][]; tight: boolean;
  region: [number, number, number, number]; list: [number, number, number][]; texts: string[]; ops: Op[][]; states: State[];
}
interface Data {
  sessions: Session[];
  frames: { win: [number, number, number, number]; ops: (string | number)[][] }[];
  tiles: { sheet: string; cases: { frame: number; x: number; y: number; fill: number; sha: string }[] };
}

/** run one session; returns a description of the first difference, or null */
function differs(s: Session, spoil?: (w: Win, c: PrintContext) => void): string | null {
  const font = (i: number): PrintFont => ({ height: s.fonts[i]![0], baseline: s.fonts[i]![1], width: t => [...t].reduce((n, ch) => n + s.widths[(ch.charCodeAt(0) - 32 + 96) % 96]!, 0) });
  const [x, y, w, h, pen, style, framed] = s.win;
  const win = newWindow(x, y, w, h, pen, style, s.fonts[0]![1]);
  const ctx: PrintContext = { fonts: { 1: font(0), 2: font(1) }, index: s.index, tight: s.tight, region: s.region };
  spoil?.(win, ctx);
  for (const [k, text] of s.texts.entries()) {
    const out: Op[] = [];
    // opening draws the frame before it prints, and prints with `-0x33B2` up (no presenting): nothing else differs
    if (!k && framed) out.push(['frame', x, y, w, h]);
    print(text, win, ctx, out);
    const cells: number[][] = [];
    const got = out.filter(o => {
      if (o[0] !== 'list') return true;
      for (const [cx, cy] of s.list) cells.push([cx + o[2], cy + o[3]]);
      return false;
    });
    // the program's requests for a darkened view are fills of the view with a pattern
    const want = s.ops[k]!.map(o => {
      const r = o as unknown as (string | number)[];
      return r[0] === 'fill' && r[1] === 8 && r[2] === 8 && r[3] === 223 && r[4] === 139 && r[5] === 2 ? ['dim', (r[6] as number | undefined) ?? 4] : r;
    });
    const st = s.states[k]!;
    const a = JSON.stringify([got, cells, win.mode, win.margin, win.ty, win.tx, win.font, [win.x, win.y, win.w, win.h]]);
    const b = JSON.stringify([want, st.cells, st.mode, st.margin, st.ty, st.tx, st.font, st.rect]);
    if (a !== b) return `print ${k} of ${JSON.stringify(text)}\n${a}\n${b}`;
  }
  return null;
}

describe.skipIf(!file)('MM3 windows', () => {
  const data = () => JSON.parse(gunzipSync(readFileSync(file!)).toString()) as Data;
  it('prints as the program does, every code', () => {
    const all = data().sessions;
    const bad = all.map(s => differs(s)).filter(Boolean);
    expect(bad.slice(0, 2)).toEqual([]);
    expect(bad.length).toBe(0);
    expect(all.length).toBeGreaterThan(200);
    // null controls: a wider window, tight lines turned about, another inset
    expect(all.filter(s => differs(s, w => { w.w += 8; })).length).toBeGreaterThan(all.length / 4);
    expect(all.filter(s => differs(s, (_, c) => { c.tight = !c.tight; })).length).toBeGreaterThan(all.length / 6);
    expect(all.filter(s => differs(s, (_, c) => { c.index = 0; })).length).toBeGreaterThan(all.length / 3);
  });
  it('draws the frame as the program does', () => {
    const all = data().frames;
    const mine = (w: [number, number, number, number]) => frameOps(...w).map(o => ('tile' in o ? ['tile', o.tile, o.x, o.y] : ['fill', ...o.fill]));
    expect(all.filter(f => JSON.stringify(mine(f.win)) !== JSON.stringify(f.ops)).length).toBe(0);
    expect(all.filter(f => JSON.stringify(mine([f.win[0], f.win[1], f.win[2] + 8, f.win[3]])) !== JSON.stringify(f.ops)).length).toBe(all.length);
  });
  it('paints a frame tile as the program does', () => {
    const t = data().tiles, sheet = Uint8Array.from(Buffer.from(t.sheet, 'base64'));
    const sha = (fill: number, frame: number, x: number, y: number) => {
      const screen = new Uint8Array(64000).fill(fill);
      paintTile(screen, sheet, frame, x, y);
      return createHash('sha1').update(screen).digest('hex').slice(0, 16);
    };
    expect(t.cases.filter(c => sha(c.fill, c.frame, c.x, c.y) !== c.sha).length).toBe(0);
    expect(t.cases.filter(c => sha(c.fill, c.frame, c.x + 1, c.y) !== c.sha).length).toBe(t.cases.length);
  });
});
