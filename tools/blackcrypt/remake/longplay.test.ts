import { describe, it, expect } from 'vitest';
import { haveLongPlay, loadWorld, LongPlayer } from './longplay';

// The player bot (longplay.ts) on the user's own levels, a short stretch: skipped without data. Longer runs are made by hand (see its header).
describe.skipIf(!haveLongPlay())('the long play bot', () => {
  it('plays a short game with nothing out of order, the same for the same seed', async () => {
    const world = await loadWorld(), play = () => new LongPlayer(world, { seed: 2, presses: 120 }).run();
    const a = play(), b = play();
    expect(a.findings).toEqual({}); expect(a.presses).toBeGreaterThan(60); expect(b).toEqual(a);
  }, 120_000);
});
