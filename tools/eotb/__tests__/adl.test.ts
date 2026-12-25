/** The AdLib driver port equals the driver in EOB.EXE: port writes and memory, on made-up programs and on every sound of
 * the user's ADLIB.DAT (rules_oracle/adl.py; hashes only). */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { AdlDriver, DATA, driverImage, splitSoundFile } from '../sound/adl-driver.ts';
import { readPaks } from '../remake/extract.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));
const CHUNK = 200;
interface Made { data: string; script: [number, number][]; ticks: number; hashes: string[]; writes: number }
interface User { sound: number; hashes: string[]; writes: number }
const vectors = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../rules_oracle/vectors/adl.json.gz'))).toString()) as { made: Made[]; user: User[] };

/** the oracle's run(), on the port */
function run(exe: Uint8Array, data: Uint8Array, script: [number, number][], ticks: number, spoil?: (m: Uint8Array) => void) {
  const ports: number[] = [];
  const drv = new AdlDriver(driverImage(exe, data), (port, v) => ports.push(port & 1, v));
  spoil?.(drv.m);
  drv.init();
  const h = createHash('sha256'), hashes: string[] = [];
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
      h.update(Buffer.concat([drv.m.subarray(0x3a0, 0x3a1), drv.m.subarray(DATA, 0x3b66), drv.m.subarray(0x3b6e, 0x3e31)]));
      hashes.push(h.copy().digest('hex').slice(0, 24));
    }
  }
  return { hashes, writes };
}
/** the first chunk that differs, or -1 */
const differs = (a: string[], b: string[]) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i; return -1; };

describe.skipIf(!have)('EOB1 AdLib driver equals the program', () => {
  const exe = have ? new Uint8Array(readFileSync(resolve(dir, 'EOB.EXE'))) : new Uint8Array(0);
  const made = (spoil?: (m: Uint8Array) => void, list = vectors.made) => list.map((v, i) => {
    try { const r = run(exe, Uint8Array.from(Buffer.from(v.data, 'hex')), v.script, v.ticks, spoil); return [i, differs(r.hashes, v.hashes), r.writes - v.writes] as const; }
    catch (e) { return [i, String(e)] as const; }
  }).filter(f => f[1] !== -1);

  it('made-up programs', () => {
    expect(vectors.made.length).toBe(40);
    expect(vectors.made.reduce((n, v) => n + v.writes, 0)).toBeGreaterThan(10000);
    const f = made();
    expect([f.length, ...f.slice(0, 5)]).toEqual([0]);
  });
  it('every sound of the user\'s ADLIB.DAT', () => {
    const { table, data } = splitSoundFile(readPaks(dir).get('ADLIB.DAT')!);
    expect(vectors.user.length).toBeGreaterThan(100);
    const f = vectors.user.map(v => { const r = run(exe, data, [[0, table[v.sound]!]], 6000); return [v.sound, differs(r.hashes, v.hashes), r.writes - v.writes]; }).filter(x => x[1] !== -1);
    expect([f.length, ...f.slice(0, 5)]).toEqual([0]);
  }, 60000);
  it('null control: the note table one step off', () => {
    expect(made(m => { m[0x3e4e] = (m[0x3e4e]! + 1) & 0xff; }).length).toBeGreaterThan(10);
  });
  it('null control: the level of one operator slot moved', () => {
    expect(made(m => { m[0x3e46] = m[0x3e46]! ^ 1; }).length).toBeGreaterThan(5);
  });
});
