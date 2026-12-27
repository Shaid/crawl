/** The windows of the town services at every wait, against the program on made-up strings (rules_oracle/rules29.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { runService, type ServiceName, type ServiceScreen } from '../services';
import { serviceWindows, type ServiceWords } from '../service-windows';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem } from '../rules-mem';
import { EXE } from './retail';

type Shown = (number | string)[];
interface Run { service: ServiceName; own: Record<string, number>; ri: number[]; keys: number[]; used: number; nums: number[]; yes: number[]; waits: [string, Shown[]][]; ov: Record<string, string>; names: Record<string, string>; square: string[] }
const FILE = new URL('../rules_oracle/vectors/service-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 windows of the town services against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const { a4, runs } = JSON.parse(gunzipSync(readFileSync(FILE)).toString()) as { a4: number; runs: Run[] };
  type Twist = 'level' | 'window' | 'string' | null;

  /** every key wait of a run: how many compared, and the first difference */
  const run = (v: Run, twist: Twist = null) => {
    const init: Record<string, number> = {};
    for (const d of v.ri) init[a4 + d] = data[0x7ffe + d] ?? 0;
    for (const [d, x] of Object.entries(v.own)) init[a4 + Number(d)] = x;
    const m = new StrictMem(init, {});
    const words: ServiceWords = {
      string: at => (twist === 'string' ? '.' : '') + v.ov[String(at)]!, name: disp => v.names[String(disp)]!,
      square: i => v.square[i]!, tavern: () => '', joke: () => '', list: disp => (a4 + disp) >>> 0,
      spellString: () => '', root: () => '', spell: () => '', about: () => '',
    };
    let used = 0, compared = 0, next = 0;
    const nums = [...v.nums], yes = [...v.yes], out = new Error('out');
    let bad: string | null = null;
    const keyWaits = v.waits.filter(w => w[0] === 'key');
    const look = (s: ServiceScreen) => {
      const shown = keyWaits[next++];
      // the tavern's and the jester's own texts come from files that are not there under the program either
      if (!shown || s.info?.said === 'rumour' || s.info?.said === 'tip' || s.service === 'jester') return;
      const got = serviceWindows(m, twist === 'level' && s.info?.costs ? { ...s, member: (s.member + 1) % 2 } : s, words);
      if (!got) return;
      compared++;
      const theirs = shown[1].filter(x => typeof x[0] === 'number').slice(-got.length);
      got.forEach((win, i) => {
        const t = theirs[i];
        const open = twist === 'window' ? win.open.map((n, k) => (k === 0 ? n + 1 : n)) : win.open;
        // a window holds what was printed into it since it was opened: its first print, then the latest ones
        const all = t ? t.slice(8) as string[] : [];
        const texts = win.texts.length === 3 ? [all[0], ...all.slice(-2)] : all.slice(-win.texts.length);
        if (!bad && (!t || JSON.stringify(t.slice(0, 8)) !== JSON.stringify(open) || JSON.stringify(texts) !== JSON.stringify(win.texts))) bad = `${s.service} ${s.stage} wait ${next - 1}: ${JSON.stringify([open, win.texts])} / ${JSON.stringify(t)}`;
      });
    };
    try {
      runService(m, v.service, {
        key: s => { look(s); if (used >= v.used) throw out; return v.keys[used++]!; },
        amount: () => { if (!nums.length) throw out; return nums.shift()!; },
        confirm: () => { if (!yes.length) throw out; return yes.shift()! !== 0; },
        say: () => {}, time: () => {}, endEffects: () => {}, items: () => 0, signedIn: () => {},
      });
    } catch (e) { if (e !== out) throw e; }
    return { bad, compared };
  };

  it('shows the program\'s windows and words at every wait', () => {
    let compared = 0;
    const bad: string[] = [];
    for (const [i, v] of runs.entries()) {
      const r = run(v);
      compared += r.compared;
      if (r.bad) bad.push(`${i} ${r.bad}`);
      if (r.bad && process.env.SHOW === String(i)) console.log(JSON.stringify(v.ov), r.bad, JSON.stringify(Object.entries(v.own).filter(([d]) => Number(d) >= -0x1310 && Number(d) < -0x1300)), JSON.stringify(v.names));
    }
    console.log('mm3 service windows: runs', runs.length, 'key waits compared', compared, 'different', bad.length);
    expect({ n: bad.length, first: bad.slice(0, 4) }).toEqual({ n: 0, first: [] });
    expect(compared).toBeGreaterThan(3000);
  }, 200000);

  it('can tell a wrong version apart', () => {
    for (const twist of ['level', 'window', 'string'] as const) expect(runs.filter(v => run(v, twist).bad).length).toBeGreaterThan(20);
  }, 200000);
});
