/** the remake's map-edge guard on the party move (not the game's own test: see bc-sim.ts `move`) */
import { describe, it, expect } from 'vitest';
import { mkSim } from './bc-sim-fixtures';

describe('party move at the edge of the 64 x 64 cell array', () => {
  const at = (x: number, y: number, facing: number) => { const s = mkSim({ monsters: [] }); s.a.setW(0x1742, x); s.a.setW(0x1740, y); s.a.setW(0x1744, facing); return s; };
  it('a step off the array is blocked (y 0 facing south, x 63 facing east), the pose is unchanged', () => {
    for (const [x, y, f] of [[10, 0, 2], [63, 10, 1], [0, 10, 3], [10, 63, 0]]) {
      const s = at(x, y, f);
      s.step1([{ kind: 'move', dir: 'forward' }]);
      expect([s.a.w(0x1742), s.a.w(0x1740)]).toEqual([x, y]);
      expect(s.log.find(l => l.what === 'blocked')).toMatchObject({ why: 'edge' });
    }
  });
  it('null control: the same step one square inside the array is taken', () => {
    const s = at(10, 1, 2);
    s.step1([{ kind: 'move', dir: 'forward' }]);
    expect([s.a.w(0x1742), s.a.w(0x1740)]).toEqual([10, 0]);
    expect(s.log.some(l => l.what === 'blocked')).toBe(false);
  });
});
