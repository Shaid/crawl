/**
 * A PC speaker for the shell (`mm1-remake-sound`, game-rules 14.4; original code): the port writes the game's player made (sound.ts `SoundStream`) drive a
 * model of PIT channel 2 and the port 0x61 gate, rendered as a square wave on the shell's audio stream (tools/remake/audio.ts `StreamSource`).
 *
 *  - Port 0x43 with channel 2 selected (bits 7-6 = 2) sets the access mode; 0xB6 (the game's only value) = lo byte then hi byte, mode 3 (square wave).
 *    Port 0x42 then takes the divisor's low, then high byte; the new count applies from the next write of the high byte (the half-cycle boundary is not
 *    modelled: inaudible, hyp). A divisor of 0 counts 65,536.
 *  - Port 0x61: bit 0 gates the counter, bit 1 passes its output to the speaker. Sound = both set; anything else is silence (the cone rests).
 *  - Output: a square wave of 1,193,182 / divisor Hz, box-filtered over each output sample (the share of the sample the wave is high), amplitude `AMP`.
 *    The real speaker's cone and the PC's lack of a filter are not modelled (hyp).
 * Time comes from the stream's ms (the reference machine's clock, sound.ts); a stream is played from the moment it is loaded, the next load replaces it.
 */
import type { SoundStream } from './sound.ts';

export const PIT_HZ = 1193182;
export const AMP = 0.18;

export class PcSpeaker {
  private ev: SoundStream['events'] = [];
  private starts: number[] = [];
  private i = 0;
  /** ms played of the current stream */
  private t = 0;
  private div = 0x10000;
  private latch = 0;
  private hiNext = false;
  private gate = 0;
  private phase = 0;
  /** a new stream from now on (the speaker keeps its state: the stream begins where the game is) */
  load(s: SoundStream) { this.ev = s.events; this.starts = s.starts ?? []; this.i = 0; this.t = 0; }
  /**
   * `mm1-remake-sound-edges` (game-rules 14.6, code): the sound `dosound` started at `fromMs` of the current stream was not started in the game (a key ended
   * its wait, 0x1B06): its writes, from that start to the next `Sound_` call (or the stream's end), are not played. The writes before it (the sound that
   * was playing ends on its own) and after it stay. If it is sounding already, the speaker falls silent now.
   */
  drop(fromMs: number) {
    const to = this.starts.find(s => s > fromMs + 1e-6) ?? Infinity;
    const out = (e: { ms: number }) => e.ms >= fromMs - 1e-6 && e.ms < to;
    this.ev = [...this.ev.slice(0, this.i), ...this.ev.slice(this.i).filter(e => !out(e))];
    if (this.t >= fromMs && this.t < to) this.gate = 0;
  }
  /** silence at once (the shell's own stop, e.g. leaving the view) */
  cut() { this.ev = []; this.i = 0; this.gate = 0; }
  /** the speaker is sounding or has writes still to play */
  get busy(): boolean { return this.i < this.ev.length || (this.gate & 3) === 3; }
  private apply(port: number, v: number) {
    if (port === 0x43) { if ((v >> 6) === 2) this.hiNext = false; }
    else if (port === 0x42) {
      if (!this.hiNext) { this.latch = v; this.hiNext = true; }
      else { this.div = ((v << 8) | this.latch) || 0x10000; this.hiNext = false; }
    } else if (port === 0x61) this.gate = v & 3;
  }
  /** StreamSource: mono into both channels */
  render(left: Float32Array, right: Float32Array, rate: number): void {
    const dtMs = 1000 / rate;
    for (let n = 0; n < left.length; n++) {
      while (this.i < this.ev.length && this.ev[this.i].ms <= this.t) { const e = this.ev[this.i++]; this.apply(e.port, e.v); }
      let s = 0;
      if ((this.gate & 3) === 3) {
        const f = PIT_HZ / this.div, step = f / rate;
        // the share of [phase, phase + step) (in cycles) where the wave is high: high in [0, 0.5) of each cycle
        s = AMP * (2 * highShare(this.phase, step) - 1);
        this.phase = (this.phase + step) % 1;
      }
      left[n] = s; right[n] = s;
      this.t += dtMs;
    }
  }
}

/** the share of the cycle interval [a, a + w) spent in the high half [k, k + 0.5) */
export function highShare(a: number, w: number): number {
  if (w <= 0) return a % 1 < 0.5 ? 1 : 0;
  const hi = (x: number) => { const k = Math.floor(x); return k * 0.5 + Math.min(x - k, 0.5); };   // high time from 0 to x
  return (hi(a + w) - hi(a)) / w;
}

/** render a whole stream offline (tests, a WAV check): `ms` long at `rate` */
export function renderStream(s: SoundStream, ms: number, rate = 22050): Float32Array {
  const sp = new PcSpeaker(); sp.load(s);
  const n = Math.round((ms * rate) / 1000), l = new Float32Array(n), r = new Float32Array(n);
  sp.render(l, r, rate);
  return l;
}
