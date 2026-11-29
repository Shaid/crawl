import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spellSfx, itemSfx, SPELL_SFX_ON_SUCCESS, SPELL_SFX_ALWAYS } from './rules-sound';
import { RAY_SPELLS } from './rules-spell';

// every spell id 0..59 through the real CastSpell +0x7044 with PlaySfx +0x4AE hooked (make_vectors_spellsfx.py; game-rules 20.6)
const V = JSON.parse(gunzipSync(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'rules_oracle/vectors_spellsfx.json.gz'))).toString());
interface Case { spell: number; anti: number; out: { sfx: number[][]; spent: boolean; failed: boolean; calls: number[] } }
const cases = (V.cases as (Case & { fam?: string })[]).filter(c => !c.fam);
const outcome = (c: Case) => ({ anti: c.anti !== 0, ret: c.out.spent ? (c.spell === 4 ? 2 : 1) : c.out.failed ? -1 : 0, ray: RAY_SPELLS[c.spell] !== undefined, built: c.spell === 44 && c.out.calls.includes(0x5ea) });
const want = (c: Case) => (c.out.sfx.length ? c.out.sfx[0][0] : null);

describe('spell handler sounds vs the real CastSpell (PlaySfx hooked)', () => {
  it('the handler sound (id, not positional) matches on all 2,400 cases; any further request is the death routine\'s sfx 0 of a ray kill', () => {
    let bad = 0, first = '';
    for (const c of cases) {
      const got = spellSfx(c.spell, outcome(c));
      const extraOk = c.out.sfx.slice(1).every(s => s[0] === 0 && RAY_SPELLS[c.spell] !== undefined);
      const flagsOk = c.out.sfx.every(s => s[1] === 0 && s[2] === 0 && s[3] === 0);
      if (got !== want(c) || !extraOk || !flagsOk) { bad++; if (!first) first = JSON.stringify({ spell: c.spell, got, out: c.out }); }
    }
    expect(first).toBe('');
    expect(bad).toBe(0);
  });
  it('covers every spell id, the antimagic square, the READ RUNE reader and both CREATE WALL refusals', () => {
    for (let s = 0; s < 60; s++) expect(cases.filter(c => c.spell === s && !c.anti).length).toBeGreaterThan(20);
    expect(cases.filter(c => c.anti).length).toBeGreaterThan(150);
    expect(cases.filter(c => c.spell === 26 && !c.out.spent && c.out.sfx.length).length).toBeGreaterThan(10);
    expect(cases.filter(c => c.spell === 44 && c.out.spent && !c.out.sfx.length && !c.anti).length).toBeGreaterThan(0);
    expect(cases.filter(c => c.spell === 44 && c.out.failed).length).toBeGreaterThan(10);
  });
  it('null control: the old "played when the cast is spent" rule disagrees (READ RUNE, CREATE WALL)', () => {
    const old = (c: Case) => { const o = outcome(c); if (o.anti || o.ret <= 0) return null; if (o.ray) return c.spell === 59 ? 0xc : 0; return SPELL_SFX_ON_SUCCESS[c.spell] ?? SPELL_SFX_ALWAYS[c.spell] ?? (c.spell === 4 ? 7 : c.spell === 44 ? 0 : null); };
    expect(cases.filter(c => old(c) !== want(c)).length).toBeGreaterThan(20);
  });
  it('null controls: ignoring the antimagic square, or swapping sfx 7 and 0, disagrees', () => {
    expect(cases.filter(c => spellSfx(c.spell, { ...outcome(c), anti: false }) !== want(c)).length).toBeGreaterThan(150);
    const sw = (v: number | null) => (v === 7 ? 0 : v === 0 ? 7 : v);
    expect(cases.filter(c => sw(spellSfx(c.spell, outcome(c))) !== want(c)).length).toBeGreaterThan(500);
  });
});

describe('item-use sounds vs the real +0x12FEA with its effect routines running', () => {
  const items = (V.cases as any[]).filter(c => c.fam === 'item');
  const rays = new Set([0x82, 0x83, 0x85, 0x87, 0x88, 0x89, 0x8c]);
  // the 0x95 draw is not observable here: any of 0x80..0x89 under the same outcome is accepted
  const expectFor = (c: any) => (c.eff === 0x95 ? Array.from({ length: 10 }, (_, i) => 0x80 + i) : [c.eff]).map((e: number) => itemSfx(e, { anti: c.anti !== 0, ret: c.out.d0, stage: c.stage }));
  const matches = (c: any, w: number[]) => {
    const got: number[] = c.out.sfx.map((s: number[]) => s[0]);
    if (got.length < w.length || w.some((v, i) => got[i] !== v)) return false;
    // further requests: the death routine's sfx 0 of a ray kill
    return got.slice(w.length).every(v => v === 0) && (got.length === w.length || rays.has(c.eff) || c.eff === 0x95);
  };
  it('the whole sound sequence matches on every item case', () => {
    const bad = items.filter(c => !expectFor(c).some(w => matches(c, w)));
    expect(bad.map(c => ({ eff: c.eff, stage: c.stage, out: c.out }))).toEqual([]);
    expect(items.length).toBe(480);
  });
  it('covers the shell group, FEAST, the rays, the boss stages and the anti-magic square', () => {
    for (const e of [0x96, 0xa9, 0x8a, 0x89, 0x8c, 0x84, 0x9e]) expect(items.filter(c => c.eff === e && !c.anti).length).toBeGreaterThan(2);
    for (const [e, s] of [[0x8d, 1], [0x8e, 2], [0x8f, 3], [0x90, 4]]) expect(items.some(c => c.eff === e && c.stage === s && c.out.sfx.length)).toBe(true);
    expect(items.filter(c => c.anti).length).toBeGreaterThan(20);
  });
  it('null controls: the boss stages one off, or 0x9E (water) sounding like the other potions, disagree', () => {
    const off = items.filter(c => [0x8e, 0x8f, 0x90].includes(c.eff) && !matches(c, itemSfx(c.eff, { anti: c.anti !== 0, ret: c.out.d0, stage: c.stage + 1 })));
    expect(off.length).toBeGreaterThan(10);
    const water = items.filter(c => c.eff === 0x9e && !c.anti && !matches(c, [7]));
    expect(water.length).toBeGreaterThan(5);
  });
});
