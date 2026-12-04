/**
 * The typed-number reader CODE+0x3EE0 (game-rules 27, `rules_oracle/rules19.py`): every vector of `numline` (the reader alone) and `exptrade` (the character sheet's
 * trade of gold / gems / food with the reader as the game's code) is replayed on the remake's 68000 interpreter in `rules16.test.ts`; here the description
 * model `numline.ts` is checked against the reader's return values, the trade's gold moves are shown to be in the vectors, and null controls.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { load } from './vectors.ts';
import { have, picAgrees, unruns } from './picvec.ts';
import { typedNumber } from '../numline.ts';
import { g } from '../rules-mem.ts';

const avail = (u: string) => existsSync(resolve('tools/mm2/rules_oracle/generated', `${u}.json`)) || existsSync(resolve('tools/mm2/rules_oracle/vectors', `${u}.json.gz`));

describe('typed-number reader CODE+0x3EE0 (rules19)', () => {
  it.skipIf(!avail('numline'))('the model gives every vector\'s return value and consumes every key', () => {
    const V = load('numline');
    const bad = V.filter((v: any) => { const r = typedNumber(v.keys, v.arg); return !r.done || r.used !== v.keys.length || r.value !== (v.ret & 0xffff); });
    expect(bad.slice(0, 3)).toEqual([]);
    expect(V.length).toBeGreaterThan(20);
    // the vectors exercise the rules: a non-zero value, Esc after digits, a Backspace that drops a digit, a maxlen-5 first digit refused
    expect(V.some((v: any) => v.ret > 0)).toBe(true);
    expect(V.some((v: any) => v.keys.indexOf(0x1b) > 0 && v.keys.slice(0, v.keys.indexOf(0x1b)).some((k: number) => k >= 0x30 && k <= 0x39))).toBe(true);
    expect(V.some((v: any) => v.keys.includes(0x08) || v.keys.includes(0xf0))).toBe(true);
  });
  it.skipIf(!avail('numline'))('null controls: a reader that ignores Backspace, ends on Esc with its digits, or takes any first digit disagrees', () => {
    const V = load('numline');
    const naive = (keys: number[], maxlen: number, o: { bs?: boolean; esc?: boolean; first?: boolean }) => {
      const max = Math.min(maxlen, 5); let t = '';
      for (const k of keys) {
        if (k >= 0x30 && k <= 0x39 && (o.first || t.length || max !== 5 || (k >= 0x31 && k <= 0x35))) { if (t.length < max) t += String.fromCharCode(k); }
        else if ((k === 8 || k === 0xf0) && !o.bs) t = t.slice(0, -1);
        else if (k === 0x1b) { if (!o.esc) t = ''; break; }
        if (k === 0x0d) break;
      }
      return t ? Number(t) & 0xffff : 0;
    };
    expect(V.filter((v: any) => naive(v.keys, v.arg, {}) !== v.ret).length).toBe(0);   // the same rule written another way agrees
    for (const o of [{ bs: true }, { esc: true }, { first: true }]) expect(V.filter((v: any) => naive(v.keys, v.arg, o) !== v.ret).length, JSON.stringify(o)).toBeGreaterThan(0);
  });
  it.skipIf(!have || !avail('numline'))('null control on the interpreter: Backspace replaced by Space breaks the vectors where it dropped a digit', () => {
    const V = load('numline').filter((v: any) => typedNumber(v.keys.map((k: number) => (k === 8 || k === 0xf0 ? 0x20 : k)), v.arg).value !== v.ret).slice(0, 10);
    expect(V.length).toBeGreaterThan(0);
    for (const v of V) expect(picAgrees({ ...v, keys: v.keys.map((k: number) => (k === 8 || k === 0xf0 ? 0x20 : k)) }, 'numline')).not.toBeNull();
  });
  it.skipIf(!avail('exptrade'))('the sheet\'s trade moves gold, gems or food between two members by the typed amount (the vectors hold such trades)', () => {
    const V = load('exptrade');
    const GOLD = -10712, GEMS = -10722, FOOD = -10777;
    const moved = (v: any, off: number, n: number) => {
      const fin = unruns(v.fin), slots = new Set<number>();
      for (const k of Object.keys(fin)) { const a = Number(k), d = a - g(off); if (d >= 0 && d < 130 * 48 && d % 130 < n) slots.add(Math.floor(d / 130)); }
      return slots.size;
    };
    expect(V.some((v: any) => moved(v, GOLD, 4) === 2)).toBe(true);
    expect(V.some((v: any) => moved(v, GEMS, 2) === 2)).toBe(true);
    expect(V.some((v: any) => moved(v, FOOD, 1) === 2)).toBe(true);
  });
});
