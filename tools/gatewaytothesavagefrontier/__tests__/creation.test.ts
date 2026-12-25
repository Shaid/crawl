import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { addRefusal } from '../companion.ts';
import {
  alignmentsFor, blankCharacter, chooseAlignment, chooseClass, chooseGender, chooseRace, classesFor, RACES, rollAge, rollCharacter, keepRoll,
  type Dice, type NewCharacter,
} from '../creation.ts';

interface Case { picks: number[]; rerolls: number; dice: [number, number, number][]; effects: string[]; out: string }
const v: { tables: Record<string, string>[]; cases: (Case & { table: number })[]; own: Case[] } =
  JSON.parse(gunzipSync(readFileSync(new URL('../vectors/creation.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const hunks = v.tables.map((t) => {
  const data = new Uint8Array(0x10000);
  for (const [at, b] of Object.entries(t)) data.set(bytes(b), 0x7ffe - parseInt(at, 16));
  return data;
});

/** the menus and rolls of a case, dice and random numbers replayed in the game's order */
function run(c: Case, data: Uint8Array, rerolls = c.rerolls): { made: NewCharacter; left: number } {
  let at = 0;
  const next = (count: number, sides: number) => {
    const d = c.dice[at++];
    if (!d || d[0] !== count || d[1] !== sides) throw new Error(`dice ${at - 1}: the game ${d?.slice(0, 2)}, the port ${count},${sides}`);
    return d[2];
  };
  const dice: Dice = { dice: next, random: (n) => next(0, n) };
  const made = blankCharacter(data, dice.random);
  const [raceAt, gender, classAt, alignmentAt] = c.picks;
  const race = RACES[raceAt - 1];
  chooseRace(made, race);
  chooseGender(made, gender - 1);
  const cls = classesFor(data, race)[classAt - 1];
  chooseClass(made, data, cls);
  chooseAlignment(made, alignmentsFor(data, cls)[alignmentAt - 1]);
  rollAge(made, data, dice);
  for (let n = 0; n <= rerolls; n++) rollCharacter(made, data, dice);
  keepRoll(made);
  return { made, left: c.dice.length - at };
}

/** the record as the game holds it when it asks to save: the roll taken and kept */
describe('character creation (0x28432)', () => {
  it('matches the game on made-up tables, record, effects and every die', () => {
    for (const [i, c] of v.cases.entries()) {
      const { made, left } = run(c, hunks[c.table]);
      const want = bytes(c.out), got = made.record;
      expect([i, hex(got), made.effects.map((e) => hex(e.subarray(0, 6))), left]).toEqual([i, hex(want), c.effects, 0]);
    }
    expect(v.cases.length).toBeGreaterThan(1000);
  });

  it('the check can fail: another table set, a roll fewer, a changed ability table', () => {
    let differ = 0;
    for (const c of v.cases.slice(0, 200)) {
      try { if (hex(run(c, hunks[(c.table + 1) % hunks.length]).made.record) !== c.out) differ++; } catch { differ++; }
    }
    expect(differ).toBeGreaterThan(190);
    const rerolled = v.cases.find((c) => c.rerolls > 0)!;
    expect(run(rerolled, hunks[rerolled.table], rerolled.rerolls - 1).left).toBeGreaterThan(0);
    differ = 0;
    for (const c of v.cases.slice(0, 200)) {
      const data = hunks[c.table].slice();
      // every race and class minimum one higher
      for (let k = 0; k < 17 * 6; k++) data[0x7ffe - 0x690a + k] += 3;
      try { if (hex(run(c, data).made.record) !== c.out) differ++; } catch { differ++; }
    }
    expect(differ).toBeGreaterThan(30);
  });

  const exe = new URL('../../../data/ssi/GatewayToSavageFrontier/data/GateWay', import.meta.url);
  it.skipIf(!existsSync(exe))('matches the game on its own tables (hashes)', () => {
    const data = hunkData(readFileSync(exe))[1];
    for (const [i, c] of v.own.entries()) {
      const { made, left } = run(c, data);
      expect([i, createHash('sha256').update(made.record).digest('hex').slice(0, 16), left]).toEqual([i, c.out, 0]);
    }
    expect(v.own.length).toBeGreaterThan(500);
  });
});

describe('adding to the party (0x2480C)', () => {
  const cases: [number[][], number[], number, boolean][] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/add.json.gz', import.meta.url))).toString());
  const record = ([morale, paladin, ranger, alignment, identity]: number[]) => {
    const r = new Uint8Array(0x1b2);
    [r[0xf7], r[0x10d], r[0x10e], r[0x11c], r[0x127]] = [morale, paladin, ranger, alignment, identity];
    return r;
  };

  it('takes and refuses as the game does', () => {
    for (const [party, who, size, taken] of cases) expect([party, who, size, addRefusal(party.map(record), record(who), size) === null]).toEqual([party, who, size, taken]);
    expect(cases.filter((c) => c[3]).length).toBeGreaterThan(500);
  });

  it('control: without the alignment the check fails', () => {
    const wrong = cases.filter(([party, who, size, taken]) => (addRefusal(party.map((m) => record([m[0], m[1], m[2], 0, m[4]])), record([who[0], who[1], who[2], 0, who[4]]), size) === null) !== taken);
    expect(wrong.length).toBeGreaterThan(100);
  });
});
