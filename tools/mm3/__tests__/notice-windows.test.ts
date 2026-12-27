/** The rest's windows and the hirelings' pay page against the program on made-up strings (rules_oracle/rules41.py). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { ItemWords } from '../item-windows';
import { restAsk, restDanger, restReport, wagesWindow } from '../notice-windows';
import { CHAR0, CHAR_SIZE } from '../rules';
import { g, type Mem } from '../rules-mem';
import { payHirelings } from '../rules7';
import type { ServiceWindow } from '../service-windows';

type Op = [string, ...unknown[]];
interface Data {
  a4: number; str: Record<string, string>;
  rests: { blocked: boolean; weak: boolean; yes: number; report: [boolean, number] | null; waits: Op[][] }[];
  wages: { count: number; ids: number[]; levels: number[]; names: string[]; cond: number[]; gold: number; waits: Op[][] }[];
}
const at = (name: string) => new URL(`../rules_oracle/${name}`, import.meta.url);
const FILES = ['vectors/notice-windows.json.gz', 'generated/notice-windows.json.gz'].filter((f, i) => i === 0 || (!process.env.MM3_COMMITTED && existsSync(at(f))));

const words = (d: Data, changed: boolean): ItemWords => ({
  string: (o, a) => (changed ? '.' : '') + d.str[`${o}:${a.toString(16)}`]!, name: () => '', list: disp => (d.a4 + disp) >>> 0,
});
/** a window as the recorder notes it: its open, then its further prints */
const ops = (w: ServiceWindow): Op[] => [['w', [...w.open], w.texts[0]!], ...w.texts.slice(1).map((t): Op => ['p', t])];
/** the recorder's list of one wait, without the close of the window before it */
const drawn = (list: Op[]) => JSON.stringify(list.filter(o => o[0] !== 'c'));

function rests(d: Data, changed = false): string[] {
  const w = words(d, changed);
  return d.rests.flatMap((v, n) => {
    const windows: ServiceWindow[] = [];
    const yes = v.yes === 0 || v.yes === 89;
    if (v.blocked) windows.push(restDanger(w));
    else {
      if (v.weak) windows.push(restAsk(w));
      if (v.report && (!v.weak || yes)) windows.push(restReport(w, v.report[0], v.report[1]));
    }
    const mine = JSON.stringify(windows.map(x => JSON.stringify(ops(x)))), theirs = JSON.stringify(v.waits.map(drawn));
    return mine === theirs ? [] : [`rest ${n}: ${mine} / ${theirs}`];
  });
}

function wages(d: Data, changed = false): string[] {
  const w = words(d, changed);
  return d.wages.flatMap((v, n) => {
    const bytes = new Map<number, number>();
    const m: Mem = {
      r8: a => bytes.get(a) ?? 0, r16: a => (m.r8(a) << 8) | m.r8(a + 1), r32: a => ((m.r16(a) << 16) | m.r16(a + 2)) >>> 0,
      w8: (a, x) => { bytes.set(a, x & 0xff); }, w16: (a, x) => { m.w8(a, x >> 8); m.w8(a + 1, x); }, w32: (a, x) => { m.w16(a, x >>> 16); m.w16(a + 2, x); },
    };
    m.w8(g(-0x1672), v.count); m.w8(g(-0x104a), 1); m.w32(g(-0x1308), v.gold);
    for (let k = 0; k < 30; k++) m.w8(g(-0x1670) + k, k < v.count ? v.ids[k]! : 0xff);
    for (let k = 0; k < v.count; k++) {
      m.w8(g(CHAR0) + k * CHAR_SIZE + 0x23, v.levels[k]!);
      if (v.cond[k]) m.w8(g(CHAR0) + k * CHAR_SIZE + 0x113 + v.cond[k]!, 1);
    }
    const names = new Map(v.ids.map((id, k) => [id, v.names[k]!]));
    const rows = payHirelings(m).map(p => ({ ...p, name: names.get(p.id)! }));
    const mine = JSON.stringify(rows.length ? [JSON.stringify(ops(wagesWindow(w, rows)))] : []), theirs = JSON.stringify(v.waits.map(drawn));
    return mine === theirs ? [] : [`wages ${n}: ${mine} / ${theirs}`];
  });
}

describe.each(FILES)('mm3 rest and pay windows against the program (%s)', file => {
  const data = () => JSON.parse(gunzipSync(readFileSync(at(file))).toString()) as Data;
  it('shows the rest\'s windows', () => { expect(rests(data()).slice(0, 3)).toEqual([]); });
  it('shows the pay page', () => { expect(wages(data()).slice(0, 3)).toEqual([]); });
  it('sees a changed string', () => {
    const d = data();
    expect(rests(d, true).length).toBe(d.rests.filter(v => v.waits.length).length);
    expect(wages(d, true).length).toBe(d.wages.filter(v => v.waits.length).length);
  });
});
