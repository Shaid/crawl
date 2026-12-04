/**
 * Town services II (game-rules 21): the other selectors of event opcode 0x0E, each run WHOLE in the oracle (`rules_oracle/rules14.py`) with a scripted key
 * stream and a typed-number stream. The port must read only what the game read, write the same bytes (strict footprint), consume exactly the same keys and
 * numbers and log the same host calls (map loader, fight with its arguments, control room). Each unit has a null control. Synthetic vectors only; no data/
 * needed (the committed subsets carry the executable's own table bytes the routines read).
 */
import { describe, expect, it } from 'vitest';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { runService2, type Service2Name, type Svc2Opts, type SvcIo2 } from '../rules12.ts';

const UNITS: Record<string, Service2Name> = {
  svctavern: 'tavern', svctele: 'tele', svcfight: 'fight', svcportal: 'portal', svcitem: 'item', svcxp1: 'xp1', svcxp2: 'xp2', svcgems: 'gems',
  svchp: 'hp', svcera: 'era', svcskill: 'skill', svcarena: 'arena', svcjoke: 'joke', svcctl: 'ctl', svcwell: 'well', svcquest: 'quest',
};
interface Run { m: StrictMem; keysLeft: number; numsLeft: number; calls: [string, number[]][]; err?: unknown }
function play(v: any, name: Service2Name, o: Svc2Opts = {}): Run {
  const m = new StrictMem(v.init, v.wpre);
  const keys = [...v.keys], nums = [...v.nums];
  const vict = [...(v.vict ?? [])];
  const io: SvcIo2 = {
    calls: [],
    key: () => { if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; },
    num: () => { if (!nums.length) throw new Error('number script exhausted'); return nums.shift()!; },
    battle: () => { if (!vict.length) throw new Error('fight outcome script exhausted'); return vict.shift()!; },
  };
  const r: Run = { m, keysLeft: 0, numsLeft: 0, calls: io.calls };
  try { runService2(m, name, io, o, v.arg ?? 0); } catch (e) { r.err = e; }
  r.keysLeft = keys.length; r.numsLeft = nums.length;
  return r;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const agrees = (v: any, name: Service2Name, o: Svc2Opts = {}) => {
  const r = play(v, name, o);
  return !r.err && !r.keysLeft && !r.numsLeft && same(r.m.changes(), v.fin) && same(r.calls, v.calls);
};

describe('MM2 town services II: whole routines against the game', () => {
  for (const [unit, name] of Object.entries(UNITS)) {
    it(`${unit}: footprint, keys and numbers consumed, host calls`, () => {
      const V = load(unit);
      expect(V.length).toBeGreaterThan(20);
      for (const v of V) {
        const r = play(v, name);
        if (r.err) throw r.err;
        expect(r.m.changes()).toEqual(v.fin);
        expect(r.keysLeft).toBe(0);
        expect(r.numsLeft).toBe(0);
        expect(r.calls).toEqual(v.calls);
      }
    }, 60_000);
  }
  const NULLS: [string, Svc2Opts, string][] = [
    ['svctavern', { noDrinkLimit: true }, 'drinks boost from the first round'],
    ['svctavern', { foodAll: true }, 'food set to 40 even above it'],
    ['svctavern', { tipNoDisease: true }, 'tips never disease'],
    ['svctele', { teleNoRange: true }, 'the typed numbers not limited to 15'],
    ['svcfight', { fightNoRow: true }, 'the monster type without the row'],
    ['svcportal', { portalNoHalve: true }, 'no halving'],
    ['svcitem', { itemNoRange: true }, 'the item without its range base'],
    ['svcxp1', { xpHirelings: true }, 'hirelings convert gold too'],
    ['svcxp2', { xp3Times1: true }, 'gold x 1 instead of x 3'],
    ['svcgems', { gemsX1: true }, 'gems x 1 instead of x 10'],
    ['svchp', { hpNoGold: true }, 'no gold condition'],
    ['svcera', { eraNoYear: true }, 'digits 5..8 do not set the era'],
    ['svcskill', { skillNoGold: true }, 'no 100-gold condition'],
    ['svcarena', { arenaAllGold: true }, 'every real member gets the prize'],
    ['svcctl', { ctlNoSurprise: true }, 'A4-31083 not 0x83'],
    ['svcwell', { wellNoCap: true }, 'stats above 0x5A not set to 100'],
    ['svcquest', { questNoReward: true }, 'no experience paid'],
    ['svcjoke', { jokeAnyKey: true }, 'any key ends the text, not only Space'],
  ];
  for (const [unit, o, what] of NULLS) {
    it(`null control (${unit}): ${what} disagrees`, () => {
      expect(load(unit).filter(v => !agrees(v, UNITS[unit], o)).length).toBeGreaterThan(0);
    });
  }
});
