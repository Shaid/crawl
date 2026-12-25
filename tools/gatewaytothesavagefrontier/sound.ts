/**
 * Gateway to the Savage Frontier (Amiga): the sound call 0x3B82E and its sample
 * player 0x50126, as the requests they make of audio.device. Checked against
 * the game's code under Unicorn (oracle/sound.py, `__tests__/sound.test.ts`).
 * The samples are the user's: DiskA/Sounds.glb. The tune is played from its
 * steps as read out of the user's executable (`readTune`), the songs
 * (DiskA/GateWay.slb) by the sequencer 0x47E3C, which the game's `Music.task`
 * steps every 10 ms (oracle/song.py).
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

/** the clock of the songs: 200 units a second, a step every two */
export const SONG_UNITS = 200;
export const SONG_STEP = 2;
export const SONG_CALLS: Record<number, number> = { 13: 0, 16: 1, 17: 2 };

export interface SongData {
  /** the songs of `GateWay.slb` */
  songs: Uint8Array[];
  /** the periods of the twelve notes, from the data hunk (A4-0x468C) */
  periods: number[];
}

/** `SLBR`, the size (long), the count (byte) and a byte, count + 1 word offsets, the songs */
export function readSongs(slb: Uint8Array): Uint8Array[] {
  if (u32(slb, 0) !== 0x534c4252) throw new Error('not a library of songs');
  const count = slb[8], base = 10 + 2 * (count + 1);
  return Array.from({ length: count }, (_, i) => slb.slice(base + u16(slb, 10 + 2 * i), base + u16(slb, 12 + 2 * i)));
}

export const readPeriods = (dataHunk: Uint8Array) => Array.from({ length: 12 }, (_, i) => u16(dataHunk, 0x7ffe - 0x468c + 2 * i));

/** 0x47B88: how long a length byte lasts, 0x6900 being the whole */
export function noteLength(b: number): number {
  let v = 0x6900 >> (b & 7);
  if (b & 8) v = ((v >> 1) * 3) & 0xffff;
  const n = (b & 0x30) >> 3;
  return (n ? Math.floor(v / (n + 1)) * n : v) & 0xffff;
}

interface SongVoice {
  /** when it next acts, in 1/200 s; 0: done */
  time: number;
  at: number;
  /** what one unit of time holds of a note's length, and what is left over */
  unit: number;
  rest: number;
  volume: number;
  /** 0 to be stopped, 1 sounding, 2 sounding into the next, 3 silent */
  state: number;
}

/** 0x47D14 (start), 0x47ABE (stop) and 0x47E3C (one step) */
export class SongPlayer {
  private readonly voices: SongVoice[] = Array.from({ length: 5 }, () => ({ time: 0, at: 0, unit: 0, rest: 0, volume: 0, state: 3 }));
  private song: Uint8Array = new Uint8Array(0);
  /** the song gone back to when the one playing ends (-1: none) */
  current = -1;
  private readonly data: SongData;
  private readonly on: () => boolean;

  constructor(data: SongData, on: () => boolean = () => true) {
    this.data = data;
    this.on = on;
  }

  get playing(): boolean { return this.voices.some((v) => v.time !== 0); }

  stop(): Request[] {
    this.current = -1;
    for (const v of this.voices) v.time = 0;
    return [{ op: 'silence' }];
  }

  /** `now` is not 0 */
  start(n: number, now: number): Request[] {
    // the song to go back to is the one set before the call
    const before = this.current;
    const out = this.stop();
    if (n >= 0 && n < this.data.songs.length) this.begin(n, now);
    this.current = before;
    return out;
  }

  private begin(n: number, now: number): void {
    const s = (this.song = this.data.songs[n]);
    // (105 x tempo) / 24000 units of length to one of time
    const unit = Math.floor((105 * u16(s, 0)) / 24000) & 0xffff;
    // the count is one more than the voices: the first offset is passed over
    for (let i = 0; i < s[3] - 1 && i < 5; i++) {
      Object.assign(this.voices[i], { time: now, at: 0xe + u16(s, 6 + 2 * i), unit, rest: 0, volume: s[2], state: 3 });
    }
  }

  step(now: number): Request[] {
    const out: Request[] = [];
    let ended = false;
    const s = this.song;
    const sound = (voice: number, period: number, volume: number) => { if (this.on()) out.push(...tone(voice, period, volume)); };
    this.voices.forEach((v, n) => {
      if (!v.time || v.time > now) return;
      const off = () => { if (v.state < 3) sound(n, 0, 0); v.state = 3; };
      if (v.state === 0) {
        off();
        v.time++;
        return;
      }
      // commands before the note: 0x81 (a byte nothing reads) stops the voice, 0x84 sets the volume
      let guard = s.length;
      while (s[v.at] > 0x80 && s[v.at] !== 0xff && guard-- > 0) {
        if (s[v.at] === 0x81) off();
        else if (s[v.at] === 0x84) v.volume = s[v.at + 1];
        v.at += 2;
      }
      const note = s[v.at];
      // (the last two tests keep a damaged song from running on; ours)
      if (note === 0xff || note === undefined || !v.unit) {
        v.time = 0;
        off();
        ended = true;
        return;
      }
      const length = noteLength(s[v.at + 1]);
      v.time += Math.floor(length / v.unit);
      v.rest += length % v.unit;
      if (v.rest >= v.unit) { v.time++; v.rest -= v.unit; }
      if (note === 0x80) off();
      else {
        if (v.state !== 2) {
          off();
          sound(n, this.period(note), v.volume);
        }
        if (s[v.at + 1] & 0x40) v.state = 2;
        else if (note === s[v.at + 2]) { v.time--; v.state = 0; }
        else v.state = 1;
      }
      v.at += 2;
    });
    if (ended && !this.playing) {
      if (this.current >= 0) this.begin(this.current, now);
      else out.push({ op: 'silence' });
    }
    return out;
  }

  /** 0x4FEE0: note 60 is the table's own octave; at most two up or down */
  private period(note: number): number {
    const p = this.data.periods[note % 12], octave = Math.floor(note / 12) - 5;
    if (octave < 0) return (p << Math.min(-octave, 2)) & 0xffff;
    return p >> Math.min(octave, 2);
  }
}

/**
 * The calls: 0 / 1 sound off / on, 2..12 sample `n - 2` on two voices, 13, 16
 * and 17 a song, 14 a tune of tones, 18 wait for the song, 255 stop.
 */
export class SamplePlayer {
  on = true;
  busy = false;
  private readonly samples: readonly Pick<Sample, 'rate' | 'data'>[];
  private readonly tune: readonly TuneStep[];
  readonly song: SongPlayer | null;
  /** the time the songs are stepped by, in 1/200 s */
  now = 1;

  constructor(samples: readonly Pick<Sample, 'rate' | 'data'>[], tune: readonly TuneStep[] = [], songs?: SongData) {
    this.samples = samples;
    this.tune = tune;
    this.song = songs ? new SongPlayer(songs, () => this.on) : null;
  }

  call(n: number): Request[] {
    if (n === 0 || n === 1) {
      if (this.on === (n === 1)) return [];
      this.on = n === 1;
      return this.on ? [] : [{ op: 'silence' }];
    }
    if (n === 0xff) return this.song?.stop() ?? [{ op: 'silence' }];
    if (n in SONG_CALLS) return this.song?.start(SONG_CALLS[n], this.now) ?? [];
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

/**
 * One command of the dungeon (0x2EB2E..0x2EC68): a step sounds, pauses 50 ms
 * and moves; then, wherever the step or the script has put the party, the loop
 * sounds once more if that is not where it stood before.
 */
export function moveSounds(stepped: boolean, elsewhere: boolean): { n: number; after?: number }[] {
  return [...(stepped ? [{ n: 10, after: 0.05 }] : []), ...(elsewhere ? [{ n: 10 }] : [])];
}
