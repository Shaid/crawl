import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeLolEngine, type LolState } from '../remake/engine.ts';
import { assets } from '../remake/questgraph.ts';
import { ANIM, KIND, KINDS, FRAMES, PARTS, VARIANTS } from '../monsters.ts';

const EXE = 'data/landsoflore/dosvga/MAIN.EXE';
const PLACES: [number, number][] = [[0x45, 4], [ANIM, 3], [FRAMES, 64 * 3], [VARIANTS, 64 * 3], [PARTS, 512 * 3], [KINDS, 5 * KIND]];

describe.skipIf(!existsSync(EXE) || !existsSync('public/assets/landsoflore/dosvga'))('a load keeps what the scripts made of the monsters', () => {
  it('puts back the shape tables and the kinds that were in memory', async () => {
    const a = await assets(), engine = makeLolEngine(a.levels, a), world = { exe: readFileSync(EXE), ...a };
    const s = engine.newGame(world, 3) as LolState;
    // made-up values where a later script would have put its own
    for (const [at, n] of PLACES) for (let i = 0; i < n; i += 7) s.g.fw8(at + i, (i * 5 + 3) & 0x7f);
    s.g.fs[0x47] = 1; s.g.fs[0x48] = 2;                 // the held controls and a small screen's kind
    s.clock = 70000;                                     // past one word of the program's clock
    s.g.w16(0x20d1, 0x1234);                             // why the last member fell
    const want = PLACES.map(([at, n]) => Array.from(s.g.fs.slice(at, at + n)));
    const back = engine.restore(world, engine.save(s)) as LolState;
    expect([back.g.u16(0x3858), back.g.u16(0x385a), back.g.u16(0x20d1)], 'the clock and the fall').toEqual([70000 - 0x10000, 1, 0x1234]);
    PLACES.forEach(([at, n], i) => expect(Array.from(back.g.fs.slice(at, at + n)), `place ${i}`).toEqual(want[i]));
  });
});
