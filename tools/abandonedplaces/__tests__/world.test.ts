/**
 * AP1 movement and triggers against the game's own routines (vectors: amiga/oracle/world.py).
 * Needs the unpacked files in build/cache/abandonedplaces; skips without them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseLevel } from '../amiga/export-walker.ts';
import { World, snapshot, type LevelSource, type Move } from '../amiga/world.ts';

const CACHE = resolve('build/cache/abandonedplaces');
const VECTORS = resolve('tools/abandonedplaces/amiga/vectors/world.json.gz');
const have = existsSync(resolve(CACHE, 'module')) && existsSync(VECTORS);

interface Case { level: number; x: number; y: number; facing: number; area: number; ops: string; hashes: string }

describe.skipIf(!have)('AP1 movement and triggers vs the game', () => {
  const run = async (keysShift: number, every = 1) => {
    const module = new Uint8Array(readFileSync(resolve(CACHE, 'module')));
    const keys = module.subarray(0x20 + 0x7330 + keysShift, 0x20 + 0x7342 + keysShift);
    const quads = module.subarray(0x20 + 0x5e1c, 0x20 + 0x5e2c);
    const itemClass = module.subarray(0x20 + 0x1613e, 0x20 + 0x1613e + 256);
    const dungeons = [1, 2, 3].map((n) => new Uint8Array(readFileSync(resolve(CACHE, `dungeon${n}`))));
    const sources = new Map<number, LevelSource>();
    const source = (d: number) => (level: number): LevelSource => {
      let s = sources.get(d * 100 + level);
      if (!s) {
        const p = parseLevel(dungeons[d].subarray((level - 1) * 0x2aa4, level * 0x2aa4));
        s = { words: p.grid, records: p.records.map((l) => l.map((b) => Uint8Array.from(Buffer.from(b, 'base64')))) };
        sources.set(d * 100 + level, s);
      }
      // records are changed in play: hand out copies
      return { words: s.words, records: s.records.map((l) => l.map((r) => r.slice())) };
    };
    const cases: Case[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    const bad: string[] = [];
    let steps = 0;
    const seen: Record<string, number> = {};
    let taken = 0, put = 0, swapped = 0;
    for (let n = 0; n < cases.length; n += every) {
      if (n % 20 === 0) await new Promise((done) => setImmediate(done)); // keep the test worker answering
      const c = cases[n];
      const w = new World(source(Math.floor(c.level / 12)), keys, itemClass, { level: (c.level % 12) + 1, x: c.x, y: c.y, facing: c.facing, area: c.area });
      const ops = c.ops.split(' ');
      const hashes = c.hashes.split(' ');
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        const had = w.held;
        if (op === 'tick') w.tick();
        else if (op === 'use') w.use();
        else if (op === 'read') w.read();
        else if (op.startsWith('floor')) w.floor(Number(op[5]) as 0, quads);
        else if (op === 'niche') w.toggleNiche();
        else if (op.startsWith('slot')) w.swapNiche(Number(op[4]) as 0);
        else if (op.startsWith('lock')) w.held = module[0x20 + 0x7330 + Number(op.slice(4))];
        else if (op.startsWith('key')) w.held = Number(op.slice(3));
        else w.move(op as Move);
        steps++;
        if (op.startsWith('floor')) { if (!had && w.held) taken++; if (had && !w.held) put++; }
        if (op.startsWith('slot') && had !== w.held) swapped++;
        for (const e of w.take()) seen[e] = (seen[e] ?? 0) + 1;
        if (createHash('sha1').update(snapshot(w, w.level)).digest('hex').slice(0, 12) !== hashes[i]) {
          bad.push(`level ${c.level} (${c.x},${c.y},${c.facing}) step ${i} ${op}`);
          break;
        }
      }
    }
    return { scripts: cases.length, steps, bad, seen, taken, put, swapped };
  };

  it('every state after every command is the game\'s', async () => {
    const r = await run(0);
    expect(r.scripts).toBeGreaterThan(1200);
    expect(r.steps).toBeGreaterThan(30000);
    expect(r.bad.slice(0, 20)).toEqual([]);
    expect(r.bad.length).toBe(0);
    // the scripts do reach the triggers, teleports, level changes and locks
    for (const e of ['bump', 'sound', 'area', 'level', 'leave', 'locked']) expect(r.seen[e] ?? 0, e).toBeGreaterThan(0);
    for (const n of [r.taken, r.put, r.swapped]) expect(n).toBeGreaterThan(50);
    console.log(r.taken, r.put, r.swapped);
    console.log(r.scripts, 'scripts', r.steps, 'commands', JSON.stringify(r.seen));
  }, 120000);
  it('null control: with the key table shifted by one, scripts diverge', async () => {
    expect((await run(-1, 3)).bad.length).toBeGreaterThan(3);
  }, 90000);
});
