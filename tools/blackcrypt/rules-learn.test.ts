import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { learnPage, type PageTable } from './rules-learn';

// Harness: rules_oracle/vectors_learn.json.gz (make_vectors_learn.py: the real +0xF3A0 in musashi, UI hooked and logged).
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_learn.json.gz'))).toString());
const SB = JSON.parse(readFileSync(resolve(here, 'rules_oracle/spellbook.json'), 'utf8'));
const PT = (p: number) => -0x7e0c + 6 * p;
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
// the page table lives in A4 memory in the oracle: lift it from the pokes, run the port on the lifted table, write it back to compare bytes
function run(c: any, tweak?: (pt: PageTable, nx: number[]) => void): string[] {
  const a = build(c), before = new Map(a.m), d: string[] = [], log: number[][] = [];
  const pt: PageTable = { pageKey: [], pageHead: [], owned: [] }; const nx: number[] = [];
  for (let p = 0; p < 15; p++) { pt.pageKey.push(a.b(PT(p))); pt.owned.push(a.b(PT(p) + 1)); pt.pageHead.push(a.w(PT(p) + 2)); nx.push(a.w(PT(p) + 4)); }
  tweak?.(pt, nx);
  learnPage(a, pt, nx, { ui: (off, args) => log.push([off, ...args]) });
  for (let p = 0; p < 15; p++) { a.setB(PT(p), pt.pageKey[p]); a.setB(PT(p) + 1, pt.owned[p]); a.setW(PT(p) + 2, pt.pageHead[p]); }
  const want = c.out.log.map((e: number[]) => [e[0], ...e.slice(1, 1 + ({ 0x1fac4: 1, 0x4ae: 4, 0x255da: 4 } as Record<number, number>)[e[0]])]);
  if (JSON.stringify(want) !== JSON.stringify(log)) d.push(`log ${JSON.stringify(want)} vs ${JSON.stringify(log)}`);
  const th = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of th) if (a.m.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o}: oracle ${v} ts ${a.m.get(o)}`);
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v && !th.has(o)) d.push(`mem ${o}: ts ${v} oracle none`);
  return d;
}
describe('spell-page learner +0xF3A0 vs the real routine', () => {
  it(`${V.cases.length} cases byte for byte (page table, free list, cursor)`, () => {
    expect(V.cases.map((c: any) => run(c)).filter((d: string[]) => d.length).slice(0, 3)).toEqual([]);
  });
  it('the fixture table matches the S_2 initial table keys (user data, skipped without it)', () => {
    const f = resolve(here, '../../build/cache/blackcrypt/bcdft_s2_data.bin'); if (!existsSync(f)) return;
    const s2 = readFileSync(f); expect([...Array(15).keys()].map(p => s2[0x1f2 + 6 * p])).toEqual([1, 2, 3, 4, 5, 1, 3, 4, 2, 5, 1, 4, 3, 2, 5]);
    expect([...Array(15).keys()].map(p => s2.readUInt16BE(0x1f2 + 6 * p + 2))).toEqual(SB.pageHead);
  });
  it('null controls: no swap, no owned mark, the wrong slot each disagree', () => {
    const bad = (t: (pt: PageTable, nx: number[]) => void) => V.cases.filter((c: any) => run(c, t).length).length;
    // run on a tweaked table: the tweak happens BEFORE the port runs, so a changed chain / key set makes the port diverge from the oracle
    expect(bad((_pt, nx) => { nx.fill(255); })).toBeGreaterThan(100);
    expect(bad(pt => { pt.owned = pt.owned.map(() => 1); })).toBeGreaterThan(100);
    expect(bad(pt => { pt.pageKey = pt.pageKey.map(() => 9); })).toBeGreaterThan(100);
  });
});
