/**
 * Offline check of the music port (game-rules 30): renders the first seconds of each of the game's songs through music.ts (the ported MED player, Paula, the A500 filters)
 * from the user's own bcdfu / bcdfq into 16-bit stereo WAVs under build/bc-music/ (gitignored; never committed), and prints level statistics as a waveform sanity check.
 * Also the whole epilogue as the remake plays it (`epilogue-clicks.wav`, 22,050 Hz): the overlay's script run by EndingClock with a click every 8 s, its music calls and
 * fade frames posted to the player at their vertical blanks, 20 ms of audio per frame, plus a log of the calls with their times.
 * Usage: npx tsx tools/blackcrypt/remake/music-wav.ts [seconds=20] [data dir=data/blackcrypt/amiga]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BcMusic, musicFile } from './music';
import { EndingClock, endingFilesOk } from './ending';

const secs = Number(process.argv[2] ?? 20), dir = process.argv[3] ?? 'data/blackcrypt/amiga', out = 'build/bc-music', RATE = 48000;
mkdirSync(out, { recursive: true });
function wav(l: Float32Array, r: Float32Array): Uint8Array {
  const n = l.length, b = new Uint8Array(44 + 4 * n), d = new DataView(b.buffer);
  const s = (o: number, t: string) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
  s(0, 'RIFF'); d.setUint32(4, 36 + 4 * n, true); s(8, 'WAVE'); s(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 2, true);
  d.setUint32(24, RATE, true); d.setUint32(28, RATE * 4, true); d.setUint16(32, 4, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, 4 * n, true);
  const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < n; i++) { d.setInt16(44 + 4 * i, q(l[i]), true); d.setInt16(46 + 4 * i, q(r[i]), true); }
  return b;
}
const jobs: [string, string, 'bcdfu' | 'bcdfq', string][] = [['ending-song-A', 'bcdfu', 'bcdfu', 'A'], ['ending-song-C', 'bcdfu', 'bcdfu', 'C'], ['ending-song-B', 'bcdfu', 'bcdfu', 'B'], ['title-bcdfq', 'bcdfq', 'bcdfq', 'title']];
for (const [name, file, kind, song] of jobs) {
  const p = resolve(dir, file);
  if (!existsSync(p)) { console.log(`${name}: ${p} missing, skipped`); continue; }
  const mf = musicFile(new Uint8Array(readFileSync(p)), kind);
  if (!mf) { console.log(`${name}: ${file} not recognised`); continue; }
  const m = new BcMusic(mf.chip, 50);
  m.post({ at: 0, op: 'start', off: mf.songs[song] });
  const n = Math.round(secs * RATE), l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i += 4096) m.render(l.subarray(i, Math.min(n, i + 4096)), r.subarray(i, Math.min(n, i + 4096)), RATE);
  writeFileSync(`${out}/${name}.wav`, wav(l, r));
  let peak = 0, sum = 0, silent = 0, clip = 0, dc = 0;
  for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(l[i]), Math.abs(r[i])); peak = Math.max(peak, a); sum += l[i] * l[i] + r[i] * r[i]; dc += l[i] + r[i]; if (a < 1e-4) silent++; if (a >= 1) clip++; }
  console.log(`${name}: ${secs}s, ${m.line.ticks} ticks (latch ${m.player.latch}), peak ${peak.toFixed(3)}, rms ${Math.sqrt(sum / (2 * n)).toFixed(4)}, dc ${(dc / (2 * n)).toExponential(1)}, silent ${(100 * silent / n).toFixed(1)}%, clipped ${clip}`);
}

{
  const u = resolve(dir, 'bcdfu'), v = resolve(dir, 'bcdfv');
  const f = existsSync(u) && existsSync(v) ? { bcdfu: new Uint8Array(readFileSync(u)), bcdfv: new Uint8Array(readFileSync(v)) } : {};
  if (endingFilesOk(f)) {
    const R = 22050, k = new EndingClock(f, 'PAL'), mf = musicFile(f.bcdfu, 'bcdfu')!, m = new BcMusic(mf.chip, 50);
    const calls: string[] = [];
    const song = { m1: mf.songs.A, m3: mf.songs.B, m4: mf.songs.C } as const;
    k.onMusic = (e, vb) => { if (e !== 'fade') calls.push(`${(vb / 50).toFixed(2)}s ${e}`); if (e === 'fade') m.post({ at: vb, op: 'fade' }); else if (e === 'm5') m.post({ at: vb, op: 'stop' }); else m.post({ at: vb, op: 'start', off: song[e] }); };
    const L: Float32Array[] = [], Rr: Float32Array[] = [];
    let frames = 0;
    for (; frames < 20 * 60 * 50 && !k.done; frames++) {
      k.held = frames % 400 < 2; k.advance(20); m.syncTo(k.frames);
      const n = Math.round(((frames + 1) * R) / 50) - Math.round((frames * R) / 50), l = new Float32Array(n), r = new Float32Array(n);
      m.render(l, r, R); L.push(l); Rr.push(r);
    }
    const cat = (a: Float32Array[]) => { const o = new Float32Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
    const ll = cat(L), rr = cat(Rr);
    const b = wav(ll, rr); new DataView(b.buffer).setUint32(24, R, true); new DataView(b.buffer).setUint32(28, R * 4, true);
    writeFileSync(`${out}/epilogue-clicks.wav`, b);
    writeFileSync(`${out}/epilogue-calls.txt`, calls.join('\n') + '\n');
    console.log(`epilogue: ${(frames / 50).toFixed(1)}s, calls: ${calls.join(', ')}`);
  }
}
