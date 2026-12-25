import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { hasDisc, openDisc } from '../disc.ts';
import type { ViewSheet } from '../export-views.ts';
import { VIEW, type Machine } from '../machine.ts';
import { openMachine } from '../views.ts';
import { Play } from '../play.ts';

const SHEETS = 'public/assets/theronsquest/pcecd/views';

const capture = (machine: Machine, map: number, x: number, y: number, direction: number): Uint8Array => {
  machine.setPose({ map, x, y, direction });
  return machine.rgba(machine.view());
};
const digest = (pixels: Uint8Array): string => createHash('sha256').update(pixels).digest('hex');

describe.skipIf(!hasDisc())("the program's own drawer (user's disc)", () => {
  it('draws the same picture for the same pose, whatever it drew before', () => {
    const disc = openDisc();
    const { machine, quest } = openMachine(disc, 0);
    disc.close();
    expect(machine.pose).toEqual({ map: 0, x: 2, y: 3, direction: 1 });
    const east = digest(capture(machine, 0, 2, 3, 1));
    const south = digest(capture(machine, 0, 2, 3, 2));
    expect(south).not.toBe(east);
    // Through another map and back.
    const far = quest.maps[1]!.squares.find((s) => quest.maps[1]!.columns[s.x]![s.y]! >> 5 === 1)!;
    capture(machine, 1, far.x, far.y, 0);
    expect(digest(capture(machine, 0, 2, 3, 1))).toBe(east);
    machine.run(1);
    expect(digest(machine.rgba(machine.view()))).toBe(east);
  }, 120_000);

  const sheet = `${SHEETS}/quest1/map0`;
  it.skipIf(!existsSync(`${sheet}.json`))('matches the exported pictures on every pose of one map', () => {
    const info = JSON.parse(readFileSync(`${sheet}.json`, 'utf8')) as ViewSheet;
    const png = PNG.sync.read(readFileSync(`${sheet}.png`));
    const stored = (n: number): Uint8Array => {
      const out = new Uint8Array(VIEW.width * VIEW.height * 4);
      const left = (n % info.columns) * VIEW.width;
      const top = Math.floor(n / info.columns) * VIEW.height;
      for (let row = 0; row < VIEW.height; row++) {
        const from = ((top + row) * png.width + left) * 4;
        out.set(png.data.subarray(from, from + VIEW.width * 4), row * VIEW.width * 4);
      }
      return out;
    };
    const disc = openDisc();
    const { machine, quest } = openMachine(disc, 0);
    disc.close();
    const map = quest.maps[0]!;
    let poses = 0;
    let wrongNeighbour = 0;
    // Backwards, so that no pose follows the same one as during the export.
    for (let i = info.views.length - 1; i >= 0; i--) {
      for (let d = 3; d >= 0; d--) {
        const n = info.views[i]![d]!;
        if (n < 0) continue;
        const fresh = digest(capture(machine, 0, i % map.width, Math.floor(i / map.width), d));
        expect(fresh).toBe(digest(stored(n)));
        // Control: the picture of another direction is mostly a different one.
        const other = info.views[i]![(d + 1) & 3]!;
        if (fresh !== digest(stored(other))) wrongNeighbour++;
        poses++;
      }
    }
    expect(poses).toBeGreaterThan(40);
    expect(wrongNeighbour).toBeGreaterThan(poses * 0.8);
  }, 120_000);

  it('starts a new game where the walker starts', () => {
    const disc = openDisc();
    const { machine, quest } = openMachine(disc, 0);
    disc.close();
    const party = new Play(quest.maps, { map: 0, x: 0, y: 0, direction: 1 });
    party.arrive();
    party.tick();
    expect(party.pose).toEqual(machine.pose);
  }, 120_000);
});
