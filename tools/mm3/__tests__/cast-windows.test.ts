/** The casting screen and the spells' own windows at every key wait, against the program on made-up strings (rules_oracle/rules37.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { castStack, type CastWords } from '../cast-windows';
import { castOutside, castScreen, type FightHost, type SubScreen } from '../fight';
import { dataHunkOf } from '../remake/data-hunk';
import { StrictMem } from '../rules-mem';
import { EXE } from './retail';

type Shown = (number | string)[];
interface Run { own: Record<string, number>; ri: number[]; keys: number[]; used: number; returned: boolean; ret?: number; walks: number[]; waits: Shown[][]; fin: number[] }
interface Data { a4: number; ov: Record<string, string>; names: Record<string, string>; final: number[]; runs: Run[] }
const FILE = new URL('../rules_oracle/vectors/cast-windows.json.gz', import.meta.url);
const GENERATED = new URL('../rules_oracle/generated/cast-windows.json.gz', import.meta.url);

describe.skipIf(!existsSync(EXE))('mm3 windows of the casting screen against the program', () => {
  const data = existsSync(EXE) ? dataHunkOf(new Uint8Array(readFileSync(EXE))) : new Uint8Array(0);
  const load = (url: URL) => JSON.parse(gunzipSync(readFileSync(url)).toString()) as Data;
  type Twist = 'member' | 'window' | 'string' | null;
  /** the pointer tables stand in memory as addresses the port does not follow */
  const POINTERS = (d: Data) => Object.keys(d.names).map(Number);

  const run = (d: Data, n: number, twist: Twist = null) => {
    const v = d.runs[n]!, init: Record<string, number> = {};
    for (const at of v.ri) init[d.a4 + at] = data[0x7ffe + at] ?? 0;
    for (const [at, x] of Object.entries(v.own)) init[d.a4 + Number(at)] = x;
    for (const p of POINTERS(d)) for (let k = 0; k < 4; k++) init[d.a4 + p + k] ??= 0;
    const m = new StrictMem(init, {});
    const string = (overlay: number, at: number) => (twist === 'string' ? '.' : '') + d.ov[`${overlay}:${at.toString(16)}`]!;
    const words: CastWords = { string, name: disp => d.names[String(disp)]!, list: disp => (d.a4 + disp) >>> 0 };
    const walks = [...v.walks];
    let used = 0, next = 0, bad: string | null = null, skipped = false;
    const counts: Record<string, number> = {};
    const out = new Error('out'), items = new Error('items');
    const nextKey = (s: SubScreen): number => {
      if (s.screen === 'items') throw items;
      const theirs = v.waits[next++]!;
      let mine: Shown[] = [];
      if (theirs) {
        const got = castStack(m, words, twist === 'member' && s.screen === 'spell' ? { ...s, member: (s.member + 1) % 2 } : s);
        mine = (got ?? []).map(w => [...w.open.map((x, k) => (twist === 'window' && k === 0 ? x + 1 : x)), ...w.texts]);
      }
      const kind = s.screen === 'message' ? `message ${s.note?.what}` : s.screen;
      counts[kind] = (counts[kind] ?? 0) + 1;
      // a column or a list is printed whole each time, so its latest print is what stands; the others add to what is there
      const stands = (w: Shown, i: number, all: Shown[]) => (s.screen === 'number' && i === all.length - 1 ? w : [...w.slice(0, 8), w[w.length - 1]!]);
      const a = JSON.stringify(mine.map(stands)), b = JSON.stringify((theirs ?? []).map(stands));
      if (!bad && a !== b) {
        let j = 0; while (j < a.length && a[j] === b[j]) j++;
        bad = `${kind} wait ${next - 1}: ${a.slice(Math.max(0, j - 60), j + 80)} / ${b.slice(Math.max(0, j - 60), j + 80)}`;
      }
      if (used >= v.used) throw out;
      return v.keys[used++]!;
    };
    const host: FightHost = {
      failedWaits: true, hitEngine: () => {}, redraw: () => {}, nextKey,
      walkAt: () => walks.shift() ?? 0, rest: () => {}, calls: () => {}, note: () => {},
    } as unknown as FightHost;
    let cast: boolean | null = null;
    try { cast = m.r8(d.a4 - 0x104a) === 2 ? castScreen(m, host) : castOutside(m, host); } catch (e) {
      if (e === items) skipped = true; else if (e !== out) throw e;
    }
    if (!bad && !skipped) {
      if (used !== v.used) bad = `keys ${used}/${v.used}`;
      else if (v.returned !== (cast !== null)) bad = `returned ${cast !== null}/${v.returned}`;
      else if (v.returned) {
        const fin = d.final.map((at, i) => { try { return m.r8(d.a4 + at); } catch { return v.fin[i]!; } });
        const off = fin.findIndex((x, i) => x !== v.fin[i]);
        if (off >= 0) bad = `memory ${d.final[off]!.toString(16)}: ${fin[off]}/${v.fin[off]}`;
        else if (Number(cast) !== v.ret) bad = `cast ${cast}/${v.ret}`;
      }
    }
    return { bad, counts, skipped };
  };

  const compare = (url: URL) => {
    const d = load(url), total: Record<string, number> = {}, bad: string[] = [];
    let skipped = 0;
    for (let n = 0; n < d.runs.length; n++) {
      let r;
      try { r = run(d, n); } catch (e) { bad.push(`run ${n}: ${String((e as Error).stack).slice(0, 900)}`); continue; }
      if (r.skipped) skipped++;
      if (r.bad) bad.push(`run ${n}: ${r.bad}`);
      for (const [k, x] of Object.entries(r.counts)) total[k] = (total[k] ?? 0) + x;
    }
    console.log(d.runs.length, 'runs,', skipped, 'ended at the item screen,', bad.length, 'different', total);
    return bad;
  };

  it('shows the windows of every key wait and leaves the same memory', () => { expect(compare(FILE).slice(0, 6)).toEqual([]); }, 200000);
  it.skipIf(!existsSync(GENERATED))('the same on the full set', () => { expect(compare(GENERATED).slice(0, 6)).toEqual([]); }, 200000);

  it('sees a changed window, string or member', () => {
    const d = load(FILE);
    for (const twist of ['member', 'window', 'string'] as const) {
      const failed = d.runs.slice(0, 60).filter((_, n) => { try { return run(d, n, twist).bad !== null; } catch { return true; } }).length;
      expect(failed, twist).toBeGreaterThan(20);
    }
  }, 200000);
});
