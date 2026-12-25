/**
 * Gateway to the Savage Frontier (Amiga): the sound call 0x3B82E and its sample
 * player 0x50126, as the requests they make of audio.device. Checked against
 * the game's code under Unicorn (oracle/sound.py, `__tests__/sound.test.ts`).
 * The samples are the user's: DiskA/Sounds.glb.
 */

/** the NTSC colour clock the period is worked out with */
const CLOCK = 3579545;
/** what the chip buffer takes of a sample (the length asked of the device is not cut) */
export const BUFFER = 0x7ff8;
export const VOLUME = 45;

export interface Sample {
  rate: number;
  /** signed 8-bit */
  data: Uint8Array;
}

const u16 = (d: Uint8Array, o: number) => (d[o] << 8) | d[o + 1];
const u32 = (d: Uint8Array, o: number) => ((u16(d, o) << 16) | u16(d, o + 2)) >>> 0;

/** a `GLIB` library of `DIG8` samples: count at +8, offsets from +0x10; each sample rate (word), length (long), data */
export function readSamples(glb: Uint8Array): Sample[] {
  if (u32(glb, 0) !== 0x474c4942 || u32(glb, 12) !== 0x44494738) throw new Error('not a library of samples');
  return Array.from({ length: u16(glb, 8) }, (_, i) => {
    const at = u32(glb, 16 + 4 * i);
    const length = u32(glb, at + 2);
    return { rate: u16(glb, at), data: glb.slice(at + 6, at + 6 + length) };
  });
}

export const periodOf = (rate: number) => Math.floor((CLOCK + (rate >> 1)) / rate) & 0xffff;

export type Request =
  /** wait for the samples under way to end */
  | { op: 'wait' }
  | { op: 'copy'; sample: number; length: number }
  | { op: 'write'; channel: number; length: number; period: number; volume: number; cycles: number }
  /** all four voices off */
  | { op: 'silence' }
  | { op: 'tone'; voice: number; wave: number; period: number; volume: number }
  | { op: 'off'; voice: number }
  /** a pause of so many 1/72 s */
  | { op: 'pause'; units: number };

/**
 * The calls: 0 / 1 sound off / on, 2..12 sample `n - 2` on two voices, 13, 16
 * and 17 a song, 14 a tune of tones, 18 wait for a song, 255 stop everything.
 * The songs are not ported: they make no requests here. The tune is played
 * from its steps as read out of the user's executable (`readTune`).
 */
export class SamplePlayer {
  on = true;
  busy = false;
  private readonly samples: readonly Pick<Sample, 'rate' | 'data'>[];
  private readonly tune: readonly TuneStep[];

  constructor(samples: readonly Pick<Sample, 'rate' | 'data'>[], tune: readonly TuneStep[] = []) {
    this.samples = samples;
    this.tune = tune;
  }

  call(n: number): Request[] {
    if (n === 0 || n === 1) {
      if (this.on === (n === 1)) return [];
      this.on = n === 1;
      return this.on ? [] : [{ op: 'silence' }];
    }
    if (n === 0xff) return [{ op: 'silence' }];
    if (n === 14) return this.playTune();
    const s = n >= 2 && n <= 12 ? this.samples[n - 2] : undefined;
    if (!s || !this.on) return [];
    const out: Request[] = this.busy ? [{ op: 'wait' }] : [];
    const length = s.data.length;
    // (the lesser of the two as signed words: a length of 0x8000 up is not cut)
    out.push({ op: 'copy', sample: n - 2, length: Math.min((length << 16) >> 16, BUFFER) & 0xffff });
    for (const channel of [0, 1]) out.push({ op: 'write', channel, length, period: periodOf(s.rate), volume: VOLUME, cycles: 1 });
    this.busy = true;
    return out;
  }

  private playTune(): Request[] {
    const out: Request[] = [{ op: 'silence' }];
    for (const step of this.tune) {
      if ('wait' in step) out.push({ op: 'pause', units: step.wait * 7 });
      else if (this.on) out.push(...tone(step.voice, step.period, step.volume));
    }
    out.push({ op: 'silence' });
    return out;
  }
}

/**
 * 0x4FDA0: a voice (0..3) sounding one of three waves of 18, 54 and 108 bytes,
 * the longer ones for the longer periods, or stopped by a period or volume of 0.
 */
export function tone(voice: number, period: number, volume: number): Request[] {
  if (voice < 0 || voice > 3) return [];
  if (!(period & 0xffff) || !volume) return [{ op: 'off', voice }];
  const p = period & 0xffff;
  const wave = p < 0x177 ? 0 : p < 0x2ee ? 1 : 2;
  const per = wave === 0 ? p : wave === 1 ? Math.floor(((p + 1) & 0xffff) / 3) : Math.floor(((p + 3) & 0xffff) / 6);
  return [{ op: 'tone', voice, wave, period: per, volume: (volume >> 3) + 3 }];
}

export const WAVE_BYTES = [18, 54, 108] as const;
/** the unit of the game's pauses (0x4D1E8): 1/72 of a second */
export const UNITS_PER_SECOND = 72;

export type TuneStep = { voice: number; period: number; volume: number } | { wait: number };

/** the three waves, out of the data hunk (A4-0x4672, -0x4660, -0x462A) */
export function readWaves(dataHunk: Uint8Array): Uint8Array[] {
  return [0x4672, 0x4660, 0x462a].map((off, i) => dataHunk.slice(0x7ffe - off, 0x7ffe - off + WAVE_BYTES[i]));
}

/** the tune of call 14 is written out as calls in the code (from 0x3B8C4): read them */
export function readTune(codeHunk: Uint8Array): TuneStep[] {
  const steps: TuneStep[] = [], args: number[] = [];
  for (let at = 0x3b8c4 - 0x10000; at < codeHunk.length - 3;) {
    const op = u16(codeHunk, at), word = u16(codeHunk, at + 2);
    if (op === 0x3f3c) { args.push(word); at += 4; }
    else if (op === 0x4267) { args.push(0); at += 2; }
    else if (op === 0x4eac) {
      // the call's displacement from A4 says which routine
      if (word === ((-0x7542) & 0xffff)) steps.push({ voice: args[2], period: args[1], volume: args[0] });
      else if (word === ((-0x7818) & 0xffff)) steps.push({ wait: args[args.length - 1] });
      if (args.length) args.length = 0;
      at += 4;
    } else if (op === 0x4fef) at += 4;
    else if (op === 0x6000) return steps;
    else throw new Error('GateWay: the tune is not where it was');
  }
  throw new Error('GateWay: the tune does not end');
}
