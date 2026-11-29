import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import type { RuleTables } from './rules';
import { fountainClick, plaqueClick } from './rules-panel';

// Harness: rules_oracle/vectors_panel.json.gz (make_vectors_panel.py: the real +0xDD8E and +0x15D82 in musashi, UI and TriggerActionsAt hooked and logged).
const here = dirname(fileURLToPath(import.meta.url));
const T: RuleTables = JSON.parse(readFileSync(resolve(here, 'rules_oracle/vectors.json'), 'utf8')).tables;
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_panel.json.gz'))).toString());
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
const LOGGED: Record<number, number> = { 0xcf34: 3, 0x2d46: 1, 0x203a0: 0, 0x249da: 0, 0x15c36: 4, 0x1f3a8: 0 };
function run(c: any, fn?: (a: A4Mem) => void): string[] {
  const a = build(c), before = new Map(a.m), d: string[] = [], log: number[][] = [];
  const h = { trigger: (x: number, y: number, t: number) => log.push([0xcf34, t, y, x]), ui: (off: number, args: number[]) => { if (off in LOGGED) log.push([off, ...args.slice(0, LOGGED[off])]); } };
  if (fn) fn(a); else if (c.fam === 'fountain') fountainClick(a, T.statBonusT1, h); else plaqueClick(a, c.arg, h);
  // the oracle's log: the first words of the stack (TriggerActionsAt: type byte first, then y, x)
  const want = c.out.log.map((e: number[]) => [e[0], ...e.slice(1, 1 + (LOGGED[e[0]] ?? 0))]);
  const w2 = want.map((e: number[]) => e[0] === 0xcf34 ? [0xcf34, e[3] >> 8, e[2], e[1]] : e), m2 = log;
  if (JSON.stringify(w2) !== JSON.stringify(m2)) d.push(`log ${JSON.stringify(w2)} vs ${JSON.stringify(m2)}`);
  const th = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of th) if (a.m.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${a.m.get(o)}`);
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v && !th.has(o)) d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
const fam = (f: string) => V.cases.filter((c: any) => c.fam === f);
describe('fountain / receptacle +0xDD8E and plaque +0x15D82 vs the real routines', () => {
  for (const f of ['fountain', 'plaque']) it(`${f}: ${fam(f).length} cases byte for byte`, () => { expect(fam(f).map((c: any) => ({ c: c.arg, d: run(c) })).filter((x: any) => x.d.length).slice(0, 3)).toEqual([]); });
  it('the vectors exercise flask filling, receptacle trigger, reading, refusal', () => {
    const logs = (f: string, off: number) => fam(f).filter((c: any) => c.out.log.some((e: number[]) => e[0] === off)).length;
    expect(logs('fountain', 0xcf34)).toBeGreaterThan(10); expect(logs('fountain', 0x1f3a8)).toBeGreaterThan(10);
    expect(logs('plaque', 0x15c36)).toBeGreaterThan(30); expect(logs('plaque', 0x1f3a8)).toBeGreaterThan(10);
  });
  it('null controls: no-op, ignoring the level gate, a wrong bit each disagree', () => {
    const bad = (fn: (c: any, a: A4Mem) => void) => V.cases.filter((c: any) => run(c, a => fn(c, a)).length).length;
    expect(bad(() => {})).toBeGreaterThan(100);
    expect(bad((c, a) => { if (c.fam === 'plaque') plaqueClick(a, 1); else fountainClick(a, T.statBonusT1); })).toBeGreaterThan(20);
  });
});
