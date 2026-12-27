import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LolMixer, type LolSoundIndex } from '../remake/sound';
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

  const flat = (n: number, v: number) => ({ rate: 100, pcm: Float32Array.from({ length: n }, () => v) });
  const made: LolSoundIndex = {
    effects: { 3: { priority: 0x200, sample: 'a' }, 5: { priority: -5 }, 6: { priority: -4 } },
    fm: { X: { 5: ['f', 2, 5, 63], 6: ['g', 2, 4, 63] } },
    music: { 250: { file: 'X', clip: 'm', loop: 0.02 } },
  };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const pull = (mix: LolMixer, n = 8) => { const l = new Float32Array(n), r = new Float32Array(n); mix.render(l, r, 100); return [...l]; };

  it('plays effects once, and one piece of music that goes back to its loop point', async () => {
    const mix = new LolMixer(made, async f => (f === 'm' ? { rate: 100, pcm: Float32Array.from([0.5, 0.5, 0.25, 0.125, 0]) } : flat(3, 0.5)));
    mix.effect(3); mix.effect(4); mix.music(250);
    await tick();
    expect(pull(mix)).toEqual([1, 1, 0.25, 0.125, 0.25, 0.125, 0.25, 0.125]);      // goes back past its start of two samples
    mix.music(999);
    expect(Math.max(...pull(mix))).toBe(0);
  });

  it('plays an effect without a sample from the loaded file, one per channel by priority', async () => {
    const mix = new LolMixer(made, async f => flat(3, f === 'f' ? 0.5 : 0.25));
    mix.effect(5);
    expect(mix.started).toEqual([]);              // no file is loaded yet and there is no common one here
    mix.loadMusic(250);
    mix.effect(5); mix.effect(6);                 // the second is weaker than what holds the channel
    await tick();
    expect(mix.started).toEqual(['f']);
    expect(pull(mix)[0]).toBeCloseTo(0.5);
  });

  it('says a line part by part and stops when hushed; switched off it says nothing', async () => {
    const asked: string[] = [];
    const mix = new LolMixer(made, async f => { asked.push(f); return flat(3, 0.5); }, { 1: [[7, 65, 0], [7, 65, 1], [8, 65, 0]] });
    mix.say(1, 7, 65);
    await tick(); pull(mix); await tick();
    expect(asked).toEqual(['speech/1/0.wav', 'speech/1/1.wav']);
    expect(mix.speaking).toBe(true);
    mix.hush();
    expect(mix.speaking).toBe(false);
    mix.voices = false;
    mix.say(1, 8, 65);
    expect(asked.length).toBe(2);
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
