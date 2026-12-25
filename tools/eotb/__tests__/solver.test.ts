/** The route finder gets a new party from level 1 to level 2 with a player's commands, and the moves replay. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeSolver } from '../remake/solver.ts';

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
