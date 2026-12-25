/** The sound driver against the original, call by call, on made-up data (`vm_oracle/gen_sound.py`). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Ram } from '../mem.ts';
import {
  effectsBlank, musicBlank, musicFade, musicStart, musicStop, musicTempo, musicVolume, sampleInterrupt, startBlank,
  startSample, stopSamples, type Chip,
} from '../sound.ts';

interface Step { do: string; arg?: number; pokes: [number, string][]; writes: [number, number, number][]; memory: [number, string][] }
const vectors = JSON.parse(gunzipSync(readFileSync(new URL('./sound-vectors.json.gz', import.meta.url))).toString()) as {
  size: number; scenarios: { kind: string; seed: number; steps: Step[] }[];
};

const call = (name: string, r: Ram, chip: Chip, arg: number) => {
  switch (name) {
    case 'effects': effectsBlank(r, chip); break;
    case 'start': startBlank(r, chip); break;
    case 'music': musicBlank(r, chip); break;
    case 'sample': startSample(r, chip, 0xf70c + 16 * arg); break;
    case 'interrupt': sampleInterrupt(r, chip, arg); break;
    case 'stopSamples': stopSamples(r, chip); break;
    case 'musicStart': musicStart(r, chip); break;
    case 'musicStop': musicStop(r, chip); break;
    case 'musicFade': musicFade(r, chip); break;
    case 'musicVolume': musicVolume(r); break;
    case 'musicTempo': musicTempo(r); break;
    default: throw new Error(name);
  }
};

/** replay a scenario; the first step that differs, or null. `skew` is the null control: one made-up table byte off */
function replay(s: (typeof vectors.scenarios)[number], skew = false): string | null {
  const bytes = new Uint8Array(vectors.size);
  /** what the call wrote: address -> the byte that was there before */
  const touched = new Map<number, number>();
  const r = new Ram({ get: a => bytes[a]!, set: (a, v) => { if (!touched.has(a)) touched.set(a, bytes[a]!); bytes[a] = v; } });
  for (const [i, step] of s.steps.entries()) {
    for (const [at, hex] of step.pokes) bytes.set(Buffer.from(hex, 'hex'), at);
    if (skew && i === 0) { for (const a of [0x1526, 0xec76]) for (let k = 0; k < 64; k += 2) bytes[a + k]! += 1; bytes[0x897e + 3]! ^= 2; }
    const writes: [number, number, number][] = [];
    touched.clear();
    call(step.do, r, { write: (reg, size, value) => writes.push([reg, size, value >>> 0]) }, step.arg ?? 0);
    if (JSON.stringify(writes) !== JSON.stringify(step.writes)) return `step ${i} ${step.do}: writes ${JSON.stringify(writes)} != ${JSON.stringify(step.writes)}`;
    const want = new Map<number, number>();
    for (const [at, hex] of step.memory) Buffer.from(hex, 'hex').forEach((v, k) => want.set(at + k, v));
    for (const [at, v] of want) if (bytes[at] !== v) return `step ${i} ${step.do}: memory ${at.toString(16)} is ${bytes[at]}, not ${v}`;
    for (const [at, old] of touched) if (!want.has(at) && bytes[at] !== old) return `step ${i} ${step.do}: memory ${at.toString(16)} changed, the original left it`;
  }
  return null;
}

describe('the sound driver against the original interpreter', () => {
  it('writes the same registers and memory in every step', () => {
    expect(vectors.scenarios.map(s => [s.kind, s.seed, replay(s)]).filter(x => x[2]).slice(0, 4)).toEqual([]);
  }, 60_000);
  it('null control: skewed tables are noticed', () => {
    const telling = vectors.scenarios.filter(s => s.kind !== 'off' && s.kind !== 'samples');
    expect(telling.filter(s => replay(s, true)).length).toBeGreaterThan(telling.length * 0.8);
  }, 60_000);
});
