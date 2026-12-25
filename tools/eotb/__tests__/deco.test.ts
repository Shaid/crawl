/** The pointer test of wall decorations against the original's answers on made-up records (`rules_oracle/deco.py`). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game, decorationHit } from '../rules.ts';

interface Vector { pokes: [number, string][]; port: ['deco', number, number, number]; ax: number }
const vectors: Vector[] = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/deco.json.gz'))).toString());

function answer(v: Vector, spoil = 0): number {
  const g = new Game({ call: () => 0 }, new Uint8Array(0x10000));
  for (const [o, hex] of v.pokes) g.d.set(Buffer.from(hex, 'hex'), o);
  const [, first, mx, my] = v.port;
  // a shape is found through its far pointer: +2 columns, +1 rows
  const size = (n: number) => { const p = g.u16(0xefd4 + 4 * n); return p ? { w: g.s8(p + 2), h: g.s8(p + 1) } : undefined; };
  return decorationHit(g, first, mx + spoil, my, size) ? 1 : 0;
}

describe('EOB1 decoration pointer test', () => {
  it('equals the original on every case', () => {
    expect(vectors.length).toBeGreaterThan(500);
    expect(vectors.filter(v => answer(v) !== v.ax)).toEqual([]);
    expect(vectors.filter(v => v.ax).length).toBeGreaterThan(100);
    expect(vectors.filter(v => !v.ax).length).toBeGreaterThan(100);
  });
  it('null control: a pointer four pixels off is told apart', () => {
    expect(vectors.filter(v => answer(v, 4) !== v.ax).length).toBeGreaterThan(20);
  });
});
