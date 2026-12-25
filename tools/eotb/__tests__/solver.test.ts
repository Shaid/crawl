/** The route finder gets a new party from level 1 to level 2 with a player's commands, and the moves replay. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeSolver } from '../remake/solver.ts';
import { A } from '../rules.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));
/** the chains of a route down level 2, kept beside the screenshots: they are positions in the user's maze, so not committed */
const route = resolve(__dirname, '../../../build/eotb-remake/route.json');

describe.skipIf(!have || !existsSync(route))('EOB1 recorded route', () => {
  it('plays from a new game to level 3 with player commands', () => {
    const s = makeSolver(dir, 1);
    const chains = JSON.parse(readFileSync(route, 'utf8')) as Parameters<typeof s.replay>[0];
    expect(s.replay(chains)).toMatchObject({ level: 3, whole: true });
    // null control: without its last move the party is still on level 2
    expect(s.replay([chains[0]!, chains[1]!.slice(0, -1)]).level).toBe(2);
    expect([...s.errors.keys()]).toEqual([]);
  }, 60_000);
});

describe.skipIf(!have)('EOB1 route finder', () => {
  it('leaves level 1, and the chain played from a new game arrives at the same place', async () => {
    const s = makeSolver(dir, 1), from = s.start();
    const found = await s.descend(from, 4000, Date.now() + 240_000, false);
    expect(found.levels).toEqual([1, 2]);
    expect(s.verify([found.chain], found.save!)).toBe(true);
    // null control: without its last move the party has not arrived
    expect(s.replay([found.chain.slice(0, -1)]).level).toBe(1);
    expect([...s.errors.keys()]).toEqual([]);
  }, 270_000);
});

describe.skipIf(!have)('EOB1 maze walk', () => {
  it('finds the level change one step away and keeps it as an outcome', async () => {
    const s = makeSolver(dir, 1), from = s.start();
    // stand the party beside each scripted square of level 1 in turn until one step leaves the level
    const st = s.eng.restore(s.world, from), g = st.g;
    const beside = [...Array(1024).keys()].filter(b => g.u16(g.block(b) + 7)).flatMap(b => [0, 1, 2, 3].map(d => g.step(b, d)));
    let found: { save: Uint8Array; level: number; path: number[] } | null = null;
    for (const at of beside) {
      g.w16(A.party, at);
      const save = s.eng.save(st), r = await s.walk(save, 2, Date.now() + 10_000);
      const exit = r.exits.find(e => e.path.length === 1 && e.level === 2);
      if (exit) { found = { save, level: exit.level, path: exit.path }; break; }
    }
    expect(found).not.toBeNull();
    expect(s.follow(found!.save, found!.path).level).toBe(2);
    // null control: without the action the party is where it was
    expect(s.follow(found!.save, []).level).toBe(1);
    expect([...s.errors.keys()]).toEqual([]);
  }, 120_000);
  it('walks over a square a monster stands on', async () => {
    const s = makeSolver(dir, 1), st = s.eng.restore(s.world, s.start()), g = st.g;
    const at = g.u16(A.party), d = [0, 1, 2, 3].find(k => g.passable(at, k) !== 0xffff)!, next = g.passable(at, d);
    g.w8(g.block(next) + 4, g.u8(g.block(next) + 4) | 1);
    expect(g.passable(at, d)).toBe(0xffff);                     // a player cannot step there
    expect((await s.walk(s.eng.save(st), 30, Date.now() + 10_000)).squares).toContain(next);
  }, 30_000);
});
