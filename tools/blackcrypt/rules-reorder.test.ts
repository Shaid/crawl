import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { reorder } from './rules-reorder';

// Harness: rules_oracle/vectors_reorder.json.gz (make_vectors_reorder.py: the real +0x1017E from its second picker on).
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_reorder.json.gz'))).toString());
const build = (c: any): A4Mem => { const a = new A4Mem(); for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } } return a; };
function run(c: any, fn?: (a: A4Mem) => void): string[] {
  const a = build(c), before = new Map(a.m), d: string[] = []; let swapped = false;
  if (fn) fn(a); else reorder(a, c.d2, () => c.d4, { ui: () => { swapped = true; } });
  const redraw = c.out.log.some((e: number[]) => e[0] === 0x148c8);
  if (!fn && redraw !== swapped) d.push(`redraw ${redraw} vs ${swapped}`);
  const th = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of th) if (a.m.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${a.m.get(o)}`);
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v && !th.has(o)) d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
describe('party reorder +0x1017E vs the real routine', () => {
  it(`${V.cases.length} cases byte for byte`, () => { expect(V.cases.map((c: any) => run(c)).filter((d: string[]) => d.length).slice(0, 3)).toEqual([]); });
  it('the vectors include real swaps and cancels; null controls: no swap / swapping the wrong arrays disagree', () => {
    expect(V.cases.filter((c: any) => c.out.log.some((e: number[]) => e[0] === 0x148c8)).length).toBeGreaterThan(100);
    expect(V.cases.filter((c: any) => c.d2 === 4 || c.d4 === 4).length).toBeGreaterThan(30);
    expect(V.cases.filter((c: any) => run(c, () => {}).length).length).toBeGreaterThan(100);
    expect(V.cases.filter((c: any) => run(c, a => reorder(a, c.d2, () => (c.d4 + 1) % 4)).length).length).toBeGreaterThan(50);
  });
});
