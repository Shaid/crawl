/** A captured stream of the driver's chip writes (`capture.py`) as sound, by our OPL2 model (never compared with a chip). */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Opl2, RATE } from '../../eotb/sound/opl2.ts';

const root = resolve(import.meta.dirname, '../../..');
/** clips are stored at half the chip's rate */
export const CLIP_RATE = Math.round(RATE / 2);
export interface Captured { hash: string; ticks: number; channel: number; priority: number; level: number; loop: number | null; cut: boolean }
export interface Capture { rate: number; sounds: Record<string, Captured> }

/** [name, ADL file, sound number, seconds, loops, loudness (255 when left out, null: as it stands), [then this number, at tick]] */
export type Job = [string, string, number, number, number, (number | null)?, [number, number]?];

/** runs the jobs through the user's driver; the streams land in `dir` */
export function capture(driver: string, jobs: Job[], dir: string): Capture {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  execFileSync(join(root, 'tools/mm2/rules_oracle/.venv/bin/python'), [join(import.meta.dirname, 'capture.py'), driver, join(dir, 'jobs.json'), dir], { stdio: 'inherit' });
  return JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as Capture;
}

/** samples of a clip per tick of the driver */
export const clipAt = (tick: number, rate: number) => Math.floor(Math.floor(tick * RATE / rate) / 2);

export function renderClip(dir: string, s: Captured, rate: number, ticks: number): Float32Array {
  const w = readFileSync(join(dir, `${s.hash}.bin`)), chip = new Opl2(), clip: number[] = [];
  let p = 0, pair: number | null = null, made = 0;
  for (let tick = 0; tick < ticks; tick++) {
    for (; p < w.length && w.readUInt32LE(p) <= tick; p += 6) chip.write(w[p + 4]!, w[p + 5]!);
    for (const end = Math.floor((tick + 1) * RATE / rate); made < end; made++) {
      const v = chip.sample();
      if (pair === null) pair = v;
      else { clip.push(pair + v); pair = null; }
    }
  }
  return Float32Array.from(clip);
}
