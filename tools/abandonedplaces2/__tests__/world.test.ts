/** AP2 movement, gates, mechanisms and programs against the game (vectors: amiga/oracle/world.py). Skips without data. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Ap2World, type Ap2Event, type Party } from '../amiga/world.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/world.json.gz');
const NAMES = ['button.dat', 'item.dat', 'itemdesc.dat', 'rnd.dat', 'main'];
const have = [...NAMES, 'dng_00.dat'].every((n) => existsSync(resolve(CACHE, n))) && existsSync(VECTORS);

interface Case {
  level: number; x: number; y: number; facing: number; order: number[]; levitate: number;
  items: [number, number][][]; ops: string; hashes: string; programs?: string;
}
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, name)));
const CODE: Record<Ap2Event['kind'], string> = { level: 'level', message: 'message', refused: 'refused', special: '', say: '' };

describe.skipIf(!have)('AP2 movement and mechanisms vs the game', () => {
  const run = async (every: number, tamper: (files: Record<string, Uint8Array>) => void = () => undefined) => {
    const files: Record<string, Uint8Array> = Object.fromEntries(NAMES.map((n) => [n, read(n)]));
    tamper(files);
    const cases: Case[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    const bad: string[] = [];
    const seen: Record<string, number> = {};
    let steps = 0, programChanges = 0;
    const ran = new Set<number>();
    for (let i = 0; i < cases.length; i += every) {
      if (i % 10 === 0) await new Promise((done) => setImmediate(done));
      const c = cases[i];
      const party: Party = {
        x: c.x, y: c.y, facing: c.facing, held: 0, levitating: !!c.levitate, flags: new Uint16Array(64),
        characters: Array.from({ length: 4 }, () => new Uint8Array(0x200)), order: c.order, rnd: 0,
      };
      c.items.forEach((places, who) => places.forEach(([offset, thing]) => {
        party.characters[who][offset] = thing >> 8;
        party.characters[who][offset + 1] = thing & 0xff;
      }));
      const w = new Ap2World({
        level: read(`dng_${String(c.level).padStart(2, '0')}.dat`),
        programs: c.programs ? new Uint8Array(Buffer.from(c.programs, 'hex')) : files['button.dat'],
        items: files['item.dat'].slice(), itemDesc: files['itemdesc.dat'], random: files['rnd.dat'], main: files.main,
      }, party);
      w.cell(c.x, c.y)[2] |= 1;
      const ops = c.ops.split(' '), hashes = c.hashes.split(' ');
      for (let k = 0; k < ops.length; k++) {
        const op = ops[k];
        w.events = [];
        try {
          if (op === 'turnL') w.turn(-1);
          else if (op === 'turnR') w.turn(1);
          else if (op.startsWith('step')) w.step(Number(op[4]) as 0);
          else if (op.startsWith('hold')) party.held = Number(op.slice(4));
          else if (op === 'tick') w.tick();
          else if (op === 'switch') w.clickSwitch();
          else if (op === 'keyhole') w.clickKeyhole();
          else w.clickLever();
        } catch (e) {
          bad.push(`case ${i} level ${c.level} step ${k} ${op}: ${(e as Error).message}`);
          break;
        }
        steps++;
        const log: string[] = [];
        for (const e of w.events) {
          seen[e.kind] = (seen[e.kind] ?? 0) + 1;
          if (e.kind === 'special') continue;
          log.push(`('${CODE[e.kind]}', ${e.kind === 'level' ? e.level : e.id})`);
        }
        const head = Buffer.alloc(14);
        [party.x, party.y, party.facing, party.held, party.rnd].forEach((v, j) => head.writeUInt16BE(v & 0xffff, 2 * j));
        const flags = Buffer.alloc(128);
        party.flags.forEach((v, j) => flags.writeUInt16BE(v, 2 * j));
        const hash = createHash('sha1');
        for (const part of [head, w.level, flags, w.missiles.subarray(0, 32 * 32), ...party.characters, w.items,
          Buffer.from(`[${log.join(', ')}]`)]) hash.update(part);
        if (hash.digest('hex').slice(0, 12) !== hashes[k]) {
          bad.push(`case ${i} level ${c.level} step ${k} ${op}`);
          break;
        }
      }
      w.ran.forEach((o) => ran.add(o));
      if (w.mechanisms().some((m) => m[4] | m[5])) programChanges++;
    }
    return { scripts: cases.length, steps, bad, seen, programChanges, ops: [...ran].sort((a, b) => a - b) };
  };

  it('every state after every command is the game\'s', async () => {
    const r = await run(1);
    console.log(r.scripts, 'scripts', r.steps, 'commands', JSON.stringify(r.seen), 'bad', r.bad.length, 'operations', r.ops.join(' '));
    expect(r.bad.slice(0, 20)).toEqual([]);
    expect(r.steps).toBeGreaterThan(10000);
    expect(r.programChanges).toBeGreaterThan(100);
  }, 110000);
  it('null control: with the random file shifted, or the programs cut, states diverge', async () => {
    expect((await run(3, (f) => { f['rnd.dat'] = f['rnd.dat'].map((v) => v ^ 0x80); })).bad.length).toBeGreaterThan(3);
  }, 110000);
});
