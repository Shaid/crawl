/**
 * MM1 on the MM2 engine, round R5 "balance" (docs/mm1-on-mm2/design.md 4.5, 8 R5): the calibration table, its application at load, the fight drivers and
 * a small resample. The table tests run without data; the rest need both titles' files (skip cleanly otherwise). Assertions hold counts and metrics,
 * never names or text. The full fit is `npx tsx tools/mm1-on-mm2/balance/fit.ts` (by hand, minutes; report in build/m1m2-balance/).
 */
import { describe, it, expect } from 'vitest';
import { haveBoth, builtWorld, mm1Data } from '../node-files';
import { retailFiles } from '../../mm1/remake/node-files';
import { Mm1Engine, type Mm1World } from '../../mm1/remake/engine';
import { decodeMonsterHp, decodeMonsterStat } from '../../mm2/monsters';
import { BALANCE, IDENTITY, IDENTITY_BAND, type BalanceTable } from '../tables/balance';
import { mm2MonsterRecord, type Mm1MonsterRec } from '../content';
import { pickSpread } from '../world';
import { wanderKnobs } from '../balance/wander';
import { WATER_SET } from '../tables/overland';
import { mm1Party, mm2Party, gearTowns, mm1ClassBit } from '../balance/party';
import { mm1Area, mm1Fight, mm2Area, mm2Fight, aggregate, areaLoss, fightSeed, type Metrics } from '../balance/sim';

const have = haveBoth();
const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v);

describe('MM1 on MM2, R5: the calibration table (integers only)', () => {
  it('shape: 12 bands, 55 areas, integer factors / knobs / metrics in range', () => {
    expect(BALANCE.bands).toHaveLength(12);
    expect(BALANCE.areas).toHaveLength(55);
    for (const b of BALANCE.bands) for (const v of Object.values(b)) { expect(isInt(v)).toBe(true); expect(v >= 10 && v <= 1000).toBe(true); }
    for (const a of BALANCE.areas) {
      for (const v of Object.values(a)) { expect(isInt(v)).toBe(true); expect(v >= 0 && v <= 255).toBe(true); }
      expect(a.level).toBeLessThanOrEqual(20);
      if (a.ceil && a.floor) expect(a.floor).toBeLessThanOrEqual(a.ceil);
    }
    for (const r of BALANCE.metrics) { expect([0, 9]).toContain(r.length); for (const v of r) expect(isInt(v)).toBe(true); }
    // the fit's starting point is R4's factor 1 and MM1's bytes
    expect(IDENTITY.bands.every(b => Object.values(b).every(v => v === 100))).toBe(true);
    expect(IDENTITY.areas.every(a => Object.values(a).every(v => v === 0))).toBe(true);
  });
  it('band factors scale the converted record before the code is chosen (made-up record)', () => {
    const m: Mm1MonsterRec = { index: 20, name: new Uint8Array(15).fill(0x41), count: 2, flee: 0, hp: 10, ac: 6, damage: 8, attacks: 1, speed: 12, xp: 400, loot: 0,
      undead: false, magicRes: 0, resist: 0, touch: 0, ability: 0, chance: 0, flags: 1, image: 0 };
    const tpl = new Uint8Array(26);
    const a = mm2MonsterRecord(m, 1, tpl), b = mm2MonsterRecord(m, 1, tpl, IDENTITY_BAND);
    expect([...a]).toEqual([...b]);
    const c = mm2MonsterRecord(m, 1, tpl, { hp: 200, ac: 50, dmg: 300, spd: 100, xp: 100 });
    expect(decodeMonsterHp(c[0x0e])).toBe(90);
    expect(decodeMonsterStat(c[0x16])).toBe(3);
    expect(decodeMonsterStat(c[0x17])).toBe(24);
    expect(c[0x18]).toBe(a[0x18]);
    expect(c[0x0f]).toBe(a[0x0f]);
  });
  it('wandering knobs and the spread pick (made-up walks)', () => {
    expect(wanderKnobs(100, { squares: 50, steps: 200, turns: 120, turnsOff: 100, stepsLand: 200 }, 12)).toEqual({ wander: 50, extra: 0 });
    expect(wanderKnobs(100, { squares: 50, steps: 400, turns: 300, turnsOff: 300, stepsLand: 250 }, WATER_SET)).toEqual({ wander: 75, extra: 3 });
    expect(wanderKnobs(10, { squares: 5, steps: 0, turns: 9000, turnsOff: 9000, stepsLand: 0 }, 12).wander).toBe(10);   // no walk: byte kept
    expect(wanderKnobs(10, { squares: 50, steps: 20, turns: 9000, turnsOff: 9000, stepsLand: 0 }, 12).wander).toBe(255);   // clamp
    expect(pickSpread([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)).toEqual([2, 6, 9]);
    expect(pickSpread([1, 2], 5)).toEqual([1, 2]);
    expect(gearTowns(1)).toEqual([0]); expect(gearTowns(20)).toEqual([0, 1, 2, 3, 4]);
    expect([1, 2, 3, 4, 5, 6].map(mm1ClassBit)).toEqual([0x20, 0x10, 0x08, 0x04, 0x02, 0x01]);
  });
});

describe.skipIf(!have)('MM1 on MM2, R5: calibration on the user\'s files', () => {
  it('the built world applies the knobs and the extra wandering squares; IDENTITY keeps MM1\'s bytes', () => {
    const w = builtWorld(), id = builtWorld({ balance: IDENTITY }), d = mm1Data();
    for (let s = 0; s < 55; s++) {
      const k = BALANCE.areas[s], od = d.screens[s].od, r = w.attribRaw.subarray(s * 64, s * 64 + 64), r0 = id.attribRaw.subarray(s * 64, s * 64 + 64);
      expect([r0[0x09], r0[0x0a], r0[0x0b], r0[0x0c]]).toEqual([od[0x1d] || 1, od[0x22], od[0x21], od[0x2f]]);
      expect([r[0x09], r[0x0a], r[0x0b], r[0x0c]]).toEqual([k.wander || r0[0x09], k.limit || r0[0x0a], k.ceil || r0[0x0b], k.floor || r0[0x0c]]);
      expect(w.ext.info.screens[s].extraCells?.length ?? 0).toBe(Math.min(k.extra, w.ext.info.screens[s].extraCells?.length ?? 0));
      if (k.extra) expect(w.ext.info.screens[s].extraCells!.length).toBeGreaterThan(0);
      expect(id.ext.info.screens[s].extraCells).toBeUndefined();
      for (const c of w.ext.info.screens[s].extraCells ?? []) { expect(w.map[s * 512 + 256 + c] & 0x80).toBe(0x80); expect(id.map[s * 512 + 256 + c] & 0x80).toBe(0); }
    }
  }, 120000);

  it('a small resample: the committed table is closer to MM1 than factor 1 (null control) and a local fit on its dominant band', () => {
    const w1 = Mm1Engine.load(retailFiles(), 'dosega') as Mm1World;
    const W = builtWorld({ roster: 'mm2' }), W0 = builtWorld({ roster: 'mm2', balance: IDENTITY });
    const areas = RESAMPLE_AREAS, n = 40, salt = 0x7e57;
    const ref = new Map<number, Metrics>(), gear = new Map<number, number[][]>();
    for (const s of areas) {
      const L = BALANCE.areas[s].level, p = mm1Party(w1, L);
      gear.set(s, p.gear);
      const a = mm1Area(p.mem, w1.files, s);
      ref.set(s, aggregate(Array.from({ length: n }, (_, k) => mm1Fight(a, fightSeed(s, k, salt)))));
    }
    const lossOf = (w: typeof W) => areas.reduce((x, s) => {
      const a = mm2Area(mm2Party(w, gear.get(s)!, BALANCE.areas[s].level, s).st);
      return x + areaLoss(ref.get(s)!, aggregate(Array.from({ length: n }, (_, k) => mm2Fight(a, fightSeed(s, k, salt)))));
    }, 0);
    const fit = lossOf(W), none = lossOf(W0);
    expect(fit).toBeLessThan(none);
    // local: the dominant band's HP factor two grid steps either way is not clearly better on the same fights
    for (const f of [0.5, 2]) {
      const t: BalanceTable = { ...BALANCE, bands: BALANCE.bands.map((x, b) => (b === RESAMPLE_BAND ? { ...x, hp: Math.round(x.hp * f) } : x)) };
      expect(lossOf(builtWorld({ roster: 'mm2', balance: t }))).toBeGreaterThan(fit - 0.05);
    }
  }, 180000);
});

/** the resample's areas and the band most of their monsters come from (chosen from the fit report: areas the fit moved most) */
const RESAMPLE_AREAS = [1, 4]; // Portsmith, Erliquin: the largest moves of fit run 2 (win 0.20 -> 0.73, 0.22 -> 0.71)
const RESAMPLE_BAND = 0; // MM1 level 1, the dominant band at L = 1
