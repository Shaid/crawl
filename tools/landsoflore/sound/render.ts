/**
 * `npm run lol:sound` (after `npm run lol:extract`): the sounds of Lands of Lore as files. Samples are copied out of the
 * user's `VOC.PAK` and the recorded lines out of the `.TLK` archives of `GAME.DAT` (8-bit, as they are; about 230 MB:
 * `npm run lol:sound -- --no-voices` leaves them out, `-- --voices-only` makes nothing else). FM effects and the music
 * are what the user's own AdLib driver (`ALFX.DRV`) writes to the chip when run under Unicorn offline (`capture.py`;
 * needs the Python venv of tools/mm2/rules_oracle), made into sound by our OPL2 model (never compared with a chip).
 * Output is derived from the user's files and stays in gitignored public/assets; the remake is silent without it.
 *
 * The effects the driver plays are the ones of the `.ADL` file that is loaded, the level's while music is on, so they
 * are made for every file the music list names and for `LORESFX.ADL`; equal ones share a clip.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Opl2, RATE } from '../../eotb/sound/opl2.ts';
import { wavBytes } from '../../remake/audio.ts';
import { readPak } from '../pak.ts';
import { effectPriority, MUSIC_FIRST, musicList, sampleName, vocRaw, vocSamples, wav8 } from './tables.ts';
import { speechEntry } from './request.ts';
import type { LolSoundIndex, LolSpeechIndex } from '../remake/sound.ts';

const root = resolve(import.meta.dirname, '../../..');
const data = join(root, 'data/landsoflore/dosvga'), cache = join(root, 'build/cache/landsoflore/sound');
const out = join(root, 'public/assets/landsoflore/dosvga/engine/sound');
/** FM clips are stored at half the chip's rate */
const CLIP_RATE = Math.round(RATE / 2), EFFECT_SECONDS = 8, MUSIC_SECONDS = 360, ENDLESS_SECONDS = 120;
const args = process.argv.slice(2), voices = !args.includes('--no-voices'), rest = !args.includes('--voices-only');

mkdirSync(cache, { recursive: true });
mkdirSync(out, { recursive: true });

/** the recorded lines, one 8-bit WAV per entry of the index, and the index the mixer searches */
function speech(): void {
  const tlk = join(root, 'build/cache/landsoflore/tlk');
  mkdirSync(tlk, { recursive: true });
  execFileSync('7z', ['e', '-y', `-o${tlk}`, join(data, 'GAME.DAT'), 'DATA/*.TLK'], { stdio: 'ignore' });
  const index: LolSpeechIndex = {};
  let files = 0, bytes = 0, passed = 0, unsorted = 0;
  for (let level = 0; level < 100; level++) {
    const path = join(tlk, `${String(level).padStart(2, '0')}.TLK`);
    if (!existsSync(path)) continue;
    const dir = join(out, 'speech', String(level));
    mkdirSync(dir, { recursive: true });
    const list: [number, number, number][] = [];
    // the program's search leaves out the first file (a dummy) and the last (no name)
    for (const [name, voc] of [...readPak(readFileSync(path))].slice(1)) {
      if (!name) continue;
      const entry = speechEntry(name, level === 0), raw = entry && vocRaw(voc);
      if (!entry || !raw) { passed++; continue; }
      if (list.length && entry.id < list[list.length - 1]![0]) unsorted++;
      const wav = wav8(raw.bytes, raw.rate);
      writeFileSync(join(dir, `${list.length}.wav`), wav);
      list.push([entry.id, entry.ch, entry.part]);
      files++; bytes += wav.length;
    }
    index[level] = list;
  }
  writeFileSync(join(out, 'speech.json'), JSON.stringify(index));
  console.log(`${files} recorded lines (${(bytes / 1e6).toFixed(0)} MB), ${passed} files passed over, ${unsorted} out of order`);
}

interface Captured { hash: string; ticks: number; channel: number; priority: number; level: number; loop: number | null; cut: boolean }

function effectsAndMusic(): void {
  const exe = new Uint8Array(readFileSync(join(data, 'MAIN.EXE')));
  execFileSync('7z', ['e', '-y', `-o${cache}`, join(data, 'GAME.DAT'), 'DATA/DRIVERS.PAK'], { stdio: 'ignore' });
  writeFileSync(join(cache, 'ALFX.DRV'), readPak(readFileSync(join(cache, 'DRIVERS.PAK'))).get('ALFX.DRV')!);
  const vocs = readPak(readFileSync(join(data, 'VOC.PAK')));
  const index: LolSoundIndex = { effects: {}, fm: {}, music: {} };

  let samples = 0;
  for (let id = 0; id < MUSIC_FIRST; id++) {
    const name = sampleName(exe, id), voc = name ? vocs.get(`${name}.VOC`) : undefined, pcm = voc && vocSamples(voc);
    let sample: string | undefined;
    if (name && pcm) {
      sample = `v-${name}.wav`;
      writeFileSync(join(out, sample), wavBytes(pcm.samples, pcm.rate));
      samples++;
    }
    index.effects[id] = { priority: effectPriority(exe, id), ...(sample ? { sample } : {}) };
  }

  /** [name, ADL file, sound number, seconds, loops] */
  const jobs: [string, string, number, number, number][] = [];
  const list = musicList(exe), files = [...new Set(list.map(m => m.file)), 'LORESFX.ADL'].filter(f => existsSync(join(data, f)));
  const key = (f: string) => f.replace(/^LORE|\.ADL$/g, '');
  for (const file of files) for (let id = 0; id < MUSIC_FIRST; id++) jobs.push([`e:${key(file)}:${id}`, join(data, file), id, EFFECT_SECONDS, 0]);
  const pieces = new Set<string>();
  list.forEach((m, i) => {
    const name = `m:${key(m.file)}:${m.sound}`;
    index.music[MUSIC_FIRST + i] = { file: key(m.file), clip: name };
    if (!pieces.has(name)) { pieces.add(name); jobs.push([name, join(data, m.file), m.sound, MUSIC_SECONDS, 1]); }
  });

  writeFileSync(join(cache, 'jobs.json'), JSON.stringify(jobs));
  execFileSync(join(root, 'tools/mm2/rules_oracle/.venv/bin/python'), [join(import.meta.dirname, 'capture.py'), join(cache, 'ALFX.DRV'), join(cache, 'jobs.json'), cache], { stdio: 'inherit' });
  const captured = JSON.parse(readFileSync(join(cache, 'index.json'), 'utf8')) as { rate: number; sounds: Record<string, Captured> };

  /** samples of the chip per tick, then halved */
  const at = (tick: number) => Math.floor(Math.floor(tick * RATE / captured.rate) / 2);
  const render = (s: Captured, ticks: number): Float32Array => {
    const w = readFileSync(join(cache, `${s.hash}.bin`)), chip = new Opl2(), clip: number[] = [];
    let p = 0, pair: number | null = null, made = 0;
    for (let tick = 0; tick < ticks; tick++) {
      for (; p < w.length && w.readUInt32LE(p) <= tick; p += 6) chip.write(w[p + 4]!, w[p + 5]!);
      for (const end = Math.floor((tick + 1) * RATE / captured.rate); made < end; made++) {
        const v = chip.sample();
        if (pair === null) pair = v;
        else { clip.push(pair + v); pair = null; }
      }
    }
    return Float32Array.from(clip);
  };

  const clips = new Map<string, { clip: Float32Array; loop: number | null } | null>();
  let peak = 0, looped = 0, endless = 0;
  for (const s of Object.values(captured.sounds)) {
    if (clips.has(s.hash)) continue;
    let clip = render(s, s.cut ? Math.min(s.ticks, ENDLESS_SECONDS * captured.rate) : s.ticks), loudest = 0;
    for (const v of clip) loudest = Math.max(loudest, Math.abs(v));
    if (loudest < 1e-3) { clips.set(s.hash, null); continue; }         // nothing is heard of it
    let end = clip.length;
    if (s.loop === null && !s.cut) while (end && Math.abs(clip[end - 1]!) < 1e-3) end--;
    clip = clip.subarray(0, end);
    if (s.loop !== null) looped++;
    if (s.cut) endless++;
    clips.set(s.hash, { clip, loop: s.loop !== null ? at(s.loop) / CLIP_RATE : s.cut ? 0 : null });
    peak = Math.max(peak, loudest);
  }
  // one scale for all, so that nothing is cut off and the pieces keep their balance
  let bytes = 0, written = 0;
  for (const [hash, c] of clips) if (c) {
    const wav = wavBytes(c.clip.map(v => v / peak), CLIP_RATE);
    writeFileSync(join(out, `${hash}.wav`), wav);
    bytes += wav.length; written++;
  }
  for (const [name, s] of Object.entries(captured.sounds)) {
    const [kind, file, id] = name.split(':');
    if (kind === 'e' && clips.get(s.hash)) (index.fm[file!] ??= {})[Number(id)] = [`${s.hash}.wav`, s.channel, s.priority, s.level];
  }
  for (const [n, m] of Object.entries(index.music)) {
    const s = captured.sounds[m.clip], c = s && clips.get(s.hash);
    if (!s || !c) { delete index.music[Number(n)]; continue; }
    m.clip = `${s.hash}.wav`;
    if (c.loop !== null) m.loop = c.loop;
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(index));
  console.log(`${samples} samples, ${written} FM clips (${(bytes / 1e6).toFixed(0)} MB) for ${files.length} files, ${looped} with a loop point, ${endless} endless without one (cut at ${ENDLESS_SECONDS} s) -> ${out} (FM scaled by 1/${peak.toFixed(2)})`);
}

if (rest) { rmSync(join(out, 'index.json'), { force: true }); effectsAndMusic(); }
if (voices) speech();
else rmSync(join(out, 'speech.json'), { force: true });
