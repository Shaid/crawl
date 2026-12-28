/**
 * Elvira 1 walker: the exported map on the user's files (skipped without them). The readers have
 * their own tests in `tools/shared/__tests__/horrorsoft-*.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ELVIRA_MAZE } from '../../elvira/amiga/export-maze.ts';
import { buildMaze, openGame } from '../../shared/horrorsoft-maze.ts';
import { BACK_DIR, doorState } from '../../waxworks/amiga/maze-map.ts';
import { WaxworksView } from '../games-waxworks.ts';
import { ELVIRA1_START_ROOM_ID } from '../games-elvira.ts';

const DATA = resolve('data/elvira/amiga/data');

describe('real data: Elvira 1', { skip: !existsSync(resolve(DATA, 'gameamiga')) }, () => {
  it('exits lead back (738 of 774); a shuffled pairing does not', () => {
    const { world } = openGame('elvira', DATA);
    const rooms = world.rooms();
    expect(rooms.length).toBe(374);
    let total = 0, back = 0, wrong = 0;
    for (const id of rooms) world.exits(id).forEach(({ to }, dir) => {
      if (!rooms.includes(to)) return;
      total++;
      if (world.exits(to)[BACK_DIR[dir]].to === id) back++;
      if (world.exits(rooms[(rooms.indexOf(to) + 7) % rooms.length])[BACK_DIR[dir]].to === id) wrong++;
    });
    expect([total, back]).toEqual([774, 738]);
    expect(wrong).toBeLessThan(total / 20);
  });

  it('one world, every picture asked for is drawn, and the walker starts and steps in it', () => {
    const { maze } = buildMaze('elvira', DATA, ELVIRA_MAZE);
    expect(maze.worlds.map((w) => w.rooms.length)).toEqual([374]);
    expect([maze.stats.roomPictures, maze.stats.roomPicturesRendered, maze.stats.roomsUncertain]).toEqual([1196, 1196, 0]);
    const start = maze.worlds[0].start;
    expect(start).toEqual({ id: ELVIRA1_START_ROOM_ID, facing: 0 });
    const room = maze.worlds[0].rooms.find((r) => r.id === start?.id);
    if (!room) throw new Error('no start room');
    const open = [0, 1, 2, 3].filter((d) => doorState(room, d) === 1);
    expect(open.length).toBeGreaterThan(0);
    const view = new WaxworksView(maze, 0, null, { roomId: room.id, facing: open[0] }, { id: 'elvira', label: 'Elvira' });
    expect(view.forward()).not.toBeNull();
    expect(view.room.id).toBe(room.exits[open[0]]);
  }, 60_000);
});
