/** The shell audio service with a fake AudioContext (no browser, no retail data): unlock, per-channel stealing, volume / mute, Paula rates, the hold resampler, WAV bytes. */
import { describe, it, expect } from 'vitest';
import { ShellAudio, holdPcm, paulaRate, paulaPan, wavBytes, type AudioContextLike, type BufferSourceLike, type AudioNodeLike } from './audio';
import { loadSettings, saveSettings } from './settings';
import { memoryKV } from './slots';

class FakeCtx implements AudioContextLike {
  currentTime = 1.5; sampleRate = 48000; state = 'suspended';
  sources: (BufferSourceLike & { startedAt?: number; stopped: boolean; dest: AudioNodeLike[] })[] = [];
  gains: { gain: { value: number } }[] = [];
  pans: { pan: { value: number } }[] = [];
  destination: AudioNodeLike = { connect: () => undefined };
  async resume() { this.state = 'running'; }
  createBuffer(_c: number, length: number, rate: number) { const d = new Float32Array(length); return { length, sampleRate: rate, getChannelData: () => d }; }
  createBufferSource() {
    const s = { buffer: null, onended: null, stopped: false, dest: [] as AudioNodeLike[], startedAt: undefined as number | undefined,
      connect(n: AudioNodeLike) { s.dest.push(n); return n; }, start(t?: number) { s.startedAt = t; }, stop() { s.stopped = true; } } as FakeCtx['sources'][number];
    this.sources.push(s); return s;
  }
  createGain() { const g = { gain: { value: 1 }, connect: () => undefined }; this.gains.push(g); return g; }
  createStereoPanner() { const p = { pan: { value: 0 }, connect: () => undefined }; this.pans.push(p); return p; }
}
const pcm = Int8Array.from([0, 64, 127, -128, -64, 1, 2, 3]);

describe('ShellAudio', () => {
  it('drops sounds until a user gesture unlocks it, then plays them on the asked channel', async () => {
    const fake = new FakeCtx(); const a = new ShellAudio(() => fake);
    expect(a.play({ channel: 0, pcm, rate: 3500, volume: 1 }).result).toBe('locked');
    expect(fake.sources.length).toBe(0);
    a.unlock(); await Promise.resolve();
    expect(a.unlocked).toBe(true);
    const r = a.play({ channel: 1, pcm, rate: 3500, volume: 0.5, pan: 1, delayMs: 100, tag: 't' });
    expect(r.result).toBe('played'); expect(fake.sources.length).toBe(1);
    expect(fake.sources[0].startedAt).toBeCloseTo(1.6, 6);
    expect(fake.pans[0].pan.value).toBe(1);
    expect(a.busy(1)).toBe(true);
    expect(a.log.at(-1)!.tag).toBe('t');
  });
  it('steals the channel like Paula: a new voice stops the old one on the same channel, other channels keep playing', async () => {
    const fake = new FakeCtx(); const a = new ShellAudio(() => fake); a.unlock(); await Promise.resolve();
    a.play({ channel: 2, pcm, rate: 3500, volume: 1 }); a.play({ channel: 3, pcm, rate: 3500, volume: 1 });
    a.play({ channel: 2, pcm, rate: 7000, volume: 1 });
    expect(fake.sources.map(s => s.stopped)).toEqual([true, false, false]);
    fake.sources[2].onended!(); expect(a.busy(2)).toBe(false); expect(a.busy(3)).toBe(true);
    // null control: an ended voice that was already replaced does not free the newer one
    a.play({ channel: 3, pcm, rate: 3500, volume: 1 }); fake.sources[1].onended!(); expect(a.busy(3)).toBe(true);
  });
  it('master volume and mute set the master gain; the voice volume scales the samples', async () => {
    const fake = new FakeCtx(); const a = new ShellAudio(() => fake, { volume: 0.25 }); a.unlock(); await Promise.resolve();
    expect(fake.gains[0].gain.value).toBe(0.25);
    a.setMuted(true); expect(fake.gains[0].gain.value).toBe(0); expect(a.play({ channel: 0, pcm, rate: 48000, volume: 1 }).result).toBe('muted');
    a.setMuted(false); a.setVolume(3); expect(fake.gains[0].gain.value).toBe(1);
    a.play({ channel: 0, pcm, rate: 48000, volume: 0.5 });
    const data = fake.sources.at(-1)!.buffer!.getChannelData(0);
    expect(Array.from(data)).toEqual(Array.from(pcm).map(b => (b / 128) * 0.5));
  });
  it('no AudioContext available: unlock is a no-op and every voice is logged as locked', () => {
    const a = new ShellAudio(() => null); a.unlock();
    expect(a.play({ channel: 0, pcm, rate: 3500, volume: 1 }).result).toBe('locked');
  });
});

describe('ShellAudio streams (a title\'s music)', () => {
  const ramp = () => { let n = 0; const calls: number[] = []; return { calls, src: { render(l: Float32Array, r: Float32Array, rate: number) { calls.push(rate); for (let i = 0; i < l.length; i++) { l[i] = (n % 100) / 100; r[i] = -l[i]; n++; } } } }; };
  it('pulls nothing while locked; once unlocked, schedules chunks back to back up to the lead, through the master gain', async () => {
    const fake = new FakeCtx(); const a = new ShellAudio(() => fake, { every: null });
    const { calls, src } = ramp();
    const h = a.stream(src, { tag: 'music', leadMs: 200, chunk: 4800 });
    expect(calls.length).toBe(0); expect(h.active).toBe(true);
    a.unlock(); await Promise.resolve(); a.pump();
    // 4800 frames = 0.1 s at 48 kHz: start at 1.52, chunks until 1.5 + 0.2 is covered
    expect(calls).toEqual([48000, 48000]);
    expect(fake.sources.map(s => s.startedAt)).toEqual([1.52, 1.62].map(x => expect.closeTo(x, 9)));
    expect(fake.sources.every(s => (s.dest[0] as unknown) === fake.gains[0])).toBe(true);
    fake.currentTime = 1.65; a.pump(); expect(calls.length).toBe(4);   // 1.72 -> 1.82 -> 1.92 covers 1.85
    // null control: nothing new while the lead is covered
    a.pump(); expect(calls.length).toBe(4);
    a.setMuted(true); expect(fake.gains[0].gain.value).toBe(0);
  });
  it('an underrun resumes a little ahead of the clock; stop ends the stream and its scheduled chunks', async () => {
    const fake = new FakeCtx(); const a = new ShellAudio(() => fake, { every: null }); a.unlock(); await Promise.resolve();
    const { calls, src } = ramp(); const h = a.stream(src, { leadMs: 100, chunk: 4800 });
    fake.currentTime = 10; a.pump();
    expect(fake.sources.at(-1)!.startedAt).toBeCloseTo(10.02, 9);
    const n = calls.length; h.stop(); expect(h.active).toBe(false);
    expect(fake.sources.every(s => s.stopped)).toBe(true);
    fake.currentTime = 20; a.pump(); expect(calls.length).toBe(n);
  });
  it('the pump timer runs while a stream is open and is cancelled with the last one', () => {
    let live = 0; const every = () => { live++; return () => { live--; }; };
    const a = new ShellAudio(() => new FakeCtx(), { every });
    const h1 = a.stream(ramp().src), h2 = a.stream(ramp().src);
    expect(live).toBe(1); h1.stop(); expect(live).toBe(1); h2.stop(); expect(live).toBe(0);
  });
});

describe('Paula helpers and the hold resampler', () => {
  it('rate = clock / period for PAL and NTSC; hard stereo 0 / 3 left, 1 / 2 right', () => {
    expect(paulaRate(1012)).toBeCloseTo(3504.84, 1); expect(paulaRate(1012, 'NTSC')).toBeCloseTo(3537.1, 1); expect(paulaRate(0)).toBe(0);
    expect([0, 1, 2, 3].map(paulaPan)).toEqual([-1, 1, 1, -1]);
  });
  it('holds each byte for outRate / rate output samples (zero-order hold, signed bytes)', () => {
    const out = holdPcm([0x7f, 0x80, 0x01], 1000, 4000);
    expect(out.length).toBe(12);
    expect(Array.from(out.slice(0, 4))).toEqual([127 / 128, 127 / 128, 127 / 128, 127 / 128]);
    expect(out[4]).toBe(-1); expect(out[11]).toBe(1 / 128);
    expect(holdPcm([], 1000, 4000).length).toBe(0);
  });
  it('writes a valid 16-bit mono WAV', () => {
    const w = wavBytes(Float32Array.from([0, 0.5, -1]), 8000);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe('RIFF'); expect(w.length).toBe(44 + 6);
    const d = new DataView(w.buffer); expect(d.getUint32(24, true)).toBe(8000); expect(d.getInt16(46, true)).toBe(16384); expect(d.getInt16(48, true)).toBe(-32768);
  });
});

describe('settings: muted persists with the volume', () => {
  it('round-trips and defaults to not muted', () => {
    const kv = memoryKV(); expect(loadSettings(kv).muted).toBe(false);
    saveSettings(kv, { ...loadSettings(kv), muted: true, volume: 0.3 }); expect(loadSettings(kv)).toMatchObject({ muted: true, volume: 0.3 });
  });
});
