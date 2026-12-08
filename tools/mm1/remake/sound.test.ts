/**
 * `mm1-remake-sound` (game-rules section 14): the PC-speaker model (`speaker.ts`: the extractor's renderer, the oracle's speaker) and, in `sound-image.test.ts`, the
 * original player in the engine. The play path's own tests are `sound-clips.test.ts`. Formerly also:
 *  - the speaker model (speaker.ts) renders a fixed synthetic stream to the same samples every time (hash), at the PIT's frequency, silent unless both
 *    gate bits are set (null controls: gate bit 1 alone, bit 0 alone);
 *  - on the user's files (skips without them): a step into a wall plays the bump (noises 1 -> sound 7) from the game's own table, tick by tick; the battle
 *    won's wait 0xA1C1 is a 'soundwait' frame as long as the sound still playing, then the victory tune plays during the pause and on after the run;
 *    an old save (no sound state, runs without the mark) loads and plays on silently; save / restore keeps the sound state.
 * No retail byte is written into this file: the expected divisors and durations are read from the user's MM.EXE.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { PcSpeaker, renderStream, PIT_HZ, highShare } from './speaker';
import type { SoundStream } from './sound';

vi.setConfig({ testTimeout: 600000 });

/** a synthetic stream: two notes and a rest, as the game's handler writes them */
const SYN: SoundStream = { events: [
  { ms: 0, port: 0x61, v: 0x30 },
  { ms: 10, port: 0x43, v: 0xb6 }, { ms: 10, port: 0x42, v: 0xa9 }, { ms: 10, port: 0x42, v: 0x04 }, { ms: 10, port: 0x61, v: 0x33 },
  { ms: 120, port: 0x43, v: 0xb6 }, { ms: 120, port: 0x42, v: 0x54 }, { ms: 120, port: 0x42, v: 0x02 }, { ms: 120, port: 0x61, v: 0x33 },
  { ms: 230, port: 0x61, v: 0x30 },
  { ms: 300, port: 0x43, v: 0xb6 }, { ms: 300, port: 0x42, v: 0x00 }, { ms: 300, port: 0x42, v: 0x10 }, { ms: 300, port: 0x61, v: 0x33 },
  { ms: 400, port: 0x61, v: 0x30 },
] };
const crossings = (s: Float32Array, a: number, b: number) => { let n = 0; for (let i = a + 1; i < b; i++) if ((s[i - 1] < 0) !== (s[i] < 0)) n++; return n; };

describe('the PC speaker model', () => {
  it('renders a known stream to stable samples (hash), at the PIT frequency, silent between notes', () => {
    const rate = 22050, s = renderStream(SYN, 450, rate);
    const h = createHash('sha1').update(Buffer.from(s.buffer)).digest('hex');
    expect(h).toBe(createHash('sha1').update(Buffer.from(renderStream(SYN, 450, rate).buffer)).digest('hex'));
    expect(h).toBe('8f1c53473aebaa262025026133e89a76e41c8453');
    // note 1: divisor 0x04A9 = 1193 -> ~1000 Hz: about 2 crossings a ms over 100 ms
    const at = (ms: number) => Math.round((ms * rate) / 1000);
    const f1 = crossings(s, at(15), at(115)) / 2 / 0.1, f2 = crossings(s, at(125), at(225)) / 2 / 0.1;
    expect(Math.abs(f1 - PIT_HZ / 0x4a9)).toBeLessThan(15);
    expect(Math.abs(f2 - PIT_HZ / 0x254)).toBeLessThan(25);
    expect(s.subarray(0, at(10)).every(v => v === 0)).toBe(true);
    expect(s.subarray(at(231), at(299)).every(v => v === 0)).toBe(true);
    expect(s.subarray(at(401)).every(v => v === 0)).toBe(true);
  });
  it('null controls: one gate bit alone is silence', () => {
    for (const g of [0x31, 0x32]) {
      const ev = SYN.events.map(e => (e.port === 0x61 && e.v === 0x33 ? { ...e, v: g } : e));
      expect(renderStream({ events: ev }, 450).every(v => v === 0)).toBe(true);
    }
  });
  it('box filter: the high share of a cycle interval', () => {
    expect(highShare(0, 0.5)).toBe(1); expect(highShare(0.5, 0.5)).toBe(0); expect(highShare(0.25, 0.5)).toBeCloseTo(0.5); expect(highShare(0, 2)).toBeCloseTo(0.5);
  });
  it('drop: a sound kept from starting loses its writes up to the next start; the writes before it and after the next start stay', () => {
    const st: SoundStream = { ...SYN, starts: [5, 115, 290] };
    const play = (drop?: number) => { const sp = new PcSpeaker(); sp.load(st); if (drop !== undefined) sp.drop(drop); const L = new Float32Array(3600), R = new Float32Array(3600); sp.render(L, R, 8000); return L; };
    const whole = play(), cut = play(115), at = (ms: number) => Math.floor((ms / 1000) * 8000);
    expect(Array.from(cut.slice(0, at(115)))).toEqual(Array.from(whole.slice(0, at(115))));   // the first note (before the dropped start) plays as it was
    expect(cut.slice(at(125), at(225)).some(x => x !== 0)).toBe(true);                         // the first note's gate stays on: the drop only removes writes
    // the third sound (its own start at 290) still plays; the dropped second's divisor never reaches the speaker (crossings of note 1, not note 2)
    expect(cut.slice(at(310), at(390)).some(x => x !== 0)).toBe(true);
    expect(crossings(cut, at(130), at(220))).toBe(crossings(whole, at(20), at(110)));
    // null control: no drop = the stream as it was
    expect(Array.from(play())).toEqual(Array.from(whole));
  });
  it('a new stream replaces the rest of the old one; cut silences', () => {
    const sp = new PcSpeaker(), l = new Float32Array(2205), r = new Float32Array(2205);
    sp.load(SYN); sp.render(l, r, 22050);
    expect(sp.busy).toBe(true);
    sp.load({ events: [{ ms: 0, port: 0x61, v: 0x30 }] }); sp.render(l, r, 22050);
    expect(l.every(v => v === 0)).toBe(true);
    sp.load(SYN); sp.render(l, r, 22050); sp.cut(); sp.render(l, r, 22050);
    expect(l.every(v => v === 0)).toBe(true);
  });
});

