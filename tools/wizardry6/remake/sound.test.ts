/**
 * The shell's W6 sound player (remake/sound.ts) on made-up section-9 records and sample files: the start-up load, the voice a sound becomes (bytes,
 * rate, volume, channel), the waits of flag bit 0 as start delays, flag bit 1's drop while busy, the setting byte, the sample loaders and slot 14,
 * and silence without files. The routines themselves are checked against the game in __tests__/sound.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { Voice } from '../../remake/audio';
import { W6SoundPlayer, stripSound, type W6SoundFiles } from './sound';
import { PERIOD_CLOCK, soundFile } from '../sound';

/** record: +2 alias, +4 length, +8 rate word, +10 volume, +11 flags */
function rec(len: number, w: number, vol: number, flags: number, alias = 0): Uint8Array {
  const b = new Uint8Array(12);
  b[2] = alias >> 8; b[3] = alias & 0xff;
  b[4] = (len >>> 24) & 0xff; b[5] = (len >> 16) & 0xff; b[6] = (len >> 8) & 0xff; b[7] = len & 0xff;
  b[8] = w >> 8; b[9] = w & 0xff; b[10] = vol; b[11] = flags;
  return b;
}
function world(): { files: W6SoundFiles; recs: Map<number, Uint8Array>; bytes: Map<string, Uint8Array> } {
  const recs = new Map<number, Uint8Array>(), bytes = new Map<string, Uint8Array>();
  for (let k = 0; k < 20; k++) {
    const len = k === 1 ? 0 : 100 + 10 * k;
    recs.set(k, rec(len, 126, k === 3 ? 128 : 40, k === 0 ? 1 : k === 2 ? 2 : 0, k === 1 ? 0 : 0));
    if (len) bytes.set(soundFile(k), Uint8Array.from({ length: len }, (_, i) => (i * 7 + k) & 0xff));
  }
  return { files: { record: k => recs.get(k) ?? new Uint8Array(12), file: n => bytes.get(n) }, recs, bytes };
}
class Out {
  voices: Voice[] = []; stops: (number | undefined)[] = [];
  play(v: Voice) { this.voices.push(v); }
  stop(ch?: number) { this.stops.push(ch); }
  rate(p: number) { return 3546895 / p; }
}

describe('W6 sound player (shell)', () => {
  it('loads sounds 0..13 at start-up and plays a record as one voice: bias-removed bytes, rate, volume, the game channel', () => {
    const w = world(), out = new Out();
    let t = 0;
    const p = new W6SoundPlayer(w.files, out, () => t).init();
    expect(p.error).toBeNull();
    expect(p.dev.slots.slice(0, 14).map(s => s.len)).toEqual([100, 0, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210, 220, 230]);
    p.play(4);
    const v = out.voices[0]!;
    expect(v.pcm.length).toBe(140);
    expect(Array.from(v.pcm).slice(0, 3)).toEqual([((4 - 0x80) << 24) >> 24, ((11 - 0x80) << 24) >> 24, ((18 - 0x80) << 24) >> 24]);
    const period = Math.floor(PERIOD_CLOCK / (0x4000 - (126 << 6)));
    expect(v.rate).toBeCloseTo(3546895 / period);
    expect(v.volume).toBeCloseTo(40 / 64);
    expect(v.delayMs).toBe(0);
    p.play(3);
    expect(out.voices[1]!.volume).toBe(63 / 64);   // 128 plays as 63
    expect(out.stops.length).toBe(1);              // the request in flight is aborted first
    t = 1;
  });

  it('flag bit 0 waits: the next sound starts after the first ends (rounded up to a 20 ms tick); flag bit 1 is dropped while one plays', () => {
    const w = world(), out = new Out();
    const p = new W6SoundPlayer(w.files, out, () => 0).init();
    p.play(0);                                      // flags 1, 100 bytes
    p.play(5);
    const ms0 = (1000 * 100) / out.rate(Math.floor(PERIOD_CLOCK / (0x4000 - (126 << 6))));
    expect(out.voices[1]!.delayMs).toBe(Math.ceil(ms0 / 20) * 20);
    const q = new W6SoundPlayer(w.files, out, () => 0).init();
    out.voices.length = 0;
    q.play(5); q.play(2);                           // 2 has flags 2: 5 is still playing
    expect(out.voices.length).toBe(1);
  });

  it('the setting byte: 5 is silent, 2 skips sounds 10..12, 3 halves the volume', () => {
    const w = world(), out = new Out();
    const p = new W6SoundPlayer(w.files, out, () => 0).init();
    p.setMode(5); p.play(4); expect(out.voices.length).toBe(0);
    p.setMode(2); p.play(11); expect(out.voices.length).toBe(0); p.play(4); expect(out.voices.length).toBe(1);
    p.setMode(3); p.play(6); expect(out.voices[1]!.volume).toBe(20 / 64);
  });

  it('a sample loader puts record n and its file into slot 14; sound 14 plays it', () => {
    const w = world(), out = new Out();
    const p = new W6SoundPlayer(w.files, out, () => 0).init();
    p.load(17);
    expect(p.dev.sample).toBe(17);
    expect(p.dev.slots[14]!.len).toBe(270);
    p.play(14);
    expect(out.voices[0]!.pcm.length).toBe(270);
  });

  it('is silent without the files (no throw)', () => {
    const out = new Out();
    const p = new W6SoundPlayer({ record: () => rec(50, 126, 40, 0), file: () => undefined }, out, () => 0).init();
    expect(p.error).toMatch(/SOUND00\.SND/);
    p.play(0); p.load(20);
    expect(out.voices.length).toBe(0);
  });

  it('LAB_07A9\'s sounds: a bump with "ouch" (0x7e4) and locked doors play 2, other bump messages 0', () => {
    expect(stripSound('bump', 0x7e4)).toBe(2);
    expect(stripSound('bump', 0x7e6)).toBe(0);
    expect(stripSound('locked', 0x7e5)).toBe(2);
  });
});
