/**
 * `npx tsx tools/mm3/sound/render.ts`: two songs and three effects from the user's files as WAV into the gitignored
 * build/mm3-remake/sound/, with their loudness. What is heard is our model of the four channels, not a recording.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Mm3Sound, SONG_FILES, type SoundSet } from './director.ts';

const root = new URL('../../../', import.meta.url);
const data = (n: string) => new URL(`data/mm3/amiga/${n}`, root);
const RATE = 48000;

const set: SoundSet = {
  exe: new Uint8Array(readFileSync(data('Might&MagicIII'))),
  files: new Map(SONG_FILES.filter(n => existsSync(data(n))).map(n => [n, new Uint8Array(readFileSync(data(n)))])),
};
const out = new URL('build/mm3-remake/sound/', root);
mkdirSync(out, { recursive: true });

function wav(l: Float32Array, r: Float32Array): Uint8Array {
  const b = Buffer.alloc(44 + 4 * l.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 4 * l.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(4 * l.length, 40);
  const clip = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < l.length; i++) { b.writeInt16LE(clip(l[i]!), 44 + 4 * i); b.writeInt16LE(clip(r[i]!), 46 + 4 * i); }
  return b;
}
const db = (x: number) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : '-inf');
/** peak, RMS over the sounding tenths of a second, and samples at or over full scale */
function measure(l: Float32Array, r: Float32Array) {
  let peak = 0, sum = 0, n = 0, over = 0;
  for (let at = 0; at < l.length; at += RATE / 10) {
    let s = 0, c = 0;
    for (let i = at; i < Math.min(l.length, at + RATE / 10); i++) {
      for (const x of [l[i]!, r[i]!]) { const a = Math.abs(x); if (a > peak) peak = a; if (a >= 1) over++; s += x * x; c++; }
    }
    if (s / c > 1e-6) { sum += s; n += c; }
  }
  return { peak, rms: Math.sqrt(n ? sum / n : 0), over };
}
function render(s: Mm3Sound, seconds: number) {
  const l = new Float32Array(Math.round(seconds * RATE)), r = new Float32Array(l.length);
  s.render(l, r, RATE);
  if (s.broken) throw new Error(s.broken);
  return [l, r] as const;
}
function report(name: string, [l, r]: readonly [Float32Array, Float32Array], write = true) {
  const m = measure(l, r);
  console.log(`${name}: peak ${db(m.peak)} dBFS, RMS ${db(m.rms)} dBFS, ${m.over} samples at full scale`);
  if (write) writeFileSync(new URL(name, out), wav(l, r));
}

// every song, measured; the map's first and the tavern's are written
const fresh = (music = true) => new Mm3Sound(set, { music, dice: () => 0 });
const probe = fresh();
const keep = new Map([[probe.tables.mapSong(1), 'song-map1'], [probe.tables.services.tavern, 'song-tavern']]);
for (const file of SONG_FILES.filter(n => set.files.has(n) && n !== probe.tables.effectsFile && n !== 'jaws.mx')) {
  const s = fresh();
  // the song is named through the scene's own path: the theme is what a dead party is left with
  s.song = file;
  (s as unknown as { load(): void }).load();
  const pcm = render(s, 30);
  report(keep.has(file) ? `${keep.get(file)}.wav` : `(${file})`, pcm, keep.has(file));
}
// three effects with the music off, as the program has them then (fx.mx)
for (const [n, name] of [[7, 'step'], [20, 'deal'], [21, 'refused']] as const) {
  const s = fresh(false);
  s.setScene({ map: 1, service: null, dead: false });
  s.effect(n);
  report(`effect-${n}-${name}.wav`, render(s, 1.5));
}
// music and effects together: the loudest case tried
const s = fresh();
s.setScene({ map: 1, service: null, dead: false });
const all: [Float32Array, Float32Array][] = [];
for (let i = 0; i < 40; i++) { s.effect([7, 8, 20, 21, 25, 36, 55, 255][i % 8]!); all.push([...render(s, 0.5)] as [Float32Array, Float32Array]); }
const join = (k: 0 | 1) => { const b = new Float32Array(all.reduce((n, p) => n + p[k].length, 0)); let at = 0; for (const p of all) { b.set(p[k], at); at += p[k].length; } return b; };
report('(music with effects, 20 s)', [join(0), join(1)], false);
