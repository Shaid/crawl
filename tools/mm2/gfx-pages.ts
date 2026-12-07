/**
 * Might & Magic II (Amiga): the two-page cell picture the game's drawing is recorded into and replayed from (the oracle's `Pages` / `MPages` / `SPages`,
 * rules11.py / rules13.py / rules17.py). Split out of `cpu.ts` (2026-12-08) so the run-time views can replay a drawing without importing the 68000 interpreter
 * (docs/remake-architecture.md "Original code at run time"); `cpu.ts` re-exports it.
 */
import { g, type Mem } from './rules-mem.ts';
import type { Cell } from '../mm-classic/mm2/textscreen.ts';
import { fnv } from '../mm-classic/mm2/grid-hash.ts';

/** the two rastports and their bitmaps (rules11.py RP0 / RP1 / BM0 / BM1), in the interpreter's small host area */
export const RP0 = 0x500000, RP1 = 0x501000, BM0 = 0x502000, BM1 = 0x503000;

// ---- the cell picture -----------------------------------------------------------------------------------------------------------------------------------------------------------
type Page = (Cell | null)[][];
/** a recorded drawing operation (GfxPages.log): i = a rastport's starting pens, c = a graphics call, b = BltBitMap, s = ScrollRaster, v / r = save-under / restore */
export type GfxOp = ['i', number, number, number] | ['c', string, number[], number[] | null] | ['b', ...number[]] | ['s', ...number[]] | ['v', ...number[]] | ['r', number];
const blankPage = (): Page => Array.from({ length: 24 }, () => new Array<Cell | null>(40).fill(null));
/** the oracle's two-page cell recorder (rules11.py `Pages` with rules13's save-under and rules17's scroll); `pages` may be a TextScreen's own arrays */
export class GfxPages {
  pages: Page[];
  private st = new Map<number, { a: number; b: number; m: number }>();
  private pos = new Map<number, [number, number]>();
  private saved = new Map<number, [number, [number, number, Cell | null][]]>();
  /** when set, every drawing operation is appended here (with the pens a rastport starts from resolved), for `replay` on another picture */
  log: GfxOp[] | null = null;
  constructor(pages?: Page[]) { this.pages = pages ?? [blankPage(), blankPage()]; }
  private page(rp: number) { return rp === RP1 ? 1 : 0; }
  private s(m: Mem | null, rp: number) {
    let v = this.st.get(rp);
    if (!v) {
      if (!m) throw new Error('mm2 gfx: a rastport without its starting pens');
      v = { a: m.r8((m.r32(g(-24988)) + 18) >>> 0), b: m.r8(g(-854)), m: 1 }; this.st.set(rp, v);
      this.log?.push(['i', rp, v.a, v.b]);
    }
    return v;
  }
  /** apply a recorded operation list (from `log`) to this picture */
  replay(ops: GfxOp[]) {
    const log = this.log; this.log = null;
    for (const o of ops) {
      switch (o[0]) {
        case 'i': this.st.set(o[1], { a: o[2], b: o[3], m: 1 }); break;
        case 'c': this.call(null, o[1], o[2], o[3] ?? undefined); break;
        case 'b': this.blit(...(o.slice(1) as [number, number, number, number, number, number, number, number])); break;
        case 's': this.scroll(null, ...(o.slice(1) as [number, number, number, number, number, number, number])); break;
        case 'v': this.save(o[1], o[2], o[3], o[4], o[5], o[6]); break;
        case 'r': this.restore(o[1]); break;
      }
    }
    this.log = log;
  }
  call(m: Mem | null, name: string, a: number[], text?: number[]) {
    const rp = a[0], s = this.s(m, rp), cells = this.pages[this.page(rp)];
    this.log?.push(['c', name, a, text ?? null]);
    switch (name) {
      case 'APen': s.a = a[1] & 0xff; break;
      case 'BPen': s.b = a[1] & 0xff; break;
      case 'DrMd': s.m = a[1] & 0xff; break;
      case 'Move': this.pos.set(rp, [a[1], a[2]]); break;
      case 'Draw': {
        const [x0, y] = this.pos.get(rp) ?? [0, 0], x1 = a[1];
        if ((((y - 8) % 8) + 8) % 8 === 7) {
          const r = Math.floor((y - 8) / 8);
          for (let c = Math.floor(Math.min(x0, x1) / 8); c <= Math.floor(Math.max(x0, x1) / 8); c++) if (r >= 0 && r < 24 && c >= 0 && c < 40) cells[r][c] = { ch: 0x20, fg: s.a, bg: s.a, mode: 1 };
        }
        this.pos.set(rp, [x1, y]); break;
      }
      case 'Text': {
        const [x, y] = this.pos.get(rp) ?? [0, 0];
        const r = Math.floor((y - 14) / 8), c = Math.floor(x / 8);
        text!.forEach((ch, i) => { if (r >= 0 && r < 24 && c + i >= 0 && c + i < 40) cells[r][c + i] = { ch, fg: s.a, bg: s.b, mode: s.m }; });
        this.pos.set(rp, [x + 8 * text!.length, y]); break;
      }
    }
  }
  blit(src: number, sx: number, sy: number, dst: number, dx: number, dy: number, w: number, h: number) {
    this.log?.push(['b', src, sx, sy, dst, dx, dy, w, h]);
    const S = this.pages[src === BM0 ? 0 : 1], D = this.pages[dst === BM0 ? 0 : 1];
    const snap = S.map(r => r.slice());
    for (let r = 0; r < 24; r++) {
      const y = 8 * r + 8; if (!(sy <= y && y < sy + h)) continue;
      for (let c = 0; c < 40; c++) {
        const x = 8 * c; if (!(sx <= x && x < sx + w)) continue;
        const rr = r + Math.floor((dy - sy) / 8), cc = c + Math.floor((dx - sx) / 8);
        if (rr >= 0 && rr < 24 && cc >= 0 && cc < 40) D[rr][cc] = snap[r][c];
      }
    }
  }
  scroll(m: Mem | null, rp: number, dx: number, dy: number, x0: number, y0: number, x1: number, y1: number) {
    const s = this.s(m, rp), cells = this.pages[this.page(rp)];
    this.log?.push(['s', rp, dx, dy, x0, y0, x1, y1]);
    dx |= 0; dy |= 0;
    const inside = (r: number, c: number) => x0 <= 8 * c && 8 * c <= x1 && y0 <= 8 * r + 8 && 8 * r + 8 <= y1;
    const snap = cells.map(r => r.slice());
    for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) {
      if (!inside(r, c)) continue;
      const sr = r + Math.floor(dy / 8), sc = c + Math.floor(dx / 8);
      cells[r][c] = sr >= 0 && sr < 24 && sc >= 0 && sc < 40 && inside(sr, sc) ? snap[sr][sc] : { ch: 0x20, fg: s.b, bg: s.b, mode: 1 };
    }
  }
  save(h: number, page: number, x0: number, y0: number, x1: number, y1: number) {
    this.log?.push(['v', h, page, x0, y0, x1, y1]);
    const cells: [number, number, Cell | null][] = [];
    for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) if (x0 <= 8 * c && 8 * c <= x1 && y0 <= 8 * r && 8 * r <= y1) cells.push([r, c, this.pages[page][r][c]]);
    this.saved.set(h, [page, cells]);
  }
  restore(h: number) {
    this.log?.push(['r', h]);
    const v = this.saved.get(h); if (!v) return;
    this.saved.delete(h);
    for (const [r, c, cell] of v[1]) this.pages[v[0]][r][c] = cell;
  }
  digest(p = 0): number {
    const b: number[] = [];
    for (const row of this.pages[p]) for (const c of row) { if (c) b.push(c.ch & 0xff, c.fg & 0xff, c.bg & 0xff, c.mode & 7); else b.push(0x20, 0xff, 0xff, 0xff); }
    return fnv(b);
  }
  rows(p = 0): [number, string, string, string][] {
    const hx = (v: number) => (v < 16 ? (v & 15).toString(16) : '+');
    return this.pages[p].map(row => [fnv(row.map(c => (c ? c.ch : 0x20))), row.map(c => (c ? hx(c.fg) : '.')).join(''), row.map(c => (c ? hx(c.bg) : '.')).join(''), row.map(c => (c ? String(c.mode & 7) : '.')).join('')]);
  }
}

