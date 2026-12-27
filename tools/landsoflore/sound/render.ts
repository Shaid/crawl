/**
 * `npm run lol:sound` (after `npm run lol:extract`): the sounds of Lands of Lore as clips. Samples are copied out of the
 * user's `VOC.PAK`. Effects without a sample, and the music, are what the user's own AdLib driver (`ALFX.DRV`) writes to
 * the chip when run under Unicorn offline (`capture.py`; needs the Python venv of tools/mm2/rules_oracle), made into
 * sound by our OPL2 model (never compared with a chip). Output is derived from the user's files and stays in gitignored
 * public/assets; the remake is silent without it.
 *
 * Not established (hyp): the driver's tick rate, which file holds the effects' FM sounds (`LORESFX.ADL` is taken), where
 * a piece of music loops (a clip of 40 seconds at most is repeated).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Opl2, RATE } from '../../eotb/sound/opl2.ts';
import { wavBytes } from '../../remake/audio.ts';
import { readPak } from '../pak.ts';
import { MUSIC_FIRST, musicList, sampleName, vocSamples } from './tables.ts';
import type { LolSoundIndex } from '../remake/sound.ts';

const root = resolve(import.meta.dirname, '../../..');
const data = join(root, 'data/landsoflore/dosvga'), cache = join(root, 'build/cache/landsoflore/sound');
const out = join(root, 'public/assets/landsoflore/dosvga/engine/sound');
/** FM clips are stored at half the chip's rate */
const CLIP_RATE = Math.round(RATE / 2), MUSIC_SECONDS = 40, EFFECT_SECONDS = 8;

mkdirSync(cache, { recursive: true });
mkdirSync(out, { recursive: true });
const exe = new Uint8Array(readFileSync(join(data, 'MAIN.EXE')));
execFileSync('7z', ['e', '-y', `-o${cache}`, join(data, 'GAME.DAT'), 'DATA/DRIVERS.PAK'], { stdio: 'ignore' });
writeFileSync(join(cache, 'ALFX.DRV'), readPak(readFileSync(join(cache, 'DRIVERS.PAK'))).get('ALFX.DRV')!);
const vocs = readPak(readFileSync(join(data, 'VOC.PAK')));
const index: LolSoundIndex = { effects: {}, music: {} };

/** [clip name, ADL file, sound number, seconds] */
const jobs: [string, string, number, number][] = [];
let samples = 0;
for (let id = 0; id < MUSIC_FIRST; id++) {
  const name = sampleName(exe, id), voc = name ? vocs.get(`${name}.VOC`) : undefined, pcm = voc && vocSamples(voc);
  if (name && pcm) {
    writeFileSync(join(out, `v-${name}.wav`), wavBytes(pcm.samples, pcm.rate));
    index.effects[id] = `v-${name}.wav`;
    samples++;
  } else jobs.push([`e${id}`, join(data, 'LORESFX.ADL'), id === 0xa8 ? 0xa7 : id, EFFECT_SECONDS]);
}
const pieces = new Map<string, number[]>();
musicList(exe).forEach((m, i) => {
  const name = `m-${m.file.slice(4, -4)}-${m.sound}`;
  const numbers = pieces.get(name) ?? pieces.set(name, []).get(name)!;
  if (!numbers.length) jobs.push([name, join(data, m.file), m.sound, MUSIC_SECONDS]);
  numbers.push(MUSIC_FIRST + i);
});

writeFileSync(join(cache, 'jobs.json'), JSON.stringify(jobs));
execFileSync(join(root, 'tools/mm2/rules_oracle/.venv/bin/python'), [join(import.meta.dirname, 'capture.py'), join(cache, 'ALFX.DRV'), join(cache, 'jobs.json'), cache], { stdio: 'inherit' });
const captured = JSON.parse(readFileSync(join(cache, 'index.json'), 'utf8')) as { rate: number; ticks: Record<string, number> };

const clips = new Map<string, Float32Array>();
let peak = 0;
for (const [name, ticks] of Object.entries(captured.ticks)) {
  const w = readFileSync(join(cache, `${name}.bin`)), chip = new Opl2(), clip: number[] = [];
  let at = 0, due = 0, pair: number | null = null, loudest = 0;
  for (let tick = 0; tick <= ticks; tick++) {
    for (; at < w.length && w.readUInt32LE(at) <= tick; at += 6) chip.write(w[at + 4]!, w[at + 5]!);
    for (due += RATE / captured.rate; due >= 1; due--) {
      const v = chip.sample();
      if (pair === null) pair = v;
      else { clip.push(pair + v); loudest = Math.max(loudest, Math.abs(pair + v)); pair = null; }
    }
  }
  if (loudest < 1e-3) continue;                                    // nothing is heard of it
  while (clip.length && Math.abs(clip[clip.length - 1]!) < 1e-3) clip.pop();
  clips.set(name, Float32Array.from(clip));
  peak = Math.max(peak, loudest);
}
let effects = 0, music = 0;
// one scale for all, so that nothing is cut off and the pieces keep their balance
for (const [name, clip] of clips) {
  writeFileSync(join(out, `${name}.wav`), wavBytes(clip.map(v => v / peak), CLIP_RATE));
  if (name.startsWith('e')) { index.effects[Number(name.slice(1))] = `${name}.wav`; effects++; }
  else { for (const n of pieces.get(name)!) index.music[n] = `${name}.wav`; music++; }
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index));
console.log(`${samples} samples, ${effects} FM effects, ${music} pieces of music -> ${out} (FM scaled by 1/${peak.toFixed(2)})`);
