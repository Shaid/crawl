/**
 * The sample player against the game's 0x3B82E under Unicorn (oracle/sound.py):
 * made-up libraries in full, the user's own by hash.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { readSamples, readTune, readWaves, SamplePlayer, tone, type Request, type Sample } from '../sound.ts';

interface Call { n: number; out: (string | number)[][]; on: boolean; busy: boolean }
const file: { synthetic: { samples: [number, string | number][]; lib: string | null; calls: Call[] }[]; retail: string | null; tune: string | null; tones: { on: boolean; in: [number, number, number]; out: (string | number)[][] }[] } =
  JSON.parse(readFileSync(new URL('../vectors/sound.json', import.meta.url), 'utf8'));
const sha = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const made = (v: string | number) => (typeof v === 'string' ? Uint8Array.from(Buffer.from(v, 'hex')) : Uint8Array.from({ length: v }, (_, i) => (i * 7 + Math.floor(i / 256)) & 255));

/** the requests as the oracle writes them */
function rows(out: Request[], samples: Sample[]) {
  return out.map((q) => q.op === 'copy' ? ['copy', q.length, sha(samples[q.sample].data.subarray(0, q.length))]
    : q.op === 'write' ? ['write', q.channel, q.length, q.period, q.volume, q.cycles]
      : q.op === 'tone' ? ['tone', q.voice, q.wave, q.period, q.volume, [9, 27, 54][q.wave]]
        : q.op === 'off' ? ['off', q.voice] : q.op === 'pause' ? ['pause', q.units] : [q.op]);
}
function run(samples: Sample[], calls: Call[], twist = 0): Call[] {
  const p = new SamplePlayer(samples);
  return calls.map(({ n }) => ({ n, out: rows(p.call(n + twist), samples), on: p.on, busy: p.busy }));
}

describe('the sample player against the game', () => {
  it('asks for what the game asks for, on made-up libraries', () => {
    let libs = 0;
    for (const c of file.synthetic) {
      const samples = c.samples.map(([rate, d]) => ({ rate, data: made(d) }));
      if (c.lib) { libs++; expect(readSamples(Uint8Array.from(Buffer.from(c.lib, 'hex')))).toEqual(samples); }
      expect(run(samples, c.calls)).toEqual(c.calls);
    }
    expect(libs).toBeGreaterThan(40);
  });

  it('differs for the sample beside', () => {
    const c = file.synthetic[1];
    expect(run(c.samples.map(([rate, d]) => ({ rate, data: made(d) })), c.calls, 1)).not.toEqual(c.calls);
  });

  it('sounds a voice as the game does', () => {
    for (const c of file.tones) expect({ ...c, out: c.on ? rows(tone(...c.in), []) : [] }).toEqual(c);
    expect(file.tones.filter((c) => c.out[0]?.[0] === 'tone').length).toBeGreaterThan(300);
  });

  const exe = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
  it.skipIf(!existsSync(exe))('reads and plays the user’s tune (hash)', () => {
    const [code, data] = hunkData(readFileSync(exe));
    const tune = readTune(code);
    const out = rows(new SamplePlayer([], tune).call(14), []);
    expect(sha(JSON.stringify({ n: 14, out, on: true, busy: false }))).toBe(file.tune);
    expect(readWaves(data).map((w) => w.length)).toEqual([18, 54, 108]);
  });

  const glb = resolve('data/ssi/GatewayToSavageFrontier/data/DiskA/Sounds.glb');
  it.skipIf(!existsSync(glb))('and on the user’s own (hash)', () => {
    const samples = readSamples(readFileSync(glb));
    expect(samples).toHaveLength(11);
    const p = new SamplePlayer(samples);
    const calls = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 2].map((n) => ({ n, out: rows(p.call(n), samples), on: p.on, busy: p.busy }));
    expect(sha(JSON.stringify(calls))).toBe(file.retail);
  });
});
