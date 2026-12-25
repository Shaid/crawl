/**
 * The sound chip as far as the driver uses it: four channels that loop over blocks of signed bytes, latch pointer and
 * length at the start of each block and raise an interrupt there. Time advances with the machine's frames, so the
 * driver's sample countdown does not depend on anyone listening. The machine's output filter is not modelled.
 */
import type { Chip } from '../vm/sound.ts';

const CLOCK = 3546895;   // PAL
export const RATE = 44100;
export const PER_FRAME = RATE / 50;
/** pointers that stand for the two synthetic waveforms the start-up code builds outside script memory */
export const SQUARE = 0x00fffff0, NOISE = 0x00fffff4;

export interface Channel { lc: number; len: number; per: number; vol: number; on: boolean; from: number; bytes: number; at: number }
export interface PaulaState { channels: Channel[]; enabled: number; requested: number }

export class Paula implements Chip {
  private s: PaulaState = {
    channels: [0, 1, 2, 3].map(() => ({ lc: 0, len: 1, per: 428, vol: 0, on: false, from: 0, bytes: 2, at: 0 })), enabled: 0, requested: 0,
  };
  private readonly fetch: (address: number) => number;
  private readonly interrupt: (channel: number) => void;
  constructor(fetch: (address: number) => number, interrupt: (channel: number) => void) {
    this.fetch = fetch;
    this.interrupt = interrupt;
  }

  snapshot(): PaulaState { return structuredClone(this.s); }
  restore(s: PaulaState): void { this.s = structuredClone(s); }

  write(register: number, _size: 2 | 4, value: number): void {
    const s = this.s;
    if (register === 0x096) {
      for (let c = 0; c < 4; c++) {
        if (!(value & (1 << c))) continue;
        const ch = s.channels[c]!, on = (value & 0x8000) !== 0;
        if (on && !ch.on) this.block(c);
        ch.on = on;
      }
    } else if (register === 0x09a) {
      const bits = (value >> 7) & 0x0f;
      s.enabled = value & 0x8000 ? s.enabled | bits : s.enabled & ~bits;
      this.deliver();
    } else if (register >= 0x0a0 && register < 0x0e0) {
      const ch = s.channels[(register - 0x0a0) >> 4]!, at = register & 0x0f;
      if (at === 0) ch.lc = value;
      else if (at === 4) ch.len = value & 0xffff;
      else if (at === 6) ch.per = value & 0xffff;
      else if (at === 8) ch.vol = Math.min(value & 0x7f, 64);
    }
  }

  private block(c: number): void {
    const ch = this.s.channels[c]!;
    ch.from = ch.lc;
    ch.bytes = (ch.len || 0x10000) * 2;
    ch.at = 0;
    this.s.requested |= 1 << c;
  }

  /** the audio interrupt: the handler serves every enabled request, then acknowledges all four */
  private deliver(): void {
    const s = this.s, now = s.requested & s.enabled;
    if (!now) return;
    s.requested = 0;
    for (let c = 0; c < 4; c++) if (now & (1 << c)) this.interrupt(c);
  }

  /** one frame of sound into `left` and `right` (`PER_FRAME` long): channels 0 and 3 left, 1 and 2 right */
  frame(left: Float32Array, right: Float32Array): void {
    left.fill(0);
    right.fill(0);
    for (let i = 0; i < PER_FRAME; i++) {
      for (let c = 0; c < 4; c++) {
        const ch = this.s.channels[c]!;
        if (!ch.on) continue;
        const out = c === 0 || c === 3 ? left : right;
        out[i]! += (((this.fetch(ch.from + Math.floor(ch.at)) << 24) >> 24) * ch.vol) / (128 * 64 * 2);
        // the hardware cannot fetch faster than a period of 124
        ch.at += CLOCK / Math.max(ch.per, 124) / RATE;
        if (ch.at >= ch.bytes) {
          const over = ch.at - ch.bytes;
          this.block(c);
          ch.at = over % ch.bytes;
          this.deliver();
        }
      }
    }
  }
}

/** frames of the chip on their way to the audio service, which pulls them at its own rate */
export class SoundQueue {
  private readonly frames: [Float32Array, Float32Array][] = [];
  private at = 0;
  push(frames: [Float32Array, Float32Array][]): void {
    this.frames.push(...frames);
    // after a stall, drop the oldest so that the sound does not stay behind the picture
    while (this.frames.length > 10) this.frames.shift();
  }
  render(left: Float32Array, right: Float32Array, rate: number): void {
    const step = RATE / rate;
    for (let i = 0; i < left.length; i++) {
      while (this.frames.length && this.at >= PER_FRAME) { this.frames.shift(); this.at -= PER_FRAME; }
      const f = this.frames[0];
      if (!f) { this.at = 0; left[i] = right[i] = 0; continue; }
      left[i] = f[0][Math.floor(this.at)]!;
      right[i] = f[1][Math.floor(this.at)]!;
      this.at += step;
    }
  }
}
