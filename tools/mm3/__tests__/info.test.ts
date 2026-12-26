/** The information screen's values against the program (rules_oracle/rules18.py; made-up clock and effects). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { information } from '../info.ts';
import { ImageMem } from '../image-mem.ts';
import { g } from '../rules-mem.ts';

interface V { mem: [number, number, number][]; head: number[]; effects: [number, number | null][] }
const vectors = JSON.parse(gunzipSync(readFileSync(new URL('../rules_oracle/vectors/info.json.gz', import.meta.url))).toString()) as V[];

const run = (v: V, shift = 0) => {
  const m = new ImageMem();
  for (const [d, x, s] of v.mem) if (s === 2) m.w16(g(d + shift), x); else m.w8(g(d + shift), x);
  const i = information(m);
  return { head: [0x1000 + i.weekday, i.hour, i.minute, i.pm ? 0x70 : 0x61, i.day, i.year], effects: i.effects.map(e => [e.place, e.value]) };
};

describe('the information screen', () => {
  it('shows the day, the time and the effects in the program\'s order', () => {
    expect(vectors.length).toBe(300);
    for (const v of vectors) expect(run(v)).toEqual({ head: v.head, effects: v.effects });
    expect(vectors.reduce((n, v) => n + v.effects.length, 0)).toBeGreaterThan(800);
  });
  it('values read from the wrong places differ (null control)', () => {
    expect(vectors.filter(v => JSON.stringify(run(v, 1)) === JSON.stringify({ head: v.head, effects: v.effects })).length).toBe(0);
  });
});
