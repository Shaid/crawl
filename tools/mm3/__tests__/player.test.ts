/** The player bot gets on with a new game by a player's keys: it fights, gains and meets no exception (needs data/). */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { playOn } from '../remake/player.ts';

const present = existsSync('public/assets/mm3/amiga/engine/world.json') && existsSync('data/mm3/amiga/Might&MagicIII');

describe.skipIf(!present)('mm3 player bot', () => {
  it('plays a few thousand keys without an exception or a stuck wait', () => {
    const report = playOn(2, 4000, 600);
    expect(report.exceptions).toEqual([]);
    expect(report.stuck).toEqual([]);
    expect(report.did.fights).toBeGreaterThan(0);
    expect(report.xp).toBeGreaterThan(0);
  });
});
