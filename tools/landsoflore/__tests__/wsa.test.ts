import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { xorDelta } from '../wsa';

const path = join(__dirname, '../rules_oracle/vectors/wsa.json.gz');

describe.skipIf(!existsSync(path))('Lands of Lore picture differences against the program', () => {
  const vectors = JSON.parse(gunzipSync(readFileSync(path)).toString()) as { d: string; seed: number; changed: [number, number][] }[];
  const run = (v: { d: string; seed: number }, drop = 0) => {
    const before = Uint8Array.from({ length: 2048 }, (_, i) => i * v.seed), after = before.slice();
    xorDelta(after, Buffer.from(v.d, 'hex').subarray(drop));
    return JSON.stringify([...after.keys()].filter(i => after[i] !== before[i]).map(i => [i, after[i]]));
  };
  it('changes the same bytes', () => {
    expect(vectors.length).toBeGreaterThan(250);
    expect(vectors.filter(v => run(v) !== JSON.stringify(v.changed)).length).toBe(0);
  });
  it('fails on a wrong stream', () => {
    expect(vectors.filter(v => run(v, 1) === JSON.stringify(v.changed)).length).toBeLessThan(vectors.length / 10);
  });
});
