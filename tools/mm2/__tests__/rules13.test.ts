/**
 * The endgame and the map loader (game-rules section 22): CODE+0x14EA4 (the control room) and CODE+0x1B2A (the map loader) run WHOLE in the oracle
 * (`rules_oracle/rules15.py`, units `ctlroom` and `mlgoto`). The port must read only what the game read and write the same bytes (strict footprint), consume
 * exactly the same keys (idle polls counted), log the same host calls and, with the user's executable (for the game's own strings), show the same picture at
 * every key it takes (`pics`) and at the end (`rows`); without it the picture checks skip and the footprint checks still run.
 *
 * The control room's two constant words are synthetic in every vector (the harness overwrites them in its copy of the code): the test hands the port the
 * vector's `word` / `answer`, never the executable's.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { type FeText, noText } from '../rules9.ts';
import { type BcTty, nullBcTty } from '../rules11.ts';
import { type Ctl, type CtlOpts, controlRoom } from '../rules13.ts';
import { Mm2Exe } from '../../mm-classic/mm2/exe.ts';
import { TextScreen } from '../../mm-classic/mm2/textscreen.ts';
import { fnv, rowsOf } from '../../mm-classic/mm2/grid-hash.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
const have = existsSync(EXE);
const exe = have ? new Mm2Exe(new Uint8Array(readFileSync(EXE))) : null;
function digest(s: TextScreen): number {
  const b: number[] = [];
  for (const row of s.cells) for (const c of row) { if (c) b.push(c.ch & 0xff, c.fg & 0xff, c.bg & 0xff, c.mode & 7); else b.push(0x20, 0xff, 0xff, 0xff); }
  return fnv(b);
}
const text: FeText = exe ? { pea: s => exe.peaString(s), ovl: s => exe.ovlPea(s), code: a => exe.cstr(a - 0x100000) } : noText;

interface Run { m: StrictMem; left: number; calls: [string, number[]][]; pics: number[]; scr: TextScreen | null; err?: unknown; end?: string }
export function playCtl(v: any, o: CtlOpts = {}, screen = have): Run {
  const m = new StrictMem(v.init, v.wpre);
  const scr = screen ? new TextScreen() : null;
  const keys: number[] = [...v.keys], calls: [string, number[]][] = [], pics: number[] = [];
  const take = () => { if (scr) pics.push(digest(scr)); if (!keys.length) throw new Error('key script exhausted'); const k = keys.shift()!; if (k < 0) throw new Error('idle run at a blocking read'); return k; };
  const C: Ctl = {
    m, t: (scr as unknown as BcTty) ?? nullBcTty(), s: text, secret: { word: v.word, answer: v.answer },
    io: {
      key: take,
      poll: () => {
        if (keys.length && keys[0] < 0) { keys[0]++; if (keys[0] === 0) keys.shift(); return 0; }
        if (!keys.length) throw new Error('key script exhausted');
        return take();
      },
      call: (name, args) => { calls.push([name, args]); return name === 'load' ? 1 : 0; },
    },
  };
  const r: Run = { m, left: 0, calls, pics, scr };
  try { r.end = controlRoom(C, o); } catch (e) { r.err = e; }
  r.left = keys.length;
  return r;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const calls = (v: any) => v.calls.map((c: any) => c[0] === 'free' ? ['free', [1]] : c);
function agreesCtl(v: any, o: CtlOpts = {}, screen = false): boolean {
  const r = playCtl(v, o, screen);
  if (r.err || r.left || !same(r.m.changes(), v.fin) || !same(r.calls, calls(v))) return false;
  return !screen || (same(r.pics, v.pics) && same(rowsOf(r.scr!), v.rows));
}

describe('MM2 control room CODE+0x14EA4 against the game', () => {
  const V = load('ctlroom');
  it(`the word, the substitution, the timed prompt, the win: footprint, keys, host calls${have ? ', the picture at every key and at the end' : ''}`, { timeout: 120_000 }, () => {
    expect(V.length).toBeGreaterThan(20);
    for (const v of V) {
      const r = playCtl(v);
      if (r.err) throw r.err;
      expect(r.m.changes()).toEqual(v.fin);
      expect(r.left).toBe(0);
      expect(r.calls).toEqual(calls(v));
      if (r.scr) { expect(r.pics).toEqual(v.pics); expect(rowsOf(r.scr)).toEqual(v.rows); }
    }
  }, 300_000);
  it('the vectors cover the three endings', { timeout: 300_000 }, () => {
    const ends = new Set(V.map((v: any) => playCtl(v, {}, false).end));
    for (const e of ['wrong', 'timeout', 'won']) expect(ends.has(e), e).toBe(true);
  });
  const bad = (o: CtlOpts) => V.filter((v: any) => !agreesCtl(v, o)).length;
  it('null control: the party bit not needed disagrees', () => { expect(bad({ noPartyBit: true })).toBeGreaterThan(0);  }, 300_000);
  it('null control: the typed word not upper-cased disagrees', () => { expect(bad({ noUpcase: true })).toBeGreaterThan(0);  }, 300_000);
  it('null control: a countdown of 50 a poll disagrees', () => { expect(bad({ timerStep: 50 })).toBeGreaterThan(0);  }, 300_000);
  it('null control: the 50,000,000 paid again to a member who had it disagrees', () => { expect(bad({ xpAlways: true })).toBeGreaterThan(0);  }, 300_000);
});

// ---- the map loader --------------------------------------------------------------------------------------------------------------------------------------------------------------
import { type GotoOpts, mapLoader } from '../rules13.ts';
function playGoto(v: any, o: GotoOpts = {}) {
  const m = new StrictMem(v.init, v.wpre);
  const calls: [string, number[]][] = [];
  let hn = 0;
  const io = { call: (name: string, args: number[]) => {
    if (name === 'load') { calls.push([name, args]); return 0x3c0000 + 0x100 * ++hn; }
    calls.push([name, name === 'free' ? [(args[0] - 0x3c0000) >> 8] : args]); return 0;
  } };
  let err: unknown;
  try { mapLoader(m, io, v.args[0], v.args[1], v.args[2], o); } catch (e) { err = e; }
  return { m, calls, err };
}
describe('MM2 map loader CODE+0x1B2A against the game', () => {
  const V = load('mlgoto');
  it('area type, overland flag, images, attrib record, graphics set, pages, position, redraw: footprint and host calls', { timeout: 120_000 }, () => {
    expect(V.length).toBeGreaterThan(5);
    for (const v of V) {
      const r = playGoto(v);
      if (r.err) throw r.err;
      expect(r.m.changes()).toEqual(v.fin);
      expect(r.calls).toEqual(v.calls);
    }
  }, 300_000);
  it('the vectors cover a screen change with image loads, the graphics set file and a same-screen move', { timeout: 120_000 }, () => {
    const has = (f: (v: any) => boolean) => V.some(f);
    expect(has(v => v.calls.some((c: any) => c[0] === 'load'))).toBe(true);
    expect(has(v => v.calls.some((c: any) => c[0] === 'free'))).toBe(true);
    expect(has(v => !v.calls.some((c: any) => c[0] === 'evrec'))).toBe(true);
    expect(has(v => v.args[0] >= 41 && v.args[0] <= 44 && v.calls.some((c: any) => c[0] === 'load'))).toBe(true);
  });
  const bad = (o: GotoOpts) => V.filter((v: any) => { const r = playGoto(v, o); return !!r.err || !same(r.m.changes(), v.fin) || !same(r.calls, v.calls); }).length;
  it('null control: overland only for area types 3 and 4 disagrees', () => { expect(bad({ overlandTypes: [3, 4] })).toBeGreaterThan(0); }, 300_000);
  it('null control: the graphics set without the table for screens 41..44 disagrees', () => { expect(bad({ noScreenSets: true })).toBeGreaterThan(0); }, 300_000);
});

// the loader with the user's own attrib.dat (generated/ only: `rules15.py mlgotoretail`; skipped without it)
const RETAIL = resolve('tools/mm2/rules_oracle/generated/mlgotoretail.json');
describe.skipIf(!existsSync(RETAIL))('MM2 map loader CODE+0x1B2A with the retail attrib.dat', () => {
  it('footprint and host calls', { timeout: 120_000 }, () => {
    const V = JSON.parse(readFileSync(RETAIL, 'utf8'));
    for (const v of V) { const r = playGoto(v); if (r.err) throw r.err; expect(r.m.changes()).toEqual(v.fin); expect(r.calls).toEqual(v.calls); }
  }, 300_000);
});
