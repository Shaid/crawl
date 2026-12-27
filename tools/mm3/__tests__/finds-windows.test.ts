/** The hand-out of finds, against the program on made-up strings (rules_oracle/rules35.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { handOut } from '../loot';
import { WARNINGS, findsEnd, findsPage, findsWindow } from '../loot-windows';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem, g } from '../rules-mem';
import { CHAR0, CHAR_SIZE } from '../rules';
import { EXE } from './retail';

type Moment = [string, ...unknown[]];
interface Data { a4: number; name_at: number; ov: Record<string, string>; names: Record<string, string>; runs: { own: Record<string, number>; ri: number[]; free: number | null; moments: Moment[]; after: Record<string, number> }[] }
const FILE = new URL('../rules_oracle/vectors/finds-windows.json.gz', import.meta.url);
const GENERATED = new URL('../rules_oracle/generated/finds-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 finds against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const load = (url: URL) => JSON.parse(gunzipSync(readFileSync(url)).toString()) as Data;
  type Twist = 'money' | 'window' | 'string' | 'member' | null;

  const differs = (d: Data, v: Data['runs'][number], twist: Twist): string | null => {
    const init: Record<string, number> = {};
    for (const at of v.ri) init[d.a4 + at] = data[0x7ffe + at] ?? 0;
    for (const [at, x] of Object.entries(v.own)) init[d.a4 + Number(at)] = x;
    if (twist === 'money') init[d.a4 + 0x709f] = (init[d.a4 + 0x709f] ?? 0) ^ 1;
    const m = new StrictMem(init, {});
    const words = {
      string: (overlay: number, at: number) => (twist === 'string' ? '.' : '') + d.ov[`${overlay}:${at.toString(16)}`]!,
      name: (disp: number) => d.names[String((disp + 0x502a) / 4)]!,
    };
    let shown: (number | string)[][] = [];
    const got: Moment[] = [];
    const snap = () => shown.map(w => [...w]);
    handOut(m, {
      redraw: () => {},
      discard: () => {
        got.push(['discard']);
        if (v.free !== null) m.w8(g(CHAR0) + v.free * CHAR_SIZE + 0xed, 0);
        return true;
      },
      view: {
        cue: n => got.push(['cue', n]),
        open: () => { const w = findsWindow(m, words); shown = [[...w.open.map((x, k) => (twist === 'window' && k === 0 ? x + 1 : x)), ...w.texts]]; },
        warn: which => got.push(['warn', words.string(4, WARNINGS[which]), snap()]),
        delay: () => got.push(['delay', snap()]),
        page: (member, item) => shown[0]!.push(findsPage(m, words, twist === 'member' ? member ^ 1 : member, item)),
        end: () => { shown[0]!.push(findsEnd(words)); got.push(['wait', snap()]); },
      },
    });
    const a = JSON.stringify(got), b = JSON.stringify(v.moments);
    if (a !== b) { let j = 0; while (j < a.length && a[j] === b[j]) j++; return `at ${j}/${a.length},${b.length}: ${a.slice(Math.max(0, j - 40), j + 60)} / ${b.slice(Math.max(0, j - 40), j + 60)}`; }
    for (const [at, x] of Object.entries(v.after)) {
      // the party's records, the finds and the purse; the program's text buffers are not state
      const d4 = Number(at), record = d4 >= -0xc78 && d4 < -0xc78 + 8 * 0x130, finds = d4 >= 0x709b && d4 < 0x70e2;
      if (!record && !finds && !(d4 >= -0x1308 && d4 < -0x1300) && d4 !== -0x104a) continue;
      let mine: number;
      try { mine = m.r8(d.a4 + Number(at)); } catch { continue; }
      if (mine !== x) return `memory ${at}: ${mine} / ${x}`;
    }
    return null;
  };

  const compare = (url: URL) => {
    const d = load(url), bad = d.runs.map((v, i) => [i, differs(d, v, null)] as const).filter(([, b]) => b);
    const waits = d.runs.reduce((n, r) => n + r.moments.filter(x => x[0] === 'wait' || x[0] === 'warn').length, 0);
    console.log('mm3 finds: runs', d.runs.length, 'key waits', waits, 'different', bad.length);
    expect({ n: bad.length, first: bad.slice(0, 3) }).toEqual({ n: 0, first: [] });
  };

  it('shows the program\'s window, warnings and pages', () => { compare(FILE); }, 200000);
  it.skipIf(!existsSync(GENERATED) || !!process.env.MM3_COMMITTED)('and on the larger set', () => { compare(GENERATED); }, 200000);
  it('can tell a wrong version apart', () => {
    const d = load(FILE);
    const shows = d.runs.filter(v => v.moments.some(x => x[0] === 'wait' || x[0] === 'delay'));
    const pages = d.runs.filter(v => v.moments.some(x => x[0] === 'delay'));
    for (const twist of ['money', 'window', 'string'] as const) expect(shows.filter(v => differs(d, v, twist)).length).toBeGreaterThan(shows.length * 0.9);
    // the second half of a pair is the first one's where there is one member
    expect(pages.filter(v => differs(d, v, 'member')).length).toBeGreaterThan(pages.length * 0.6);
  }, 200000);
});
