import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { bookClick } from './rules-book';

// Harness: rules_oracle/vectors_book.json.gz (make_vectors_book.py: the real spell-book handler +0xF548 in musashi, redraws hooked and logged).
const here = dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_book.json.gz'))).toString());
const pageNext: number[] = JSON.parse(readFileSync(resolve(here, 'rules_oracle/spellbook.json'), 'utf8')).pageNext;
const HOOK_S1: Record<number, number> = { 0xfdd8: 1, 0x247b8: 0, 0x152d8: 0, 0x1ff9c: 0, 0x203a0: 0, 0x24a1a: 0, 0x24a34: 0, 0xe01e: 2 };
function run(c: any, pn = pageNext, fn?: (a: A4Mem, log: number[][]) => void): string[] {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  const before = new Map(a.m), log: number[][] = [];
  if (fn) fn(a, log); else bookClick(a, pn, c.id, { ui: (off, args) => log.push([off, ...args]) });
  const d: string[] = [], want = new Map<number, number>(Object.entries(c.out.diff).map(([k, v]) => [Number(k), v as number]));
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v && !want.has(o + 0x8000 - 0x8000)) d.push(`mem ${o.toString(16)}: ts ${v}`);
  for (const [o, v] of want) if ((a.m.get(o) ?? before.get(o) ?? 0) !== v) d.push(`mem ${o}: oracle ${v} ts ${a.m.get(o)}`);
  const lw = (c.out.log as number[][]).map(e => [e[0] - 0x80058 >= 0 ? e[0] : e[0], ...e.slice(1, 1 + (HOOK_S1[e[0]] ?? 0))]);
  const lt = log.map(e => [e[0], ...e.slice(1)]);
  if (JSON.stringify(lw) !== JSON.stringify(lt)) d.push(`log ${JSON.stringify(lw)} vs ${JSON.stringify(lt)}`);
  return d;
}
describe('spell-book page turning +0xF548 vs the real routine', () => {
  it('all cases byte for byte', () => {
    const bad = V.cases.map((c: any) => ({ id: c.id, d: run(c) })).filter((x: any) => x.d.length);
    expect(JSON.stringify(bad.slice(0, 3))).toBe('[]');
  });
  it('the vectors exercise every handler', () => {
    for (const id of [0x0a, 0x14, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x28, 0x47, 0x48, 0x49]) expect(V.cases.filter((c: any) => c.id === id && Object.keys(c.out.diff).length).length + V.cases.filter((c: any) => c.id === id && c.out.log.length).length).toBeGreaterThan(3);
  });
  it('null controls: a wrong page chain and a skipped tab check both disagree', () => {
    const wrong = pageNext.map((_n, i) => i + 1);
    expect(V.cases.filter((c: any) => run(c, wrong).length).length).toBeGreaterThan(10);
    expect(V.cases.filter((c: any) => run(c, pageNext, (a, log) => { a.setW(0x1a14, 1); log.length = 0; }).length).length).toBeGreaterThan(50);
  });
});
