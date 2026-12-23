/**
 * Whole combat rounds with their pictures against the game's own code (oracle/roundplay.py -> oracle/roundplay-vectors.json: numbers and hashes only). Each case is
 * rebuilt from the user's files (skipped without them): at every scene step the generator's words and the display must equal what the game had.
 * Run: `npx vitest run tools/wizardry6/__tests__/roundplay.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import vectors from '../oracle/roundplay-vectors.json' with { type: 'json' };
import { runCase, world, type PlayCase } from './roundplay-run';
import { haveLevels, haveRetail } from '../remake/node-files';

interface Vector { case: PlayCase; rounds: { steps: number; trace: string; end: { rng: number[]; disp: string; state: number } }[] }
const all = vectors as unknown as Vector[];
const have = haveRetail() && haveLevels();
const summary = (steps: unknown[], end: Vector['rounds'][number]['end']) => ({ steps: steps.length, trace: createHash('sha256').update(JSON.stringify(steps)).digest('hex').slice(0, 16), end });

describe.skipIf(!have)('W6 round playback equals the game, step by step', () => {
  const env = have ? world() : (undefined as never);
  // an equip order ends the driver in the middle of the round (state 0x11, the member's sheet); what the driver plays after it is an entry of its own
  const got = (c: PlayCase) => runCase(env.E, env.w, c).rounds.map(r => summary(r.trace.steps, r.trace.end));

  it('has rounds to compare', () => {
    expect(all.reduce((n, v) => n + v.rounds.length, 0)).toBeGreaterThan(20);
    expect(all.reduce((n, v) => n + v.rounds.reduce((m, r) => m + r.steps, 0), 0)).toBeGreaterThan(20000);
  });

  it('has equip orders, each with the rest of its round', () => {
    const cut = all.flatMap(v => v.rounds.map((r, k) => [r, v.rounds[k + 1]] as const)).filter(([r]) => r.end.state === 0x11);
    expect(cut.length).toBeGreaterThan(3);
    expect(cut.every(([, rest]) => !!rest && rest.steps > 0)).toBe(true);
  });

  // each case is seconds of synchronous work: give the test worker a turn between them, or its messages to the runner time out on a loaded machine
  const turn = () => new Promise<void>(done => setTimeout(done, 0));

  it.each(all.map((v, i) => [i, v] as const))('case %i', async (_i, v) => {
    await turn();
    expect(got(v.case)).toEqual(v.rounds);
  }, 120000);

  it('null control: another 3D view, seed or order does not match', async () => {
    await turn();
    const v = all.find(x => x.rounds.length > 0 && x.rounds[0]!.steps > 500)!;
    const first = (c: PlayCase) => got({ ...c, rounds: 1 })[0]!;
    expect(first({ ...v.case })).toEqual(v.rounds[0]);
    const view = first({ ...v.case, view: v.case.view + 1 });
    expect(view.trace).not.toBe(v.rounds[0]!.trace);
    expect(view.end.rng).toEqual(v.rounds[0]!.end.rng);     // the view's content takes no draw
    expect(first({ ...v.case, seed: v.case.seed + 1 }).trace).not.toBe(v.rounds[0]!.trace);
    expect(first({ ...v.case, plans: [Array.from({ length: 6 }, () => ({ act: 'hide' as const }))] }).trace).not.toBe(v.rounds[0]!.trace);
  }, 120000);
});
