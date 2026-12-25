import { describe, expect, it } from 'vitest';
import { hasDisc, openDisc } from '../disc.ts';
import type { QuestMap, Thing } from '../dungeon.ts';
import { COMMANDS, Play } from '../play.ts';
import { compare as compareViews } from '../verify-creatures.ts';
import { compare, sequences } from '../verify-play.ts';
import { compareItems } from '../verify-items.ts';

const thing = (type: number, words: number[], cell = 0): Thing => ({ type, index: 0, cell, next: 0xfffe, words });
/** A sensor record: type, data, effect (0 set, 3 hold), target square. */
const sensorThing = (type: number, effect: number, x: number, y: number, cell = 0): Thing =>
  thing(3, [type, effect << 3, (x << 6) | (y << 11)], cell);

/** Made-up map, one column per square of a row: wall, floor, floor, closed door, floor. */
function row(extra: { x: number; things: Thing[] }[], columns = [0x00, 0x30, 0x20, 0x94, 0x20]): QuestMap[] {
  const map = {
    width: columns.length, height: 1, offsetX: 0, offsetY: 0, level: 0,
    columns: columns.map((v) => [v]),
    squares: extra.map((e) => ({ x: e.x, y: 0, things: e.things })),
  };
  return [map as unknown as QuestMap];
}

const passes = (p: Play, n = 8) => {
  for (let i = 0; i < n; i++) p.tick();
};

describe("Theron's Quest party actions on made-up maps", () => {
  it('is stopped by a closed door, opened by a wall switch behind', () => {
    const p = new Play(row([{ x: 0, things: [sensorThing(1, 0, 3, 0, 1)] }]), { map: 0, x: 1, y: 0, direction: 3 });
    p.clickWall();
    passes(p);
    expect(p.maps[0]!.columns[3]![0]! & 7).toBe(0);
  });

  it('turns a moving door back on a second press', () => {
    const door = thing(0, [1 << 6]);
    const p = new Play(row([{ x: 3, things: [door] }]), { map: 0, x: 2, y: 0, direction: 1 });
    p.pressDoorButton();
    passes(p, 3);
    const half = p.maps[0]!.columns[3]![0]! & 7;
    expect(half).toBeLessThan(4);
    p.pressDoorButton();
    passes(p, 8);
    expect(p.maps[0]!.columns[3]![0]! & 7).toBe(4);
  });

  it('holds a door open only while the party stands on the plate', () => {
    const p = new Play(row([{ x: 2, things: [sensorThing(3, 3, 3, 0)] }]), { map: 0, x: 1, y: 0, direction: 1 });
    p.command(COMMANDS.forward);
    passes(p);
    expect(p.maps[0]!.columns[3]![0]! & 7).toBe(0);
    p.command(COMMANDS.back);
    passes(p);
    expect(p.maps[0]!.columns[3]![0]! & 7).toBe(4);
  });

  it('is moved by a teleporter only when its scope takes the party', () => {
    for (const [scope, x] of [[3, 4], [1, 2]] as const) {
      const t = thing(1, [(scope << 13) | 4, 0]);
      const p = new Play(row([{ x: 2, things: [t] }], [0x00, 0x20, 0xb8, 0x00, 0x20]), { map: 0, x: 1, y: 0, direction: 1 });
      p.command(COMMANDS.forward);
      expect(p.pose.x).toBe(x);
    }
  });
});

describe.skipIf(!hasDisc())("Theron's Quest party actions against the program", () => {
  it('agrees on every wall switch of the first dungeon', () => {
    const r = compare(openDisc(), 0, 'switch');
    expect([r.equal, r.total]).toEqual([34, 34]);
  }, 60_000);

  it('agrees on floor squares of the first dungeon, and not when sensors are off', () => {
    const disc = openDisc();
    const r = compare(disc, 0, 'plate', 0, 30);
    expect(r.equal).toBe(r.total);
    expect(compare(disc, 0, 'plate', 0, 30, 'nosensors').equal).toBeLessThan(r.equal);
  }, 60_000);
});

describe.skipIf(!hasDisc())("Theron's Quest runs of actions against the program", () => {
  it('stays equal over mixed actions in the third dungeon', () => {
    const r = sequences(openDisc(), 2, 8, 40);
    expect(r.equalActions).toBe(r.actions);
    expect(r.actions).toBeGreaterThan(200);
  }, 120_000);
});

describe.skipIf(!hasDisc())("Theron's Quest creatures in the view", () => {
  it('equals the program on views with creatures, and not with their facing turned', () => {
    const disc = openDisc();
    const r = compareViews(disc, 0, 6);
    expect(r.withCreatures).toBeGreaterThan(10);
    expect(r.equal).toBe(r.total);
    const turned = compareViews(disc, 0, 6, 'facing');
    expect(turned.equalWithCreatures).toBeLessThan(turned.withCreatures);
  }, 120_000);
});

describe.skipIf(!hasDisc())("Theron's Quest objects against the program", () => {
  it('agrees on keyholes, stores and alcoves, and not without object types', () => {
    const r = compareItems(openDisc(), 0, 'lock');
    expect([r.equalSteps, r.steps]).toEqual([56, 56]);
    const blind = compareItems(openDisc(), 0, 'lock', 0, Infinity, 'untyped');
    expect(blind.equalCases).toBeLessThan(blind.cases);
  });
});
