import { describe, expect, it } from 'vitest';
import type { QuestMap } from '../dungeon.ts';
import { step } from '../walk.ts';

/** A made-up 4x1 corridor: floor, closed door, open teleporter (party), floor. */
function corridor(scope: number): QuestMap[] {
  const teleporter = { type: 1, index: 0, cell: 0, next: 0xfffe, words: [scope << 13, 0] };
  const map = { width: 4, height: 1, offsetX: 0, offsetY: 0, level: 0, columns: [[0x20], [0x84], [0xb8], [0x20]], squares: [{ x: 2, y: 0, things: [teleporter] }] };
  return [map as unknown as QuestMap];
}

describe("Theron's Quest walker movement", () => {
  it('is stopped by a closed door and by the map edge', () => {
    const from = { map: 0, x: 0, y: 0, direction: 1 };
    expect(step(corridor(0), from, 1, false).position).toBeUndefined();
    expect(step(corridor(0), from, 3, false).position).toBeUndefined();
  });

  it('is moved by a teleporter only when its scope takes the party', () => {
    const from = { map: 0, x: 3, y: 0, direction: 3 };
    expect(step(corridor(3), from, 3, false).position).toMatchObject({ x: 0 });
    expect(step(corridor(0), from, 3, false).position).toMatchObject({ x: 2 });
  });
});
