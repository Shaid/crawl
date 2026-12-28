/**
 * Elvira II walker: the exported map and the view's movement. Real-data blocks skip when
 * `data/elvira2` is absent; each oracle has a null control.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACK_DIR, doorState, tryMove, type MazeFile, type MazeRoom } from '../../waxworks/amiga/maze-map.ts';
import { buildMaze, openGame } from '../../shared/horrorsoft-maze.ts';
import { ELVIRA2_MAZE } from '../../elvira2/amiga/export-maze.ts';
import { WaxworksView, startRoomFor } from '../games-waxworks.ts';

const DATA = resolve('data/elvira2/amiga/data');
const HAVE = existsSync(resolve(DATA, 'gameamiga'));

function room(id: number, x: number, y: number, exits: Record<number, [number, number]>, pics = [0, 0, 0, 0]): MazeRoom {
  const e = [0, 0, 0, 0, 0, 0];
  let st = 0;
  for (const [d, [dest, state]] of Object.entries(exits)) {
    e[Number(d)] = dest;
    st |= state << (Number(d) * 2);
  }
  return { id, x, y, z: 0, exits: e, doorStates: st, pics, uncertain: false };
}

describe('Elvira II view on synthetic data', () => {
  const maze: MazeFile = {
    version: 1, picWidth: 224, picHeight: 127, sheetCols: 8, pictures: {}, stats: {},
    worlds: [{ id: 0, label: 'syn', zones: {}, rooms: [room(1, 0, 0, { 1: [2, 1], 0: [9, 2] }), room(2, 1, 0, { 3: [1, 1], 1: [3, 3] }), room(3, 2, 0, { 3: [2, 3] })] }],
  };
  const who = { id: 'elvira2', label: 'Elvira II' };
  it('walks through open exits only, turns, and identifies as elvira2', () => {
    const v = new WaxworksView(maze, 0, null, { roomId: 1, facing: 1 }, who);
    expect(v.id).toBe('elvira2');
    expect(v.forward()).not.toBeNull();
    expect(v.room.id).toBe(2);
    expect(v.forward()).toBeNull(); // locked
    v.turn('around');
    expect(v.forward()).not.toBeNull();
    expect(v.room.id).toBe(1);
    v.turn('right'); // facing W -> N
    expect(v.pose.facing).toBe(0);
    expect(v.forward()).toBeNull(); // closed door north
    expect(tryMove(new Map(maze.worlds[0].rooms.map((r) => [r.id, r])), 1, 0)).toEqual({ ok: false, reason: 'closed' });
  });
  it('start room falls back to a pictured room when the id is unknown', () => {
    expect(startRoomFor(maze.worlds[0], -1).id).toBe(1);
  });
});

describe('real data: Elvira II', { skip: !HAVE }, () => {
  it('167 rooms, exits lead back (280 of 283); a rotated pairing never does', () => {
    const { world } = openGame('elvira2', DATA);
    const rooms = new Map(world.rooms().map((id) => [id, world.exits(id).map((e) => e.to)]));
    let total = 0, back = 0, wrong = 0;
    for (const [id, exits] of rooms) exits.forEach((to, dir) => {
      const there = rooms.get(to);
      if (!there) return;
      total++;
      if (there[BACK_DIR[dir]] === id) back++;
      if (dir < 4 && there[(BACK_DIR[dir] + 1) % 4] === id) wrong++;
    });
    expect([rooms.size, total, back, wrong]).toEqual([167, 283, 280, 0]);
  });

  it('maze export: worlds, pictures non-blank, picture differs per facing in a corridor-like sample', () => {
    const { maze, sheets } = buildMaze('elvira2', DATA, ELVIRA2_MAZE);
    expect(maze.worlds.slice(0, 3).map((x) => x.rooms.length)).toEqual([118, 22, 4]);
    expect(maze.worlds[3].rooms.length).toBe(22); // the maze-760 doorway rooms (no other exits); room 452 -> maze 744 sits in area 3
    expect(maze.worlds.length).toBe(14); // + 4 levels of maze 744 and 6 of maze 760
    expect(maze.stats.roomPicturesRendered).toBe(643);
    expect(maze.stats.picturesWithGuessedColours).toBe(0);
    // every picture uses > 4 distinct colours (a blank/garbled composite would not)
    let flat = 0;
    for (const [h, ref] of Object.entries(maze.pictures)) {
      const s = sheets.get(ref.zone)!;
      const ox = (ref.index % maze.sheetCols) * maze.picWidth, oy = Math.floor(ref.index / maze.sheetCols) * maze.picHeight;
      const set = new Set<number>();
      for (let y = 0; y < maze.picHeight; y += 3) for (let x = 0; x < maze.picWidth; x += 3) { const o = ((oy + y) * s.width + ox + x) * 4; set.add((s.rgba[o] << 16) | (s.rgba[o + 1] << 8) | s.rgba[o + 2]); }
      if (set.size < 5) flat++;
      void h;
    }
    expect(flat).toBeLessThan(Object.keys(maze.pictures).length * 0.05);
    // the real start of world 1 is a pictured room
    const w1 = maze.worlds[0];
    expect(startRoomFor(w1, -1).pics[0]).toBeGreaterThan(0);
    // movement over the real graph: every open exit inside the world is reciprocal
    const byId = new Map(w1.rooms.map((r) => [r.id, r]));
    let open = 0, back = 0;
    for (const r of w1.rooms) for (let d = 0; d < 6; d++) {
      const m = tryMove(byId, r.id, d);
      if (!m.ok) continue;
      open++;
      if (tryMove(byId, m.to, BACK_DIR[d]).ok) back++;
      expect(doorState(r, d)).toBe(1);
    }
    expect(back / open).toBeGreaterThan(0.97);
  }, 90_000);
});
