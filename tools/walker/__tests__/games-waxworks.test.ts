/**
 * Waxworks walker: movement/collision/turning on synthetic data, the
 * view's blit placement, and real-data checks (skipped
 * when `data/waxworks` is absent) with null controls.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACK_DIR, layoutRooms, tryMove, doorState, type MazeFile, type MazeRoom } from '../../waxworks/amiga/maze-map.ts';
import { WAXWORKS_MAZE } from '../../waxworks/amiga/export-maze.ts';
import { buildMaze, openGame } from '../../shared/horrorsoft-maze.ts';
import { WaxworksView, SCENE_X, SCENE_Y, turnLeft, turnRight } from '../games-waxworks.ts';

function room(id: number, x: number, y: number, exits: Record<number, [number, number]>, pics = [0, 0, 0, 0]): MazeRoom {
  const e = [0, 0, 0, 0, 0, 0];
  let st = 0;
  for (const [d, [dest, state]] of Object.entries(exits)) {
    e[Number(d)] = dest;
    st |= state << (Number(d) * 2);
  }
  return { id, x, y, z: 0, exits: e, doorStates: st, pics, uncertain: false };
}
/** 1 - 2 - 3 east-west corridor; door 2->3 is locked, a closed door on the north of 1 leads to 9 (not in world). */
function synthMaze(): MazeFile {
  const rooms = [
    room(1, 0, 0, { 1: [2, 1], 0: [9, 2] }, [101, 102, 103, 104]),
    room(2, 1, 0, { 3: [1, 1], 1: [3, 3] }, [105, 106, 107, 108]),
    room(3, 2, 0, { 3: [2, 3] }, [109, 0, 0, 0]),
  ];
  const pictures: MazeFile['pictures'] = {};
  [101, 102, 103, 104, 105, 106, 107, 108, 109].forEach((id, i) => (pictures[String(id)] = { zone: 10, index: i, script: id }));
  return { version: 1, picWidth: 224, picHeight: 127, sheetCols: 8, worlds: [{ id: 0, label: 'synthetic', zones: { '10': 9 }, rooms }], pictures, stats: {} };
}

describe('movement rule (only door state 1 passes)', () => {
  const byId = new Map(synthMaze().worlds[0].rooms.map((r) => [r.id, r]));
  it('open exit moves; closed/locked/none do not', () => {
    expect(tryMove(byId, 1, 1)).toEqual({ ok: true, to: 2 });
    expect(tryMove(byId, 2, 1)).toEqual({ ok: false, reason: 'locked' });
    expect(tryMove(byId, 1, 0)).toEqual({ ok: false, reason: 'closed' });
    expect(tryMove(byId, 1, 2)).toEqual({ ok: false, reason: 'no-exit' });
  });
  it('door state is the 2-bit field of the direction', () => {
    const r = byId.get(2)!;
    expect([doorState(r, 1), doorState(r, 3), doorState(r, 0)]).toEqual([3, 1, 0]);
  });
  it('turning is mod 4 and left/right invert each other', () => {
    expect([0, 1, 2, 3].map(turnRight)).toEqual([1, 2, 3, 0]);
    expect([0, 1, 2, 3].map(turnLeft)).toEqual([3, 0, 1, 2]);
    for (let f = 0; f < 4; f++) expect(turnLeft(turnRight(f))).toBe(f);
  });
});

describe('layout', () => {
  it('places rooms by exit direction (N=-y, E=+x)', () => {
    const rs = synthMaze().worlds[0].rooms;
    const { pos } = layoutRooms([1, 2, 3], (id) => rs.find((r) => r.id === id)!.exits.map((e) => (rs.some((r) => r.id === e) ? e : 0)));
    expect(pos.get(2)).toEqual([1, 0, 0]);
    expect(pos.get(3)).toEqual([2, 0, 0]);
  });
  it('nudges colliding rooms instead of overwriting', () => {
    // 1 -E-> 2, 1 -S-> 3, 3 -E-> 4, 4 -N-> 5 would put 5 on 2's cell
    const ex: Record<number, number[]> = { 1: [0, 2, 3, 0, 0, 0], 2: [0, 0, 0, 1, 0, 0], 3: [1, 4, 0, 0, 0, 0], 4: [5, 0, 0, 3, 0, 0], 5: [0, 0, 4, 0, 0, 0] };
    const { pos, conflicts } = layoutRooms([1, 2, 3, 4, 5], (id) => ex[id]);
    expect(conflicts).toBe(1);
    expect(new Set([...pos.values()].map((p) => p.join(','))).size).toBe(5);
  });
});

describe('WaxworksView', () => {
  const mk = () => new WaxworksView(synthMaze(), 0, null, { roomId: 1, facing: 1 });
  it('forward walks through an open door, locked/closed doors report and stay put', () => {
    const v = mk();
    expect(v.forward()).toMatchObject({ x: 1, y: 0 });
    expect(v.forward()).toBeNull();
    expect(v.takeMessage()).toMatch(/locked/);
    v.setPose({ level: 0, x: 0, y: 0, facing: 0 });
    expect(v.forward()).toBeNull();
    expect(v.takeMessage()).toMatch(/closed/);
  });
  it('noclip ignores door state but not the missing room', () => {
    const v = mk();
    v.setNoclip(true);
    v.forward();
    expect(v.forward()).toMatchObject({ x: 2 });
  });
  it('keys: D turns right, W walks', () => {
    const v = mk();
    expect(v.update(300, { isDown: (c: string) => c === 'KeyD' })).toMatchObject({ facing: 2 });
    const v2 = mk();
    expect(v2.update(300, { isDown: (c: string) => c === 'KeyW' })).toMatchObject({ x: 1 });
  });
  it('draws the room/facing picture crop at (48,3) in the 320x200 frame', () => {
    const v = mk();
    (v as unknown as { sheets: Map<number, unknown> }).sheets.set(10, 'SHEET'); // inject a loaded sheet
    const calls: unknown[][] = [];
    const ctx = {
      canvas: { width: 0, height: 0 },
      fillRect() {}, fillText() {},
      drawImage: (...a: unknown[]) => calls.push(a),
      set fillStyle(_v: string) {}, set font(_v: string) {}, set imageSmoothingEnabled(_v: boolean) {},
    } as unknown as CanvasRenderingContext2D;
    // not an HTMLImageElement -> view treats 'SHEET' string as a loaded image only via the cache; patch accessor
    (v as unknown as { sheet: (z: number) => unknown }).sheet = () => 'SHEET';
    v.renderCanvas(ctx);
    // room 1 facing 1 -> picture 102 -> sheet cell index 1
    expect(calls[0]).toEqual(['SHEET', 224, 0, 224, 127, SCENE_X, SCENE_Y, 224, 127]);
    expect([SCENE_X, SCENE_Y]).toEqual([48, 3]);
  });
});

const DATA = resolve('data/waxworks/amiga/data');
const HAVE = existsSync(resolve(DATA, 'gameamiga'));

describe('real data: the maze export', { skip: !HAVE }, () => {
  it('every exit has its way back (2,890 of 2,890); shuffled ones do not', () => {
    const { world } = openGame('waxworks', DATA);
    const rooms = new Map(world.rooms().map((id) => [id, world.exits(id).map((e) => e.to)]));
    const dests = [...rooms.values()].flat().filter(Boolean);
    let total = 0, back = 0, wrong = 0;
    for (const [id, exits] of rooms) exits.forEach((to, dir) => {
      if (!to) return;
      const other = dests[(total++ * 7919 + 13) % dests.length];
      if (rooms.get(to)?.[BACK_DIR[dir]] === id) back++;
      if (rooms.get(other)?.[BACK_DIR[dir]] === id) wrong++;
    });
    expect([total, back, rooms.size]).toEqual([2890, 2890, 1396]);
    expect(wrong).toBeLessThan(total * 0.02);
  });

  it('maze export: 5 worlds, maze-zone rooms render all 4 facings, and the picture for a facing shows a wall when that exit is blocked', () => {
    const { maze, sheets } = buildMaze('waxworks', DATA, WAXWORKS_MAZE);
    expect(maze.worlds.map((x) => x.rooms.length)).toEqual([579, 386, 217, 180, 21]);
    // Nearly every room has a picture each way.
    expect(maze.stats.roomPicturesRendered).toBe(5463);
    expect(maze.worlds.map((x) => x.rooms.filter((r) => r.pics.every(Boolean)).length / x.rooms.length > 0.8)).toEqual([true, true, true, true, true]);
    const MAZE = new Set([10, 20, 21, 22, 24, 32, 34, 35, 85, 89, 91, 92, 93, 95, 96]);
    const mz = maze.worlds.flatMap((x) => x.rooms).filter((r) => r.pics.some((p) => p && MAZE.has(maze.pictures[String(p)].zone)));
    expect(mz.length).toBeGreaterThanOrEqual(355);
    expect(mz.filter((r) => r.pics.every(Boolean)).length).toBeGreaterThanOrEqual(mz.length - 8);

    // Orientation oracle: the open-ahead pictures are darker/flatter in the centre than blocked-wall ones.
    // Feature = luminance std-dev of the central block; AUC of "exit open" vs feature, for the game's mapping
    // (facing f <-> exit f) against the mapping rotated by 1..3 (null controls).
    const lum = new Map<string, number>();
    const feat = (pid: number): number => {
      const k = String(pid);
      if (lum.has(k)) return lum.get(k)!;
      const ref = maze.pictures[k];
      const s = sheets.get(ref.zone)!;
      const ox = (ref.index % maze.sheetCols) * 224, oy = Math.floor(ref.index / maze.sheetCols) * 127;
      const vals: number[] = [];
      for (let y = 30; y < 100; y++) for (let x = 80; x < 144; x++) { const o = ((oy + y) * s.width + ox + x) * 4; vals.push(0.3 * s.rgba[o] + 0.59 * s.rgba[o + 1] + 0.11 * s.rgba[o + 2]); }
      const mean = vals.reduce((a, c) => a + c, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, c) => a + (c - mean) ** 2, 0) / vals.length);
      lum.set(k, sd);
      return sd;
    };
    const auc = (rot: number): number => {
      const pos: number[] = [], neg: number[] = [];
      for (const r of mz) {
        if (!r.pics.every(Boolean)) continue;
        for (let f = 0; f < 4; f++) {
          const e = (f + rot) % 4;
          (r.exits[e] && doorState(r, e) === 1 ? pos : neg).push(feat(r.pics[f]));
        }
      }
      let gt = 0;
      for (const p of pos) for (const n of neg) gt += p > n ? 1 : p === n ? 0.5 : 0;
      return gt / (pos.length * neg.length);
    };
    const a0 = auc(0);
    expect(Math.abs(a0 - 0.5)).toBeGreaterThan(0.3); // strong separation under the game's mapping
    for (const rot of [1, 2, 3]) expect(Math.abs(auc(rot) - 0.5)).toBeLessThan(0.25); // collapses when rotated
  }, 90_000);
});
