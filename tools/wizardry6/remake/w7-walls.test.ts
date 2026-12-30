/** w7-walls.ts's level record, on a made-up maze. Run: `npx vitest run tools/wizardry6/remake/w7-walls.test.ts`. */
import { describe, expect, it } from 'vitest';
import type { CellPlanes } from '../evaluate-cell';
import { parseLevel, cellAt } from '../../wizardry7/maze';
import { openSky, w7Record } from './w7-walls';

const zero = (n: number) => new Array<number>(n).fill(0);
/** two regions side by side */
function planes(level: number): CellPlanes {
  const width = 16, height = 8, n = width * height;
  const q: CellPlanes = { width, height, level, region: Array.from({ length: n }, (_, i) => (i % width < 8 ? 0 : 1)), wallA: zero(n), wallB: zero(n), feature: zero(n), orient: zero(n), flagP: zero(n), flagQ: zero(n) };
  (q.wallA as number[])[3 * width + 9] = 2;
  (q.wallB as number[])[3 * width + 9] = 3;
  return q;
}

describe('the Wizardry 7 record of a Wizardry 6 maze', () => {
  it('keeps each value at its square', () => {
    const lv = parseLevel(w7Record(planes(0), { x: 100, y: 50 }, 'stone')), c = cellAt(lv, 109, 53);
    expect([c >> 6, lv.wallNorth[c], lv.wallEast[c]]).toEqual([1, 2, 3]);
    expect(cellAt(lv, 90, 53)).toBe(-1);
  });
  it('makes a solid wall a thicket among trees, and keeps the door', () => {
    const lv = parseLevel(w7Record(planes(0), { x: 100, y: 50 }, 'trees')), c = cellAt(lv, 109, 53);
    expect([lv.wallNorth[c], lv.wallEast[c]]).toEqual([4, 3]);
  });
  it('marks water and open sky only on the levels that have them', () => {
    const q = planes(2);
    (q.flagP as number[])[0] = 1; (q.flagQ as number[])[0] = 1;
    expect(w7Record(q, { x: 100, y: 50 }, 'stone')[0x9b0]).toBe(1);
    expect(openSky(q, 0)).toBe(false);
    expect(w7Record({ ...q, level: 1 }, { x: 100, y: 50 }, 'stone')[0x9b0]).toBe(0);
    expect(openSky({ ...q, level: 1 }, 0)).toBe(true);
  });
});
