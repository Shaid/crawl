/** The first game's AdLib driver port, with the second game's profile, equals the driver in START.EXE: port writes and
 * memory, on made-up programs and on every program the user's *.ADL files name (rules_oracle/adl.py; hashes only). */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { AdlDriver, EOB2_ADL as P, driverImage, splitSoundFile, type AdlProfile } from '../../eotb/sound/adl-driver.ts';

const dir = resolve(__dirname, '../../../data/eotb2/dosvga');
const have = existsSync(resolve(dir, 'START.EXE'));
const CHUNK = 200;
interface Made { data: string; script: [number, number][]; ticks: number; hashes: string[]; writes: number }
interface User { file: string; sound: number; hashes: string[]; writes: number }
const vectors = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/adl.json.gz'))).toString()) as { made: Made[]; user: User[]; userTicks: number; failed: unknown[] };

/** the oracle's run(), on the port */
function run(exe: Uint8Array, data: Uint8Array, script: [number, number][], ticks: number, profile: AdlProfile = P, spoil?: (m: Uint8Array) => void) {
  const ports: number[] = [];
  const drv = new AdlDriver(driverImage(exe, data, profile), (port, v) => ports.push(port & 1, v), profile);
  spoil?.(drv.m);
  drv.init();
  const h = createHash('sha256'), hashes: string[] = [], k = P.shift;
  h.update(Uint8Array.from(ports));
  ports.length = 0;
  let writes = 0, next = 0;
  for (let t = 0; t < ticks; t++) {
    while (next < script.length && script[next]![0] === t) drv.play(script[next++]![1]);
    drv.interrupt();
    if (ports.length) {
      const at = Buffer.alloc(4);
      at.writeUInt32LE(t);
      h.update(Buffer.concat([at, Uint8Array.from(ports)]));
      writes += ports.length / 2;
      ports.length = 0;
    }
    if (t % CHUNK === CHUNK - 1 || t === ticks - 1) {
      h.update(Buffer.concat([drv.m.subarray(P.priority, P.priority + 1), drv.m.subarray(P.data, 0x3b66 + k), drv.m.subarray(0x3b6e + k, 0x3e31 + k)]));
      hashes.push(h.copy().digest('hex').slice(0, 24));
    }
  }
  return { hashes, writes };
}

describe.skipIf(!have)('EOB2 AdLib driver equals the program', () => {
  const exe = have ? new Uint8Array(readFileSync(resolve(dir, 'START.EXE'))) : new Uint8Array(0);
  /** the made-up programs that do not come out as in the program */
  const made = (profile = P, spoil?: (m: Uint8Array) => void) => vectors.made.flatMap((v, i) => {
    try { const r = run(exe, Uint8Array.from(Buffer.from(v.data, 'hex')), v.script, v.ticks, profile, spoil); return r.writes === v.writes && r.hashes.join() === v.hashes.join() ? [] : [i]; }
    catch { return [i]; }
  });

  it('made-up programs', () => {
    expect(vectors.made.length).toBe(40);
    expect(vectors.made.reduce((n, v) => n + v.writes, 0)).toBeGreaterThan(10000);
    expect(made()).toEqual([]);
  });
  it('every program of the user\'s sound files', () => {
    expect(vectors.failed).toEqual([]);
    expect(vectors.user.length).toBeGreaterThan(600);
    const files = new Map<string, Uint8Array>();
    const f = vectors.user.filter(v => {
      if (!files.has(v.file)) files.set(v.file, new Uint8Array(readFileSync(resolve(dir, v.file))));
      const { table, data } = splitSoundFile(files.get(v.file)!, P);
      const r = run(exe, data, [[0, table[v.sound]!]], vectors.userTicks);
      return r.writes !== v.writes || r.hashes.at(-1) !== v.hashes[0];
    });
    expect([f.length, ...f.slice(0, 5).map(v => [v.file, v.sound])]).toEqual([0]);
  }, 120000);
  it('null control: jumps taken as addresses, as the first game has them', () => {
    expect(made({ ...P, relativeJumps: false }).length).toBeGreaterThan(5);
  });
  it('null control: the note table one step off', () => {
    expect(made(P, m => { const at = 0x3e4e + P.shift; m[at] = (m[at]! + 1) & 0xff; }).length).toBeGreaterThan(10);
  });
});
