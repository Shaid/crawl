/** The offer of a spell from a square (`OV4+0xC382`) against the program on made-up lists (rules_oracle/rules16.py). */
import { describe, expect, it } from 'vitest';
import { g, StrictMem } from '../rules-mem';
import { learnSpell } from '../stats';
import { load } from './vectors';

interface V { count: number; spell: number; school: number[][]; classes: number[]; yes: number; picks: number[]; ret: number; marks: [number, number][]; asked: [string, number][] }
const CHARS = -0xc78, SIZE = 0x130;

describe('mm3 a square offers a spell', () => {
  const vs = load('learn') as V[];
  const run = (v: V, o: Parameters<typeof learnSpell>[3] = {}) => {
    const init: Record<number, number> = {};
    const put = (d: number, x: number) => { init[g(d)] = x; };
    put(-0x1672, v.count);
    v.school.flat().forEach((x, i) => put(-0x427c + i, x));
    for (let i = 0; i < 8; i++) { put(CHARS + i * SIZE + 0x13, v.classes[i]!); for (let k = 0; k < 36; k++) put(CHARS + i * SIZE + 0x53 + k, 0); }
    const m = new StrictMem(Object.fromEntries(Object.entries(init)), {});
    const asked: [string, number][] = [], picks = [...v.picks];
    const ret = learnSpell(m, v.spell, {
      nobody: () => asked.push(['wait', 0]), wants: () => { asked.push(['yesno', 0]); return v.yes !== 0; },
      pick: () => { asked.push(['pick', 0]); return picks.length ? picks.shift()! : -1; },
      cannot: () => asked.push(['wait', 0]), learned: () => asked.push(['wait', 0]),
    }, o);
    const marks: [number, number][] = [];
    const changed = m.changes() as Record<string, number>;
    for (let i = 0; i < 8; i++) for (let k = 0; k < 36; k++) if (changed[g(CHARS + i * SIZE + 0x53 + k)]) marks.push([i, k]);
    return JSON.stringify([ret, marks, asked]);
  };
  const same = (v: V, o?: Parameters<typeof learnSpell>[3]) => run(v, o) === JSON.stringify([v.ret, v.marks, v.asked]);
  it('asks and marks what the program does', () => {
    expect(vs.length).toBeGreaterThan(300);
    expect(vs.filter(v => v.ret).length).toBeGreaterThan(50);
    expect(vs.filter(v => !same(v)).length).toBe(0);
  });
  it('a port that lets any class learn differs', () => expect(vs.filter(v => !same(v, { anySchool: true })).length).toBeGreaterThan(20));
});
