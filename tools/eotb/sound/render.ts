/**
 * `npm run eotb:sound`: every sound of the user's ADLIB.DAT run through our port of the game's driver (`adl-driver.ts`)
 * and our OPL2 model (`opl2.ts`) into a clip, with an index of what the player needs to follow the driver's rules.
 * Output is derived from the user's files and stays in gitignored public/assets.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AdlDriver, EOB1_ADL, INTERRUPT_HZ, driverImage, splitSoundFile, type AdlProfile } from './adl-driver.ts';
import { Opl2, RATE } from './opl2.ts';
import { readPaks } from '../remake/extract.ts';
import { wavBytes } from '../../remake/audio.ts';
import type { SoundEntry, SoundIndex } from '../remake/sound.ts';

/** clips are stored at half the chip's rate */
export const CLIP_RATE = Math.round(RATE / 2);
const LONGEST = 12, QUIET = 0.15;

export function renderSound(exe: Uint8Array, data: Uint8Array, program: number, profile: AdlProfile = EOB1_ADL, longest = LONGEST): { samples: Float32Array; channels: Record<number, number>; top: number; priority: number; level: number } {
  const chip = new Opl2();
  let reg = 0;
  const driver = new AdlDriver(driverImage(exe, data, profile), (port, v) => { if (port === 0x388) reg = v; else chip.write(reg, v); }, profile);
  driver.init();
  const top = driver.param(program, 0), priority = driver.param(program, 1), level = driver.param(program, 3);
  driver.play(program);
  const out: number[] = [], channels: Record<number, number> = {};
  let due = 0, quiet = 0, pair = 0, odd = false;
  while (out.length < longest * CLIP_RATE && !(quiet > QUIET * CLIP_RATE && !driver.busy)) {
    driver.interrupt();
    for (let c = 0; c < 10; c++) {
      const at = driver.m[driver.channelTable + 2 * c]! | driver.m[driver.channelTable + 2 * c + 1]! << 8;
      if (driver.m[at + 5]) channels[c] = Math.max(channels[c] ?? 0, driver.m[at + 8]!);
    }
    for (due += RATE / INTERRUPT_HZ; due >= 1; due--) {
      const v = chip.sample();
      // the two averaged, then doubled: one voice is only a quarter of the chip's range
      if (odd) { const s = Math.max(-1, Math.min(1, pair + v)); out.push(s); quiet = Math.abs(s) < 1e-3 ? quiet + 1 : 0; }
      else pair = v;
      odd = !odd;
    }
  }
  let end = out.length;
  while (end && Math.abs(out[end - 1]!) < 1e-3) end--;
  return { samples: Float32Array.from(out.slice(0, end)), channels, top, priority, level };
}

export function renderAll(dataDir: string, outDir: string): number {
  const exe = new Uint8Array(readFileSync(join(dataDir, 'EOB.EXE')));
  const { table, data } = splitSoundFile(readPaks(dataDir).get('ADLIB.DAT')!);
  mkdirSync(outDir, { recursive: true });
  const sounds: Record<number, SoundEntry> = {};
  const done = new Map<number, SoundEntry>();
  for (let n = 0; n < 120; n++) {
    const program = table[n]!;
    if (program >= 0x96) continue;
    let e = done.get(program);
    if (!e) {
      const r = renderSound(exe, data.subarray(0, data.length), program);
      const file = `${String(n).padStart(3, '0')}.wav`;
      if (r.samples.length) writeFileSync(join(outDir, file), wavBytes(r.samples, CLIP_RATE));
      e = { file: r.samples.length ? file : null, ms: Math.round(r.samples.length * 1000 / CLIP_RATE), channels: r.channels, top: r.top, priority: r.priority, level: r.level };
      done.set(program, e);
    }
    sounds[n] = e;
  }
  const index: SoundIndex = { rate: CLIP_RATE, sounds };
  writeFileSync(join(outDir, 'index.json'), JSON.stringify(index));
  return [...done.values()].filter(e => e.file).length;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'render.ts')) {
  const root = resolve(import.meta.dirname, '../../..');
  const data = process.argv[2] ?? join(root, 'data/eotb/dosvga');
  const out = process.argv[3] ?? join(root, 'public/assets/eotb/dosvga/engine/sound');
  console.log(`eotb/dosvga: ${renderAll(data, out)} clips -> ${out}`);
}
