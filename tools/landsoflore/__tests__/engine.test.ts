/** The first engine on the user's own files: walking, doors and save / load. Needs `npm run lol:extract`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLolEngine, type LolState } from '../remake/engine.ts';
import { parseLevels } from '../remake/level-data.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore engine', () => {
  const setup = () => {
    const levels = parseLevels(JSON.parse(readFileSync(LEVELS, 'utf8')));
    const engine = makeLolEngine(levels);
    return { engine, world: { exe: readFileSync(EXE), levels } };
  };
  const wander = (engine: ReturnType<typeof setup>['engine'], s: LolState, n: number, from = 0) => {
    const squares = new Set<number>();
    for (let i = from; i < from + n; i++) {
      const r = (i * 2654435761) >>> 24;
      engine.step(s, [r < 130 ? { kind: 'move', dir: 'forward' } : r < 185 ? { kind: 'turn', dir: 'left' }
        : r < 215 ? { kind: 'turn', dir: 'right' } : { kind: 'click' }]);
      squares.add(engine.view(s).block);
    }
    return squares.size;
  };

  it('walks on level 1 and a save goes on as the game does', () => {
    const { engine, world } = setup();
    const s = engine.newGame(world, 5) as LolState;
    expect(wander(engine, s, 400)).toBeGreaterThan(5);
    const t = engine.restore(world, engine.save(s));
    expect(engine.view(t)).toEqual(engine.view(s));
    wander(engine, s, 200, 400); wander(engine, t, 200, 400);
    expect(engine.view(t)).toEqual(engine.view(s));
  });

  it('every extracted level loads', () => {
    const { engine, world } = setup();
    const bad = world.levels.filter(l => { try { engine.newGame(world, 1, { level: l.level }); return false; } catch { return true; } });
    expect(bad.map(l => l.level)).toEqual([]);
  });
});
