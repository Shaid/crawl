/**
 * The sounds of the closing program (`npm run lol:sound`, or `-- --finale-only`; needs `npm run lol:extract`). Which
 * ones it asks for is found by running the port of its sequence on the user's files with digital sound on (the requests
 * are the program's: `rules_oracle/finale.py`). Its score is played by the same driver as the game's, `ALFX.DRV` at 72
 * ticks a second (its driver table: code); the sample files are copied as they are. Everything goes into gitignored
 * `engine/sound/finale/`, with names of our own.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { wavBytes } from '../../remake/audio.ts';
import { ANSWERED, finale, type FinaleEnv } from '../finale.ts';
import { readFinaleData } from '../finale-data.ts';
import { readPak } from '../pak.ts';
import { packedString } from '../text.ts';
import { capture, CLIP_RATE, clipAt, renderClip, type Job } from './fm.ts';
import { vocRaw, wav8 } from './tables.ts';
import type { FinaleSoundIndex } from '../remake/sound.ts';

const ARCHIVES = ['FINALE.PAK', 'FINALE1.PAK', 'FINALE2.PAK'];
/** the score plays this long before the fade is measured; a piece is looked at for its loop this long */
const FADE_AT = 20 * 72, SECONDS = 360, ENDLESS_SECONDS = 180, EFFECT_SECONDS = 8;

/** what the program asks for, over the four champions */
function asked(files: Map<string, Uint8Array>, exe: Uint8Array) {
  const data = readFinaleData(exe), get = (n: string) => files.get(n.toUpperCase()) ?? new Uint8Array(0);
  const samples = new Set<string>(), scores = new Set<number>(), effects = new Set<number>(), scoreFiles = new Set<string>();
  for (let champion = 0; champion < 4; champion++) {
    const env: FinaleEnv = {
      champion, difficulty: 2, digital: true, now: 0, data, exists: n => files.has(n.toUpperCase()), script: get, text: get,
      string: n => packedString(get(data.files.texts), n) ?? new Uint8Array(0), fontHeight: () => 8,
    };
    const run = finale(env);
    // answers that let the program run to its last key: any sizes, no keys on the way, Escape at the end
    const answers: Record<string, number> = { openAnim: 1, animW: 8, animH: 8, bumpRate: 4 | (512 << 16), key: 27 };
    let answer = 0;
    for (let n = 0; n < 2_000_000; n++) {
      const r = run.next(answer);
      if (r.done) break;
      const [op, ...a] = r.value;
      if (op === 'loadSample') samples.add(String(a[1]).toUpperCase());
      else if (op === 'playScore') scores.add(a[0] as number);
      else if (op === 'effect' || op === 'playSound') effects.add(a[0] as number);
      else if (op === 'loadScore') scoreFiles.add(String(a[0]).toUpperCase());
      answer = ANSWERED.has(op) ? answers[op] ?? 0 : 0;
    }
  }
  return { samples, scores, effects, scoreFiles };
}

export function renderFinale(root: string): void {
  const program = join(root, 'build/cache/landsoflore/iso/DATA/ENG'), cache = join(root, 'build/cache/landsoflore/sound/finale');
  const out = join(root, 'public/assets/landsoflore/dosvga/engine/sound/finale');
  if (!existsSync(join(program, 'FINALE.EXE'))) { console.log('closing program not extracted (run `npm run lol:extract`): no sounds for it'); return; }
  mkdirSync(cache, { recursive: true });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const files = new Map<string, Uint8Array>();
  for (const a of ARCHIVES) for (const [n, b] of readPak(readFileSync(join(program, a)))) files.set(n.toUpperCase(), b);
  const want = asked(files, readFileSync(join(program, 'FINALE.EXE')));
  const index: FinaleSoundIndex = { score: {}, effects: {}, samples: {} };

  const missing: string[] = [];
  let n = 0;
  for (const name of want.samples) {
    const file = files.get(name), raw = file && vocRaw(file);
    if (!raw) { missing.push(name); continue; }
    const clip = `s${n++}.wav`;
    writeFileSync(join(out, clip), wav8(raw.bytes, raw.rate));
    index.samples[name] = `finale/${clip}`;
  }

  execFileSync('7z', ['e', '-y', `-o${cache}`, join(root, 'data/landsoflore/dosvga/GAME.DAT'), 'DATA/DRIVERS.PAK'], { stdio: 'ignore' });
  writeFileSync(join(cache, 'ALFX.DRV'), readPak(readFileSync(join(cache, 'DRIVERS.PAK'))).get('ALFX.DRV')!);
  // one score file (the program loads the same name twice); the driver table gives this driver the extension ADL
  if (want.scoreFiles.size !== 1) throw new Error(`${want.scoreFiles.size} score files asked for; one is expected`);
  const adl = join(cache, 'score.adl');
  writeFileSync(adl, files.get(`${[...want.scoreFiles][0]}.ADL`)!);
  const jobs: Job[] = [];
  for (const s of want.scores) {
    jobs.push([`m:${s}`, adl, s, SECONDS, 1, null]);
    // the fade is the file's program 1, played with loudness 0 over the running piece (`155b9`, code)
    jobs.push([`f:${s}`, adl, s, FADE_AT / 72 + 30, 0, null, [1, FADE_AT]]);
  }
  for (const e of want.effects) jobs.push([`e:${e}`, adl, e, EFFECT_SECONDS, 0]);
  const captured = capture(join(cache, 'ALFX.DRV'), jobs, cache);

  const clips = new Map<string, { clip: Float32Array; loop: number | null }>();
  let peak = 0;
  for (const [name, s] of Object.entries(captured.sounds)) {
    if (name.startsWith('f:') || clips.has(s.hash)) continue;
    let clip = renderClip(cache, s, captured.rate, s.cut ? Math.min(s.ticks, ENDLESS_SECONDS * captured.rate) : s.ticks);
    let end = clip.length;
    if (s.loop === null && !s.cut) while (end && Math.abs(clip[end - 1]!) < 1e-3) end--;
    clip = clip.subarray(0, end);
    for (const v of clip) peak = Math.max(peak, Math.abs(v));
    clips.set(s.hash, { clip, loop: s.loop !== null ? clipAt(s.loop, captured.rate) / CLIP_RATE : s.cut ? 0 : null });
  }
  let bytes = 0, m = 0;
  const written = new Map<string, string>();
  const write = (hash: string): string | null => {
    const c = clips.get(hash)!;
    if (!c.clip.length) return null;
    let file = written.get(hash);
    if (!file) {
      written.set(hash, file = `m${m++}.wav`);
      const wav = wavBytes(c.clip.map(v => v / (peak || 1)), CLIP_RATE);
      writeFileSync(join(out, file), wav);
      bytes += wav.length;
    }
    return `finale/${file}`;
  };
  const fades: number[] = [];
  for (const s of want.scores) {
    const piece = captured.sounds[`m:${s}`], faded = captured.sounds[`f:${s}`];
    if (!piece) continue;
    const clip = write(piece.hash), c = clips.get(piece.hash)!;
    if (!clip) continue;
    // how long the driver is busy after the fade's program starts
    const fade = faded && faded.ticks > FADE_AT && faded.ticks < FADE_AT + 30 * 72 ? (faded.ticks - FADE_AT) / captured.rate : undefined;
    if (fade !== undefined) fades.push(fade);
    index.score[s] = { clip, ...(c.loop !== null ? { loop: c.loop } : {}), ...(fade !== undefined ? { fade } : {}) };
  }
  for (const e of want.effects) {
    const s = captured.sounds[`e:${e}`], clip = s && write(s.hash);
    if (s && clip) index.effects[e] = clip;
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(index));
  console.log(`closing program: ${n} sample files${missing.length ? ` (${missing.length} not read)` : ''}, ${Object.keys(index.score).length} of ${want.scores.size} pieces, ${Object.keys(index.effects).length} of ${want.effects.size} effects, fades ${fades.map(f => f.toFixed(1)).join(' / ') || 'none measured'} s, ${(bytes / 1e6).toFixed(0)} MB of FM clips -> ${out}`);
}
