/** The loop routines around the map loader against the retail program's (rules_oracle/rules9.py, made-up state). */
import { describe, expect, it } from 'vitest';
import { StrictMem } from '../rules-mem';
import { endEffects, objectHere, recoverMonsters, skyMap } from '../loop.ts';
import { load } from './vectors';

interface V { init: Record<string, number>; wpre: Record<string, number>; fin: Record<string, number>; calls?: [string, number[]][]; arg?: number; ret?: number }
type Run = (m: StrictMem, v: V) => unknown;
/** the vectors that differ: by written bytes, then by calls or result */
function differ(name: string, run: Run, check: (v: V, got: unknown) => boolean = (v, got) => JSON.stringify(got) === JSON.stringify(v.calls)) {
  let bad = 0, total = 0;
  for (const v of load(name) as V[]) {
    total++;
    const m = new StrictMem(v.init, v.wpre);
    try {
      const got = run(m, v);
      if (JSON.stringify(m.changes()) !== JSON.stringify(v.fin) || !check(v, got)) bad++;
    } catch { bad++; }
  }
  return { bad, total };
}

describe('mm3 loop routines', () => {
  it('held monsters recover as in the program', () => {
    const r = differ('recover', m => recoverMonsters(m), () => true);
    expect(r.total).toBe(600);
    expect(r.bad).toBe(0);
    expect(differ('recover', () => {}, () => true).bad).toBeGreaterThan(100);
  });
  it('effects end as in the program', () => {
    expect(differ('effects', (m, v) => endEffects(m, v.arg!)).bad).toBe(0);
    expect(differ('effects', m => endEffects(m, 1)).bad).toBeGreaterThan(20);
  });
  it('knows which skies change', () => {
    const same = (v: V, got: unknown) => Number(got) === v.ret;
    expect(differ('skymap', m => skyMap(m), same)).toEqual({ bad: 0, total: 256 });
    expect(differ('skymap', () => true, same).bad).toBeGreaterThan(20);
  });
  it('names the object on the party\'s square', () => {
    const r = differ('ahead', m => objectHere(m));
    expect(r).toEqual({ bad: 0, total: 1200 });
    expect(differ('ahead', () => []).bad).toBeGreaterThan(400);
  });
});
