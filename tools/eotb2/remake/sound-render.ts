/**
 * `npm run eotb2:sound`: the dungeon's sound sets (the `.ADL` file each level names) run through the first game's
 * driver port with this program's profile (`tools/eotb/sound/adl-driver.ts`, compared with `START.EXE` by
 * `../rules_oracle/adl.py`) and our OPL2 model into clips. A clip that several sets share is written once.
 * Output is derived from the user's files and stays in gitignored public/assets.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EOB2_ADL, splitSoundFile } from '../../eotb/sound/adl-driver.ts';
import { CLIP_RATE, renderSound } from '../../eotb/sound/render.ts';
import { wavBytes } from '../../remake/audio.ts';
import type { SoundEntry } from '../../eotb/remake/sound.ts';
import { soundSet, subLevels } from './level.ts';
import type { SoundIndex2 } from './sound.ts';

const FINALE = ['FINALE1', 'FINALE2'];
/** sound 1 of each is a loop, played for as long as its part of the ending lasts */
const MUSIC_SECONDS = 180;

export function renderSets(dataDir: string, outDir: string): { sets: number; clips: number } {
  const read = (n: string) => new Uint8Array(readFileSync(join(dataDir, n)));
  const exe = read('START.EXE'), names = new Set<string>();
  const { levels } = JSON.parse(readFileSync(join(outDir, '..', 'levels.json'), 'utf8')) as { levels: Record<string, { inf: string }> };
  for (const l of Object.values(levels)) {
    const bytes = new Uint8Array(Buffer.from(l.inf, 'base64'));
    subLevels(bytes).forEach((_, sub) => names.add(soundSet(bytes, sub)));
  }
  // the two sets of the end of the game, whose music is longer than any dungeon sound
  for (const n of FINALE) names.add(n);
  mkdirSync(outDir, { recursive: true });
  const sets: SoundIndex2['sets'] = {}, written = new Set<string>();
  for (const name of names) {
    const { table, data } = splitSoundFile(read(`${name.toUpperCase()}.ADL`), EOB2_ADL);
    const sounds: Record<number, SoundEntry> = {}, done = new Map<number, SoundEntry>();
    for (let n = 0; n < 120; n++) {
      const program = table[n]!;
      if (program >= EOB2_ADL.silent) continue;
      let e = done.get(program);
      if (!e) {
        const r = renderSound(exe, data, program, EOB2_ADL, FINALE.includes(name) && n === 1 ? MUSIC_SECONDS : undefined);
        const wav = r.samples.length ? wavBytes(r.samples, CLIP_RATE) : null;
        const file = wav ? `${createHash('sha256').update(wav).digest('hex').slice(0, 16)}.wav` : null;
        if (file && !written.has(file)) { writeFileSync(join(outDir, file), wav!); written.add(file); }
        e = { file, ms: Math.round(r.samples.length * 1000 / CLIP_RATE), channels: r.channels, top: r.top, priority: r.priority, level: r.level };
        done.set(program, e);
      }
      sounds[n] = e;
    }
    sets[name] = sounds;
  }
  writeFileSync(join(outDir, 'index.json'), JSON.stringify({ rate: CLIP_RATE, sets } satisfies SoundIndex2));
  return { sets: names.size, clips: written.size };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'sound-render.ts')) {
  const root = resolve(import.meta.dirname, '../../..');
  const out = process.argv[3] ?? join(root, 'public/assets/eotb2/dosvga/engine/sound');
  const n = renderSets(process.argv[2] ?? join(root, 'data/eotb2/dosvga'), out);
  console.log(`eotb2/dosvga: ${n.clips} clips of ${n.sets} sound sets -> ${out}`);
}
