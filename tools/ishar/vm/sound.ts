/**
 * The interpreter's sound driver: synthesised effects, sampled sounds and the pattern music player. All of its state
 * is the original's own variables in the VM's memory, and what it does to the sound chip goes to a `Chip` as the
 * register writes the original makes. Tables (periods, volume curve, vibrato, arpeggio) are read from the
 * interpreter's image in memory, never written here.
 *
 * Ported from routines 0xAD30..0xAF26 (effect update), 0x14A8 and 0x1566 (register writes), 0x86E6/0xE0BE/0xE1A6
 * (starting a sample), 0xE290 and 0xE368 (stopping one) and 0xE3B0..0xEC76 (music).
 */
import type { Ram } from './mem.ts';

/** register writes, as offsets from the custom chip base; `size` is 2 or 4 bytes */
export interface Chip { write(register: number, size: 2 | 4, value: number): void }

const CHANNELS = 0xf70c;   // effect channels, 16 bytes each
const SAMPLE = 0x3672;     // per hardware channel: flag, start countdown, repeats left (word), 16 bytes apart
const BLOCKS = 0xe16e;     // table of the four music channel blocks
const DMACON = 0x096, INTENA = 0x09a, AUD = 0x0a0;
const MUSIC = {
  playing: 0xe4b4, releasing: 0xe4b5, muted: 0xe4b6, tempo: 0xe4ae, master: 0xe4b2, level: 0xe4b0, releaseLength: 0xe4aa,
  attackLength: 0xe4ac, speed: 0xecc0, tick: 0xecc1, row: 0xecc2, position: 0xecc4, jump: 0xecc5, dma: 0xecc6,
  instruments: 0x897e, data: 0xb61e,
};
const PARAM = { volume: 0xb614, speed: 0xb611, attack: 0xb622, hold: 0xb626, release: 0xb624 };
const TABLES = { samplePeriods: 0xe17e, noiseVolume: 0x1526, vibrato: 0xea08, arpeggio: 0xea72, periods: 0xec76 };
const soundOff = (r: Ram) => r.r8(0xb640) !== 0;
const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const s8 = (v: number) => ((v & 0xff) ^ 0x80) - 0x80;

// ---------------------------------------------------------------- effects
/** routine 0xAF26, run at start-up: all four channels free */
export function initChannels(r: Ram): void {
  for (let c = 0; c < 4; c++) {
    const at = CHANNELS + c * 16;
    r.w8(at, 0); r.w8(at + 2, 0); r.w8(at + 1, 0x80); r.w16(at + 6, 0); r.w16(at + 0x0a, 0);
  }
}

/** routine 0x1566: program hardware channel `c` from the effect at `at` */
export function effectRegisters(r: Ram, chip: Chip, at: number, c: number): void {
  if (soundOff(r)) return;
  const flag = SAMPLE + c * 16;
  if (r.r8(flag) & 0x80) return;   // a sample holds the channel
  const kind = r.r8(at + 2), regs = AUD + c * 16;
  if (kind === 0) { chip.write(DMACON, 2, 1 << c); return; }
  let wave: number, length: number, volume: number, period: number;
  if (kind & 2) {
    wave = r.r32(0x366e); length = 0x3e8;
    volume = r.r8(TABLES.noiseVolume + (r.r8(at + 6) >> 2)) + 1;
    period = ((r.r16(at + 0x0a) >> 5) + 0x166) & 0xffff;
  } else {
    wave = r.r32(0x366a); length = 1;
    volume = (r.r8(at + 6) >> 1) + 1;
    period = (((r.r16(at + 0x0a) * 7) >>> 3) + 0xc8) & 0xffff;
  }
  if (r.r8(flag) !== kind) {
    r.w8(flag, kind);
    r.w8(flag + 1, 1);   // the channel is switched on at the next blank
    chip.write(regs + 8, 2, volume);
    chip.write(regs + 6, 2, period);
    chip.write(regs, 4, wave);
    chip.write(regs + 4, 2, length);
    chip.write(DMACON, 2, 1 << c);
  } else {
    chip.write(regs + 8, 2, volume);
    chip.write(regs + 6, 2, period);
    chip.write(DMACON, 2, 0x8200 + (1 << c));
  }
}

/** the blank's step of the four effect envelopes (routine 0xAEC4, called from 0xAD72) */
export function effectsBlank(r: Ram, chip: Chip): void {
  for (let c = 0; c < 4; c++) {
    const at = CHANNELS + c * 16;
    if (r.r8s(at) <= 0) continue;
    let over = false;
    r.w16(at + 4, r.r16(at + 4) - 1);
    if (r.r16(at + 4) === 0) over = true;
    else {
      const volume = r.r16s(at + 6) + r.r16s(at + 8);
      if (volume < 0) over = true;
      else {
        r.w16(at + 6, Math.min(volume, 0x7fff));
        const pitch = (r.r16(at + 0x0a) + r.r16(at + 0x0c)) & 0xffff;
        if (pitch & 0x8000) over = true;
        else r.w16(at + 0x0a, pitch);
      }
    }
    if (over) {
      r.w16(at + 6, 0);
      r.w16(at + 0x0a, 0);
      r.w8(at + 1, 0x80);
      r.w8(at + 2, 0);
      r.w8(at, 0);
    }
    effectRegisters(r, chip, at, c);
  }
}

/** routine 0x14A8: the blank's delayed switching on of a channel */
export function startBlank(r: Ram, chip: Chip): void {
  for (let c = 3; c >= 0; c--) {
    if (soundOff(r)) return;
    const flag = SAMPLE + c * 16;
    if (r.r8(flag) === 0 || r.r8(flag + 1) === 0) continue;
    r.w8(flag + 1, r.r8(flag + 1) - 1);
    if (r.r8(flag + 1) !== 0) continue;
    chip.write(INTENA, 2, (1 << c) << 7);
    chip.write(DMACON, 2, 0x8200 + (1 << c));
    if (r.r8s(flag) < 0 && r.r16(flag + 2) !== 0) chip.write(INTENA, 2, (((1 << c) << 7) + 0x8000) & 0xffff);
  }
}

// ---------------------------------------------------------------- samples
/** routines 0x87FE..0xE1A6: play the sample the variables describe on the effect channel `at` chosen for it */
export function startSample(r: Ram, chip: Chip, at: number): void {
  if (soundOff(r)) return;
  const c = (at - CHANNELS) / 16;
  if (c !== 0 && c !== 1 && c !== 2 && c !== 3) return;
  r.w8(at + 1, r.r8(0xb602));
  let rate = r.r8(0xb643);
  if (rate < 1 || rate > 0x14) rate = 10;
  const block = r.r32(BLOCKS + c * 4);
  r.w16(block - 2, 0xffff);   // the music leaves this channel alone
  r.w16(block + 0x0e, 1);
  r.w16(block + 8, 1);
  r.w32(block, 0);
  chip.write(DMACON, 2, 1 << c);
  const regs = AUD + c * 16;
  chip.write(regs + 8, 2, Math.min((r.r8(0xb60a) >> 1) + 1, 0x64));
  chip.write(regs + 6, 2, r.r16(TABLES.samplePeriods + rate * 2));
  chip.write(regs, 4, r.r32(0xb646));
  chip.write(regs + 4, 2, (r.r32(0xb64a) >>> 1) & 0xffff);
  const flag = SAMPLE + c * 16;
  r.w16(flag + 2, (r.r16(0xb644) + 1) & 0xffff);
  r.w8(flag, 0x80);
  r.w8(flag + 1, 3);
  chip.write(INTENA, 2, (1 << c) << 7);
}

function release(r: Ram, chip: Chip, c: number): void {
  r.w8(CHANNELS + c * 16 + 1, 0x80);
  chip.write(DMACON, 2, 1 << c);
  chip.write(INTENA, 2, (1 << c) << 7);
}

/** routine 0xE3B0: stop every sample */
export function stopSamples(r: Ram, chip: Chip): void {
  for (let c = 0; c < 4; c++) {
    const flag = SAMPLE + c * 16;
    if (r.r8s(flag) >= 0) continue;
    if (r.r8(MUSIC.playing) !== 0) {
      const block = r.r32(BLOCKS + c * 4);
      if (r.r16(block - 2) === 0) continue;
      r.w16(block - 2, 0);
      // as in the original: the clear that should free the flag lands in the music's block
      r.w8(block + c * 4, 0);
    } else r.w8(flag, 0);
    release(r, chip, c);
  }
}

/** routine 0xE368: the audio interrupt of channel `c`, one per pass through the sample */
export function sampleInterrupt(r: Ram, chip: Chip, c: number): void {
  const flag = SAMPLE + c * 16;
  r.w16(flag + 2, r.r16(flag + 2) - 1);
  if (r.r16(flag + 2) !== 0) return;
  r.w8(CHANNELS + c * 16 + 1, 0x80);
  r.w8(flag, 0);
  r.w16(r.r32(BLOCKS + c * 4) - 2, 0);
  chip.write(DMACON, 2, 1 << c);
  chip.write(INTENA, 2, (1 << c) << 7);
}

// ---------------------------------------------------------------- music
/** routine 0xE596 */
export function musicStop(r: Ram, chip: Chip): void {
  for (let c = 0; c < 4; c++) chip.write(AUD + c * 16 + 8, 2, 0);
  chip.write(DMACON, 2, 0x0f);
  r.w8(0xf71d, 0x80); r.w8(0xf72d, 0x80); r.w8(0xf73d, 0x80);
  r.w16(MUSIC.master, 0);
  r.w8(MUSIC.playing, 0);
}

/** routine 0xE4BA: start the piece whose data the variables point at */
export function musicStart(r: Ram, chip: Chip): void {
  if (r.r8(MUSIC.playing) !== 0) musicStop(r, chip);
  for (let i = 0; i < 32; i++) r.w32(r.r32(MUSIC.instruments + i * 8), 0);
  r.w16(MUSIC.releaseLength, r.r16(PARAM.release));
  r.w16(MUSIC.attackLength, r.r16(PARAM.attack));
  r.w8(MUSIC.releasing, 0);
  r.w16(MUSIC.master, r.r8(PARAM.volume));
  r.w16(MUSIC.level, r.r8(PARAM.volume));
  r.w16(MUSIC.tempo, r.r8(PARAM.speed));
  r.w8(MUSIC.speed, ((r.r8(PARAM.speed) * 6) & 0xffff) >> 5);
  chip.write(AUD + 2 * 16 + 8, 2, 0);
  chip.write(AUD + 3 * 16 + 8, 2, 0);
  r.w8(MUSIC.position, 0);
  r.w8(MUSIC.tick, 0);
  r.w16(MUSIC.row, 0);
  for (let c = 0; c < 4; c++) r.w16(r.r32(BLOCKS + c * 4) - 2, 0);
  r.w8(0xf72d, 0x7f); r.w8(0xf73d, 0x7f);
  r.w8(MUSIC.playing, 1);
}

/** routine 0xE40C: fade out over the release length, or stop at once without one */
export function musicFade(r: Ram, chip: Chip): void {
  if (r.r16(PARAM.release) === 0) return musicStop(r, chip);
  r.w16(MUSIC.level, r.r16(MUSIC.master));
  r.w8(MUSIC.releasing, 1);
}
/** routine 0xE432 */
export function musicVolume(r: Ram): void {
  r.w16(MUSIC.master, r.r8(PARAM.volume));
  r.w16(MUSIC.level, r.r8(PARAM.volume));
}
/** routine 0xE448. The original stores the new speed as a word over the speed byte and the tick count, so it reads 0 */
export function musicTempo(r: Ram): void {
  const tempo = r.r8(PARAM.speed);
  r.w16(MUSIC.tempo, tempo);
  r.w16(MUSIC.speed, ((tempo * 6) & 0xffff) >> 5);
}

/** a channel volume under the piece's level; the original shifts only the low word of the product */
const scaled = (volume: number, level: number) => ((volume * level) & 0xffff) >>> 7;
const output = (r: Ram, volume: number) => scaled(volume, r.r16(MUSIC.master));

/** routine 0xE5E4: the piece's own attack, hold and release */
function envelope(r: Ram, chip: Chip): void {
  let level = r.r16(MUSIC.level);
  const releaseStep = (): boolean => {
    let n = r.r16(PARAM.release);
    if (n === 0) { musicStop(r, chip); return false; }
    n = (n - 1) & 0xffff;
    level = Math.floor((level * n) / r.r16(MUSIC.releaseLength)) & 0xffff;
    r.w16(PARAM.release, n);
    return true;
  };
  if (r.r8(MUSIC.releasing) !== 0) { if (!releaseStep()) return; }
  else if (r.r16(PARAM.attack) !== 0) {
    const n = r.r16(PARAM.attack) - 1;
    level = -(Math.floor((level * n) / r.r16(MUSIC.attackLength)) - r.r16(MUSIC.level)) & 0xffff;
    r.w16(PARAM.attack, n);
  } else if (r.r16(PARAM.hold) !== 0) { r.w16(PARAM.hold, r.r16(PARAM.hold) - 1); return; }
  else if (!releaseStep()) return;
  r.w16(MUSIC.master, level);
  for (let c = 0; c < 4; c++) {
    const block = r.r32(BLOCKS + c * 4);
    if (r.r16(block - 2) !== 0) continue;
    chip.write(AUD + c * 16 + 8, 2, scaled(r.r16(block - 4), level));
  }
}

function setVolume(r: Ram, chip: Chip, block: number, regs: number): void {
  const v = r.r16(block + 0x12);
  r.w16(block - 4, v);
  chip.write(regs + 8, 2, output(r, v));
}

/** a new row's note on one channel (routine 0xE894) */
function note(r: Ram, chip: Chip, block: number, regs: number, at: number): void {
  if (r.r16(block - 2) !== 0) return;
  r.w32(block, r.r32(at));
  const instrument = (r.r8(block + 2) >> 4) | (r.r8(block) & 0xf0);
  if (instrument) {
    const sample = r.r32(MUSIC.instruments + (instrument - 1) * 8);
    r.w32(block + 4, sample);
    r.w16(block + 8, ((r.r32(sample - 0x0e) - 0x10) >>> 1) & 0xffff);
    r.w16(block + 0x12, 0x40);
    const loop = r.r32(sample - 8);
    r.w32(block + 0x0a, sample + loop);
    if (loop !== 0) r.w16(block + 8, (r.r32(sample - 4) >>> 1) & 0xffff);
    r.w16(block + 0x0e, (((r.r32(sample - 4) - loop) >>> 1) + 1) & 0xffff);
    setVolume(r, chip, block, regs);
  }
  const period = r.r16(block) & 0x0fff;
  if (period !== 0) {
    const bit = r.r16(block + 0x1a);
    if (r.r16(block + 8) === 0) chip.write(DMACON, 2, bit);
    else {
      const effect = r.r8(block + 2) & 0x0f;
      if (effect === 3 || effect === 5) {
        r.w16(block + 0x16, period);
        const now = r.r16(block + 0x10);
        r.w8(block + 0x14, 0);
        if (period === now) { r.w16(block + 0x16, 0); return; }
        if (s16(period) < s16(now)) r.w8(block + 0x14, 1);
      } else {
        r.w16(block + 0x10, period);
        chip.write(DMACON, 2, bit);
        r.w8(block + 0x19, 0);
        chip.write(regs, 4, r.r32(block + 4));
        chip.write(regs + 4, 2, r.r16(block + 8));
        chip.write(regs + 6, 2, period);
        r.w16(MUSIC.dma, r.r16(MUSIC.dma) | bit);
      }
    }
  }
  rowEffect(r, chip, block, regs);
}

/** the effects applied when the row starts (routine 0xEBCE) */
function rowEffect(r: Ram, chip: Chip, block: number, regs: number): void {
  const effect = r.r8(block + 2) & 0x0f, value = r.r8(block + 3);
  if (effect === 0x0d) r.w8(MUSIC.jump, 1);
  else if (effect === 0x0b) { r.w8(MUSIC.jump, 1); r.w8(MUSIC.position, value - 1); }
  else if (effect === 0x0c) {
    if (value > 0x40) r.w8(block + 3, 0x40);
    const v = r.r8(block + 3);
    r.w8(block + 0x13, v);
    r.w16(block - 4, v);
    chip.write(regs + 8, 2, output(r, v));
  } else if (effect === 0x0f) r.w8(MUSIC.speed, ((Math.min(value, 0x1f) * r.r16(MUSIC.tempo)) & 0xffff) >>> 5);
  // effect 0x0E switches the machine's output filter, which is not modelled
}

/** slide towards the target period (routine 0xE9B8) with `step` */
function glide(r: Ram, chip: Chip, block: number, regs: number, step: number): void {
  const target = r.r16(block + 0x16);
  if (target === 0) return;
  if (r.r8(block + 0x14) === 0) {
    r.w16(block + 0x10, r.r16(block + 0x10) + step);
    if (!(s16(target) > s16(r.r16(block + 0x10)))) { r.w16(block + 0x10, target); r.w16(block + 0x16, 0); }
  } else {
    r.w16(block + 0x10, r.r16(block + 0x10) - step);
    if (!(s16(target) < s16(r.r16(block + 0x10)))) { r.w16(block + 0x10, target); r.w16(block + 0x16, 0); }
  }
  chip.write(regs + 6, 2, r.r16(block + 0x10));
}

/** routine 0xEA32 */
function vibrato(r: Ram, chip: Chip, block: number, regs: number): void {
  const depth = (r.r8(TABLES.vibrato + ((r.r8(block + 0x19) >> 2) & 0x1f)) * (r.r8(block + 0x18) & 0x0f)) >> 7;
  const period = r.r16(block + 0x10) + (r.r8s(block + 0x19) < 0 ? -depth : depth);
  chip.write(regs + 6, 2, period & 0xffff);
  r.w8(block + 0x19, r.r8(block + 0x19) + ((r.r8(block + 0x18) >> 2) & 0x3c));
}

/** routine 0xEB74 */
function volumeSlide(r: Ram, chip: Chip, block: number, regs: number): void {
  const up = r.r8(block + 3) >> 4;
  if (up) {
    r.w8(block + 0x13, r.r8(block + 0x13) + up);
    if (!(r.r8(block + 0x13) - 0x40 & 0x80)) r.w8(block + 0x13, 0x40);
  } else {
    const v = r.r8(block + 0x13) - (r.r8(block + 3) & 0x0f);
    r.w8(block + 0x13, s8(v) < 0 ? 0 : v);
  }
  setVolume(r, chip, block, regs);
}

/** the effects applied on the ticks between rows (routine 0xEAD2) */
function tickEffect(r: Ram, chip: Chip, block: number, regs: number): void {
  if (r.r16(block - 2) !== 0) return;
  const period = () => chip.write(regs + 6, 2, r.r16(block + 0x10));
  if ((r.r16(block + 2) & 0x0fff) === 0) return period();
  const effect = r.r8(block + 2) & 0x0f, value = r.r8(block + 3);
  if (effect === 0) {
    const kind = r.r8(TABLES.arpeggio + r.r8(MUSIC.tick));
    if (kind === 0) return period();
    const semitones = kind === 2 ? value & 0x0f : value >> 4;
    let p = TABLES.periods;
    const now = r.r16s(block + 0x10);
    while (now < r.r16s(p)) p += 2;
    chip.write(regs + 6, 2, r.r16(p + semitones * 2));
  } else if (effect === 6) { vibrato(r, chip, block, regs); volumeSlide(r, chip, block, regs); }
  else if (effect === 4) { if (value) r.w8(block + 0x18, value); vibrato(r, chip, block, regs); }
  else if (effect === 5) {
    // as in the original, the step's high byte still holds the effect number here
    glide(r, chip, block, regs, 0x500 | r.r8(block + 0x15));
    volumeSlide(r, chip, block, regs);
  } else if (effect === 3) {
    if (value) { r.w8(block + 0x15, value); r.w8(block + 3, 0); }
    glide(r, chip, block, regs, r.r8(block + 0x15));
  } else if (effect === 1) {
    r.w16(block + 0x10, r.r16(block + 0x10) - value);
    if (s16(r.r16(block + 0x10) - 0x71) < 0) r.w16(block + 0x10, 0x71);
    period();
  } else if (effect === 2) {
    r.w16(block + 0x10, r.r16(block + 0x10) + value);
    if (!(s16(r.r16(block + 0x10) - 0x358) < 0)) r.w16(block + 0x10, 0x358);
    period();
  } else {
    period();
    if (effect === 0x0a) volumeSlide(r, chip, block, regs);
  }
}

/** routines 0xE466/0xE68C: the piece's step, once a blank */
export function musicBlank(r: Ram, chip: Chip): void {
  if (r.r8(MUSIC.playing) === 0) return;
  if (r.r8(MUSIC.muted) !== 0) { for (let c = 0; c < 4; c++) chip.write(AUD + c * 16 + 8, 2, 0); return; }
  envelope(r, chip);
  if (r.r8(MUSIC.playing) === 0) return;
  const data = r.r32(MUSIC.data);
  if (r.r8(MUSIC.speed) === 0) return musicStop(r, chip);
  r.w8(MUSIC.tick, r.r8(MUSIC.tick) + 1);
  const blocks = [0, 1, 2, 3].map(c => r.r32(BLOCKS + c * 4));
  if (!(r.r8s(MUSIC.tick) < r.r8s(MUSIC.speed))) {
    r.w8(MUSIC.tick, 0);
    r.w16(MUSIC.dma, 0);
    const orders = data + 2;
    let at = data + 0x86 + (((r.r8(orders + r.r8(MUSIC.position)) << 10) + r.r16(MUSIC.row)) & 0xffff);
    for (let c = 0; c < 4; c++) { note(r, chip, blocks[c]!, AUD + c * 16, at); at += 4; }
    const dma = r.r16(MUSIC.dma);
    if (dma !== 0) {
      // the original waits on a timer twice: first for the channels to stop, then to give them their loops
      r.w16(MUSIC.dma, dma | 0x8000);
      chip.write(DMACON, 2, dma | 0x8000);
      for (let c = 0; c < 4; c++) {
        const block = blocks[c]!;
        if (r.r16(block - 2) !== 0) continue;
        chip.write(AUD + c * 16, 4, r.r32(block + 0x0a));
        chip.write(AUD + c * 16 + 4, 2, r.r16(block + 0x0e));
      }
    }
    r.w16(MUSIC.row, r.r16(MUSIC.row) + 0x10);
    if (r.r16(MUSIC.row) !== 0x400 && r.r8(MUSIC.jump) === 0) return;
    do {
      r.w16(MUSIC.row, 0);
      r.w8(MUSIC.jump, 0);
      r.w8(MUSIC.position, (r.r8(MUSIC.position) + 1) & 0x7f);
      if (r.r8(orders - 2) === r.r8(MUSIC.position)) r.w8(MUSIC.position, r.r8(orders - 1));
    } while (r.r8(MUSIC.jump) !== 0);
    return;
  }
  // the original also looks for a pattern jump here; only a row can ask for one, and the row takes it at once
  for (let c = 0; c < 4; c++) tickEffect(r, chip, blocks[c]!, AUD + c * 16);
}
