/**
 * The party's battle command menu (game-rules section 21): CODE+0x119C2 run WHOLE in the oracle (`rules_oracle/rules13.py`, unit `bcmenu`) for one member's turn
 * with a scripted key stream. The port must read only what the game read and write the same bytes (strict footprint), consume exactly the same keys (and poll
 * the same way), log the same host calls and, with the user's executable (`data/mm2/amiga/data/mm2`, for the game's own strings), show the same picture at
 * every key wait (`pics`) and at the end (`rows`); without it the picture checks skip and the footprint checks still run (the strings are never read through
 * memory).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { type FeText, noText } from '../rules9.ts';
import { type Bc, type BcOpts, type BcTty, commandMenu, nullBcTty } from '../rules11.ts';
import { Mm2Exe } from '../../mm-classic/mm2/exe.ts';
import { TextScreen } from '../../mm-classic/mm2/textscreen.ts';
import { fnv, rowsOf } from '../../mm-classic/mm2/grid-hash.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';

const EXE = resolve(RETAIL_DIR, 'mm2');
const have = existsSync(EXE);
const exe = have ? new Mm2Exe(new Uint8Array(readFileSync(EXE))) : null;
/** the picture's digest as rules11.py / rules13.py take it (rules9.test.ts `digest`) */
function digest(s: TextScreen): number {
  const b: number[] = [];
  for (const row of s.cells) for (const c of row) { if (c) b.push(c.ch & 0xff, c.fg & 0xff, c.bg & 0xff, c.mode & 7); else b.push(0x20, 0xff, 0xff, 0xff); }
  return fnv(b);
}
const text: FeText = exe ? { pea: s => exe.peaString(s), ovl: s => exe.ovlPea(s), code: a => exe.cstr(a - 0x100000) } : noText;

interface Run { m: StrictMem; left: number; polls: number[]; calls: [string, number[]][]; pics: number[]; scr: TextScreen | null; err?: unknown }
export function play(v: any, o: BcOpts = {}, screen = have): Run {
  const m = new StrictMem(v.init, v.wpre);
  const scr = screen ? new TextScreen() : null;
  const keys = [...v.keys], outcome = [...v.outcome], calls: [string, number[]][] = [], pics: number[] = [], polls: number[] = [];
  const B: Bc = {
    m, t: (scr as unknown as BcTty) ?? nullBcTty(), s: text,
    io: {
      key: () => { if (scr) pics.push(digest(scr)); if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
      poll: () => { const k = keys[0] === 0x1b ? keys.shift()! : 0; polls.push(k); return k; },
      call: (name, args) => {
        if (name === 'castCB' || name === 'castNC') { const ok = outcome.length ? outcome.shift()! : 1; calls.push([name, [...args, ok]]); return ok; }
        calls.push([name, args]); return 0;
      },
    },
  };
  const r: Run = { m, left: 0, polls, calls, pics, scr };
  try { commandMenu(B, o); } catch (e) { r.err = e; }
  r.left = keys.length;
  return r;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function agrees(v: any, o: BcOpts = {}, screen = false): boolean {
  const r = play(v, o, screen);
  if (r.err || r.left || !same(r.m.changes(), v.fin) || !same(r.calls, v.calls) || !same(r.polls, v.polls)) return false;
  return !screen || (same(r.pics, v.pics) && same(rowsOf(r.scr!), v.rows));
}

describe('MM2 battle command menu CODE+0x119C2 against the game', () => {
  const V = load('bcmenu');
  it(`one member's turn: footprint, keys and polls, host calls${have ? ', the picture at every key wait and at the end' : ''}`, () => {
    expect(V.length).toBeGreaterThan(50);
    for (const v of V) {
      const r = play(v);
      if (r.err) throw r.err;
      expect(r.m.changes()).toEqual(v.fin);
      expect(r.left).toBe(0);
      expect(r.polls).toEqual(v.polls);
      expect(r.calls).toEqual(v.calls);
      if (r.scr) { expect(r.pics).toEqual(v.pics); expect(rowsOf(r.scr)).toEqual(v.rows); }
    }
  }, 300_000);
  it('the vectors cover every order', () => {
    const has = (n: string) => V.some((v: any) => v.calls.some((c: any) => c[0] === n));
    for (const n of ['resolve', 'castCB', 'view', 'options', 'imsg', 'save']) expect(has(n), n).toBe(true);
    for (const k of [0x01, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x50, 0x51, 0x52, 0x53, 0x55, 0x56]) expect(V.some((v: any) => v.keys.includes(k)), k.toString(16)).toBe(true);
    expect(V.some((v: any) => v.polls.includes(0x1b))).toBe(true);
  });
  const bad = (o: BcOpts) => V.filter((v: any) => !agrees(v, o)).length;
  it('null control: shoot allowed from the front rank too disagrees', () => { expect(bad({ noShootRank: true })).toBeGreaterThan(0); });
  it('null control: a cast that did not happen still ending the turn disagrees', () => { expect(bad({ castAlwaysEnds: true })).toBeGreaterThan(0); });
  it.skipIf(!have)('null control: the party lines without the front-rank mark change the pictures', () => {
    expect(V.filter((v: any) => v.calls.length && !agrees(v, { noFrontMark: true }, true)).length).toBeGreaterThan(0);
  });
});
