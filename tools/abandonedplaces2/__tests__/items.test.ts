/** AP2 floor, chest and item-place clicks against the game's routines (vectors: amiga/oracle/items.py). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { chestClose, chestOpen, chestSwap, floorClick, gearSwap, packSwap } from '../amiga/items.ts';
import { CHARACTER_BYTES, THING_BYTES } from '../amiga/records.ts';
import { Ap2World, type Party } from '../amiga/world.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/items.json.gz');
const have = existsSync(VECTORS) && ['main', 'item.dat', 'itemdesc.dat', 'button.dat', 'rnd.dat', 'dng_00.dat'].every((n) => existsSync(resolve(CACHE, n)));
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));

type Op = [string, ...number[]];
interface Case { level: number; x: number; y: number; facing: number; steps: [Op, string][] }

describe.skipIf(!have)('AP2 floor, chests and item places', () => {
  const run = (tamper: (main: Uint8Array) => void = () => undefined, stride = 1): { steps: number; bad: string[] } => {
    const files = { main: read('main'), programs: read('button.dat'), itemDesc: read('itemdesc.dat'), random: read('rnd.dat') };
    tamper(files.main);
    const things = read('item.dat');
    const kinds: number[] = [];
    for (let d = 1; d < Math.floor(files.itemDesc.length / 76); d++) if (files.itemDesc.subarray(76 * d, 76 * d + 76).some(Boolean)) kinds.push(d);
    const cases: Case[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    let steps = 0;
    const bad: string[] = [];
    for (let n = 0; n < cases.length; n += stride) {
      const c = cases[n]!;
      const items = things.slice();
      const party: Party = { x: c.x, y: c.y, facing: c.facing, held: 0, levitating: false, flags: new Uint16Array(64), characters: [0, 1, 2, 3].map(() => new Uint8Array(CHARACTER_BYTES)), order: [0, 1, 2, 3], rnd: 0 };
      const w = new Ap2World({ ...files, level: read(`dng_${String(c.level).padStart(2, '0')}.dat`), items }, party);
      const slots = new Uint8Array(12);
      const said: [number, number][] = [];
      const make = (t: number, description: number): void => {
        items.fill(0, THING_BYTES * t, THING_BYTES * (t + 1));
        items[THING_BYTES * t] = description >> 8; items[THING_BYTES * t + 1] = description & 0xff;
        party.held = t;
      };
      for (const [i, [op, hash]] of c.steps.entries()) {
        const [kind, a = 0, b = 0] = op;
        if (kind === 'spawn') make(a, kinds[b]!);
        else if (kind === 'floor') floorClick(w, a as 0);
        else if (kind === 'key') { const chest = w.chestRecords().find((r) => ((r[0]! << 8) | r[1]!) && ((r[2]! << 8) | r[3]!) === party.x + [0, 1, 0, -1][party.facing]! && ((r[4]! << 8) | r[5]!) === party.y + [-1, 0, 1, 0][party.facing]!)!; make(a, (chest[6]! << 8) | chest[7]!); }
        else if (kind === 'open') chestOpen(w, slots);
        else if (kind === 'slot') chestSwap(w, slots, a);
        else if (kind === 'close') chestClose(w, slots);
        else if (kind === 'pack') packSwap(w, a, b);
        else gearSwap(w, a, b);
        for (const e of w.events) if (e.kind === 'say') said.push([e.id, e.id === 0 ? e.param : 0]);
        w.events = [];
        const h = createHash('sha1');
        h.update(items); h.update(w.grid());
        for (const r of w.chestRecords()) h.update(r);
        for (const r of party.characters) h.update(r);
        h.update(slots);
        h.update(Uint8Array.of(party.held >> 8, party.held & 0xff));
        h.update(`[${said.map((s) => `[${s[0]}, ${s[1]}]`).join(', ')}]`);
        steps++;
        if (h.digest('hex').slice(0, 12) !== hash) { bad.push(`case ${n} level ${c.level} step ${i} ${kind}`); break; }
      }
    }
    return { steps, bad };
  };
  it('every state after every click is the game\'s', () => {
    const r = run();
    expect(r.bad).toEqual([]);
    expect(r.steps).toBeGreaterThan(9000);
  });
  it('null control: with the floor quarters or the allowed types shifted, states diverge', () => {
    expect(run((m) => m.copyWithin(0x20 + 0x115ba, 0x20 + 0x115bb, 0x20 + 0x115cb), 4).bad.length).toBeGreaterThan(5);
    expect(run((m) => m.copyWithin(0x20 + 0x0ed8, 0x20 + 0x0ee0, 0x20 + 0x0f20), 4).bad.length).toBeGreaterThan(5);
  });
});
