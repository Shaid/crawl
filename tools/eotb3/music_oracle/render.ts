/**
 * `npm run eotb3:sound`: the game's music as clips. The user's own AdLib driver writes the chip's registers under
 * Unicorn (`capture.py`, offline; needs the Python venv of tools/mm2/rules_oracle), and our OPL2 model turns the writes
 * into sound. Output is derived from the user's files and stays in gitignored public/assets; the remake is silent
 * without it.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Opl2, RATE } from '../../eotb/sound/opl2.ts';
import { wavBytes } from '../../remake/audio.ts';
import type { MusicIndex } from '../remake/music.ts';

const root = resolve(import.meta.dirname, '../../..');
const cache = join(root, 'build/cache/eotb3/music'), out = join(root, 'public/assets/eotb3/dosvga/music');
/** clips are stored at half the chip's rate */
const CLIP_RATE = Math.round(RATE / 2);

execFileSync(join(root, 'tools/mm2/rules_oracle/.venv/bin/python'), [join(import.meta.dirname, 'capture.py')], { stdio: 'inherit' });
const captured = JSON.parse(readFileSync(join(cache, 'index.json'), 'utf8')) as Record<string, { ticks: number; rate: number; loop: [number, number] | null }>;
mkdirSync(out, { recursive: true });
const index: MusicIndex = { rate: CLIP_RATE, tracks: {} };
const clips = new Map<string, Float32Array>();
let peak = 1;
for (const [id, c] of Object.entries(captured)) {
  const w = readFileSync(join(cache, `${id}.bin`)), chip = new Opl2(), clip: number[] = [];
  let at = 0, due = 0, pair: number | null = null;
  for (let tick = 0; tick <= c.ticks; tick++) {
    for (; at < w.length && w.readUInt32LE(at) <= tick; at += 6) chip.write(w[at + 4]!, w[at + 5]!);
    for (due += RATE / c.rate; due >= 1; due--) {
      const v = chip.sample();
      if (pair === null) pair = v;
      else { clip.push(pair + v); peak = Math.max(peak, Math.abs(pair + v)); pair = null; }
    }
  }
  clips.set(id, Float32Array.from(clip));
  const sec = (t: number): number => Math.round(t / c.rate * CLIP_RATE);
  index.tracks[id] = { loop: c.loop ? [sec(c.loop[0]), sec(c.loop[1])] : null };
}
// one scale for all, so that the loudest is not cut off and the pieces keep their balance
for (const [id, clip] of clips) writeFileSync(join(out, `${id}.wav`), wavBytes(clip.map(v => v / peak), CLIP_RATE));
writeFileSync(join(out, 'index.json'), JSON.stringify(index));
console.log(`${Object.keys(index.tracks).length} clips -> ${out}, scaled by 1/${peak.toFixed(2)}`);
