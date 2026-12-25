/** combat.ts against the game's own routines on made-up fighters (oracle/combat.py). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as combat from '../combat.ts';
import type { CombatEnv, Fighter } from '../combat.ts';

interface Row {
  types: string; round: number; mode: number; counts: [number, number]; surprise: number; moveBonus: number; partyHit: number; monsterHit: number; areaHit: number; distance: number;
  f: { record: string; combat: string; weapon: string | null; ammo: string | null; helpless: boolean; x: number; y: number; recordAfter: string; combatAfter: string }[];
  countsAfter: number[]; picks: [number, number][]; events: (string | number)[][]; args: number[]; result: number;
}
const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/combat.json.gz'))).toString()) as Record<string, Row[]> & { direction: { rows: [number, number, number][] }[] };
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const out = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** `other`: a wrong fact, to show the comparison can fail */
function play(row: Row, other: Partial<CombatEnv> = {}) {
  const events: (string | number)[][] = [];
  const fighters: Fighter[] = row.f.map((f) => ({
    record: hex(f.record), combat: hex(f.combat), weapon: f.weapon ? hex(f.weapon) : null, ammo: f.ammo ? hex(f.ammo) : null, x: f.x, y: f.y,
  }));
  const who = (f: Fighter) => fighters.indexOf(f);
  let k = 0;
  const env: CombatEnv = {
    pick: (n) => {
      const pair = row.picks[k++];
      expect(pair?.[0]).toBe(n);
      return pair[1];
    },
    itemTypes: hex(row.types), counts: [...row.counts] as [number, number], inFight: row.mode === 5, round: row.round,
    surprise: row.surprise, moveBonus: row.moveBonus, partyHit: row.partyHit, monsterHit: row.monsterHit, areaHit: row.areaHit,
    moment: (f, m) => events.push(['moment', m, who(f)]),
    strikes: (f) => events.push(['strikes', who(f)]),
    helpless: (f) => row.f[who(f)].helpless,
    distance: () => row.distance,
    loseSpell: (f, spell) => events.push(['spell', who(f), spell]),
    down: (f) => events.push(['down', who(f)]),
    remove: (f) => events.push(['remove', who(f)]),
    endTurn: (f) => { events.push(['end', who(f)]); return 1; },
    ...other,
  };
  return { env, fighters, events, used: () => k };
}

/** the stubbed calls in the port's terms: the game takes a fighter out in two calls */
const gameEvents = (row: Row) => row.events.map((e) => (e[0] === 'moment' ? ['moment', e[1], e[2]] : e));

function check(name: string, call: (p: ReturnType<typeof play>, row: Row) => number | void, other: Partial<CombatEnv> = {}) {
  for (const [i, row] of v[name].entries()) {
    const p = play(row, other);
    const result = call(p, row);
    const at = `${name} ${i}`;
    if (result !== undefined) expect(result, at).toBe(row.result);
    expect(p.fighters.map((f) => out(f.record)), at).toEqual(row.f.map((f) => f.recordAfter));
    expect(p.fighters.map((f) => out(f.combat)), at).toEqual(row.f.map((f) => f.combatAfter));
    expect(p.env.counts, at).toEqual(row.countsAfter);
    expect(p.used(), at).toBe(row.picks.length);
    expect(p.events, at).toEqual(gameEvents(row));
  }
}

type Play = ReturnType<typeof play>;
const cases: Record<string, (p: Play, row: Row) => number | void> = {
  prepare: ({ env, fighters: [a] }) => combat.prepare(env, a),
  next: ({ env, fighters }) => {
    const f = combat.nextActor(env, fighters);
    return f ? fighters.indexOf(f) : -1;
  },
  trap: ({ env, fighters: [a] }, row) => +combat.attackRoll(env, a, row.args[0]),
  hit: ({ env, fighters: [a, b] }, row) => +combat.toHit(env, a, b, row.args[0]),
  save: ({ env, fighters: [a] }, row) => +combat.savingThrow(env, a, row.args[0], row.args[1]),
  harm: ({ env, fighters: [a] }, row) => combat.harm(env, a, row.args[0]),
  damage: ({ env, fighters: [a, b] }, row) => combat.damageRoll(env, a, b, row.args[0]),
  backstab: ({ env, fighters: [a, b] }) => +combat.canBackstab(env, a, b),
  range: ({ env, fighters: [a, b] }, row) => combat.rangePenalty(env, a, b, row.args[0]),
  attack: ({ env, fighters: [a, b] }, row) => combat.attack(env, a, b, row.args[0] !== 0),
};

describe('combat rules', () => {
  for (const [name, call] of Object.entries(cases)) it(`${name}: ${v[name].length} cases as the game`, () => check(name, call));

  it('the effects asked for at each moment', () => {
    const asked = JSON.parse(readFileSync(resolve(__dirname, '../vectors/moments.json'), 'utf8')) as Record<string, number[]>;
    for (let m = 0; m < 32; m++) expect(combat.MOMENT_EFFECTS[m] ?? [], `moment ${m}`).toEqual(asked[m]);
  });

  it('direction between two cells', () => {
    for (const [dx, dy, d] of v.direction[0].rows) expect(combat.direction({ x: 12, y: 12 }, { x: 12 + dx, y: 12 + dy }), `${dx},${dy}`).toBe(d);
  });

  it('controls: a wrong fact or a wrong rule is noticed', () => {
    expect(() => check('prepare', cases.prepare, { round: 1 })).toThrow();
    expect(() => check('hit', cases.hit, { partyHit: 3, monsterHit: 3 })).toThrow();
    expect(() => check('attack', cases.attack, { distance: () => 99 })).toThrow();
    expect(() => check('save', ({ env, fighters: [a] }, row) => +combat.savingThrow(env, a, row.args[0], 0))).toThrow();
    expect(v.direction[0].rows.every(([dx, dy, d]) => combat.direction({ x: 12, y: 12 }, { x: 12 + dy, y: 12 + dx }) === d)).toBe(false);
  });
});
