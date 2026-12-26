/** The main loop's background sound against START.EXE (`rules_oracle/ambient.py`). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ambientSound, ambientStart } from '../loop.ts';
import { Game2 } from '../remake/rules.ts';

type Vector = { pokes: [number, string][]; written: [number, number][]; calls: (string | number)[][]; start: boolean };
const vectors = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/ambient.json.gz'))).toString()) as Vector[];

function play(v: Vector, late = 0): boolean {
  const calls: (string | number)[][] = [];
  const g = new Game2({ call: (name: string, args: number[]) => { calls.push([name, ...args]); return 0; } });
  for (const [o, h] of v.pokes) g.d.set(Buffer.from(h, 'hex'), o);
  g.w32(0x6684, (g.u32(0x6684) + late) >>> 0);
  const expected = g.d.slice();
  for (const [o, n] of v.written) expected[o] = n;
  (v.start ? ambientStart : ambientSound)(g);
  return g.d.every((n, o) => n === expected[o]) && JSON.stringify(calls) === JSON.stringify(v.calls);
}

describe("the main loop's background sound", () => {
  it(`equals the program's in ${vectors.length} made-up states`, () => {
    expect(vectors.filter(v => v.calls.length).length).toBeGreaterThan(50);
    expect(vectors.map((v, i) => (play(v) ? -1 : i)).filter(i => i >= 0)).toEqual([]);
  });
  it('does not when the clock is taken one tick late', () => {
    expect(vectors.filter(v => !play(v, 1)).length).toBeGreaterThan(30);
  });
});
