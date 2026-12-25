/** Dropping a member does what the original does (rules_oracle/drop.py). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game } from '../rules.ts';
import { dropMember } from '../camp.ts';

interface Vector { ch: number; pokes: [number, string][]; quiver: number[]; writes: [number, string][]; calls: [string, number, number, number, number][] }
const all: Vector[] = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/drop.json.gz'))).toString());

function check(v: Vector, spoil = 0): boolean {
  const d = new Uint8Array(0x10000);
  for (const [o, hex] of v.pokes) d.set(Buffer.from(hex, 'hex'), o);
  const want = d.slice();
  for (const [o, hex] of v.writes) want.set(Buffer.from(hex, 'hex'), o);
  const g = new Game({ call: () => 0 }, d), queue = [...v.quiver], calls: Vector['calls'] = [];
  dropMember(g, v.ch ^ spoil, {
    place: (head, block, item, pos) => calls.push(['place', head, block, item, pos]),
    take: head => { const item = queue.shift() ?? 0; if (!queue.length) g.w16(head, 0); return item; },
  });
  // the far copy's scratch segment and the stack are outside the 64 K compared
  return JSON.stringify(calls) === JSON.stringify(v.calls) && want.every((b, i) => b === d[i]);
}

describe('EOB1 Drop Character equals the original code', () => {
  it('80 parties: records, places and the member shown', () => {
    expect(all.filter(v => !check(v)).length).toBe(0);
    expect(all.reduce((n, v) => n + v.calls.length, 0)).toBeGreaterThan(300);
  });
  it('null control: the neighbour dropped instead is told apart', () => {
    expect(all.filter(v => check(v, 1)).length).toBeLessThan(5);
  });
});
