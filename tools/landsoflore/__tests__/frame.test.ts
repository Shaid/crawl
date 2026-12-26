/** The play frame's click areas, the champion's choice and the name in a line. Data tests need `npm run lol:extract`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { padAt, padButtons, rowButtons } from '../frame.ts';
import { HAND, ROW } from '../inventory.ts';
import { ITEMS, makeItem, partySize, record } from '../party.ts';
import { makeLolEngine, championRow, type LolState, type LolView } from '../remake/engine.ts';
import { loadAssets } from '../remake/level-data.ts';
import { champions, named } from '../remake/talk.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');
const bytes = (s: string) => new TextEncoder().encode(s);

describe('a member\'s name in a line (made-up text)', () => {
  it('%n takes the next argument as a place in the party; %d and %s keep theirs', () => {
    const m = named(bytes('a %n b %d %n'), [1, 7, 0], [bytes('Uno'), bytes('Due')]);
    expect(new TextDecoder().decode(m.line)).toBe('a %s b %d %s');
    expect(m.args).toEqual([bytes('Due'), 7, bytes('Uno')]);
  });
});

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore play frame', () => {
  const setup = async () => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    return { engine: makeLolEngine(a.levels, a), world: { exe: readFileSync(EXE), ...a } };
  };

  it('a click on the program\'s movement areas is that move', async () => {
    const { engine, world } = await setup();
    const pad = padButtons(world.exe);
    expect(new Set(pad.map(b => b.move))).toEqual(new Set(['forward', 'back', 'left', 'right', 'turnLeft', 'turnRight']));
    for (const b of pad) {
      const at = { x: b.x + 1, y: b.y + 1 };
      expect(padAt(pad, at.x, at.y)?.move).toBeDefined();
      const clicked = engine.newGame(world, 3) as LolState, told = engine.newGame(world, 3) as LolState;
      clicked.champion = told.champion = 0;
      const move = padAt(pad, at.x, at.y)!.move;
      engine.step(clicked, [{ kind: 'click', at }]);
      engine.step(told, [move === 'turnLeft' || move === 'turnRight' ? { kind: 'turn', dir: move === 'turnLeft' ? 'left' : 'right' } : { kind: 'move', dir: move }]);
      expect(engine.view(clicked)).toEqual(engine.view(told));
    }
    // null control: the middle of the view is no movement area
    expect(padAt(pad, 200, 60)).toBeFalsy();
  });

  it('the champion is chosen by a click on a name, or taken as the first', async () => {
    const { engine, world } = await setup();
    const names = champions(world.exe);
    expect(names.length).toBe(4);
    expect(new Set(names.map(n => n.join())).size).toBe(4);
    const s = engine.newGame(world, 3) as LolState;
    expect((engine.view(s) as LolView).choose?.length).toBe(4);
    expect(championRow(130, 133 + 9 * 2)).toBe(2);
    engine.step(s, [{ kind: 'click', at: { x: 130, y: 133 + 9 * 2 } }]);
    expect(s.champion).toBe(2);
    expect((engine.view(s) as LolView).choose).toBeNull();
    expect((engine.restore(world, engine.save(s)) as LolState).champion).toBe(2);
    const t = engine.newGame(world, 3) as LolState;
    engine.step(t, [{ kind: 'turn', dir: 'left' }]);
    expect(t.champion).toBe(0);
  });

  it('the champion joins the party: a record, items for what they carry, and a panel', async () => {
    const { engine, world } = await setup();
    expect(world.kinds!.length).toBeGreaterThan(200);
    for (let n = 0; n < 4; n++) {
      const s = engine.newGame(world, 3) as LolState;
      expect((engine.view(s) as LolView).panels).toEqual([]);
      engine.step(s, [{ kind: 'champion', n }]);
      expect(partySize(s.g)).toBe(1);
      const r = record(s.g, 0);
      for (let i = 0; i < 11; i++) {
        const item = r[0x50 + 2 * i]! | (r[0x51 + 2 * i]! << 8);
        if (item) expect(world.kinds![s.g.fs[ITEMS + 16 * item + 0x0c]! | (s.g.fs[ITEMS + 16 * item + 0x0d]! << 8)]).toBeDefined();
      }
      const panel = (engine.view(s) as LolView).panels[0]!;
      expect(panel.x).toBe(167);
      expect(panel.ops.filter(o => o.op === 'face' || o.op === 'shape').length).toBeGreaterThan(2);
      expect((engine.view(engine.restore(world, engine.save(s))) as LolView).panels).toEqual([panel]);
    }
  });

  it('the inventory row by its own areas: a thing goes from the hand to a place and back, and is saved', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 3) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    const areas = rowButtons(world.exe);
    expect(areas.map(a => a.place)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, null, null]);
    const item = makeItem(s.g, 5);
    s.g.w16(HAND, item);
    const click = (i: number) => engine.step(s, [{ kind: 'click', at: { x: areas[i]!.x + 3, y: areas[i]!.y + 3 } }]);
    click(4);                                          // (the first three hold the new game's things)
    expect([s.g.u16(HAND), s.g.u16(ROW + 8)]).toEqual([0, item]);
    expect((engine.view(s) as LolView).row[4]!.icon).toBeGreaterThan(0);
    // the right arrow moves the row one on, so the thing stands one place further left
    click(10);
    expect((engine.view(s) as LolView).row[3]!.icon).toBeGreaterThan(0);
    const t = engine.restore(world, engine.save(s)) as LolState;
    expect((engine.view(t) as LolView).row).toEqual((engine.view(s) as LolView).row);
    click(3);
    expect(s.g.u16(HAND)).toBe(item);
    expect((engine.view(s) as LolView).hand).toBeGreaterThan(0);
    expect((engine.view(engine.restore(world, engine.save(s))) as LolView).hand).toBe((engine.view(s) as LolView).hand);
  });

  it('a thing the level placed: taken up from the view, stored, put down, taken again, saved', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 3, { level: 2 }) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    const click = (x: number, y: number) => engine.step(s, [{ kind: 'click', at: { x, y } }]);
    const things = () => (engine.view(s) as LolView).ops.flatMap(o => (o.op === 'shape' && o.d.flags & 0x20 && o.d.sw ? [o.d] : []));
    const lying = () => Array.from({ length: 0x400 }, (_, b) => b).filter(b => s.g.u16(0x8203 + 10 * b + 4));
    /** the party is set down a step before a square that holds something (the test's own move), and clicks what it sees */
    const take = () => {
      for (const b of lying()) {
        for (let d = 0; d < 4; d++) {
          const from = (b - [-32, 1, 32, -1][d]! + 0x400) & 0x3ff;
          s.g.w16(0x7fd0, from); s.g.w16(0x7fd2, ((from & 31) << 8) | 0x80); s.g.w16(0x7fd4, ((from >> 5) << 8) | 0x80); s.g.w16(0x7fdf, d);
          for (const t of things()) {
            click(t.x, t.y);
            if (s.g.u16(HAND)) return s.g.u16(HAND);
          }
        }
      }
      return 0;
    };
    const item = take();
    expect(item).toBeGreaterThan(0);
    const onSquare = (b: number) => {
      const out: number[] = [];
      for (let id = s.g.u16(0x8203 + 10 * b + 4), n = 0; id && n < 100; n++) {
        const at = id & 0x8000 ? 0x15fa + 0x2e * (id & 0x7fff) : ITEMS + 16 * id;
        out.push(id);
        id = s.g.fs[at]! | (s.g.fs[at + 1]! << 8);
      }
      return out;
    };
    expect(lying().flatMap(onSquare)).not.toContain(item);
    const areas = rowButtons(world.exe);
    const row = () => click(areas[4]!.x + 3, areas[4]!.y + 3);     // a free place
    row();
    expect([s.g.u16(HAND), s.g.u16(ROW + 8)]).toEqual([0, item]);
    row();
    expect(s.g.u16(HAND)).toBe(item);
    // the lower left quarter of the view: the party's own square
    // (the pad's own area for stepping back covers the view from row 110 down and is tried first)
    click(112 + 44, 105);
    expect(s.g.u16(HAND)).toBe(0);
    const here = s.g.u16(0x7fd0);
    expect(onSquare(here)).toContain(item);
    const saved = engine.save(s), t = engine.restore(world, saved) as LolState;
    expect((engine.view(t) as LolView).ops).toEqual((engine.view(s) as LolView).ops);
    // left and taken up again on another level and back: the thing is still there
    engine.step(t, [{ kind: 'level', step: 1 }]);
    engine.step(t, [{ kind: 'level', step: -1 }]);
    let found = false;
    for (let id = t.g.u16(0x8203 + 10 * here + 4), n = 0; id && n < 100; n++) {
      if (id === item) found = true;
      id = t.g.fs[(id & 0x8000 ? 0x15fa + 0x2e * (id & 0x7fff) : ITEMS + 16 * id)]! | (t.g.fs[(id & 0x8000 ? 0x15fa + 0x2e * (id & 0x7fff) : ITEMS + 16 * id) + 1]! << 8);
    }
    expect(found).toBe(true);
  });
});
