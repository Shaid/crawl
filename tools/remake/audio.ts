/**
 * The shell's audio service, title-blind: plays signed 8-bit PCM (the user's own sample bytes, handed in by a title at runtime) through WebAudio on a fixed set of
 * channels with per-channel voice stealing (a new sound on a channel cuts the one playing there, as on the Amiga's four Paula channels), a master volume and a mute.
 * The context is created and resumed on the first user gesture (`unlock`; browsers keep audio suspended until then); sounds asked for before that are dropped and
 * logged as `locked`. DOM-free apart from the AudioContext the page's factory supplies, so it is tested with a fake context (audio.test.ts).
 *
 * Resampling: the PCM is held sample-for-sample (zero-order hold, the way Paula's DAC holds each byte for `period` clocks) into a buffer at the context's own rate,
 * so the output does not depend on the browser's resampler. No Amiga output filter is modelled (the A500 LED low-pass is not emulated: hyp, inaudible to the tests).
 */
import type { Region } from './registry';

/** the subset of the WebAudio API the service uses (a real AudioContext satisfies it) */
export interface AudioParamLike { value: number; setValueAtTime?(v: number, t: number): unknown }
export interface AudioNodeLike { connect(n: AudioNodeLike): unknown; disconnect?(): unknown }
export interface AudioBufferLike { getChannelData(ch: number): Float32Array; readonly length: number; readonly sampleRate: number }
export interface BufferSourceLike extends AudioNodeLike { buffer: AudioBufferLike | null; start(when?: number): void; stop(when?: number): void; onended: (() => void) | null }
export interface AudioContextLike {
  readonly currentTime: number; readonly sampleRate: number; readonly state: string; readonly destination: AudioNodeLike;
  resume(): Promise<void>; close?(): Promise<void>;
  createBuffer(channels: number, length: number, rate: number): AudioBufferLike;
  createBufferSource(): BufferSourceLike;
  createGain(): AudioNodeLike & { gain: AudioParamLike };
  createStereoPanner?(): AudioNodeLike & { pan: AudioParamLike };
}

/** one sound to play */
export interface Voice {
  /** the channel (0 .. channels-1); a voice on a busy channel stops the one playing there */
  channel: number;
  /** signed 8-bit PCM (Int8Array, or bytes read as two's complement) */
  pcm: ArrayLike<number>;
  /** the PCM's own rate in Hz (Amiga: `paulaRate(period)`) */
  rate: number;
  /** 0..1 before the master volume (Amiga: AUDxVOL / 64) */
  volume: number;
  /** -1 left .. 1 right (Amiga: channels 0 / 3 left, 1 / 2 right) */
  pan?: number;
  /** start this long after now (a title's own timing, e.g. a sound inside an animation) */
  delayMs?: number;
  /** free text for the debug log */
  tag?: string;
}
/** a pull source of stereo PCM (a title's music player): fills both arrays (same length) with samples at `rate`, in order, each call continuing the last */
export interface StreamSource { render(left: Float32Array, right: Float32Array, rate: number): void }
/** a running stream */
export interface StreamHandle { stop(): void; readonly active: boolean; readonly tag?: string; /** context seconds scheduled so far */ readonly scheduled: number }
/** what the service did with a voice (the debug log; `window.__crawlAudio.log` in the shell page) */
export interface Played { at: number; channel: number; samples: number; rate: number; volume: number; pan: number; delayMs: number; tag?: string; result: 'played' | 'locked' | 'muted' | 'empty' }

/** the Amiga's Paula clocks; sample rate = clock / period */
export const PAULA_CLOCK: Record<Region, number> = { PAL: 3546895, NTSC: 3579545 };
export const paulaRate = (period: number, region: Region = 'PAL') => (period > 0 ? PAULA_CLOCK[region] / period : 0);
/** the hard stereo of the four Paula channels */
export const paulaPan = (ch: number) => (ch === 0 || ch === 3 ? -1 : 1);

/** zero-order hold of signed 8-bit PCM at `rate` into floats at `outRate`, times `gain` (pure; the WAV check and the tests use it too) */
export function holdPcm(pcm: ArrayLike<number>, rate: number, outRate: number, gain = 1): Float32Array {
  if (!(rate > 0) || pcm.length === 0) return new Float32Array(0);
  const n = Math.max(1, Math.round((pcm.length * outRate) / rate));
  const out = new Float32Array(n), step = rate / outRate;
  for (let i = 0; i < n; i++) { const b = pcm[Math.min(pcm.length - 1, Math.floor(i * step))]; out[i] = (((b << 24) >> 24) / 128) * gain; }
  return out;
}

export class ShellAudio {
  readonly channels: number;
  region: Region;
  /** the last 64 voices (newest last) */
  readonly log: Played[] = [];
  private ctx: AudioContextLike | null = null;
  private master: (AudioNodeLike & { gain: AudioParamLike }) | null = null;
  private live: (BufferSourceLike | null)[];
  private vol: number; private mute: boolean;
  private readonly make: () => AudioContextLike | null;
  /** `make` builds the context on the first unlock (null = no audio available) */
  private readonly streams: { src: StreamSource; next: number; live: BufferSourceLike[]; active: boolean; tag?: string; lead: number; chunk: number }[] = [];
  private readonly every: ((fn: () => void, ms: number) => () => void) | null;
  private cancelPump: (() => void) | null = null;
  /** `every` drives the stream pump (default: setInterval when there is one; null = the caller calls `pump`) */
  constructor(make: () => AudioContextLike | null, o: { channels?: number; region?: Region; volume?: number; muted?: boolean; every?: ((fn: () => void, ms: number) => () => void) | null } = {}) {
    this.make = make; this.channels = o.channels ?? 4; this.region = o.region ?? 'PAL';
    this.every = o.every !== undefined ? o.every : typeof setInterval === 'function' ? (fn, ms) => { const h = setInterval(fn, ms); return () => clearInterval(h); } : null;
    this.vol = clamp01(o.volume ?? 0.8); this.mute = !!o.muted;
    this.live = new Array(this.channels).fill(null);
  }
  /** call from a user gesture (pointer / key): creates and resumes the context */
  unlock(): void {
    if (!this.ctx) {
      try { this.ctx = this.make(); } catch { this.ctx = null; }
      if (!this.ctx) return;
      this.master = this.ctx.createGain(); this.master.gain.value = this.gain(); this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
  }
  get unlocked() { return !!this.ctx && this.ctx.state === 'running'; }
  get volume() { return this.vol; }
  get muted() { return this.mute; }
  setVolume(v: number) { this.vol = clamp01(v); this.applyGain(); }
  setMuted(m: boolean) { this.mute = m; this.applyGain(); }
  private gain() { return this.mute ? 0 : this.vol; }
  private applyGain() { if (this.master) this.master.gain.value = this.gain(); }
  /** the PCM rate of an Amiga period in the current region */
  rate(period: number) { return paulaRate(period, this.region); }

  play(v: Voice): Played {
    const rec: Played = { at: this.ctx?.currentTime ?? 0, channel: v.channel, samples: v.pcm.length, rate: v.rate, volume: v.volume, pan: v.pan ?? 0, delayMs: v.delayMs ?? 0, tag: v.tag, result: 'played' };
    const ch = Math.max(0, Math.min(this.channels - 1, v.channel | 0));
    if (!v.pcm.length || !(v.rate > 0)) rec.result = 'empty';
    else if (!this.ctx || !this.master || this.ctx.state !== 'running') rec.result = 'locked';
    else {
      if (this.mute) rec.result = 'muted';   // still played (silent) so a later unmute does not resurrect stale voices, and the channel is stolen as in the game
      const c = this.ctx;
      this.stop(ch);
      const data = holdPcm(v.pcm, v.rate, c.sampleRate, clamp01(v.volume));
      const buf = c.createBuffer(1, data.length, c.sampleRate); buf.getChannelData(0).set(data);
      const src = c.createBufferSource(); src.buffer = buf;
      let tail: AudioNodeLike = src;
      if (v.pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, v.pan)); src.connect(p); tail = p; }
      tail.connect(this.master);
      src.onended = () => { if (this.live[ch] === src) this.live[ch] = null; };
      src.start(c.currentTime + Math.max(0, v.delayMs ?? 0) / 1000);
      this.live[ch] = src;
    }
    this.log.push(rec); if (this.log.length > 64) this.log.shift();
    return rec;
  }
  /** stop the voice on a channel (all channels when omitted) */
  stop(ch?: number) {
    const all = ch === undefined ? this.live.map((_, i) => i) : [ch];
    for (const i of all) { const s = this.live[i]; if (s) { try { s.stop(); } catch { /* already ended */ } this.live[i] = null; } }
  }
  /** is a voice live on the channel (started and not ended) */
  busy(ch: number) { return this.live[ch] !== null; }

  /**
   * A continuous stereo stream beside the voice channels (a title's music): the service pulls `chunk` frames at a time from the source at the context's rate and schedules
   * them back to back, keeping `leadMs` ahead of the context clock, through the master gain (volume / mute apply). Nothing is pulled while the context is locked; the source
   * keeps its own time and can catch up when it starts. Stop it with the handle.
   */
  stream(src: StreamSource, o: { tag?: string; leadMs?: number; chunk?: number } = {}): StreamHandle {
    const st = { src, next: 0, live: [] as BufferSourceLike[], active: true, tag: o.tag, lead: (o.leadMs ?? 250) / 1000, chunk: o.chunk ?? 2048 };
    this.streams.push(st);
    if (!this.cancelPump && this.every) this.cancelPump = this.every(() => this.pump(), 40);
    this.pump();
    const self = this;
    return {
      get active() { return st.active; }, get tag() { return st.tag; }, get scheduled() { return st.next; },
      stop() { if (!st.active) return; st.active = false; for (const s of st.live) { try { s.stop(); } catch { /* ended */ } } st.live.length = 0; self.dropStream(st); },
    };
  }
  private dropStream(st: (typeof this.streams)[number]) {
    const i = this.streams.indexOf(st); if (i >= 0) this.streams.splice(i, 1);
    if (!this.streams.length && this.cancelPump) { this.cancelPump(); this.cancelPump = null; }
  }
  /** schedule every stream up to its lead (called by the pump timer; tests call it) */
  pump(): void {
    const c = this.ctx;
    if (!c || !this.master || c.state !== 'running') return;
    for (const st of this.streams) {
      if (st.next < c.currentTime) st.next = c.currentTime + 0.02;   // start, or an underrun: resume a little ahead
      while (st.next < c.currentTime + st.lead) {
        const n = st.chunk, l = new Float32Array(n), r = new Float32Array(n);
        st.src.render(l, r, c.sampleRate);
        const buf = c.createBuffer(2, n, c.sampleRate); buf.getChannelData(0).set(l); buf.getChannelData(1).set(r);
        const s = c.createBufferSource(); s.buffer = buf; s.connect(this.master);
        s.onended = () => { const k = st.live.indexOf(s); if (k >= 0) st.live.splice(k, 1); };
        s.start(st.next); st.live.push(s);
        st.next += n / c.sampleRate;
      }
    }
  }
  dispose() { for (const st of [...this.streams]) { st.active = false; for (const s of st.live) { try { s.stop(); } catch { /* ended */ } } this.dropStream(st); } this.stop(); void this.ctx?.close?.().catch(() => undefined); this.ctx = null; this.master = null; }
}
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** a 16-bit mono WAV of float samples (the offline check writes one per played request) */
export function wavBytes(samples: Float32Array, rate: number): Uint8Array {
  const n = samples.length, b = new Uint8Array(44 + 2 * n), d = new DataView(b.buffer);
  const s = (o: number, t: string) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
  s(0, 'RIFF'); d.setUint32(4, 36 + 2 * n, true); s(8, 'WAVE'); s(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, 2 * n, true);
  for (let i = 0; i < n; i++) d.setInt16(44 + 2 * i, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), true);
  return b;
}
