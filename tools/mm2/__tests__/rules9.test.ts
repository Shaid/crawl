/**
 * The front end (game-rules section 19): the roster screen, the inn's hand-over, character creation, the menu's roster viewer, the title menu loop, its text
 * pages, the title animation and the globe.32 unpack, each run WHOLE in the oracle (`rules_oracle/rules11.py`) with a scripted key stream. The port must read
 * only what the game read and write the same bytes (strict footprint), consume exactly the same keys and log the same host calls. With the user's executable
 * (`data/mm2/amiga/data/mm2`, for the game's own strings) it must also show the same picture at every key wait (`pics`) and at the end (`rows`); without it
 * those picture checks skip and the footprint checks still run (the strings are never read through memory).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import {
  type Fe, type FeOpts, type FeText, type FeTty, type MenuItem, FeQuit, noText, nullTty,
  rosterScreen, innRoster, createScreen, viewRoster, menuLoop, textPage, titleAnim, unpackGlobe, TEXT_PAGE_ENTRY, type TextPage,
} from '../rules9.ts';
import { Mm2Exe } from '../../mm-classic/mm2/exe.ts';
import { TextScreen } from '../../mm-classic/mm2/textscreen.ts';
import { fnv, rowsOf } from '../../mm-classic/mm2/grid-hash.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
const have = existsSync(EXE);
const exe = have ? new Mm2Exe(new Uint8Array(readFileSync(EXE))) : null;
const text: FeText = exe ? { pea: s => exe.peaString(s), ovl: s => exe.ovlPea(s), code: a => exe.cstr(a - 0x100000) } : noText;

/** the oracle's page digest (rules11.py `Pages.digest`): codes, pens and draw modes of the 960 visible cells, an empty cell as 20 FF FF FF */
export function digest(s: TextScreen): number {
  const b: number[] = [];
  for (const row of s.cells) for (const c of row) { if (c) b.push(c.ch & 0xff, c.fg & 0xff, c.bg & 0xff, c.mode & 7); else b.push(0x20, 0xff, 0xff, 0xff); }
  return fnv(b);
}

type Unit = 'feroster' | 'feinn' | 'fecreate' | 'feview';
interface Run { m: StrictMem; left: number; calls: [string, number[]][]; pics: number[]; scr: TextScreen | null; err?: unknown }
function play(v: any, unit: Unit, o: FeOpts = {}, screen = have): Run {
  const m = new StrictMem(v.init, v.wpre);
  const scr = screen ? new TextScreen() : null;
  const keys = [...v.keys], calls: [string, number[]][] = [], pics: number[] = [];
  const F: Fe = {
    m, t: (scr as unknown as FeTty) ?? nullTty(), s: text,
    io: {
      key: () => { if (scr) pics.push(digest(scr)); if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
      call: (name, args) => {
        if (name === 'clip') { const want = v.calls[calls.length]; const h = want ? (want[1][4] << 16) | want[1][5] : 0; calls.push([name, [...args, h >>> 16, h & 0xffff]]); return h >>> 0; }
        calls.push([name, args]); return 0;
      },
    },
  };
  const r: Run = { m, left: 0, calls, pics, scr };
  try {
    if (unit === 'feroster') rosterScreen(F, o);
    else if (unit === 'feinn') innRoster(F, o);
    else if (unit === 'fecreate') createScreen(F, o);
    else viewRoster(F, o);
  } catch (e) { if (!(e instanceof FeQuit)) r.err = e; }
  r.left = keys.length;
  return r;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function agrees(v: any, unit: Unit, o: FeOpts = {}, screen = false): boolean {
  const r = play(v, unit, o, screen);
  if (r.err || r.left || !same(r.m.changes(), v.fin) || !same(r.calls, v.calls)) return false;
  return !screen || (same(r.pics, v.pics) && same(rowsOf(r.scr!), v.rows));
}

describe('MM2 front end: whole screens against the game', () => {
  for (const unit of ['feroster', 'feinn', 'fecreate', 'feview'] as Unit[]) {
    it(`${unit}: footprint, keys consumed, host calls${have ? ', the picture at every key wait and at the end' : ''}`, () => {
      const V = load(unit);
      expect(V.length).toBeGreaterThan(30);
      for (const v of V) {
        const r = play(v, unit);
        if (r.err) throw r.err;
        expect(r.m.changes()).toEqual(v.fin);
        expect(r.left).toBe(0);
        expect(r.calls).toEqual(v.calls);
        if (r.scr) { expect(r.pics).toEqual(v.pics); expect(rowsOf(r.scr)).toEqual(v.rows); }
      }
      expect(V.some((v: any) => Object.keys(v.fin).length > 4)).toBe(true);
    }, 120_000);
  }

  it('femenu: the title menu loop (picks, handlers, the A4-31304 division on leaving)', () => {
    const V = load('femenu');
    for (const v of V) {
      const m = new StrictMem(v.init, v.wpre), picks = [...v.picks], calls: [string, number[]][] = [];
      menuLoop({ m, t: nullTty(), s: noText, io: { key: () => 0, call: () => 0 } }, {
        pick: () => picks.shift()!, anim: md => calls.push(['anim', [md]]), strip: () => calls.push(['strip', []]), unstrip: () => calls.push(['unstrip', []]),
        run: (it: Exclude<MenuItem, 'town'>) => calls.push([it, []]),
      });
      expect(m.changes()).toEqual(v.fin); expect(picks.length).toBe(0); expect(calls).toEqual(v.calls);
    }
  });

  it('fetext: the three text pages', () => {
    const V = load('fetext');
    const which = (e: number) => (Object.entries(TEXT_PAGE_ENTRY).find(([, o]) => o === e)![0]) as TextPage;
    for (const v of V) {
      const m = new StrictMem(v.init, v.wpre), scr = have ? new TextScreen() : null, pics: number[] = [];
      textPage({ m, t: (scr as unknown as FeTty) ?? nullTty(), s: text, io: { key: () => 0, call: () => 0 } }, which(v.entry), () => { if (scr) pics.push(digest(scr)); });
      expect(m.changes()).toEqual(v.fin);
      if (scr) { expect(pics).toEqual(v.pics); expect(rowsOf(scr)).toEqual(v.rows); }
    }
  });

  it('feintro: the tune and the clip scripts of the title animation', () => {
    const V = load('feintro');
    for (const v of V) {
      const m = new StrictMem(v.init, v.wpre), calls: [string, number[]][] = [];
      let n = 0;
      const F: Fe = { m, t: nullTty(), s: noText, io: { key: () => 0, call: (name, args) => {
        if (name === 'clip') { const w = v.calls[calls.length]; calls.push([name, [...args, w[1][4], w[1][5]]]); return ((w[1][4] << 16) | w[1][5]) >>> 0; }
        calls.push([name, args]); return 0;
      } } };
      const poll = () => (++n === v.stop ? 1 : 0);
      titleAnim(F, 0, poll);
      for (let i = 0; i < v.steps; i++) titleAnim(F, 1, poll);
      if (v.end) titleAnim(F, 2, poll);
      expect(m.changes()).toEqual(v.fin); expect(calls).toEqual(v.calls);
    }
    expect(V.some((v: any) => v.calls.some((c: any) => c[0] === 'blit'))).toBe(true);
  });

  it('feglobe: the globe.32 unpack and its seven pointer tables', () => {
    for (const v of load('feglobe')) { const m = new StrictMem(v.init, v.wpre); unpackGlobe(m); expect(m.changes()).toEqual(v.fin); }
  });

  const bad = (unit: Unit, o: FeOpts) => load(unit).filter((v: any) => !agrees(v, unit, o)).length;
  it('null control: the roster screen without the town check on A-X / Ctrl-A..X disagrees', () => { expect(bad('feroster', { noTownCheck: true })).toBeGreaterThan(0); });
  it('null control: stats rolled in two passes, not three, disagree', () => { expect(bad('fecreate', { rollPasses: 2 })).toBeGreaterThan(0); });
  it('null control: no race modifiers on the stats disagrees', () => { expect(bad('fecreate', { noRaceMods: true })).toBeGreaterThan(0); });
  it('null control: names not padded with blanks disagree (creation and rename)', () => {
    expect(bad('fecreate', { noPad: true }) + bad('feview', { noPad: true })).toBeGreaterThan(0);
  });
  it.skipIf(!have)('null controls: plain decimal numbers (no eleven-digit power-table quirk), or the bottom rows not restored from page 1, change the pictures', () => {
    const V = [...load('feroster').slice(0, 400), ...load('feview').slice(0, 400)];
    const variant = (v: any, mk: () => TextScreen, unit: Unit) => {
      const alt = mk(), m = new StrictMem(v.init, v.wpre), keys = [...v.keys], pics: number[] = [];
      const F: Fe = { m, t: alt as unknown as FeTty, s: text, io: { key: () => { pics.push(digest(alt)); if (!keys.length) throw new Error('x'); return keys.shift()!; }, call: () => 0 } };
      try { if (unit === 'feroster') rosterScreen(F); else viewRoster(F); } catch { /* quit */ }
      return same(pics, v.pics);
    };
    const unitOf = (v: any): Unit => ('entry' in v ? 'feroster' : 'feview');
    const plain = () => { const s = new TextScreen(); s.number = (n, w, p) => { const d = String(n >>> 0); s.puts([...new Array<number>(Math.max(0, Math.min(w, 24) - d.length)).fill(p), ...[...d].map(c => c.charCodeAt(0))]); }; return s; };
    const noCopy = () => { const s = new TextScreen(); s.copyRect = () => {}; return s; };
    expect(V.filter(v => !variant(v, () => new TextScreen(), unitOf(v))).length).toBe(0);
    expect(V.filter(v => !variant(v, plain, unitOf(v))).length).toBeGreaterThan(0);
    expect(V.filter(v => !variant(v, noCopy, unitOf(v))).length).toBeGreaterThan(0);
  }, 120_000);
});
