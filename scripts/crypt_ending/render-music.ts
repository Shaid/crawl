/**
 * The Amiga epilogue's three songs as PCM files for the restored Windows demo (scripts/crypt_ending/ending.c), rendered offline from the user's own bcdfu by the
 * verified port of the game's player (tools/blackcrypt/remake/music.ts). Output is the user's game data: it goes into the gitignored test package only.
 *
 *   npx tsx scripts/crypt_ending/render-music.ts <bcdfu> <out dir>
 *
 * File: "BCPM", rate, loop start, loop end (u32 LE, bytes after the 16-byte header), then 16-bit stereo. The loop is found from the player's own chip writes: the smallest
 * period after which every tick writes the same again.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BcMusic, MedPlayer, MusicTimeline, fmtWrite, musicFile } from '../../tools/blackcrypt/remake/music';

const RATE = 22050, TICKS = 16000;
const [src, out] = process.argv.slice(2);
if (!src || !out) throw new Error('usage: render-music.ts <bcdfu> <out dir>');
const mf = musicFile(new Uint8Array(readFileSync(src)), 'bcdfu');
if (!mf) throw new Error('not the bcdfu this port knows');
mkdirSync(out, { recursive: true });

/** tick writes repeat from tick `s` on with period `p`; `at[k]` = the time of tick k in vertical blanks */
function loopOf(off: number): { s: number; p: number; at: number[] } {
  const line = new MusicTimeline(new MedPlayer(mf!.chip, 50)), ids = new Map<string, number>(), w: number[] = [], at: number[] = [];
  line.start(off); line.player.take();
  for (let k = 0; k < TICKS; k++) { line.tick(); at.push(line.t / line.E); const t = line.player.take().map(fmtWrite).join(' '); if (!ids.has(t)) ids.set(t, ids.size); w.push(ids.get(t)!); }
  for (let p = 24; p < TICKS / 2; p++) {
    let k = TICKS - p - 1; while (k >= 0 && w[k] === w[k + p]) k--;
    if (TICKS - p - 1 - k >= Math.max(2 * p, 400) || (k < 0)) return { s: k + 1, p, at };
  }
  throw new Error('no loop found');
}

for (const [k, name] of [['A', 'a'], ['B', 'b'], ['C', 'c']] as const) {
  const { s, p, at } = loopOf(mf.songs[k]!), frame = (tick: number) => Math.round(at[tick]! / 50 * RATE);
  // one tick into the repeat's second pass, so the notes that ring over the seam are in the loop when that is affordable; else the first pass
  const from = (at[s + 2 * p] ?? 1e9) < 50 * 240 ? s + p : s, a = frame(from), b = frame(from + p);
  const m = new BcMusic(mf.chip, 50); m.post({ at: 0, op: 'start', off: mf.songs[k]! });
  const l = new Float32Array(b), r = new Float32Array(b); m.render(l, r, RATE);
  const o = Buffer.alloc(16 + 4 * b); o.write('BCPM', 0, 'latin1'); o.writeUInt32LE(RATE, 4); o.writeUInt32LE(4 * a, 8); o.writeUInt32LE(4 * b, 12);
  let peak = 0;
  for (let i = 0; i < b; i++) for (const [c, x] of [[0, l[i]!], [2, r[i]!]] as const) { peak = Math.max(peak, Math.abs(x)); o.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x * 32767))), 16 + 4 * i + c); }
  writeFileSync(join(out, `ending-${name}.pcm`), o);
  console.log(`song ${k}: repeats every ${p} ticks from tick ${s}; ${(b / RATE).toFixed(1)} s, loop ${((b - a) / RATE).toFixed(1)} s, peak ${peak.toFixed(2)}, ${(o.length / 1e6).toFixed(1)} MB`);
}
