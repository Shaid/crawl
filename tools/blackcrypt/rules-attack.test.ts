import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { attackGate, type AttackAct } from './rules-attack';

// the real +0x13768 with +0x12BE0 / +0x12B8C running, every kind's first callee hooked (make_vectors_spellsfx.py family `attack`; game-rules 20.6)
const V = JSON.parse(gunzipSync(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'rules_oracle/vectors_spellsfx.json.gz'))).toString());
const cases = (V.cases as any[]).filter(c => c.fam === 'attack');
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
const FIRST: Record<string, number> = { melee: 0x1451e, zap: 0x12fea, missile: 0x12e20, scroll: 0x20674 };
/** what the oracle's hook log says the click did */
const observed = (c: any): { act: AttackAct | 'none/wall'; sound: boolean; msgs: number } => {
  const calls: number[] = c.out.calls;
  const act = (Object.keys(FIRST).find(k => calls.includes(FIRST[k])) ?? 'none/wall') as AttackAct | 'none/wall';
  const sound = c.out.sfx.some((s: number[]) => s[0] === 9);
  return { act, sound, msgs: calls.filter(o => o === 0x1f3a8).length };
};
const agree = (c: any, g: ReturnType<typeof attackGate>) => {
  const o = observed(c);
  const act = g.act === 'none' || g.act === 'wall' ? 'none/wall' : g.act;
  if (act !== o.act) return false;
  if (o.act === 'none/wall') return o.sound === g.wallSound && o.msgs === g.msgs.length && c.out.sfx.length === (g.wallSound ? 1 : 0);
  return true;
};

describe('the weapon-box click +0x13768 and the use-kind classifier +0x12BE0 vs the real 68k', () => {
  it('the action (none / wall / melee / zap / bow-throw / scroll), the swing sound at a wall and the refusal messages match on all 600 cases', () => {
    const bad = cases.filter(c => !agree(c, attackGate(build(c), c.pos, c.btn)));
    expect(bad.slice(0, 3).map(c => ({ pos: c.pos, btn: c.btn, out: c.out, ts: attackGate(build(c), c.pos, c.btn) }))).toEqual([]);
    expect(cases.length).toBe(600);
  });
  it('covers every outcome', () => {
    const acts = new Set(cases.map(c => attackGate(build(c), c.pos, c.btn).act));
    for (const k of ['none', 'wall', 'melee', 'zap', 'missile', 'scroll']) expect(acts.has(k as AttackAct)).toBe(true);
    expect(cases.filter(c => attackGate(build(c), c.pos, c.btn).wallSound).length).toBeGreaterThan(5);
  });
  it('null controls: ignoring the button, or the back-row rule, disagrees', () => {
    expect(cases.filter(c => !agree(c, attackGate(build(c), c.pos, 2))).length).toBeGreaterThan(30);
    expect(cases.filter(c => !agree(c, attackGate(build(c), c.pos & 1, c.btn))).length).toBeGreaterThan(10);
  });
});
