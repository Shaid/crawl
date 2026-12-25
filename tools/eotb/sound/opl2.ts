/**
 * A YM3812 (OPL2) synthesiser of our own, written from the chip's published register description and application
 * manual: nine channels of two operators, envelopes by the manual's time tables, key scaling, feedback, the four
 * waveforms, tremolo, vibrato and the five rhythm voices. No emulator's source was read.
 *
 * It is a model, not a copy of the chip's arithmetic. Our own choices where the manual gives no detail: the shape of
 * the attack curve (only its length is published), feedback taken from the mean of the last two outputs, a full
 * modulator output shifting the carrier by two cycles, the noise generator and the phase mix of the rhythm voices,
 * and the output scale.
 */
export const CLOCK = 3579545, RATE = CLOCK / 72;

/** operator slots (register offsets) of each channel: modulator, carrier */
export const SLOTS: [number, number][] = [[0, 3], [1, 4], [2, 5], [8, 11], [9, 12], [10, 13], [16, 19], [17, 20], [18, 21]];

const MULTIPLE = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
/** key scale level at 3 dB an octave, block 7, by the top four bits of the frequency number (dB) */
const KSL = [0, 9, 12, 13.875, 15, 16.125, 16.875, 17.625, 18, 18.75, 19.125, 19.5, 19.875, 20.25, 20.625, 21];
/** the register's two bits: none, 3, 1.5 and 6 dB an octave */
const KSL_SCALE = [0, 1, 0.5, 2];
const FEEDBACK = [0, 1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2];       // cycles
const DEPTH = 2;                                                       // cycles a full modulator shifts the carrier
/** envelope floor: the manual's times run over 96 dB */
export const SILENT = 96;
/** seconds over 96 dB at effective rate 4..7 (the manual's tables), halved for every four rates above */
const DECAY_AT_4 = 39.28064, ATTACK_AT_4 = 2.82624;
/** the attack takes the level from `SILENT` to 0 as (1 - t)^CURVE */
const CURVE = 4;

/** seconds for the whole range at a 4-bit rate with key scaling `ks`; Infinity when the envelope holds */
export function envelopeTime(rate: number, ks: number, attack: boolean): number {
  if (!rate) return Infinity;
  const e = Math.min(63, 4 * rate + ks);
  if (attack && e >= 60) return 0;
  const step = e >= 60 ? 0 : e & 3;
  return (attack ? ATTACK_AT_4 : DECAY_AT_4) / 2 ** ((e >> 2) - 1) * 4 / (4 + step);
}

const Stage = { Attack: 0, Decay: 1, Sustain: 2, Release: 3 } as const;

interface Op {
  am: boolean; vib: boolean; hold: boolean; ksr: boolean; mult: number; ksl: number; tl: number;
  ar: number; dr: number; sl: number; rr: number; wave: number;
  phase: number; att: number; stage: number; key: number; out: number; prev: number;
}
const operator = (): Op => ({ am: false, vib: false, hold: false, ksr: false, mult: 0, ksl: 0, tl: 0, ar: 0, dr: 0, sl: 0, rr: 0, wave: 0, phase: 0, att: SILENT, stage: Stage.Release, key: 0, out: 0, prev: 0 });
interface Channel { fnum: number; block: number; key: boolean; fb: number; add: boolean }

/** key bits: a slot sounds while its channel's key or its rhythm key is on */
const NOTE = 1, DRUM = 2;

export class Opl2 {
  private ops: Op[] = Array.from({ length: 22 }, operator);
  private ch: Channel[] = Array.from({ length: 9 }, () => ({ fnum: 0, block: 0, key: false, fb: 0, add: false }));
  private waves = false; private split = 0;
  private deepAm = false; private deepVib = false; private rhythm = false; private drums = 0;
  private time = 0; private noise = 1;

  write(reg: number, v: number): void {
    const group = reg & 0xe0, o = this.ops[reg & 0x1f];
    if (reg === 1) this.waves = !!(v & 0x20);
    else if (reg === 8) this.split = v & 0x40 ? 1 : 0;
    else if (reg === 0xbd) {
      this.deepAm = !!(v & 0x80); this.deepVib = !!(v & 0x40); this.rhythm = !!(v & 0x20);
      this.drums = this.rhythm ? v & 0x1f : 0;
      // bass drum (both slots of channel 6), snare, tom, cymbal, hi-hat
      for (const [bit, slots] of [[0x10, [16, 19]], [8, [20]], [4, [18]], [2, [21]], [1, [17]]] as const)
        for (const s of slots) this.key(this.ops[s]!, DRUM, !!(this.drums & bit));
    } else if (reg >= 0xa0 && reg <= 0xa8) this.ch[reg - 0xa0]!.fnum = (this.ch[reg - 0xa0]!.fnum & 0x300) | v;
    else if (reg >= 0xb0 && reg <= 0xb8) {
      const c = this.ch[reg - 0xb0]!, on = !!(v & 0x20);
      c.fnum = (c.fnum & 0xff) | (v & 3) << 8;
      c.block = (v >> 2) & 7;
      c.key = on;
      for (const s of SLOTS[reg - 0xb0]!) this.key(this.ops[s]!, NOTE, on);
    } else if (reg >= 0xc0 && reg <= 0xc8) { const c = this.ch[reg - 0xc0]!; c.fb = (v >> 1) & 7; c.add = !!(v & 1); }
    else if (!o) return;
    else if (group === 0x20) { o.am = !!(v & 0x80); o.vib = !!(v & 0x40); o.hold = !!(v & 0x20); o.ksr = !!(v & 0x10); o.mult = v & 15; }
    else if (group === 0x40) { o.ksl = v >> 6; o.tl = v & 63; }
    else if (group === 0x60) { o.ar = v >> 4; o.dr = v & 15; }
    else if (group === 0x80) { o.sl = v >> 4; o.rr = v & 15; }
    else if (group === 0xe0) o.wave = v & 3;
  }

  private key(o: Op, source: number, on: boolean): void {
    const before = o.key;
    o.key = on ? o.key | source : o.key & ~source;
    if (!before && o.key) { o.stage = Stage.Attack; o.phase = 0; }
    else if (before && !o.key) o.stage = Stage.Release;
  }

  private envelope(o: Op, c: Channel): number {
    const number = c.block * 2 + ((c.fnum >> (this.split ? 8 : 9)) & 1), ks = o.ksr ? number : number >> 2;
    const dt = 1 / RATE;
    if (o.stage === Stage.Attack) {
      const t = envelopeTime(o.ar, ks, true);
      if (t === 0) o.att = 0;
      else if (t !== Infinity) {
        // where on the curve the level is, one sample further along
        const left = (o.att / SILENT) ** (1 / CURVE) - dt / t;
        o.att = left > 0 ? SILENT * left ** CURVE : 0;
      }
      if (o.att <= 0) { o.att = 0; o.stage = Stage.Decay; }
    } else if (o.stage === Stage.Decay) {
      const level = o.sl === 15 ? 93 : 3 * o.sl;
      o.att += SILENT * dt / envelopeTime(o.dr, ks, false);
      if (o.att >= level) { o.att = level; o.stage = Stage.Sustain; }
    } else if (o.stage === Stage.Release || !o.hold) o.att += SILENT * dt / envelopeTime(o.rr, ks, false);
    if (o.att > SILENT) o.att = SILENT;
    return o.att;
  }

  /** the operator's amplitude now, 0..1 */
  private gain(o: Op, c: Channel): number {
    const att = this.envelope(o, c);
    if (att >= SILENT) return 0;
    let db = att + 0.75 * o.tl;
    if (o.ksl) db += KSL_SCALE[o.ksl]! * Math.max(0, KSL[c.fnum >> 6]! - 3 * (7 - c.block));
    if (o.am) db += (this.deepAm ? 4.8 : 1) * triangle(this.time * 3.7);
    return 10 ** (-db / 20);
  }

  /** move the operator's phase on by one sample and return where it was, in cycles */
  private advance(o: Op, c: Channel): number {
    let f = c.fnum * 2 ** c.block * MULTIPLE[o.mult]! / 2 ** 20;
    if (o.vib) f *= 2 ** ((this.deepVib ? 14 : 7) * (2 * triangle(this.time * 6.4 + 0.25) - 1) / 1200);
    const at = o.phase;
    o.phase = (at + f) % 1;
    return at;
  }

  private wave(o: Op, at: number): number {
    const x = at - Math.floor(at), s = Math.sin(2 * Math.PI * x);
    switch (this.waves ? o.wave : 0) {
      case 1: return s > 0 ? s : 0;
      case 2: return Math.abs(s);
      case 3: return (x % 0.5) < 0.25 ? Math.abs(s) : 0;
      default: return s;
    }
  }

  private slot(o: Op, c: Channel, shift: number): number {
    const g = this.gain(o, c), at = this.advance(o, c);
    return g ? g * this.wave(o, at + shift) : 0;
  }

  private voice(n: number): number {
    const c = this.ch[n]!, [a, b] = SLOTS[n]!, m = this.ops[a]!, car = this.ops[b]!;
    const fb = c.fb ? FEEDBACK[c.fb]! * (m.out + m.prev) / 2 : 0;
    m.prev = m.out;
    m.out = this.slot(m, c, fb);
    if (c.add) return m.out + this.slot(car, c, 0);
    return this.slot(car, c, DEPTH * m.out);
  }

  /** one output sample, about -1..1 */
  sample(): number {
    this.time += 1 / RATE;
    let sum = 0;
    for (let n = 0; n < (this.rhythm ? 6 : 9); n++) sum += this.voice(n);
    if (this.rhythm) sum += this.percussion();
    const v = sum / 4;
    return v > 1 ? 1 : v < -1 ? -1 : v;
  }

  private percussion(): number {
    // a 23-bit shift register as noise
    const bit = (this.noise ^ (this.noise >> 14)) & 1;
    this.noise = (this.noise >> 1) | bit << 22;
    const hiss = this.noise & 1 ? 1 : -1;
    let sum = 2 * this.voice(6);                          // the bass drum is a two-operator voice
    const c7 = this.ch[7]!, c8 = this.ch[8]!;
    const hat = this.ops[17]!, snare = this.ops[20]!, tom = this.ops[18]!, cymbal = this.ops[21]!;
    const gh = this.gain(hat, c7), ph = this.advance(hat, c7), gs = this.gain(snare, c7), ps = this.advance(snare, c7);
    sum += 2 * this.slot(tom, c8, 0);
    const gc = this.gain(cymbal, c8), pc = this.advance(cymbal, c8);
    // metal: the two channels' phases beating against each other
    const metal = ((ph * 8) % 1 < 0.5) !== ((pc * 4) % 1 < 0.5) ? 1 : -1;
    sum += 2 * gs * (0.5 * (ps < 0.5 ? 1 : -1) + 0.5 * hiss);
    sum += gh * (metal + hiss) + gc * 2 * metal;
    return sum;
  }
}

/** 0..1..0 once a cycle */
function triangle(x: number): number { const f = x - Math.floor(x); return f < 0.5 ? 2 * f : 2 - 2 * f; }
