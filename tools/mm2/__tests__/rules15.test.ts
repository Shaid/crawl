/**
 * The battle menu's sub-screens (game-rules 23.4): the character sheet CODE+0x907A and the options screen CODE+0x13CCE run WHOLE in the oracle in the battle mode
 * (`rules_oracle/rules16.py`, units `bcsheet` / `bcopts`) with a scripted key stream, over a synthetic screen on both drawing pages (an LCG over the vector's seed,
 * `startCells`). The port must read only what the game read and write the same bytes (strict footprint), consume the same keys, log the same host calls and,
 * with the user's executable (the game's own strings), show the same picture at every key wait and at the end on both pages; without it the picture checks skip.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { type FeText, noText } from '../rules9.ts';
import { type Bc, type BcTty, nullBcTty } from '../rules11.ts';
import { type ScrOpts, characterSheet, optionsScreen } from '../rules15.ts';
import { Mm2Exe } from '../../mm-classic/mm2/exe.ts';
import { TextScreen, type Cell } from '../../mm-classic/mm2/textscreen.ts';
import { fnv, rowsOf } from '../../mm-classic/mm2/grid-hash.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
const have = existsSync(EXE);
const exe = have ? new Mm2Exe(new Uint8Array(readFileSync(EXE))) : null;
const text: FeText = exe ? { pea: s => exe.peaString(s), ovl: s => exe.ovlPea(s), code: a => exe.cstr(a - 0x100000) } : noText;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** rules16.py `start_cells`: the synthetic screen under the sub-screen */
export function startCells(seed: number): [number, number, number, Cell][] {
  let x = seed >>> 0;
  const nxt = () => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return x >>> 8; };
  const out: [number, number, number, Cell][] = [];
  for (let pg = 0; pg < 2; pg++) for (let r = 0; r < 24; r++) for (let c = 0; c < 40; c++) {
    if (nxt() % 10 < 3) { const ch = LETTERS.charCodeAt(nxt() % 52); const fg = nxt() % 32; out.push([pg, r, c, { ch, fg, bg: 0, mode: 1 }]); }
  }
  return out;
}
const pageDigest = (cells: (Cell | null)[][]) => { const b: number[] = []; for (const row of cells) for (const c of row) { if (c) b.push(c.ch & 0xff, c.fg & 0xff, c.bg & 0xff, c.mode & 7); else b.push(0x20, 0xff, 0xff, 0xff); } return fnv(b); };
const rowsPage = (s: TextScreen, p: number) => rowsOf({ cells: s.pages[p] } as unknown as TextScreen);

export function play(v: any, which: 'sheet' | 'opts', o: ScrOpts = {}, screen = have) {
  const m = new StrictMem(v.init, v.wpre);
  const scr = screen ? new TextScreen() : null;
  if (scr) for (const [p, r, c, cell] of startCells(v.seed)) scr.pages[p][r][c] = cell;
  const keys = [...v.keys], calls: [string, number[]][] = [], pics: number[] = [];
  const B: Bc = {
    m, t: (scr as unknown as BcTty) ?? nullBcTty(), s: text,
    io: {
      key: () => { if (scr) pics.push(pageDigest(scr.pages[0])); if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
      poll: () => 0,
      call: (name, args) => { calls.push([name, args]); return 0; },
    },
  };
  let err: unknown = null;
  try { if (which === 'sheet') characterSheet(B, v.arg, o); else optionsScreen(B, o); } catch (e) { err = e; }
  return { m, calls, pics, scr, err, left: keys.length };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function agrees(v: any, which: 'sheet' | 'opts', o: ScrOpts = {}, screen = false) {
  const r = play(v, which, o, screen);
  if (r.err || r.left || !same(r.m.changes(), v.fin) || !same(r.calls, v.calls)) return false;
  return !screen || (same(r.pics, v.pics) && same(rowsPage(r.scr!, 0), v.rows) && same(rowsPage(r.scr!, 1), v.rows1));
}

for (const which of ['sheet', 'opts'] as const) {
  describe(`MM2 battle ${which === 'sheet' ? 'character sheet CODE+0x907A' : 'options screen CODE+0x13CCE'} against the game`, () => {
    const V = load(which === 'sheet' ? 'bcsheet' : 'bcopts');
    it(`footprint, keys, host calls${have ? ', both pages at every key wait and at the end' : ''}`, () => {
      expect(V.length).toBeGreaterThan(20);
      for (const v of V) {
        const r = play(v, which);
        if (r.err) throw r.err;
        expect(r.m.changes()).toEqual(v.fin);
        expect(r.left).toBe(0);
        expect(r.calls).toEqual(v.calls);
        if (r.scr) { expect(r.pics).toEqual(v.pics); expect(rowsPage(r.scr, 0)).toEqual(v.rows); expect(rowsPage(r.scr, 1)).toEqual(v.rows1); }
      }
    }, 300_000);
    if (which === 'sheet') {
      it('the vectors cover the quick reference, the spell book, a member switch and Esc', () => {
        expect(V.some((v: any) => v.arg === 0x51)).toBe(true);
        expect(V.some((v: any) => v.calls.some((c: any) => c[0] === 'save'))).toBe(true);
        expect(V.some((v: any) => v.keys.some((k: number) => k >= 0x32 && k <= 0x38))).toBe(true);
      });
      it('null control: Q not ending the sheet disagrees', () => { expect(V.filter((v: any) => !agrees(v, which, { sheetIgnoresQ: true })).length).toBeGreaterThan(0); });
      it.skipIf(!have)('null control: a book without its marks changes the pictures', () => {
        expect(V.filter((v: any) => v.calls.some((c: any) => c[0] === 'save') && !agrees(v, which, { noBookMarks: true }, true)).length).toBeGreaterThan(0);
      });
    } else {
      it('the vectors cover every switch and both wraps', () => {
        for (const k of [0x31, 0x32, 0x33, 0x34]) expect(V.some((v: any) => v.keys.includes(k)), k.toString(16)).toBe(true);
      });
      it('null control: no wrap of the display mode and the delay disagrees', () => { expect(V.filter((v: any) => !agrees(v, which, { noWrap: true })).length).toBeGreaterThan(0); });
    }
  });
}
