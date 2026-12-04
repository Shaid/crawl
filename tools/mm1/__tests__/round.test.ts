/**
 * The combat loop (tools/mm1/round.ts, `mm1-combat-loop`) against whole-battle vectors recorded from the retail `MM.EXE` under
 * Unicorn (rules_oracle/units_loop.py): the battle set-up CODE+0x9736 and the round driver from `topround` CODE+0x9799 with a
 * scripted key list, until a terminal (won / ran / all dead) or the key script runs out.  Strict read / write footprint and the full
 * UI call log, as for every other MM1 port.
 */
import { describe, expect, it, vi } from 'vitest';
import { mustMatch, nullBad } from './check.ts';
import { load } from './vectors.ts';
import { CombatLoop, combatInit, type LoopWrong, type InitWrong } from '../round.ts';

vi.setConfig({ testTimeout: 600000 });

const loop = (m: any, v: any, w?: LoopWrong) => { const r = new CombatLoop(m, v.args, w).run(); return { stop: r.stop, calls: r.calls }; };

describe('combat loop', () => {
  it('battle set-up CODE+0x9736..0x9799 (movemond, setplusp, setinit)', () => mustMatch('combatinit', (m) => combatInit(m)));
  it('round driver from topround CODE+0x9799 (whole battles, scripted commands)', () => mustMatch('combatloop', loop, 100));
  it('the vectors reach every terminal and the input boundary', () => {
    const stops = new Set(load('combatloop').map((v: any) => v.out.stop));
    for (const s of [0x9fc1, 0xa242, 0x6555, 0x4582]) expect(stops.has(s), s.toString(16)).toBe(true);
  });
  it('set-up null controls', () => {
    for (const w of ['hpNoRoll', 'sideAlways', 'lineNoMinus'] as InitWrong[]) expect(nullBad('combatinit', (m) => combatInit(m, w)), w).toBeGreaterThan(0);
  });
  it('null controls', () => {
    for (const w of ['speedGt', 'targetNoSkip', 'noWake', 'shootAnyRank', 'monsterLineCap', 'actedNotMarked', 'missileNoMinus8'] as LoopWrong[]) {
      expect(nullBad('combatloop', (m, v) => loop(m, v, w)), w).toBeGreaterThan(0);
    }
  });
});
