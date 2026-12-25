/**
 * battlefield.ts against the game's own routines (oracle/battlefield.py) on
 * made-up maps and fighters. The routines read tables of the executable, so
 * this needs the user's file and keeps hashes of what came out.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import * as bf from '../battlefield.ts';
import type { Fighter } from '../combat.ts';

interface Case {
  encounter: bf.Encounter; muster: bf.Muster; fighters: { side: number; on: number; size: number; morale: number }[];
  open: [number, number]; picks: number[]; ground: string; field: string; placed: string; records: string; left: number[]; bodies: number;
}
const EXE = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
const cases = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/battlefield.json.gz'))).toString()) as Case[];
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex').slice(0, 24);

/** the made-up dungeon of the oracle */
function mapByte(seed: number, x: number, y: number, f: number, what: number): number {
  const h = BigInt(seed * 7919 + x * 911 + y * 353 + f * 101 + what * 37);
  return Number(((h * 2654435761n) & 0xffffffffn) >> 24n);
}

function play(tables: bf.FieldTables, c: Case, seed: number) {
  let k = 0;
  const inMap = (x: number, y: number) => x <= 15 && y <= 15 && x >= 0 && y >= 0;
  const env: bf.FieldEnv = {
    tables,
    pick: () => c.picks[k++] ?? 0,
    door: (x, y, f) => (inMap(x, y) && mapByte(seed, x, y, f, 0) >= 256 * c.open[0] ? 1 : 0),
    wall: (x, y, f) => (inMap(x, y) && mapByte(seed, x, y, f, 1) < 256 * c.open[1] ? 3 : 0),
    square: (x, y) => (inMap(x & 0xff, y & 0xff) ? mapByte(seed, x, y, 0, 2) : 0),
  };
  const fighters: Fighter[] = c.fighters.map((f) => {
    const record = new Uint8Array(0x1b2);
    record[0x19b] = f.on;
    record[0x19c] = f.side;
    record[0xde] = f.size;
    record[0xf7] = f.morale;
    return { record, combat: new Uint8Array(0x18), weapon: null, ammo: null, x: 0, y: 0 };
  });
  const map = bf.buildField(env, c.encounter);
  const ground = sha(map);
  bf.muster(c.encounter, c.muster, fighters);
  const field = bf.placeAll(env, c.encounter, map, fighters);
  const placed = JSON.stringify(field.combatants.map((p) => [fighters.indexOf(p.fighter), p.fighter.x & 0xffff, p.fighter.y & 0xffff, p.size]));
  const records = Buffer.concat(fighters.map((f) => Buffer.from([f.record[0xf7], ...f.combat])));
  return { ground, field: sha(field.map), placed: sha(placed), records: sha(records), left: field.left.map((f) => fighters.indexOf(f)), bodies: field.bodies.length, used: k };
}

describe.skipIf(!existsSync(EXE))('battlefield', () => {
  const tables = () => bf.readTables(hunkData(readFileSync(EXE))[1]);
  const want = (c: Case) => ({ ground: c.ground, field: c.field, placed: c.placed, records: c.records, left: c.left, bodies: c.bodies, used: c.picks.length });

  it(`builds and fills ${cases.length} fields as the game`, () => {
    const t = tables();
    cases.forEach((c, i) => expect(play(t, c, i), `case ${i}`).toEqual(want(c)));
  });

  it('control: another kind of country is noticed', () => {
    const t = tables();
    const wild = cases.map((c, i) => [c, i] as const).filter(([c]) => !c.encounter.dungeon);
    const same = wild.filter(([c, i]) => play(t, { ...c, encounter: { ...c.encounter, terrain: (c.encounter.terrain! + 7) & 0xff } }, i).ground === c.ground);
    expect(wild.length).toBe(60);
    expect(same.length).toBeLessThan(wild.length / 3);
  });

  it('control: another map or another distance is noticed', () => {
    const t = tables();
    // outdoors no map is read, so only the dungeon cases can tell
    expect(cases.filter((c, i) => c.encounter.dungeon && play(t, c, i + 1).ground === c.ground).length).toBeLessThan(cases.length / 10);
    const moved = cases.filter((c, i) => play(t, { ...c, encounter: { ...c.encounter, distance: c.encounter.distance + 1 } }, i).placed === c.placed);
    expect(moved.length).toBeLessThan(cases.length / 2);
  });
});
