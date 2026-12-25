/** AP2 monster frames against the game's routine (vectors: amiga/oracle/monsters.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { monsterFrame } from '../amiga/monsters.ts';
import { CHARACTER_BYTES } from '../amiga/records.ts';
import { Ap2World, type Party } from '../amiga/world.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/monsters.json.gz');
const have = existsSync(VECTORS) && ['main', 'item.dat', 'itemdesc.dat', 'button.dat', 'rnd.dat', 'dng_00.dat'].every((n) => existsSync(resolve(CACHE, n)));
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));

interface Case {
  level: number; x: number; y: number; facing: number; rnd: number; order: number[]; chars: Record<string, number>[];
  things: [number, number[]][]; pokes: [string, number, number, number][]; hashes: string;
}

describe.skipIf(!have)('AP2 monsters', () => {
  const run = async (tamper: (main: Uint8Array) => void = () => undefined, stride = 1) => {
    const files = { main: read('main'), programs: read('button.dat'), itemDesc: read('itemdesc.dat'), random: read('rnd.dat') };
    tamper(files.main);
    const things = read('item.dat');
    const cases: Case[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    let frames = 0, hits = 0, deaths = 0;
    const bad: string[] = [];
    const ran = new Set<number>();
    for (let n = 0; n < cases.length; n += stride) {
      if (n % 8 === 0) await new Promise((done) => setImmediate(done));
      const c = cases[n]!;
      const items = things.slice();
      for (const [t, words] of c.things) words.forEach((v, i) => { items[10 * t + 2 * i] = v >> 8; items[10 * t + 2 * i + 1] = v & 0xff; });
      const characters = c.chars.map((words) => {
        const r = new Uint8Array(CHARACTER_BYTES);
        for (const [o, v] of Object.entries(words)) { r[+o] = v >> 8; r[+o + 1] = v & 0xff; }
        return r;
      });
      const party: Party = { x: c.x, y: c.y, facing: c.facing, held: 0, levitating: false, flags: new Uint16Array(64), characters, order: c.order, rnd: c.rnd };
      const w = new Ap2World({ ...files, level: read(`dng_${String(c.level).padStart(2, '0')}.dat`), items }, party);
      const monsters = w.monsterRecords();
      const before = monsters.filter((m) => m[0] | m[1]!).length;
      for (const [kind, i, at, v] of c.pokes) {
        if (kind === 'm') { monsters[i]![at] = v >> 8; monsters[i]![at + 1] = v & 0xff; }
        else w.grid()[8 * i + at]! |= v;
      }
      w.cell(c.x, c.y)[2]! |= 1;
      const want = c.hashes.split(' ');
      for (let f = 0; f < want.length; f++) {
        let events;
        try { events = monsterFrame(w, c.level); } catch (e) { bad.push(`case ${n} level ${c.level} frame ${f}: ${(e as Error).message}`); break; }
        hits += events.filter((e) => e.kind === 'hit').length;
        const h = createHash('sha1');
        h.update(w.grid());
        for (const m of w.monsterRecords()) h.update(m);
        h.update(items);
        for (const r of characters) { h.update(r.subarray(0x11e, 0x120)); h.update(r.subarray(0x27a, 0x27e)); }
        for (let at = 0; at < w.missiles.length - 2; at += 32) if (w.missiles[at] || w.missiles[at + 1]) h.update(w.missiles.subarray(at, at + 32));
        h.update(Uint8Array.of(party.rnd >> 8, party.rnd & 0xff));
        frames++;
        if (h.digest('hex').slice(0, 10) !== want[f]) { bad.push(`case ${n} level ${c.level} frame ${f}`); break; }
      }
      deaths += before - w.monsterRecords().filter((m) => m[0] | m[1]!).length;
      for (const op of w.ran) ran.add(op);
    }
    return { frames, hits, deaths, bad, ran: [...ran].sort((a, b) => a - b) };
  };
  it('every frame leaves the level, the monsters and the party as the game does', async () => {
    const r = await run();
    console.log(`monsters: ${r.frames} frames, ${r.hits} hits, ${r.deaths} deaths, operations ${r.ran.join(' ')}`);
    expect(r.bad.slice(0, 20)).toEqual([]);
    expect(r.hits).toBeGreaterThan(50);
    expect(r.deaths).toBeGreaterThan(20);
  }, 60_000);
  it('null control: with the kind table shifted a word the frames differ', async () => {
    const r = await run((m) => m.copyWithin(0x20 + 0x11b1c, 0x20 + 0x11b1e, 0x20 + 0x11d2c), 4);
    expect(r.bad.length).toBeGreaterThan(20);
  }, 60_000);
});
