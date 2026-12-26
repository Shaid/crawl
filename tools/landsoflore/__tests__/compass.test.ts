import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { drawCompass, swingCompass } from '../compass';

const path = join(__dirname, '../rules_oracle/vectors/compass.json.gz');
interface State { angle: number; shown: number; speed: number; due: number; flags: number; window: number; facing: number; now: number; language: number }
interface Vec { swing: boolean; state: State; table: number[][]; ops: [number, number, number, number, boolean][]; after: { angle: number; shown: number; speed: number; due: number } }

describe.skipIf(!existsSync(path))('Lands of Lore compass against the program', () => {
  const vectors = JSON.parse(gunzipSync(readFileSync(path)).toString()) as Vec[];
  const s = (v: number) => (v << 16) >> 16;
  const run = (v: Vec, turn = 0) => {
    const c = { angle: s(v.state.angle), shown: s(v.state.shown), speed: s(v.state.speed), due: v.state.due };
    const w = { ...v.state, facing: (v.state.facing + turn) & 3, needle: (i: number) => { const [shape, dx, dy, flags] = v.table[i]!; return { shape: shape!, dx: dx!, dy: dy!, flags: flags! }; } };
    const ops = (v.swing ? swingCompass : drawCompass)(c, w);
    return JSON.stringify([ops.map(o => [o.shape, o.x & 0xffff, o.y & 0xffff, o.flags, o.shade]), c.angle & 0xffff, c.shown & 0xffff, c.speed & 0xffff, c.due]);
  };
  const wanted = (v: Vec) => JSON.stringify([v.ops, v.after.angle, v.after.shown, v.after.speed, v.after.due]);

  it('draws the same shapes and leaves the same needle', () => {
    expect(vectors.length).toBeGreaterThan(2500);
    expect(vectors.filter(v => run(v) !== wanted(v)).length).toBe(0);
  });
  it('fails for another facing', () => {
    const drawn = vectors.filter(v => v.ops.length);
    expect(drawn.filter(v => run(v, 2) !== wanted(v)).length).toBeGreaterThan(drawn.length / 3);
  });
});
