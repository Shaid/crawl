/** The windows of a lock's report and of an offered spell, against the program on made-up strings (rules_oracle/rules36.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BOTTOM, cannotText, learnedText, lockText, nobodyText, offerText } from '../learn-windows';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem, g } from '../rules-mem';
import { CHAR0, CHAR_SIZE } from '../rules';
import { eventActions } from '../rules5';
import { learnSpell } from '../stats';
import { EXE } from './retail';

type Moment = [string, ...unknown[]];
interface Data { a4: number; ov: Record<string, string>; names: Record<string, string>; runs: { screen: 'lock' | 'learn'; own: Record<string, number>; ri: number[]; spell: number | null; answers: number[]; picks: number[]; moments: Moment[]; ret: number }[] }
const FILE = new URL('../rules_oracle/vectors/learn-windows.json.gz', import.meta.url);
const GENERATED = new URL('../rules_oracle/generated/learn-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 lock reports and offered spells against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const load = (url: URL) => JSON.parse(gunzipSync(readFileSync(url)).toString()) as Data;
  type Twist = 'name' | 'string' | 'window' | null;

  const differs = (d: Data, v: Data['runs'][number], twist: Twist): string | null => {
    const init: Record<string, number> = {};
    for (const at of v.ri) init[d.a4 + at] = data[0x7ffe + at] ?? 0;
    for (const [at, x] of Object.entries(v.own)) init[d.a4 + Number(at)] = x;
    const m = new StrictMem(init, {});
    const words = {
      string: (at: number) => (twist === 'string' ? '.' : '') + d.ov[at.toString(16)]!,
      name: (disp: number) => (twist === 'string' ? '.' : '') + d.names[String(disp)]!,
    };
    const who = (c: number) => { let s = ''; for (let k = 0; k < 16 && m.r8(c + k); k++) s += String.fromCharCode(m.r8(c + k)); return (twist === 'name' ? '.' : '') + s; };
    const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
    const open = (text: string) => [[...BOTTOM.map((x, k) => (twist === 'window' && k === 1 ? x + 1 : x)), text]];
    const got: Moment[] = [];
    let ret = 0;
    const picks = [...v.picks], answers = [...v.answers];
    if (v.screen === 'lock') {
      ret = eventActions(m, {
        picks: { get length() { return 1; }, shift: () => { got.push(['pick', []]); const p = picks.shift() ?? 0xffffffff; return p === 0xffffffff ? 0xffff : p; } } as unknown as number[],
        cb: [], report: (opened, c) => got.push(opened ? ['key', 'any', open(lockText(words, true, who(c)))] : ['notice', lockText(words, false, who(c))]),
      }, [[0x22, 5], [0x22, 0], [0x22, 0]], 0).ret;
    } else {
      const any = (text: string) => got.push(['key', 'any', open(text)]);
      ret = learnSpell(m, v.spell!, {
        nobody: () => any(nobodyText(words)),
        wants: () => { got.push(['key', 'yesno', open(offerText(words, v.spell!))]); return (answers.shift() ?? 0) !== 0; },
        pick: () => { got.push(['pick', []]); const p = picks.shift() ?? 0xffffffff; return p === 0xffffffff ? -1 : p; },
        cannot: i => any(cannotText(words, who(chr(i)))),
        learned: i => any(learnedText(words, who(chr(i)), v.spell!)),
      });
    }
    const a = JSON.stringify(got), b = JSON.stringify(v.moments);
    if (a !== b) { let j = 0; while (j < a.length && a[j] === b[j]) j++; return `${v.screen} at ${j}/${a.length},${b.length}: ${a.slice(Math.max(0, j - 40), j + 60)} / ${b.slice(Math.max(0, j - 40), j + 60)}`; }
    // the lock's routine answers 1 when it stops here, the offer's when the spell was learned
    return ret === v.ret ? null : `${v.screen} answer ${ret} / ${v.ret}`;
  };

  const compare = (url: URL) => {
    const d = load(url), bad = d.runs.map((v, i) => [i, differs(d, v, null)] as const).filter(([, b]) => b);
    const waits = d.runs.reduce((n, r) => n + r.moments.filter(x => x[0] !== 'pick').length, 0);
    console.log('mm3 reports: runs', d.runs.length, 'windows waited at', waits, 'different', bad.length);
    expect({ n: bad.length, first: bad.slice(0, 3) }).toEqual({ n: 0, first: [] });
  };

  it('shows the program\'s windows', () => { compare(FILE); }, 200000);
  it.skipIf(!existsSync(GENERATED) || !!process.env.MM3_COMMITTED)('and on the larger set', () => { compare(GENERATED); }, 200000);
  it('can tell a wrong version apart', () => {
    const d = load(FILE);
    const shows = d.runs.filter(v => v.moments.some(x => x[0] !== 'pick'));
    for (const twist of ['window', 'string'] as const) expect(shows.filter(v => differs(d, v, twist)).length).toBeGreaterThan(shows.length * (twist === 'window' ? 0.7 : 0.9));
    const named = d.runs.filter(v => v.screen === 'lock' && v.moments.length > 1);
    expect(named.filter(v => differs(d, v, 'name')).length).toBe(named.length);
  }, 200000);
});
