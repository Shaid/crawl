/** AP2 blows of the party against the game's routines (vectors: amiga/oracle/strikes.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { recover, strike } from '../amiga/combat.ts';
import { CHARACTER_BYTES, DESC_BYTES } from '../amiga/records.ts';
import { Ap2World, type Party } from '../amiga/world.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/strikes.json.gz');
const have = existsSync(VECTORS) && ['main', 'item.dat', 'itemdesc.dat', 'button.dat', 'rnd.dat', 'dng_00.dat'].every((n) => existsSync(resolve(CACHE, n)));
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));

interface Case {
  level: number; x: number; y: number; facing: number; rnd: number; order: number[]; monster: [number, number];
  chars: Record<string, number>[]; things: [number, number][]; steps: [[string, number?, number?], string][];
}

describe.skipIf(!have)('AP2 blows', () => {
  const run = (tamper: (main: Uint8Array) => void = () => undefined) => {
    const files = { main: read('main'), programs: read('button.dat'), itemDesc: read('itemdesc.dat'), random: read('rnd.dat') };
    tamper(files.main);
    const word = (i: number, o: number): number => (files.itemDesc[DESC_BYTES * i + o]! << 8) | files.itemDesc[DESC_BYTES * i + o + 1]!;
    const weapons: number[] = [];
    for (let i = 1; i < Math.floor(files.itemDesc.length / DESC_BYTES); i++) if (word(i, 0x18) & 0x10 && !word(i, 0x1a)) weapons.push(i);
    const things = read('item.dat');
    const cases: Case[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    let steps = 0, hits = 0, kills = 0, misses = 0;
    const bad: string[] = [];
    for (const [n, c] of cases.entries()) {
      const items = things.slice();
      for (const [t, rank] of c.things) { items.fill(0, 10 * t, 10 * t + 10); items[10 * t] = weapons[rank]! >> 8; items[10 * t + 1] = weapons[rank]! & 0xff; }
      const characters = c.chars.map((words) => {
        const r = new Uint8Array(CHARACTER_BYTES);
        for (const [o, v] of Object.entries(words)) { r[+o] = v >> 8; r[+o + 1] = v & 0xff; }
        return r;
      });
      const party: Party = { x: c.x, y: c.y, facing: c.facing, held: 0, levitating: false, flags: new Uint16Array(64), characters, order: c.order, rnd: c.rnd };
      const w = new Ap2World({ ...files, level: read(`dng_${String(c.level).padStart(2, '0')}.dat`), items }, party);
      const m = w.monsterRecords()[c.monster[0]]!;
      m[0x1a] = c.monster[1] >> 8; m[0x1b] = c.monster[1] & 0xff;
      for (const [i, [[kind, position = 0, hand = 0], hash]] of c.steps.entries()) {
        if (kind === 'recover') recover(characters);
        else {
          const r = strike(w, c.level, position, hand as 0);
          if (r.kind === 'hit') { hits++; if (r.killed) kills++; } else if (r.kind === 'miss') misses++;
        }
        const h = createHash('sha1');
        for (const record of w.monsterRecords()) h.update(record);
        for (const record of characters) h.update(record);
        h.update(Uint8Array.of(party.rnd >> 8, party.rnd & 0xff));
        steps++;
        if (h.digest('hex').slice(0, 10) !== hash) { bad.push(`case ${n} level ${c.level} step ${i} ${kind}`); break; }
      }
    }
    return { steps, hits, kills, misses, bad };
  };
  it('every blow and recovery leaves the monsters and the characters as the game does', () => {
    const r = run();
    console.log(`blows: ${r.steps} steps, ${r.hits} hits, ${r.kills} killing, ${r.misses} misses`);
    expect(r.bad.slice(0, 10)).toEqual([]);
    expect(r.hits).toBeGreaterThan(100);
    expect(r.kills).toBeGreaterThan(5);
  });
  it('null control: with the reach table turned, blows land elsewhere', () => {
    expect(run((main) => main.copyWithin(0x20 + 0x1165a, 0x20 + 0x1165b, 0x20 + 0x1167a)).bad.length).toBeGreaterThan(10);
  });
});
