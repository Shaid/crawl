/** The indoor view with objects and monsters in it against the program's (rules_oracle/rules10.py, made-up state). */
import { describe, expect, it } from 'vitest';
import { StrictMem } from '../rules-mem';
import { redrawIndoor } from '../view';
import { load } from './vectors';

interface V { init: Record<string, number>; wpre: Record<string, number>; fin: Record<string, number> }

describe('mm3 objects in the view', () => {
  const vectors = load('objview') as V[];
  const differ = (change: (v: V) => Record<string, number> = v => v.init) => vectors.filter(v => {
    const m = new StrictMem(change(v), v.wpre);
    try { redrawIndoor(m); } catch { return true; }
    return JSON.stringify(m.changes()) !== JSON.stringify(v.fin);
  }).length;
  const at = (d: number) => String(0x207ffe + d);
  const n = (v: V, d: number) => v.init[at(d)] ?? 0;
  it('writes what the program writes', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(200);
    expect(differ()).toBe(0);
  });
  it('notices monsters gone and slots swapped', () => {
    const some = vectors.filter(v => n(v, 0x1f72) > 0).length;
    expect(some).toBeGreaterThan(80);
    expect(differ(v => ({ ...v.init, [at(0x1f72)]: 0 }))).toBeGreaterThan(some / 2);
    // another monster picture offset: only the animated ones that are drawn can tell
    expect(differ(v => ({ ...v.init, ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [at(-0x334f - 4 + i), 1])) }))).toBeGreaterThan(20);
  });
  it('notices objects moved, stopped or taken away', () => {
    const count = (v: V) => v.init[at(0x3344)] ?? 0;
    const some = vectors.filter(v => count(v) > 0).length;
    expect(differ(v => ({ ...v.init, [at(0x3344)]: 0 }))).toBeGreaterThan(some / 2);
    expect(differ(v => ({ ...v.init, [at(-0x3eda)]: 1, [at(-0x3eda + 1)]: 1, [at(-0x3eda + 2)]: 1, [at(-0x3eda + 3)]: 1 }))).toBeGreaterThan(20);
  });
});
