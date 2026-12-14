/**
 * Diffs the pass-15 entity-kind handlers (tools/wizardry6/entities2.ts) against the game under Unicorn (oracle/entities2.py): the bytes
 * written, the logged presentation calls in order and the generator state. Committed subsets oracle/ent-<kind>-vectors.json (synthetic
 * worlds only); larger sets via W6_ENT_DIR (a folder of <kind>.json files written by the maker).
 */
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Effect } from '../combat.ts';
import {
  entityKind10, entityKind11, entityKind2, entityKind21, entityKind22, entityKind23, entityKind24, entityKind25, entityKind8, entityKind9,
  treasureSpotTaken,
} from '../entities2.ts';
import { loadVectors, mismatches } from './vec-util.ts';

const dir = process.env.W6_ENT_DIR;
const load = (k: string) => (dir ? loadVectors('-', resolve(dir, `${k}.json`)) : loadVectors('-', `ent-${k}-vectors.json`));
const same = (v: any, r: any) => JSON.stringify(r.fx) === JSON.stringify(v.effects);
const ctx = (v: any, m: any, rng: any) => ({ m, rng, a4: v.a4 });

type Port = (c: any, fx: Effect[], io: any) => void;
const io = (v: any) => {
  const picks = [...(v.picks ?? [])], junk = [...(v.junk ?? [])];
  return { pick: () => picks.shift() ?? -1, junk: () => junk.shift() ?? 0, window: () => 0 };
};
const run = (f: Port) => (v: any, m: any, r: any) => { const fx: Effect[] = []; f(ctx(v, m, r), fx, io(v)); return fx; };

const CASES: [string, string, Port, Port][] = [
  // [maker, routine, port, a wrong port for the null control]
  ['k24', 'LAB_0695', (c) => entityKind24(c), (c) => { c.m.w16(c.a4 - 18148, c.m.u16(c.a4 - 18148) ^ 1); entityKind24(c); }],
  ['k22', 'LAB_0664', (c, fx) => entityKind22(c, fx), (c, fx) => { c.rng.random(7); entityKind22(c, fx); }],
  ['k11', 'LAB_05F6', (c, fx) => entityKind11(c, fx), (c, fx) => { c.m.w16(c.a4 - 18340, (c.m.u16(c.a4 - 18340) + 1) % 14); entityKind11(c, fx); }],
  ['k23', 'LAB_066A', (c, fx) => entityKind23(c, fx), (c, fx) => { entityKind23(c, fx); fx.pop(); }],
  ['k10', 'LAB_05F1', (c, fx) => entityKind10(c, fx), (c, fx) => { c.m.w16(c.a4 - 18342, 0); entityKind10(c, fx); }],
  ['k8', 'LAB_05E0', (c, fx) => entityKind8(c, fx), (c, fx) => { c.m.w16(c.a4 - 18340, 0); entityKind8(c, fx); }],
  ['k9', 'LAB_061D', (c, fx, i) => entityKind9(c, fx, i), (c, fx, i) => { c.rng.random(5); entityKind9(c, fx, i); }],
  ['k2', 'LAB_05BB', (c, fx) => entityKind2(c, fx), (c, fx) => { c.rng.random(4); entityKind2(c, fx); }],
  ['k21', 'LAB_0643', (c, fx, i) => entityKind21(c, fx, i), (c, fx, i) => { c.m.w16(c.a4 - 18328, (c.m.u16(c.a4 - 18328) + 1) % 4); entityKind21(c, fx, i); }],
  ['k25', 'LAB_069B', (c, fx, i) => entityKind25(c, fx, i), (c, fx, i) => { c.rng.random(3); entityKind25(c, fx, i); }],
  ['k3post', 'LAB_1D52', (c, fx) => treasureSpotTaken(c, fx), (c, fx) => { c.m.w16(c.a4 - 18340, 13 - c.m.u16(c.a4 - 18340)); treasureSpotTaken(c, fx); }],
];

/** Presentation calls each set must show (one per branch family). */
const COVER: Record<string, string[]> = {
  k22: ['LAB_0784'], k11: ['jt-32634'], k23: ['jt-32358', 'jt-32634'], k10: ['jt-32358', 'jt-32634'], k8: ['LAB_05DF'],
  k9: ['LAB_05B1', 'LAB_057F', 'LAB_0600', 'LAB_078D', 'jt-32466'], k2: ['LAB_078D', 'jt-32358'],
  k21: ['LAB_0638', 'LAB_063F', 'jt-32364', 'jt-32418', 'jt-32358'], k25: ['LAB_0768', 'LAB_069A', 'jt-32466'], k3post: ['LAB_1B83'],
};

/** The DATA hunk's initialised bytes end at A4-30374: a read below that would put a retail byte into a committed vector. */
const retailRead = (v: any) => Object.keys(v.foot).some((a) => { const d = Number(a) - v.a4; return d >= -32766 && d < -30374; });

for (const [k, routine, port, wrong] of CASES) {
  const V = load(k);
  describe.skipIf(V.length === 0)(`entity ${routine} (${k})`, () => {
    it('matches the game: writes, presentation calls, generator', () => {
      expect(mismatches(V, run(port), undefined, same)).toBe(0);
    }, 120_000);
    it('null control: a perturbed port disagrees', () => {
      expect(mismatches(V, run(wrong), undefined, same)).toBeGreaterThan(0);
    }, 120_000);
    it('covers its branches', () => {
      const names = new Set(V.flatMap((v) => v.effects.map((e: any) => e[0])));
      for (const n of COVER[k] ?? []) expect(names.has(n), n).toBe(true);
      expect(V.some((v) => Object.keys(v.diff).length > 0)).toBe(true);
      if (k === 'k2' || k === 'k9') expect(V.some((v) => v.diff[v.a4 - 18610 + 1] === 8), 'party death').toBe(true);
    });
    it('vectors hold no byte of the initialised DATA hunk', () => {
      expect(V.filter(retailRead).length).toBe(0);
    });
  });
}
