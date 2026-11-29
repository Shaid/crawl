import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import type { RuleTables } from './rules';
import { equipEffect } from './rules-equip';
import { SLOT_CLASS } from './rules-inventory';

// Harness: rules_oracle/vectors_equip.json.gz (make_vectors_equip.py: the real +0x18088 in musashi on synthetic A4 images, every changed byte).
const here = dirname(fileURLToPath(import.meta.url));
const T: RuleTables = JSON.parse(readFileSync(resolve(here, 'rules_oracle/vectors.json'), 'utf8')).tables;
const gen = resolve(here, 'rules_oracle/generated/vectors_equip.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_equip.json.gz'))).toString());
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
function run(c: any, fn?: (a: A4Mem, auto: () => void) => void): string[] {
  const a = build(c), before = new Map(a.m), d: string[] = []; let autos = 0;
  const auto = () => { autos++; };
  if (fn) fn(a, auto); else equipEffect(a, T.statBonusT1, c.ch, c.page, c.slot, c.flag, { automap: auto });
  if (autos !== c.out.log.length) d.push(`automap ${c.out.log.length} vs ${autos}`);
  const th = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of th) if (a.m.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${a.m.get(o)}`);
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v && !th.has(o)) d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
const fails = (cs: any[], fn?: any) => cs.map(c => ({ c: [c.cls, c.flag, c.page, c.slot], d: run(c, fn) })).filter(x => x.d.length);
describe('equipment effects +0x18088 vs the real routine', () => {
  it('S_2 slot-class table equals the constant (user data, skipped without it)', () => {
    const f = resolve(here, '../../build/cache/blackcrypt/bcdft_s2_data.bin');
    if (!existsSync(f)) return;
    expect([...readFileSync(f).subarray(0, 18)]).toEqual(SLOT_CLASS);
  });
  for (const flag of [0, 1, 2]) {
    const cs = V.cases.filter((c: any) => c.flag === flag);
    it(`flag ${flag}: ${cs.length} cases byte for byte`, () => { expect(fails(cs).slice(0, 3)).toEqual([]); });
  }
  it('the vectors exercise the effect (changed bytes, automap refresh, AC, DEX, counters)', () => {
    const k = (f: (c: any) => boolean) => V.cases.filter((c: any) => Object.keys(c.out.diff).length && f(c)).length;
    expect(k(() => true)).toBeGreaterThan(100);
    expect(V.cases.filter((c: any) => c.out.log.length).length).toBeGreaterThan(3);
    expect(k(c => c.flag === 1)).toBeGreaterThan(30);
  });
  it('null controls: no AC term, a flipped sign, ignoring the box class table each disagree', () => {
    const base = V.cases.filter((c: any) => Object.keys(c.out.diff).length);
    expect(fails(base, (a: A4Mem) => equipEffect(a, T.statBonusT1, 0, 0, 0, 3)).length).toBeGreaterThan(20);
    const flip = fails(base, undefined).length; expect(flip).toBe(0);
    const wrongTable = fails(V.cases, undefined).length; expect(wrongTable).toBe(0);
    const bad = V.cases.filter((c: any) => run({ ...c, flag: c.flag === 0 ? 1 : 0 }).length).length;
    expect(bad).toBeGreaterThan(50);
    const noCls = V.cases.filter((c: any) => run(c, (a: A4Mem, auto) => equipEffect(a, T.statBonusT1, c.ch, c.page, c.slot, c.flag, { automap: auto, slotClass: SLOT_CLASS.map(() => 0xff) })).length).length;
    expect(noCls).toBeGreaterThan(20);
  });
});
