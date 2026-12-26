/** What a sound request comes to before the driver gets it equals START.EXE (rules_oracle/sound.py: made-up tables,
 * programs and requests): which sound is played, with what priority and level. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { atVolume, Eotb2Mixer } from '../remake/sound.ts';
import type { Clip } from '../../eotb/remake/sound.ts';
import { distance } from '../../eotb/monsters.ts';

interface Case { table: number[]; levels: number[]; priorities: number[]; party: number; requests: number[][]; plays: [number, number, number][][] }
const cases = JSON.parse(readFileSync(resolve(__dirname, '../rules_oracle/vectors/sound.json'), 'utf8')) as Case[];

/** the port's plays of a case: [sound, priority or null, gain] */
class Heard extends Eotb2Mixer {
  got: [number, number | null, number][] = [];
  protected override voice(sound: number, gain: number, priority: number | null): void {
    if (this.clips.has(sound)) this.got.push([sound, priority, gain]);
  }
}
const gain = (from: number, to: number) => 10 ** (-0.75 * Math.max(0, to - from) / 20);

/** how many requests of all cases do not come out as in the program */
function wrong(far: (d: number) => number) {
  let n = 0;
  for (const c of cases) {
    const clips = new Map<number, Clip>();
    c.table.forEach((p, i) => { if (p < 250) clips.set(i, { pcm: new Float32Array(2), entry: { file: 'x', ms: 0, channels: {}, top: 0, priority: c.priorities[p]!, level: c.levels[p]! } }); });
    const m = new Heard(1, new Map([['s', clips]]));
    m.use('s');
    let stored = 0;
    c.requests.forEach(([sound, block], i) => {
      m.got = [];
      m.request(sound!, block === undefined ? undefined : block ? far(distance(c.party, block)) : 0);
      // the sound a play belongs to is the one asked for, or the stored one: the program tells us only its program
      const before = stored;
      if (block !== undefined) stored = (block ? distance(c.party, block) : 0) > 15 ? 0 : sound!;
      const want = c.plays[i]!.map(([p, priority, level]) => {
        const asked = block === undefined ? sound! : before;
        if (c.table[asked] !== p) return null;
        return block === undefined ? [asked, null, 1] : [asked, priority, gain(c.levels[p]!, level)];
      });
      if (JSON.stringify(m.got) !== JSON.stringify(want)) n++;
    });
  }
  return n;
}

describe('EOB2 sound requests equal START.EXE', () => {
  it('the vectors reach stored, plain, far and silent requests', () => {
    const all = cases.flatMap(c => c.requests.map((q, i) => [q, c.plays[i]!] as const));
    expect(all.filter(([q, p]) => q.length === 1 && p.length).length).toBeGreaterThan(200);
    expect(all.filter(([q, p]) => q.length === 2 && p.length).length).toBeGreaterThan(400);
    expect(all.filter(([q, p]) => q.length === 2 && !p.length).length).toBeGreaterThan(100);
  });
  it('which sound, at what priority and level', () => expect(wrong(d => d)).toBe(0));
  it('null control: distances one square off', () => expect(wrong(d => d + 1)).toBeGreaterThan(300));
  it('the volume of a square at hand and of one out of reach', () => {
    expect(atVolume(0, 240)).toEqual({ level: (59 ^ 0x3f), priority: 29 });
    expect(atVolume(10, 0)).toEqual({ level: 63, priority: 0 });
  });
});
