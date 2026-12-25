import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeTheronEngine, type State, type View } from '../engine.ts';
import { layout, PICK, VIEW_AT } from '../layout.ts';
import { dropZones, DUNGEONS, parseDungeon, type DungeonJson, type World } from '../world.ts';

const path = (q: number) => `public/assets/theronsquest/pcecd/remake/quest${q + 1}.json`;
const present = Array.from({ length: DUNGEONS }, (_, q) => existsSync(path(q))).every(Boolean);

const load = (): World => ({
  dungeons: Array.from({ length: DUNGEONS }, (_, q) => parseDungeon(JSON.parse(readFileSync(path(q), 'utf8')) as DungeonJson)),
});

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const shown = (v: View) => {
  if (v.mode !== 'dungeon') throw new Error('not in a dungeon');
  return v;
};
const centre = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x + (r.width >> 1), y: r.y + (r.height >> 1) });

interface At {
  map: number;
  x: number;
  y: number;
  direction: number;
}

describe.skipIf(!present)("Theron's Quest remake", () => {
  const w = present ? load() : null!;
  const engine = makeTheronEngine(w);
  const chosen = (q: number): State => {
    const s = engine.newGame(w, 1);
    engine.step(s, [{ kind: 'press', ...centre(PICK[q]!) }]);
    return s;
  };

  it('starts each of the seven dungeons from the first screen', () => {
    for (let q = 0; q < DUNGEONS; q++) {
      const s = chosen(q);
      expect(shown(engine.view(s)).dungeon).toBe(q);
      expect(shown(engine.view(s)).pixels.some((c) => c !== 0)).toBe(true);
    }
  });

  it('turns by the on-screen arrows', () => {
    const s = chosen(0);
    const was = shown(engine.view(s)).direction;
    engine.step(s, [{ kind: 'press', ...centre(layout().find((b) => b.command === 'right')!.rect) }]);
    expect(shown(engine.view(s)).direction).toBe((was + 1) & 3);
  });

  /** Every pose on a corridor square facing a wall or a door. */
  function* facing(s: State): Generator<{ element: number; at: At }> {
    for (const [map, m] of s.play!.maps.entries()) {
      for (let x = 0; x < m.width; x++) {
        for (let y = 0; y < m.height; y++) {
          const element = m.columns[x]![y]! >> 5;
          if (element !== 0 && element !== 4) continue;
          for (let direction = 0; direction < 4; direction++) {
            const at = { map, x: x - DX[direction]!, y: y - DY[direction]!, direction };
            const here = m.columns[at.x]?.[at.y];
            if (here !== undefined && here >> 5 === 1) yield { element, at };
          }
        }
      }
    }
  }

  /** The dungeon before a click at `point` from `at`, and some passes after it. */
  const click = (q: number, at: At, point: { x: number; y: number }) => {
    const s = chosen(q);
    s.play!.pose = { ...at };
    const before = JSON.stringify([s.play!.maps, s.play!.events]);
    engine.step(s, [{ kind: 'press', ...point }]);
    for (let i = 0; i < 8; i++) engine.step(s, []);
    return { before, after: JSON.stringify([s.play!.maps, s.play!.events]) };
  };

  it.each([0, 1])('opens a door and works a wall switch by clicks inside the box only (dungeon index %i)', (q) => {
    let door = false;
    let wall = false;
    const probe = chosen(q);
    for (const { element, at } of facing(probe)) {
      if (door && wall) break;
      if (element === 4 ? door : wall) continue;
      const zone = probe.renderer!.render(at).zone;
      if (!zone) continue;
      const [x0, x1, y0, y1] = zone;
      const hit = click(q, at, { x: VIEW_AT.x + ((x0 + x1) >> 1), y: VIEW_AT.y + ((y0 + y1) >> 1) });
      if (hit.before === hit.after) continue;
      const miss = click(q, at, { x: VIEW_AT.x + 1, y: VIEW_AT.y + 1 });
      expect(miss.after).toBe(miss.before);
      if (element === 4) door = true;
      else wall = true;
    }
    expect({ door, wall }).toEqual({ door: true, wall: true });
  }, 60_000);

  it('plays on the same after saving and loading', () => {
    const moves = ['forward', 'forward', 'right', 'forward', 'left', 'forward', 'sidestepRight', 'back'] as const;
    const s = chosen(0);
    for (const command of moves) engine.step(s, [{ kind: 'move', command }]);
    const copy = engine.restore(w, engine.save(s));
    expect(engine.save(copy)).toEqual(engine.save(s));
    for (const command of [...moves, ...moves]) {
      for (const t of [s, copy]) {
        engine.step(t, [{ kind: 'move', command }, { kind: 'reach' }]);
        engine.step(t, []);
      }
    }
    expect(engine.save(copy)).toEqual(engine.save(s));
    expect(shown(engine.view(copy)).pixels).toEqual(shown(engine.view(s)).pixels);
  });

  it('takes a thing by clicking it and puts it down by clicking the floor', () => {
    let done = 0;
    for (let q = 0; q < DUNGEONS && done < 6; q++) {
      const s = chosen(q);
      for (const [map, m] of s.play!.maps.entries()) {
        for (const square of m.squares) {
          if (m.columns[square.x]![square.y]! >> 5 !== 1 || !square.things.some((t) => t.type >= 5 && t.type <= 10)) continue;
          if (done >= 6) break;
          const at = { map, x: square.x, y: square.y, direction: done & 3 };
          const t = chosen(q);
          t.play!.pose = { ...at };
          const things = t.renderer!.render(at).things;
          const place = things.findIndex((z, i) => i < 2 && z);
          if (place < 0) continue;
          const [x0, x1, y0, y1] = things[place]!.box;
          const top = t.play!.top(place as 0 | 1)!;
          // The thing the picture records is the one the hand gets.
          expect([top.type, top.index]).toEqual([things[place]!.thing.type, things[place]!.thing.index]);
          engine.step(t, [{ kind: 'press', x: VIEW_AT.x + ((x0 + x1) >> 1), y: VIEW_AT.y + ((y0 + y1) >> 1) }]);
          expect(shown(engine.view(t)).held).toBe(top.type);
          const [a, b, c, d] = dropZones(w.dungeons[q]!.block)[1]!;
          engine.step(t, [{ kind: 'press', x: VIEW_AT.x + ((a + b) >> 1), y: VIEW_AT.y + ((c + d) >> 1) }]);
          expect(shown(engine.view(t)).held).toBeNull();
          expect(t.play!.top(1)).toMatchObject({ type: top.type, index: top.index });
          done++;
        }
      }
    }
    expect(done).toBe(6);
  });
});
