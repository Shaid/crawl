/**
 * Elvira II's two grid mazes (items 744 and 760): layout and doorways on the user's files, each with
 * a wrong variant that must fail, and walking between the worlds. Skipped without `data/elvira2`.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildMaze, cellId, openGame } from '../../shared/horrorsoft-maze.ts';
import { ELVIRA2_MAZE } from '../../elvira2/amiga/export-maze.ts';
import { BACK_DIR } from '../../waxworks/amiga/maze-map.ts';
import { WaxworksView, takeArrival } from '../games-waxworks.ts';

const DATA = resolve('data/elvira2/amiga/data');

describe('real data: Elvira II mazes', { skip: !existsSync(resolve(DATA, 'gameamiga')) }, () => {
  it('sides agree between neighbours; with rows and columns exchanged they do not', () => {
    const { world } = openGame('elvira2', DATA);
    for (const { item, width, height, cells } of world.gridMazes()) {
      const swapped = (cell: number): number => {
        const [i, floor] = [(cell - 1) % (width * height), Math.trunc((cell - 1) / (width * height))];
        return floor * width * height + (i % width) * width + Math.trunc(i / width) + 1;
      };
      const score = (place: (cell: number) => number): number => {
        let total = 0, same = 0;
        cells.forEach((_, i) => {
          for (let d = 0; d < 4; d++) {
            const next = world.mazeStep(item, i + 1, d);
            if (!next || !world.mazeSide(item, place(i + 1), d)) continue;
            total++;
            if (world.mazeSide(item, place(next), BACK_DIR[d])) same++;
          }
        });
        return same / total;
      };
      expect(score((cell) => cell)).toBeGreaterThan(0.95);
      expect(score(swapped)).toBeLessThan(0.3);
    }
  });

  it('22 doorways have a square, with a wall on the side of the room; neighbouring squares do not fit', () => {
    const { world } = openGame('elvira2', DATA);
    const doors = world.doorways().filter((d) => d.cell > 0);
    expect(doors.length).toBe(22);
    const cells = new Map(world.gridMazes().map((m) => [m.item, m.cells]));
    const fits = (off: number): number => doors.filter((d) => (cells.get(d.maze)?.[d.cell - 1 + off] ?? 0) !== 0).length;
    expect(fits(0)).toBe(22);
    for (const off of [-2, -1, 1, 2, 19, 20, 21]) expect(fits(off), `offset ${off}`).toBeLessThan(22);
    expect(doors.every((d) => world.mazeSide(d.maze, d.cell, d.facing) === 0)).toBe(true);
  });

  describe('exported worlds', () => {
    const built = buildMaze('elvira2', DATA, ELVIRA2_MAZE);
    const maze = built.maze;
    const mazeWorlds = maze.worlds.slice(4);
    it('4 + 6 levels, every pictured cell renders non-flat, start cells carried', () => {
      expect(mazeWorlds.length).toBe(10);
      expect(mazeWorlds.filter((x) => x.start).map((x) => x.start!.id).sort()).toEqual([cellId(744, 3240), cellId(760, 193)].sort());
      const pics = mazeWorlds.flatMap((x) => x.rooms.flatMap((r) => r.pics));
      expect(pics.filter((p) => p === 0).length).toBeLessThan(pics.length * 0.005); // a few facings are drawn by a line gated on an unmodelled condition
      expect(maze.stats.mazeCells).toBeGreaterThan(2000);
    });
    it('exits lead back; every way down has its way up; pits are not exits', () => {
      const all = new Map(maze.worlds.flatMap((x) => x.rooms.map((r) => [r.id, r] as const)));
      let open = 0, back = 0;
      for (const x of mazeWorlds) for (const r of x.rooms) for (let d = 0; d < 6; d++) {
        const to = r.exits[d];
        if (!to || !all.has(to) || to < 10000) continue;
        open++;
        if (all.get(to)!.exits[BACK_DIR[d]] === r.id) back++;
      }
      expect(open).toBeGreaterThan(2000);
      expect(back / open).toBeGreaterThan(0.95);
      // Up is towards the lower square numbers, as in the program's own step.
      const cells = mazeWorlds.flatMap((x) => x.rooms);
      const down = cells.filter((r) => r.exits[5] >= 10000);
      expect([down.length, down.filter((r) => all.get(r.exits[5])?.exits[4] === r.id).length]).toEqual([12, 12]);
      expect(maze.stats.mazePits).toBeGreaterThan(0);
    });
    it('rooms <-> maze doorways walk both ways through the view (cross-world level change)', () => {
      const room = maze.worlds.flatMap((x) => x.rooms).find((r) => r.id === 455)!;
      const wi = maze.worlds.findIndex((x) => x.rooms.some((r) => r.id === 455));
      const v = new WaxworksView(maze, wi, null, { roomId: 455, facing: 0 }, { id: 'elvira2', label: 'E2' });
      expect(room.exits[0]).toBe(cellId(760, 391));
      expect(v.forward()).toBeNull();
      const lc = v.takeLevelChange()!;
      expect(maze.worlds[lc.level].rooms.some((r) => r.id === cellId(760, 391))).toBe(true);
      expect(takeArrival()).toBe(cellId(760, 391));
      // from the doorway cell the facing that holds the door leads back to room 455
      const wm = maze.worlds[lc.level];
      const cell = wm.rooms.find((r) => r.id === cellId(760, 391))!;
      const mv = new WaxworksView(maze, lc.level, null, { roomId: cell.id, facing: 2 }, { id: 'elvira2', label: 'E2' });
      mv.forward();
      expect(maze.worlds[mv.takeLevelChange()!.level].rooms.some((r) => r.id === 455)).toBe(true);
      // null control: facing a wall (east) stays blocked, no level change
      const wrong = new WaxworksView(maze, lc.level, null, { roomId: cell.id, facing: 1 }, { id: 'elvira2', label: 'E2' });
      expect(wrong.forward()).toBeNull();
      expect(wrong.takeLevelChange()).toBeNull();
    });
  });
});
