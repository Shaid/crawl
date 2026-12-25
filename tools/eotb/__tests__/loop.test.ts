/** The main loop's own work in a running game: the background sound, the Sounds switch over it, the end of a fallen party. */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeSolver } from '../remake/solver.ts';
import { damageChar } from '../monsters.ts';
import { A } from '../rules.ts';
import type { EotbState } from '../remake/engine.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');

describe.skipIf(!existsSync(resolve(dir, 'EOB.EXE')))('EOB1 main loop', () => {
  const s = makeSolver(dir, 1), start = s.start();
  const fresh = (): EotbState => s.eng.restore(s.world, start);
  const run = (st: EotbState, passes: number) => Array.from({ length: passes }, () => s.eng.step(st, [])).flat();
  const background = (st: EotbState) => run(st, 600).filter(e => e.type === 'sound' && e.id === 0x1e).length;

  it('sounds in the background on level 1 every few seconds, not on level 4 or with sounds off', () => {
    // 600 passes are 33 seconds; a sound comes every 4 to 13
    expect(background(fresh())).toBeGreaterThanOrEqual(2);
    const off = fresh(); off.g.w16(0x80e6, 0);
    expect(run(off, 600).filter(e => e.type === 'sound')).toEqual([]);
    const deep = fresh(); deep.g.w16(A.level, 4);
    expect(background(deep)).toBe(0);
  }, 60_000);

  it('ends the game when the last member falls, and stays ended over a save', () => {
    const st = fresh();
    const here = [0, 1, 2, 3, 4, 5].filter(c => st.g.u8(A.chars + 0xf3 * c + 1) & 1), last = here.pop()!;
    for (const c of here) damageChar(st.g, c, 100);          // the hit points are a byte: a larger blow would wrap
    expect(st.lost).toBeFalsy();                             // one still stands
    damageChar(st.g, last, 100);
    expect(st.lost).toBe(true);
    expect((s.eng.view(st) as { over: string | null }).over!.length).toBeGreaterThan(40);
    expect(s.eng.restore(s.world, s.eng.save(st)).lost).toBe(true);
    expect(s.eng.step(st, [])).toEqual([]);
  });
});
