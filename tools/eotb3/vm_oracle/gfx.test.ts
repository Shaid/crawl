/** tools/eotb3/remake/gfx.ts against INTERP.EXE's own drawing natives (gfx.py): made-up data, no files needed. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Gfx, TABLES_AT } from '../remake/gfx.ts';

type Op = [string, ...(number | string)[]];
interface Case { seed: number; res: Record<string, string>; ops: Op[]; steps: [number, string][] }
const vectors = process.env.GFX_VECTORS ?? new URL('./vectors/gfx.json.gz', import.meta.url);
const cases = JSON.parse(gunzipSync(readFileSync(vectors)).toString()) as Case[];
/** the ten colour codes are program data: without the user's program, cases that use one are skipped */
const exe = new URL('../../../data/eotb3/dosvga/INTERP.EXE', import.meta.url);
let codes: Uint8Array | null = null;
try { const b = readFileSync(exe); codes = findCodes(b); } catch { /* no data */ }
/** the table is at data offset 0x110c; the data object's pages are found through the file's own LE header */
function findCodes(b: Buffer): Uint8Array {
  const le = b.readUInt32LE(0x3c), pageSize = b.readUInt32LE(le + 0x28), pages = b.readUInt32LE(le + 0x80);
  const object = le + b.readUInt32LE(le + 0x40) + 24, first = b.readUInt32LE(object + 12);
  return new Uint8Array(b.subarray(pages + (first - 1) * pageSize + 0x110c, pages + (first - 1) * pageSize + 0x110c + 10));
}
const usesCode = (c: Case): boolean => Object.values(c.res).some(v => /%[0-9]/.test(Buffer.from(v, 'base64').toString('latin1').startsWith('S:') ? Buffer.from(v, 'base64').toString('latin1') : ''));

const ascii = (s: string): Uint8Array => Uint8Array.from(s, ch => ch.charCodeAt(0));

function play(c: Case, mutate: (g: Gfx) => void = () => {}): number {
  const res = new Map(Object.entries(c.res).map(([k, v]) => [Number(k), new Uint8Array(Buffer.from(v, 'base64'))]));
  const g = new Gfx(id => res.get(id)!, codes ?? new Uint8Array(10));
  mutate(g);
  const state = (): string => {
    const h = createHash('sha1');
    for (let i = 0; i < 6; i++) { const w = g.s.windows[i]; if (w) { h.update(Uint8Array.of(i)); h.update(w.pixels); } }
    h.update(g.s.dac);
    h.update(g.s.tables.subarray(0, 0x3d360 - TABLES_AT));
    h.update(g.s.tables.subarray(0x3f860 - TABLES_AT, 0x3f880 - TABLES_AT));
    const t = new DataView(new ArrayBuffer(16));
    for (let i = 0; i < 2; i++) { t.setInt32(8 * i, g.s.texts[i]!.x, true); t.setInt32(8 * i + 4, g.s.texts[i]!.y, true); }
    h.update(new Uint8Array(t.buffer));
    return h.digest('hex').slice(0, 12);
  };
  for (const [k, [name, ...raw]] of c.ops.entries()) {
    const a = raw as number[];
    const [p, q, r, s, t, u, v, w, z] = a as [number, number, number, number, number, number, number, number, number];
    let ret = 0;
    switch (name) {
      case 'set_palette': g.setPalette(p, q); break;
      case 'assign_window': ret = g.assignWindow(p, q, r, s, t); break;
      case 'assign_subwindow': ret = g.assignSubwindow(p, q, r, s, t, u); break;
      case 'release_window': g.releaseWindow(p); break;
      case 'wipe_window': g.wipe(p, q); break;
      case 'set_x1': g.setEdge(p, 'x0', q); break;
      case 'set_x2': g.setEdge(p, 'x1', q); break;
      case 'set_y1': g.setEdge(p, 'y0', q); break;
      case 'set_y2': g.setEdge(p, 'y1', q); break;
      case 'get_x1': ret = g.edge(p, 'x0'); break;
      case 'get_x2': ret = g.edge(p, 'x1'); break;
      case 'get_y1': ret = g.edge(p, 'y0'); break;
      case 'get_y2': ret = g.edge(p, 'y1'); break;
      case 'refresh_window': g.copy(p, q); break;
      case 'draw_bitmap': g.drawBitmap(p, q, r, s, t, u, v, w, z); break;
      case 'get_bitmap_height': ret = g.bitmapHeight(p, q); break;
      case 'fill_rectangle': g.fillRect(p, q, r, s, t, u); break;
      case 'draw_rectangle': g.drawRect(p, q, r, s, t, u); break;
      case 'hash_rectangle': g.hashRect(p, q, r, s, t, u); break;
      case 'solid_bar_graph': g.barGraph(a); break;
      case 'draw_line': g.drawLine(p, q, r, s, t, u); break;
      case 'text_window': g.textWindow(p, q); break;
      case 'text_style': g.textStyle(p, q, r); break;
      case 'text_xy': g.textXY(p, q, r); break;
      case 'text_color': g.textColor(p, q, r); break;
      case 'text_refresh_window': g.textRefresh(p, q); break;
      case 'home': g.home(p); break;
      case 'get_text_x': ret = g.textX(p); break;
      case 'get_text_y': ret = g.textY(p); break;
      case 'char_width': ret = g.charWidthOf(p, q); break;
      case 'font_height': ret = g.fontHeightOf(p); break;
      case 'crout': g.print(p, Uint8Array.of(10)); break;
      case 'sprint': g.format(p, ascii(raw[1] as string), [], () => new Uint8Array()); break;
      case 'print': {
        const strings: string[] = [];
        const args = raw.slice(2).map(x => (typeof x === 'string' ? strings.push(x) - 1 : x));
        g.format(p, g.stringResource(q), args, i => ascii(strings[i]!));
        break;
      }
      default: throw new Error(name);
    }
    if (process.env.DUMP) dumpAt(c.seed, k, g);
    const want = c.steps[k]!;
    const isRet = /^(get_|assign_|char_|font_)/.test(name);
    if ((isRet && (ret | 0) !== (want[0] | 0)) || state() !== want[1]) return k;
  }
  return -1;
}

function dumpAt(seed: number, k: number, g: Gfx): void {
  const d = JSON.parse(readFileSync(process.env.DUMP!, 'utf8')) as { seed: number; k: number; win: (string | null)[]; tables: string; dac: string; t: number[] }[];
  for (const e of d) {
    if (e.seed !== seed || e.k !== k) continue;
    e.win.forEach((w, i) => {
      const have = g.s.windows[i];
      if (!w || !have) return;
      const want = Buffer.from(w, 'base64'), diff: number[][] = [];
      for (let j = 0; j < want.length; j++) if (want[j] !== have.pixels[j]) diff.push([j % (have.x1 - have.x0 + 1), Math.floor(j / (have.x1 - have.x0 + 1)), want[j]!, have.pixels[j]!]);
      if (diff.length) console.log(seed, k, 'win', i, diff.length, JSON.stringify(diff.slice(0, 8)), JSON.stringify(diff.slice(-3)));
    });
    const tb = Buffer.from(e.tables, 'base64').findIndex((v, i) => v !== g.s.tables[i]);
    if (tb >= 0) console.log(seed, k, 'table differs at', (tb + 0x3bf00).toString(16));
    if (!Buffer.from(e.dac, 'base64').equals(Buffer.from(g.s.dac))) console.log(seed, k, 'dac differs');
    console.log(seed, k, 'text', e.t, g.s.texts.slice(0, 2).map(t => [t.x, t.y]).flat());
  }
}

const run = codes ? cases : cases.filter(c => !usesCode(c));

describe('AESOP/32 windows, pictures and text', () => {
  it('every call leaves what the program leaves', () => {
    const bad = run.map(c => ({ seed: c.seed, k: play(c), c })).filter(r => r.k >= 0)
      .map(r => `${r.seed}:${r.k}:${JSON.stringify(r.c.ops[r.k])}`);
    expect(bad.length, bad.slice(0, 12).join('  ')).toBe(0);
  }, 120_000);

  it('notices a change (null controls)', () => {
    const differ = (mutate: (g: Gfx) => void): number => run.filter(c => play(c, mutate) >= 0).length;
    expect(differ(g => { const f = g.drawBitmap.bind(g); g.drawBitmap = (p, t, n, x, y, sc, fl, r, l) => f(p, t, n, x, y, sc ? sc + 1 : 0, fl, r, l); })).toBeGreaterThan(0);
    expect(differ(g => { const f = g.print.bind(g); g.print = (i, t) => { g.s.texts[i]!.x += 1; f(i, t); }; })).toBeGreaterThan(0);
    expect(differ(g => { const f = g.hashRect.bind(g); g.hashRect = (p, a, b, c, d, col) => f(p, a + 1, b, c, d, col); })).toBeGreaterThan(0);
  }, 240_000);
});
