/** The information screen and the quick reference, against the program on made-up strings (rules_oracle/rules34.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { infoWindow } from '../info';
import { referenceWindow } from '../member-windows';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem } from '../rules-mem';
import { EXE } from './retail';

interface Data { a4: number; ov: Record<string, string>; names: Record<string, string>; ptr: Record<string, number>; runs: { screen: 'info' | 'reference'; own: Record<string, number>; ri: number[]; window: (number | string)[] }[] }
const FILE = new URL('../rules_oracle/vectors/pages-windows.json.gz', import.meta.url);
const GENERATED = new URL('../rules_oracle/generated/pages-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 information screen and quick reference against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const load = (url: URL) => JSON.parse(gunzipSync(readFileSync(url)).toString()) as Data;
  type Twist = 'money' | 'window' | 'string' | null;

  const differs = (d: Data, v: Data['runs'][number], twist: Twist) => {
    const init: Record<string, number> = {};
    for (const at of v.ri) init[d.a4 + at] = data[0x7ffe + at] ?? 0;
    for (const [at, x] of Object.entries(v.own)) init[d.a4 + Number(at)] = x;
    // the pointers into the made-up names
    const names = new Map<number, string>();
    for (const [at, p] of Object.entries(d.ptr)) {
      for (let k = 0; k < 4; k++) init[d.a4 + Number(at) + k] = (p >>> (24 - 8 * k)) & 255;
      names.set(p, d.names[at]!);
    }
    if (twist === 'money') {
      // the gold, or for the information screen the day
      const at = v.screen === 'info' ? -0x1327 : -0x1305;
      init[d.a4 + at] = (init[d.a4 + at] ?? 0) ^ 1;
    }
    const m = new StrictMem(init, {});
    const string = (overlay: number) => (at: number) => (twist === 'string' ? '.' : '') + d.ov[`${overlay}:${at.toString(16)}`]!;
    const pointed = (p: number) => names.get(p)!;
    const got = v.screen === 'info' ? infoWindow(m, { string: string(4), pointed }) : referenceWindow(m, { root: string(0), pointed });
    const mine = [...got.open.map((x, k) => (twist === 'window' && k === 0 ? x + 1 : x)), ...got.texts];
    return JSON.stringify(mine) === JSON.stringify(v.window) ? null : (() => { const a = String(mine[8]), b = String(v.window[8]); let j = 0; while (j < a.length && a[j] === b[j]) j++; return `${v.screen} open ${mine.slice(0, 8)} / ${v.window.slice(0, 8)} at ${j}/${a.length},${b.length}: ${JSON.stringify(a.slice(Math.max(0, j - 30), j + 50))} / ${JSON.stringify(b.slice(Math.max(0, j - 30), j + 50))}`; })();
  };

  const compare = (url: URL) => {
    const d = load(url), bad = d.runs.map((v, i) => [i, differs(d, v, null)] as const).filter(([, b]) => b);
    console.log('mm3 pages: runs', d.runs.length, 'different', bad.length);
    expect({ n: bad.length, first: bad.slice(0, 2) }).toEqual({ n: 0, first: [] });
  };

  it('shows the program\'s window and words', () => { compare(FILE); }, 200000);
  it.skipIf(!existsSync(GENERATED) || !!process.env.MM3_COMMITTED)('and on the larger set', () => { compare(GENERATED); }, 200000);
  it('can tell a wrong version apart', () => {
    const d = load(FILE);
    for (const twist of ['money', 'window', 'string'] as const) expect(d.runs.filter(v => differs(d, v, twist)).length).toBeGreaterThan(d.runs.length * 0.9);
  }, 200000);
});
