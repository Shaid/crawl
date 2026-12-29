/**
 * The shared map decoder against Gateway to the Savage Frontier's own map queries, ported in
 * `tools/gatewaytothesavagefrontier/view.ts` and compared there with the game's code under Unicorn.
 * Made-up maps only, so this needs no game data.
 */
import { describe, expect, it } from 'vitest';
import { doorAt, squareAt, tileRef, wallAt, type Facing, type ViewMap } from '../../gatewaytothesavagefrontier/view.ts';
import { decodeGeoRecord, doorCodeFor, isBlocked, wallSlotSlice, wallTypeFor, type Direction } from '../goldbox-geo.ts';

function madeUp(seed: number): Uint8Array {
  let s = seed;
  return Uint8Array.from({ length: 1024 }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 16) & 0xff;
  });
}

describe('goldbox-geo reads a map as the game does', () => {
  it('gives the same wall type, door code and square byte on every side', () => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const planes = madeUp(seed);
      const level = decodeGeoRecord(planes, 0);
      const map: ViewMap = { planes, level: 1 };
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const cell = level.cells[y * 16 + x]!;
          if (cell.special !== squareAt(map, x, y)) wrong.push(`square ${seed} ${x},${y}`);
          for (const dir of [0, 1, 2, 3] as Direction[]) {
            const facing = (dir * 2) as Facing;
            const type = wallTypeFor(cell, dir);
            if (type !== wallAt(map, x, y, facing)) wrong.push(`wall ${seed} ${x},${y} ${dir}`);
            if (type !== 0 && doorCodeFor(cell, dir) !== doorAt(map, x, y, facing)) wrong.push(`door ${seed} ${x},${y} ${dir}`);
            if (isBlocked(cell, dir) !== (doorAt(map, x, y, facing) === 0)) wrong.push(`blocked ${seed} ${x},${y} ${dir}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('control: reading the next side round gives different walls', () => {
    const planes = madeUp(1);
    const map: ViewMap = { planes, level: 1 };
    const cells = decodeGeoRecord(planes, 0).cells;
    const differ = cells.filter((c, i) => wallTypeFor(c, 1) !== wallAt(map, i % 16, i >> 4, 0));
    expect(differ.length).toBeGreaterThan(200);
  });

  it('splits a wall type into slot and slice as the view drawer does', () => {
    for (let type = 1; type <= 15; type++) {
      const { slot, slice } = wallSlotSlice(type)!;
      // the drawer takes slot floor((type - 1) / 5) and reads 156 bytes per type through the three 780-byte slots
      expect(slot * 780 + slice * 156).toBe((type - 1) * 156);
    }
  });

  it('numbers the tiles: 45 shared ones, then 70 for each wall set', () => {
    expect([1, 0x2d].map((t) => tileRef(t)?.bank)).toEqual([0, 0]);
    for (const set of [1, 2, 3]) {
      const first = 0x2e + 70 * (set - 1);
      expect([tileRef(first), tileRef(first + 69)]).toEqual([{ bank: set, index: 0 }, { bank: set, index: 69 }]);
    }
  });
});
