import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import type { RuleTables } from './rules';
import { floorQuadrant, alcoveClick, putTake } from './rules-floor';

// Harness: rules_oracle/vectors_floor.json.gz (make_vectors_floor.py, the real +0x11ADA / +0x11BE6 in musashi). The T1 table comes from the committed vectors.json.
const here = dirname(fileURLToPath(import.meta.url));
const T: RuleTables = JSON.parse(readFileSync(resolve(here, 'rules_oracle/vectors.json'), 'utf8')).tables;
const gen = resolve(here, 'rules_oracle/generated/vectors_floor.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_floor.json.gz'))).toString());
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
export function runFloor(c: any, tweak?: (a: A4Mem) => void, fn?: (a: A4Mem, h: any) => void): string[] {
  const a = build(c); const before = new Map(a.m); const d: string[] = []; const calls: number[][] = [];
  if (tweak) tweak(a);
  const h = { trigger: (x: number, y: number, t: number) => calls.push([x, y, t]) };
  if (fn) fn(a, h); else if (c.fam === 'floor') floorQuadrant(a, T.statBonusT1, c.q, h); else alcoveClick(a, T.statBonusT1, h);
  const want = c.out.log.map((e: number[]) => [e[1], e[2], e[3] >> 8]);
  if (JSON.stringify(want) !== JSON.stringify(calls)) d.push(`calls ${JSON.stringify(want)} vs ${JSON.stringify(calls)}`);
  const mine = new Map<number, number>();
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v) mine.set(o, v);
  const theirs = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of theirs) if (mine.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${mine.get(o)}`);
  for (const [o, v] of mine) if (!theirs.has(o)) d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
const fam = (f: string) => V.cases.filter((c: any) => c.fam === f);
const fails = (cs: any[], tweak?: (a: A4Mem) => void, fn?: any) => cs.map(c => runFloor(c, tweak, fn)).filter(x => x.length);
describe('floor quadrants +0x11ADA and alcove +0x11BE6 vs the real routines', () => {
  it(`floor: ${fam('floor').length} cases byte for byte`, () => { expect(fails(fam('floor')).slice(0, 3)).toEqual([]); });
  it(`alcove: ${fam('alcove').length} cases byte for byte`, () => { expect(fails(fam('alcove')).slice(0, 3)).toEqual([]); });
  it('the cases exercise pick up, drop, a monster block, a plate trigger and an alcove trigger', () => {
    const picked = V.cases.filter((c: any) => c.out.diff['6691'] !== undefined);   // 0x1A22 = 6690 relative A4 (cursor word)
    expect(V.cases.filter((c: any) => c.out.log.length).length).toBeGreaterThan(5);
    expect(picked.length).toBeGreaterThan(20);
    expect(V.cases.filter((c: any) => c.out.log.some((e: number[]) => (e[3] >> 8) === 0x16)).length).toBeGreaterThan(3);
    expect(V.cases.filter((c: any) => c.out.log.some((e: number[]) => (e[3] >> 8) === 0x1e)).length).toBeGreaterThan(3);
  });
  it('null controls: no flyer exception, a wrong mask and a skipped wall check all disagree', () => {
    expect(fails(fam('floor'), undefined, (a: A4Mem, h: any) => { for (let i = 0; i < 1; i++) putTake(a, T.statBonusT1, 0x30, a.w(0x1742), a.w(0x1740), 0xfd, 0, h); }).length).toBeGreaterThan(10);
    expect(fails(fam('alcove'), undefined, (a: A4Mem, h: any) => putTake(a, T.statBonusT1, 0x10, a.w(0x1742), a.w(0x1740), 0x16, 0, h)).length).toBeGreaterThan(10);
  });
});
