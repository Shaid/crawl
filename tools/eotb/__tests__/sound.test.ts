/** The clip player's rules, on made-up clips. */
import { describe, it, expect } from 'vitest';
import { EotbMixer, distanceGain, wavSamples, type Clip } from '../remake/sound.ts';
import { wavBytes } from '../../remake/audio.ts';

const clip = (channels: Record<number, number>, top = 0, n = 1000): Clip => ({ entry: { file: 'x', ms: 1, channels, top, priority: channels[top] ?? 0, level: 0x1f }, pcm: new Float32Array(n).fill(0.5) });
const mixer = () => new EotbMixer(100, new Map([[1, clip({ 0: 20 })], [2, clip({ 0: 10 })], [3, clip({ 0: 20, 1: 20 })], [4, clip({ 1: 30 }, 1)]]));
const sounds = (m: EotbMixer) => m.voices.map(v => v.sound).sort();

describe('EOB1 sounds in play', () => {
  it('a sound takes a voice unless what runs there ranks higher', () => {
    const m = mixer();
    m.request(1); m.request(2);
    expect(sounds(m)).toEqual([1]);
    m.request(3);
    expect(sounds(m)).toEqual([3]);
    m.request(4);                       // takes one of its two voices: it goes on with the other
    expect(sounds(m)).toEqual([3, 4]);
    m.request(1);
    expect(sounds(m)).toEqual([1, 4]);
  });
  it('a request by distance sounds the one before it, and nothing from 16 squares', () => {
    const m = mixer();
    m.request(1, 3);
    expect(m.voices.length).toBe(0);
    m.request(2, 16);
    expect(sounds(m)).toEqual([1]);
    expect(m.voices[0]!.gain).toBeCloseTo(distanceGain(3, 0x1f), 9);
    m.request(4, 0);
    expect(sounds(m)).toEqual([1]);
  });
  it('the end of a pass lets the stored sound out, once and at its own distance', () => {
    const m = mixer();
    m.request(1, 3); m.request(4, 5);
    expect(sounds(m)).toEqual([1]);
    m.flush();
    expect(m.started.map(s => s.sound)).toEqual([1, 4]);
    expect(m.started[1]!.gain).toBeCloseTo(distanceGain(5, 0x1f), 9);
    m.flush(); m.flush();
    expect(m.started.length).toBe(2);
    m.request(2, 16); m.flush();
    expect(m.started.length).toBe(2);
  });
  it('further is quieter: 0.75 dB for each step the level is raised', () => {
    expect(distanceGain(0, 0)).toBe(1);
    expect(distanceGain(1, 0)).toBe(1);
    expect(20 * Math.log10(distanceGain(9, 0x1f))).toBeCloseTo(-0.75 * 16, 6);
  });
  it('the stream plays a clip once and then is silent', () => {
    const m = mixer(), l = new Float32Array(600), r = new Float32Array(600);
    m.request(1);
    m.render(l, r, 100);
    expect(l[10]).toBeCloseTo(0.5, 6);
    m.render(l, r, 100);
    expect(l[599]).toBe(0);
    expect(m.voices.length).toBe(0);
  });
  it('reads the clips as they are written', () => {
    const b = wavBytes(Float32Array.from([0, 0.5, -0.5]), 100);
    expect([...wavSamples(b.buffer as ArrayBuffer)]).toEqual([0, 0.5, -0.5]);
  });
});
