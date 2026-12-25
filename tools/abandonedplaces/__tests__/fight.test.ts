/** AP1 melee and explosion hits against the game (vectors: amiga/oracle/fight.py). Skips without data. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { attack, blast, type Battle } from '../amiga/fight.ts';

const MODULE = resolve('build/cache/abandonedplaces/module');
const VECTORS = resolve('tools/abandonedplaces/amiga/vectors/fight.json.gz');

describe.skipIf(!existsSync(MODULE) || !existsSync(VECTORS))('AP1 fight routines vs the game', () => {
  const run = (patch: (m: Uint8Array) => void) => {
    const module = new Uint8Array(readFileSync(MODULE));
    patch(module);
    const cases = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases as Record<string, any>[];
    let bad = 0, monsterHits = 0, partyHits = 0;
    // hands are written as places in the lists of melee items (>= 0) and items without an attack (< 0)
    const handler = (i: number) => module.subarray(0x20 + 0x40fa + 4 * i, 0x20 + 0x40fa + 4 * i + 4).reduce((n, b) => n * 256 + b, 0);
    const codes = Array.from({ length: 141 }, (_, i) => i);
    const melee = codes.filter((i) => handler(i) === 0x432e), none = codes.filter((i) => handler(i) === 0);
    for (const v of cases) {
      const b: Battle = {
        members: v.members.map((c: any) => ({ ...c, class: c.cls, hands: c.hands.map((h: number) => (h >= 0 ? melee[h] : none[-1 - h])), busy: [...c.busy], anim: [...c.anim], hurt: [0, 0] })),
        order: v.order, place: v.place, x: v.x, y: v.y, facing: v.facing, grid: new Uint16Array(1024),
        monsters: v.monsters.map((h: string) => Uint8Array.from(Buffer.from(h, 'hex'))), rng: v.rng,
      };
      for (const [x, y, bits] of v.cells) b.grid[32 * y + x] = bits;
      if (v.op === 'attack') attack(module, b, v.k, v.hand);
      else blast(module, b, v.tx, v.ty, v.damage, v.quarter, v.owner);
      if (b.monsters.some((r, i) => Buffer.from(r).toString('hex') !== v.monsters[i])) monsterHits++;
      if (b.members.some((c) => c.hurt[0])) partyHits++;
      const words = [b.rng];
      for (const c of b.members) words.push(c.hp, c.experience >>> 16, c.experience & 0xffff, ...c.busy, ...c.anim, ...c.hurt);
      const tail = Buffer.alloc(words.length * 2);
      words.forEach((n, i) => tail.writeUInt16BE(n & 0xffff, 2 * i));
      const h = createHash('sha1').update(Buffer.concat([...b.monsters.map((r) => Buffer.from(r)), tail])).digest('hex').slice(0, 12);
      if (h !== v.hash) bad++;
    }
    return { n: cases.length, bad, monsterHits, partyHits };
  };

  it('every case leaves the monsters, the party and the random counter as the game does', () => {
    const r = run(() => undefined);
    console.log(r.n, 'cases, monsters changed', r.monsterHits, 'party hurt', r.partyHits);
    expect(r.n).toBe(1500);
    expect(r.bad).toBe(0);
    expect(r.monsterHits).toBeGreaterThan(100);
    expect(r.partyHits).toBeGreaterThan(100);
  });
  it('null control: another random table gives other results', () => {
    expect(run((m) => { for (let i = 0; i < 256; i++) m[0x20 + 0xe1ee + i] ^= 0x0b; }).bad).toBeGreaterThan(100);
  });
});
