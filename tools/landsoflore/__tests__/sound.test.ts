import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LolMixer } from '../remake/sound';
import { musicList, sampleName, vocSamples } from '../sound/tables';

const EXE = join(__dirname, '../../../data/landsoflore/dosvga/MAIN.EXE');
const text = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));

/** a made-up Creative Voice file of one sound block */
function voc(rateByte: number, pack: number, samples: number[]): Uint8Array {
  const head = new Uint8Array(26);
  head.set(text('Creative Voice File\x1a'));
  head[20] = 26;
  const n = samples.length + 2;
  return Uint8Array.from([...head, 1, n & 255, (n >> 8) & 255, 0, rateByte, pack, ...samples, 0]);
}

describe('Lands of Lore sound', () => {
  it('reads an unpacked sample of a Creative Voice file and refuses a packed one', () => {
    const s = vocSamples(voc(156, 0, [128, 192, 64, 0]))!;
    expect(s.rate).toBe(10000);
    expect([...s.samples]).toEqual([0, 0.5, -0.5, -1]);
    expect(vocSamples(voc(156, 1, [1, 2]))).toBeNull();
    expect(vocSamples(text('not a voice file at all'))).toBeNull();
  });

  it('plays effects once, and one piece of music over and over', async () => {
    const mix = new LolMixer({ effects: { 3: 'a' }, music: { 250: 'm' } }, async f => ({ rate: 100, pcm: Float32Array.from(f === 'a' ? [0.5, 0.5, 0.5] : [0.25, 0.25]) }));
    mix.effect(3); mix.effect(4); mix.music(250);
    await new Promise(r => setTimeout(r, 0));
    const left = new Float32Array(8), right = new Float32Array(8);
    mix.render(left, right, 100);
    expect([...left]).toEqual([0.75, 0.75, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25]);
    mix.music(999);
    mix.render(left, right, 100);
    expect(Math.max(...left)).toBe(0);
    expect(mix.started.sort()).toEqual(['a', 'm']);
  });

  it.skipIf(!existsSync(EXE))('finds the tables in the program: names and level files of the right shape', () => {
    const exe = readFileSync(EXE);
    const list = musicList(exe);
    expect(list.length).toBeGreaterThan(20);
    expect(list.every(m => /^LORE\d\d[A-E]\.ADL$/.test(m.file) && existsSync(join(EXE, '..', m.file)))).toBe(true);
    const names = Array.from({ length: 250 }, (_, i) => sampleName(exe, i)).filter(Boolean);
    expect(names.length).toBeGreaterThan(100);
    expect(names.every(n => /^[A-Z0-9_\-!&]{1,10}$/.test(n!))).toBe(true);
  });
});
