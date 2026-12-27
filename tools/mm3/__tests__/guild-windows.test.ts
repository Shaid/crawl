/** The guild's windows at every wait: menu, description, spell list and dialog, against the program on made-up strings (rules_oracle/rules33.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cformat } from '../cformat';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem } from '../rules-mem';
import { runService, type ServiceScreen } from '../services';
import { serviceWindows, type ServiceWords } from '../service-windows';
import { EXE } from './retail';

type Shown = (number | string)[];
interface Data { a4: number; ov: Record<string, string>; names: Record<string, string>; about: string[]; runs: { own: Record<string, number>; ri: number[]; keys: number[]; used: number; waits: Shown[][]; blocked: [number, string][] }[] }
const FILE = new URL('../rules_oracle/vectors/guild-windows.json.gz', import.meta.url);
const GENERATED = new URL('../rules_oracle/generated/guild-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 windows of the guild against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const load = (url: URL) => JSON.parse(gunzipSync(readFileSync(url)).toString()) as Data;
  type Twist = 'member' | 'window' | 'string' | null;

  const run = (d: Data, n: number, twist: Twist = null) => {
    const v = d.runs[n]!, init: Record<string, number> = {};
    for (const at of v.ri) init[d.a4 + at] = data[0x7ffe + at] ?? 0;
    for (const [at, x] of Object.entries(v.own)) init[d.a4 + Number(at)] = x;
    // the pointer to the refusal's words is read and not followed by the port
    for (let k = 0; k < 4; k++) init[d.a4 - 0x52aa + k] = 0;
    const m = new StrictMem(init, {});
    const string = (overlay: number, at: number) => (twist === 'string' ? '.' : '') + d.ov[`${overlay}:${at.toString(16)}`]!;
    const words: ServiceWords = {
      string: at => string(5, at), spellString: at => string(4, at), root: at => string(0, at),
      name: disp => d.names[String(disp)]!, square: () => '', tavern: () => '', joke: () => '',
      spell: s => d.names[String(-0x4a82 + 4 * s)]!, about: i => d.about[i]!, list: disp => (d.a4 + disp) >>> 0,
    };
    let used = 0, next = 0, bad: string | null = null;
    const counts = { waits: 0, menu: 0, about: 0, spells: 0, spell: 0, empty: 0, blocked: 0 };
    const out = new Error('out');
    const look = (s: ServiceScreen) => {
      const theirs = v.waits[next++];
      if (!theirs || s.stage === 'door') return;
      const got = serviceWindows(m, twist === 'member' ? { ...s, member: (s.member + 1) % 2 } : s, words)!;
      counts.waits++;
      counts[s.stage as 'menu']++;
      if (s.stage === 'spells' && !s.info!.spells!.total) counts.empty++;
      const mine = got.map(w => [...w.open.map((x, k) => (twist === 'window' && k === 0 ? x + 1 : x)), w.texts.at(-1)!]);
      if (!bad && JSON.stringify(mine) !== JSON.stringify(theirs)) {
        const i = mine.findIndex((w, k) => JSON.stringify(w) !== JSON.stringify(theirs[k]));
        const a = String(mine[i]?.[8] ?? ''), b = String(theirs[i]?.[8] ?? '');
        let j = 0; while (j < a.length && a[j] === b[j]) j++;
        bad = `${s.stage}${s.info?.browse ? ' browse' : ''} wait ${next - 1}: ${mine.length}/${theirs.length} window ${i} ${JSON.stringify(mine[i]?.slice(0, 8))} ${JSON.stringify(theirs[i]?.slice(0, 8))} at ${j}: ${JSON.stringify(a.slice(Math.max(0, j - 30), j + 60))} / ${JSON.stringify(b.slice(Math.max(0, j - 30), j + 60))}`;
      }
    };
    try {
      runService(m, 'guild', {
        key: s => { look(s); if (used >= v.used) throw out; return v.keys[used++]!; },
        amount: () => 0, confirm: () => true, time: () => {}, endEffects: () => {}, items: () => 0, signedIn: () => {},
        say: what => {
          if (what !== 'blocked') return;
          // `OV4+0xB840`: the refusal names the member; the program's line is composed before its notice opens
          const theirs = v.blocked[counts.blocked++];
          const mine = cformat(d.names[String(-0x52aa)]!, ['?']);
          if (!bad && (!theirs || !new RegExp(`^${mine.replace('?', '[a-h]\\d+')}$`).test(theirs[1]))) bad = `blocked: ${mine} / ${theirs?.[1]}`;
        },
      });
    } catch (e) { if (e !== out) throw e; }
    return { bad, counts };
  };

  const compare = (url: URL) => {
    const d = load(url), total: Record<string, number> = {}, bad: string[] = [];
    d.runs.forEach((_, i) => {
      const r = run(d, i);
      for (const [k, x] of Object.entries(r.counts)) total[k] = (total[k] ?? 0) + x;
      if (r.bad) bad.push(`${i} ${r.bad}`);
    });
    console.log('mm3 guild windows: runs', d.runs.length, JSON.stringify(total), 'different', bad.length);
    expect({ n: bad.length, first: bad.slice(0, 2) }).toEqual({ n: 0, first: [] });
    return total;
  };

  it('shows the program\'s windows and words at every wait', () => {
    const t = compare(FILE);
    expect(Math.min(t.about!, t.spells!, t.spell!, t.empty!, t.blocked!)).toBeGreaterThan(0);
  }, 200000);
  it.skipIf(!existsSync(GENERATED) || !!process.env.MM3_COMMITTED)('and on the larger set', () => { compare(GENERATED); }, 200000);

  it('can tell a wrong version apart', () => {
    const d = load(FILE);
    for (const twist of ['member', 'window', 'string'] as const) expect(d.runs.filter((_, i) => run(d, i, twist).bad).length).toBeGreaterThan(20);
  }, 200000);
});
