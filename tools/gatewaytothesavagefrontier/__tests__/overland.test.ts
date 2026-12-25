import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { lookAhead, outdoorCells } from '../overland.ts';
import type { Facing } from '../view.ts';

const v = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/overland.json.gz', import.meta.url))).toString());
const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));

describe('the outdoor map against the routines', () => {
  const draws = (shift = 0) => (v.draws as [string, number, number, number, number[]][])
    .filter(([p, x, y, f, cells]) => outdoorCells(bytes(p), (x + shift) % 16, y, f).flat().join() !== cells.join()).length;
  const looks = (flip: boolean) => (v.looks as [string | number, number, number, number, number, number, number, number, number][])
    .filter(([p, x, y, f, level, dungeon, wall, side, square]) => {
      const planes = bytes(typeof p === 'string' ? p : v.looks[p][0]);
      const got = lookAhead({ planes, level }, x, y, f as Facing, flip ? !dungeon : !!dungeon);
      return got.wall !== wall || got.side !== side || got.square !== square;
    }).length;

  it('draws the same cells', () => {
    expect(draws()).toBe(0);
    expect(draws(1)).toBeGreaterThan(280); // control: a party one square off
  });

  it('looks ahead the same way', () => {
    expect(looks(false)).toBe(0);
    expect(looks(true)).toBeGreaterThan(500); // control: indoors and outdoors swapped
  });
});
