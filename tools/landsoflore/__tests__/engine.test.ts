/** The first engine on the user's own files: walking, doors and save / load. Needs `npm run lol:extract`. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLolEngine, type LolState } from '../remake/engine.ts';
import { loadAssets } from '../remake/level-data.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore engine', () => {
  const setup = async () => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    const engine = makeLolEngine(a.levels, a);
    return { engine, world: { exe: readFileSync(EXE), ...a } };
  };
  const wander = (engine: ReturnType<typeof makeLolEngine>, s: LolState, n: number, from = 0) => {
    const squares = new Set<number>();
    for (let i = from; i < from + n; i++) {
      const r = (i * 2654435761) >>> 24;
      engine.step(s, [r < 130 ? { kind: 'move', dir: 'forward' } : r < 185 ? { kind: 'turn', dir: 'left' }
        : r < 215 ? { kind: 'turn', dir: 'right' } : { kind: 'click' }]);
      squares.add(engine.view(s).block);
    }
    return squares.size;
  };

  it('walks on level 1 and a save goes on as the game does', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 5) as LolState;
    expect(wander(engine, s, 400)).toBeGreaterThan(5);
    const t = engine.restore(world, engine.save(s));
    expect(engine.view(t)).toEqual(engine.view(s));
    wander(engine, s, 200, 400); wander(engine, t, 200, 400);
    expect(engine.view(t)).toEqual(engine.view(s));
  });

  it('a new game starts where level 1\'s own set-up script puts the party', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 9) as LolState;
    // no word of the remake choosing a square, and the script set both the square and the direction
    const notes = engine.step(s, []).flatMap(e => (e.type === 'note' ? [e.text] : []));
    expect(notes.filter(t => t.includes('remake chose'))).toEqual([]);
    expect(s.g.u16(0x7fd0)).toBeGreaterThan(0);
    const v = engine.view(s);
    expect(v.tiles.slice(330).filter(w => w).length).toBeGreaterThan(200);
  });

  it('a level left and entered again keeps its squares', async () => {
    const { engine, world } = await setup();
    const s = engine.newGame(world, 3) as LolState;
    wander(engine, s, 300);
    // the walk can end inside a conversation, which takes every command: read it to its end first
    for (let i = 0; i < 400; i++) engine.step(s, [{ kind: i % 2 ? 'answer' : 'more' }]);
    // the walk may have changed level by a script of its own, so take the level it ended on
    const at = s.level, before = s.g.ds.slice(0x8203, 0x8203 + 0x2800);
    engine.step(s, [{ kind: 'level', step: 1 }]);
    expect(s.level).not.toBe(at);
    engine.step(s, [{ kind: 'level', step: -1 }]);
    expect(s.level).toBe(at);
    expect(s.g.ds.slice(0x8203, 0x8203 + 0x2800)).toEqual(before);
  });

  it('every level draws from every side without a fault', async () => {
    const { engine, world } = await setup();
    let shapes = 0, clipped = 0;
    for (const l of world.levels) {
      const s = engine.newGame(world, 1, { level: l.level }) as LolState;
      for (let b = 0; b < 0x400; b += 7) {
        s.g.w16(0x7fd0, b); s.g.w16(0x7fdf, b & 3);
        const v = engine.view(s);
        for (const o of v.ops) {
          if (o.op === 'shape') { shapes++; expect(v.shapes[o.d.ptr - 1]).toBeDefined(); }
          else if (o.op === 'clip') clipped++;
        }
      }
    }
    expect(shapes).toBeGreaterThan(500);
    expect(clipped).toBeGreaterThan(500);
  });

  it('every extracted level loads', async () => {
    const { engine, world } = await setup();
    const bad = world.levels.filter(l => { try { engine.newGame(world, 1, { level: l.level }); return false; } catch { return true; } });
    expect(bad.map(l => l.level)).toEqual([]);
  });
});
