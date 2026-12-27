/**
 * What the program's sound requests stand for, read from the user's `MAIN.EXE` (read, not compared with a running game;
 * `067a` +0x003e, +0x0417, +0x0649). An effect number names a sample of `VOC.PAK` when its entry has a name and the
 * file is there; otherwise it is a sound of the FM driver. A music number (from 250) names a level's `.ADL` file and a
 * sound number in it. Also the reading of the samples (Creative Voice files, unpacked 8-bit PCM only).
 */

/** file offset of the sound tables' segment */
const TABLES = 0x3800 + 0x26a4 * 16;
export const MUSIC_FIRST = 0xfa;

const s16 = (b: Uint8Array, at: number) => ((b[at]! | (b[at + 1]! << 8)) << 16) >> 16;

/** the sample's name of effect `id`, or null (none: the FM driver plays it) */
export function sampleName(exe: Uint8Array, id: number): string | null {
  const index = s16(exe, TABLES + 0x9e2 + 4 * id);
  if (index < 0) return null;
  let name = '';
  for (let i = 0; i < 10; i++) { const c = exe[TABLES + 0xf0 + 10 * index + i]!; if (!c) break; name += String.fromCharCode(c); }
  // (names that start so are passed over by the program)
  return !name || name.startsWith('X') || name.startsWith('EM') ? null : name.toUpperCase();
}

/** the music list: entry n stands for the number 250 + n. It ends at the first entry that names no possible file */
export function musicList(exe: Uint8Array): { file: string; sound: number }[] {
  const list: { file: string; sound: number }[] = [];
  for (let at = TABLES; at + 3 <= exe.length; at += 3) {
    const level = exe[at]!, letter = String.fromCharCode(exe[at + 1]!).toUpperCase();
    if (level < 1 || level > 99 || !/[A-E]/.test(letter)) break;
    list.push({ file: `LORE${String(level).padStart(2, '0')}${letter}.ADL`, sound: exe[at + 2]! });
  }
  return list;
}

/** the samples of a Creative Voice file as -1..1, and their rate; null when it is not one, or is packed */
export function vocSamples(data: Uint8Array): { samples: Float32Array; rate: number } | null {
  if (String.fromCharCode(...data.subarray(0, 19)) !== 'Creative Voice File') return null;
  const parts: Uint8Array[] = [];
  let rate = 0;
  for (let p = data[20]! | (data[21]! << 8); p + 4 <= data.length && data[p];) {
    const type = data[p]!, length = data[p + 1]! | (data[p + 2]! << 8) | (data[p + 3]! << 16), body = data.subarray(p + 4, p + 4 + length);
    if (type === 1) {                       // a sound block: rate byte, packing byte, samples
      if (body[1] !== 0) return null;
      rate = Math.round(1000000 / (256 - body[0]!));
      parts.push(body.subarray(2));
    } else if (type === 2) parts.push(body);
    p += 4 + length;
  }
  if (!rate) return null;
  const samples = new Float32Array(parts.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of parts) for (const v of b) samples[at++] = (v - 128) / 128;
  return { samples, rate };
}
