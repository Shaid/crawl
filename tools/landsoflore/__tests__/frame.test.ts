/** The play frame's click areas, the champion's choice and the name in a line. Data tests need `npm run lol:extract`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { padAt, padButtons } from '../frame.ts';
import { ITEMS, partySize, record } from '../party.ts';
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
});
