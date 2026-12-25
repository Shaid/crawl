/** camp.ts against the game's routines (oracle/camp.py; made-up characters and spell table). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canMemorise, cast, freeSlots, passClock, rest, sortMemorised, timeToRest, EFFECT_SPELLS, HEALING,
  type Dice, type Member, type Unported,
} from '../camp.ts';

interface Raw { record: [number, number][]; effects: [number, number, number, number][] }
interface Out { record: [number, number][]; effects: [number, number, number, number][] }
interface Base { members: Raw[]; out: Out[] }
const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/camp.json.gz'))).toString()) as {
  expiry: (Base & { clock: number[]; count: number; unit: number; after: number[]; handled: unknown[]; stats: number })[];
  rest: (Base & {
    study: number; digits: number[]; interval: number; chance: number; heal: number; clock: number[]; interrupted: number;
    left: number[]; after: number[]; healAfter: number; dice: [number, number, number][]; memorised: number[];
  })[];
  need: (Base & { minutes: number })[];
  can: { members: Raw[]; state: number; spell: number; can: number; free: number | null }[];
  sort: Base[];
  cast: (Base & { spell: number; target: number; dice: [number, number, number][] })[];
  castable: number[];
  spells: number[];
};

const table = Uint8Array.from(v.spells);
const member = (m: Raw): Member => {
  const record = new Uint8Array(0x1b2);
  for (const [o, x] of m.record) record[o] = x;
  return { record, items: [], effects: m.effects.map(([id, turns, data, ends]) => Uint8Array.from([id, 0, turns >> 8, turns & 0xff, data, ends, 0, 0, 0, 0])) };
};
const state = (before: Raw[], after: Member[]): Out[] => after.map((c, i) => {
  const was = member(before[i]).record;
  return {
    record: Array.from(c.record.keys()).filter((o) => c.record[o] !== was[o] && !(o >= 0xf2 && o < 0xf6) && !(o >= 0x18e && o < 0x192)).map((o) => [o, c.record[o]]),
    effects: c.effects.map((e) => [e[0], (e[2] << 8) | e[3], e[4], e[5]]),
  };
});
const rolls = (list: [number, number, number][]): Dice => {
  let k = 0;
  return (count, sides) => {
    const [c, s, value] = list[k++];
    expect([count, sides]).toEqual([c, s]);
    return value;
  };
};

function runExpiry(c: (typeof v.expiry)[number], count = c.count) {
  const members = c.members.map(member);
  const clock = [...c.clock];
  const log: Unported[] = [];
  passClock(clock, count, c.unit, members, log);
  return { out: state(c.members, members), after: clock, log };
}

function runRest(c: (typeof v.rest)[number], study = c.study) {
  const members = c.members.map(member);
  const time = [...c.digits];
  const clock = [...c.clock];
  const ctx = { members, table, time, clock, healCounter: c.heal, interval: c.interval, chance: c.chance, study: !!study, dice: rolls(c.dice) };
  const res = rest(ctx);
  return { out: state(c.members, members), after: clock, left: time, healAfter: ctx.healCounter, interrupted: Number(res.interrupted), memorised: res.learned.map((l) => l.spell) };
}

describe('camp', () => {
  it('advances the clock and ends effects as the game does', () => {
    let bad = 0;
    let ended = 0;
    for (const c of v.expiry) {
      const got = runExpiry(c);
      if (JSON.stringify([got.out, got.after]) !== JSON.stringify([c.out, c.after])) bad++;
      expect(got.log.filter((l) => l.what === 'effect end').length).toBe(c.handled.length);
      expect(got.log.filter((l) => l.what === 'attribute').length).toBe(c.stats);
      ended += c.members.reduce((n, m, i) => n + m.effects.length - c.out[i].effects.length, 0);
    }
    expect(bad).toBe(0);
    expect(ended).toBeGreaterThan(100);
    // control: twice the time ends other effects
    expect(v.expiry.filter((c) => JSON.stringify(runExpiry(c, c.count * 2).out) !== JSON.stringify(c.out)).length).toBeGreaterThan(100);
  });

  it('rests as the game does', () => {
    let bad = 0;
    for (const c of v.rest) {
      const got = runRest(c);
      const want = { out: c.out, after: c.after, left: c.left, healAfter: c.healAfter, interrupted: c.interrupted, memorised: c.memorised };
      if (JSON.stringify(got) !== JSON.stringify(want)) bad++;
    }
    expect(bad).toBe(0);
    expect(v.rest.reduce((n, c) => n + c.memorised.length, 0)).toBeGreaterThan(100);
    expect(v.rest.filter((c) => c.interrupted).length).toBeGreaterThan(50);
    // control: a rest that does not allow study learns nothing
    for (const c of v.rest.filter((x) => x.memorised.length).slice(0, 50)) expect(runRest(c, 0).memorised).toEqual([]);
  });

  it('carries the wait for an interruption from one rest to the next', () => {
    // three steps of the four between two checks: nothing is rolled in the first rest, once early in the second
    const rolled: number[] = [];
    const three = (checkCounter: number) => {
      let n = 0;
      const ctx = { members: [], table, time: [0, 5, 1, 0, 0, 0, 0], clock: [0, 0, 0, 0, 0, 0, 0], healCounter: 0, checkCounter, interval: 4, chance: 0, study: false, dice: () => { n++; return 100; } };
      rest(ctx);
      rolled.push(n);
      return ctx.checkCounter;
    };
    expect(three(three(0))).toBe(2);
    expect(rolled).toEqual([0, 1]);
    // control: started from nothing the second rest rolls nothing
    three(0);
    expect(rolled[2]).toBe(0);
  });

  it('computes the time needed, what may be memorised and the order of the list', () => {
    for (const c of v.need) {
      const members = c.members.map(member);
      expect(timeToRest(members[0].record, table)).toBe(c.minutes);
      expect(state(c.members, members)).toEqual(c.out);
    }
    let yes = 0;
    for (const c of v.can) {
      const r = member(c.members[0]).record;
      expect(Number(canMemorise(r, c.spell, table, c.state === 5))).toBe(c.can);
      yes += c.can;
      if (c.free !== null) expect(freeSlots(r, table[c.spell * 16 + 1], table[c.spell * 16], table)).toBe(c.free);
    }
    expect(yes).toBeGreaterThan(20);
    expect(yes).toBeLessThan(v.can.length - 20);
    for (const c of v.sort) {
      const members = c.members.map(member);
      sortMemorised(members[0].record);
      expect(state(c.members, members)).toEqual(c.out);
    }
  });

  it('casts the healing and effect spells as the game does', () => {
    expect([...EFFECT_SPELLS, ...Object.keys(HEALING).map(Number), 32].sort((a, b) => a - b)).toEqual(v.castable);
    const bad = new Map<number, number>();
    let ran = 0;
    for (const c of v.cast) {
      const members = c.members.map(member);
      if (!cast(members, 0, c.target, c.spell, table, rolls(c.dice)).done) continue;
      ran++;
      if (JSON.stringify(state(c.members, members)) !== JSON.stringify(c.out)) bad.set(c.spell, (bad.get(c.spell) ?? 0) + 1);
    }
    expect([...bad]).toEqual([]);
    expect(ran).toBeGreaterThan(400);
  });

  it('casts the spells that have a routine of their own as the game does', () => {
    const own = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/camp-routines.json.gz'))).toString()) as {
      cast: (Base & { spell: number; target: number; dice: [number, number, number][] })[]; spells: number[];
    };
    const t = Uint8Array.from(own.spells);
    const bad = new Map<number, number>();
    const ran = new Set<number>();
    for (const c of own.cast) {
      const members = c.members.map(member);
      let k = 0;
      // the game asks for a roll of several dice at once, the port die by die: hand the total out as the first
      let extra = 0;
      const dice: Dice = (_, sides) => {
        if (extra) { extra--; return 1; }
        const [count, , value] = c.dice[k++] ?? [1, sides, 1];
        extra = count - 1;
        return value - (count - 1);
      };
      if (!cast(members, 0, c.target, c.spell, t, dice, false, undefined, new Uint8Array(0x1000)).done) continue;
      ran.add(c.spell);
      if (JSON.stringify(state(c.members, members)) !== JSON.stringify(c.out) || k !== c.dice.length) bad.set(c.spell, (bad.get(c.spell) ?? 0) + 1);
    }
    expect([...bad]).toEqual([]);
    expect(ran.size).toBeGreaterThan(6);
  });
});
