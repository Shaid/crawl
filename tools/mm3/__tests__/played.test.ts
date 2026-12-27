/** The time played (`R+0x6900`, `R+0x7B0E`): counted by the wall clock, carried by saves. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { makeMm3Engine, secondsPlayed, type Mm3State } from '../remake/engine';
import { endingScore } from '../rules7';
import { EXE } from './retail';

const A = 'public/assets/mm3/amiga/engine';

describe.skipIf(!existsSync(EXE) || !existsSync(`${A}/world.json`))('mm3 time played', () => {
  it('runs with the clock, goes into a save and into the score', async () => {
    let now = 1000;
    const engine = makeMm3Engine(JSON.parse(readFileSync(`${A}/world.json`, 'utf8')), () => now);
    const world = await engine.load(fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]])), 'amiga');
    const st = engine.newGame(world, 1) as Mm3State;
    expect(secondsPlayed(st)).toBe(0);
    now += 3725;
    expect(secondsPlayed(st)).toBe(3725);
    const bytes = engine.save(st), before = st.m.bytes.slice();
    expect(secondsPlayed(st)).toBe(3725);       // saving does not count the session twice
    now += 100000;                               // time between the save and the load is not played
    const back = engine.restore(world, bytes) as Mm3State;
    expect(secondsPlayed(back)).toBe(3725);
    now += 60;
    expect(secondsPlayed(back)).toBe(3785);
    // one hour and three minutes are the last digits of the score
    expect(endingScore(back.m, secondsPlayed(back)) - endingScore(back.m, 0)).toBe(103);
    expect(before.length).toBe(st.m.bytes.length);
    // a game without a clock keeps none
    const still = makeMm3Engine(JSON.parse(readFileSync(`${A}/world.json`, 'utf8')));
    const q = still.newGame(await still.load(fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]])), 'amiga'), 1) as Mm3State;
    expect(secondsPlayed(q)).toBe(0);
  });
});
