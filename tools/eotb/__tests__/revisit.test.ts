/** A level left and entered again equals the original's pack and unpack (rules_oracle/revisit.py). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Game, A } from '../rules.ts';
import { restoreLevel, storeLevel } from '../level.ts';

interface Vector { walls: string; monsters: string; flags: number[]; other: string; after: string; after_monsters: string }
const V: Vector[] = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/revisit.json.gz'))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));

function check(v: Vector, recount = true): boolean {
  const g = new Game({ call: () => 0 }, new Uint8Array(0x10000));
  const block = (b: number) => A.blocks + 9 * b;
  for (let i = 0; i < 4096; i++) g.w8(block(i >> 2) + (i & 3), bytes(v.walls)[i]!);
  g.d.set(bytes(v.monsters), A.monsters);
  const kept = storeLevel(g);
  g.d.set(bytes(v.other), A.monsters);
  for (let b = 0; b < 1024; b++) [1, 2, 3, 4, v.flags[b]!].forEach((x, k) => g.w8(block(b) + k, x));
  restoreLevel(g, kept);
  if (!recount) for (let b = 0; b < 1024; b++) g.w8(block(b) + 4, v.flags[b]!);
  const want = bytes(v.after);
  for (let b = 0; b < 1024; b++) for (let k = 0; k < 5; k++) if (g.u8(block(b) + k) !== want[5 * b + k]) return false;
  return Buffer.from(g.d.subarray(A.monsters, A.monsters + 0x348)).toString('hex') === v.after_monsters;
}

describe('EOB1 level revisit equals the original code', () => {
  it('walls, monsters and the count of monsters in a block', () => {
    expect(V.length).toBeGreaterThan(6);
    expect(V.filter(v => !check(v)).length).toBe(0);
  });
  it('null control: without the count', () => {
    expect(V.filter(v => !check(v, false)).length).toBeGreaterThan(6);
  });
});
