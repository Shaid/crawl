/**
 * The sounds in play: the files of `npm run lol:sound` mixed into one stream, by the program's rules (`sound/request.ts`):
 * a sample takes one of four voices or, when none takes its priority, the effect is played by the AdLib driver; the
 * driver has one sound per channel and the higher priority keeps it; one piece of music at a time, repeating where its
 * writes repeat. Recorded lines wait for one another and stop when the reader reads on (ours). Mixing clips is not the
 * chip: an effect does not take a channel away from the music. Without the files nothing sounds. Presentation only:
 * none of this is in the game state.
 */
import { findLine, request, voiceFor, type SpeechEntry } from '../sound/request.ts';

export interface LolSoundIndex {
  /** an effect's priority word and its sample, if it has one */
  effects: Record<number, { priority: number; sample?: string }>;
  /** by `.ADL` file: an effect's clip, channel, priority and level */
  fm: Record<string, Record<number, [clip: string, channel: number, priority: number, level: number]>>;
  /** a music number: the file it loads and its clip; `loop` in seconds: where it goes back to from the end */
  music: Record<number, { file: string; clip: string; loop?: number }>;
}
/** by archive (the level; 0 the common one): the index's entries, the file of each being its place */
export type LolSpeechIndex = Record<number, [id: number, ch: number, part: number][]>;

export type LolSoundEvent =
  | { type: 'sound'; id: number; volume?: number }
  | { type: 'music'; track: number }
  | { type: 'load-music'; track: number }
  | { type: 'speech'; level: number; id: number; ch: number }
  | { type: 'hush' };

/** the closing program's clips (`sound/finale.ts`): its score by number, effects, and its sample files by name */
export interface FinaleSoundIndex {
  score: Record<number, { clip: string; loop?: number; /** seconds the driver takes to fade it */ fade?: number }>;
  effects: Record<number, string>;
  samples: Record<string, string>;
}

export interface Clip { pcm: Float32Array; rate: number }
interface Playing { clip: Clip; at: number; gain: number; priority: number; loop: number | null; /** gain lost each second */ falling?: number }

const s8 = (v: number) => (v << 24) >> 24;
/** the sample volume of the options, at which a sample asked for at full loudness plays unattenuated */
const SETTING = 100;

export class LolMixer {
  /** the four digital voices; the driver's channels */
  private samples: (Playing | null)[] = [null, null, null, null];
  private channels: (Playing | null)[] = Array.from({ length: 10 }, () => null);
  private piece: Playing | null = null;
  /** recorded lines: the one playing and those that follow */
  private lines: string[] = [];
  private line: Playing | null = null;
  private lineStarting = false;
  private spoken = 0;                      // counts the hushes, so that a late load is dropped
  private clips = new Map<string, Promise<Clip | null>>();
  private wanted = '';
  /** the `.ADL` file the driver holds: the effects are its own */
  private file = '';
  voices = true;
  /** what was started (the browser check reads it) */
  readonly started: string[] = [];
  private index: LolSoundIndex;
  private speech: LolSpeechIndex;
  private load: (file: string) => Promise<Clip | null>;
  constructor(index: LolSoundIndex, load: (file: string) => Promise<Clip | null>, speech: LolSpeechIndex = {}) { this.index = index; this.load = load; this.speech = speech; }

  private clip(file: string): Promise<Clip | null> {
    return this.clips.get(file) ?? this.clips.set(file, this.load(file)).get(file)!;
  }

  private note(file: string): void { this.started.push(file); if (this.started.length > 64) this.started.shift(); }

  event(e: LolSoundEvent): void {
    if (e.type === 'sound') this.effect(e.id, e.volume ?? 0xff);
    else if (e.type === 'music') this.music(e.track);
    else if (e.type === 'load-music') this.loadMusic(e.track);
    else if (e.type === 'speech') this.say(e.level, e.id, e.ch);
    else this.hush();
  }

  effect(id: number, volume = 0xff): void {
    const entry = this.index.effects[id];
    if (!entry) return;
    const priorities = this.samples.map(v => v?.priority ?? null);
    const r = request(id, volume, entry.priority, SETTING, p => !!entry.sample && voiceFor(priorities, p) >= 0, !!entry.sample);
    if (r.sample) {
      const at = voiceFor(priorities, r.sample.priority), file = entry.sample!;
      const playing: Playing = { clip: { pcm: new Float32Array(0), rate: 1 }, at: 0, gain: Math.min(1, r.sample.volume / 0xff), priority: r.sample.priority, loop: null };
      this.samples[at] = playing;                       // taken at once, so that the next request sees it
      void this.clip(file).then(clip => { if (!clip) { if (this.samples[at] === playing) this.samples[at] = null; return; } playing.clip = clip; this.note(file); });
      return;
    }
    const sound = (this.index.fm[this.file] ?? this.index.fm['SFX'] ?? {})[r.fm!.id];
    if (!sound) return;
    const [file, channel, priority, level] = sound;
    const holder = this.channels[channel];
    if (holder && s8(priority) < s8(holder.priority)) return;
    // the driver adds attenuation in steps of 0.75 dB
    const steps = ((level * 0xff) >> 8) - ((level * r.fm!.volume) >> 8);
    const playing: Playing = { clip: { pcm: new Float32Array(0), rate: 1 }, at: 0, gain: channel === 9 ? 1 : 10 ** (-0.75 * steps / 20), priority, loop: null };
    this.channels[channel] = playing;
    void this.clip(file).then(clip => { if (!clip) { if (this.channels[channel] === playing) this.channels[channel] = null; return; } playing.clip = clip; this.note(file); });
  }

  /** the file of a number is what the driver holds from now on */
  loadMusic(n: number): void {
    const m = this.index.music[n];
    if (m) this.file = m.file;
  }

  music(n: number): void {
    const m = this.index.music[n];
    this.loadMusic(n);
    const file = m?.clip ?? '';
    if (file === this.wanted) return;
    this.wanted = file;
    this.piece = null;
    if (m) void this.clip(file).then(clip => { if (clip && this.wanted === file) { this.piece = { clip, at: 0, gain: 1, priority: 0, loop: m.loop ?? null }; this.note(file); } });
  }

  /** a recorded line: its parts follow what is being said */
  say(level: number, id: number, ch: number): void {
    if (!this.voices) return;
    const archive = id & 0x4000 ? 0 : level, list = this.speech[archive];
    if (!list) return;
    const entries: SpeechEntry[] = list.map(([i, c, p]) => ({ id: i, ch: c, part: p }));
    for (const at of findLine(entries, id, ch)) this.lines.push(`speech/${archive}/${at}.wav`);
    this.next();
  }

  private next(): void {
    if (this.line || this.lineStarting) return;
    const file = this.lines.shift();
    if (!file) return;
    const spoken = this.spoken;
    this.lineStarting = true;
    void this.load(file).then(clip => {                  // lines are not kept: there are thousands
      if (spoken !== this.spoken) return;
      this.lineStarting = false;
      if (clip) { this.line = { clip, at: 0, gain: 1, priority: 0xff, loop: null }; this.note(file); }
      else this.next();
    });
  }

  // the closing program's requests: it has one piece, one sample voice and the driver's effects, and none of the game's
  // lists or priorities are asked (its own clips, `FinaleSoundIndex`)

  /** fetch before it is needed, so that a sound starts when it is asked for */
  preload(files: Iterable<string>): void { for (const f of files) void this.clip(f); }

  private start(file: string, gain: number, loop: number | null, hold: (p: Playing | null) => void, still: (p: Playing) => boolean): void {
    const playing: Playing = { clip: { pcm: new Float32Array(0), rate: 1 }, at: 0, gain, priority: 0xff, loop };
    hold(playing);
    void this.clip(file).then(clip => { if (!clip) { if (still(playing)) hold(null); return; } playing.clip = clip; this.note(file); });
  }

  /** silences everything */
  stopAll(): void {
    this.hush();
    this.piece = null; this.wanted = '';
    this.samples.fill(null); this.channels.fill(null);
  }

  tune(file: string | null, loop: number | null = null): void {
    this.piece = null; this.wanted = file ?? '';
    // the FM clips are scaled to their own peak: held below it so that the voice over them is not cut off (ours)
    if (file) this.start(file, 0.6, loop, p => { this.piece = p; }, p => this.piece === p);
  }

  /** the piece falls silent over this many seconds (a straight line: ours; the program's driver has its own shape) */
  fadeTune(seconds: number): void {
    if (this.piece) this.piece.falling = this.piece.gain / Math.max(0.01, seconds);
  }

  /** the one sample voice: a new sample ends the one playing; null stops it */
  voice(file: string | null, gain = 1): void {
    this.samples.fill(null);
    if (file) this.start(file, gain, null, p => { this.samples[0] = p; }, p => this.samples[0] === p);
  }

  /** an effect of the closing program's score file; null stops it */
  cue(file: string | null, gain = 1): void {
    this.channels.fill(null);
    if (file) this.start(file, gain, null, p => { this.channels[0] = p; }, p => this.channels[0] === p);
  }

  hush(): void { this.spoken++; this.lines = []; this.line = null; this.lineStarting = false; }

  /** is a line being said or waiting */
  get speaking(): boolean { return !!this.line || this.lineStarting || this.lines.length > 0; }

  /** the audio service pulls the next frames */
  render(left: Float32Array, right: Float32Array, rate: number): void {
    left.fill(0);
    const add = (v: Playing): boolean => {
      const { pcm } = v.clip, step = v.clip.rate / rate;
      if (!pcm.length) return true;                      // still loading
      for (let i = 0; i < left.length; i++, v.at += step) {
        if (v.falling !== undefined && (v.gain -= v.falling / rate) <= 0) return false;
        if (v.at >= pcm.length - 1) {
          if (v.loop === null) return false;
          const back = Math.min(pcm.length - 2, v.loop * v.clip.rate);
          v.at = back + (v.at - (pcm.length - 1)) % (pcm.length - 1 - back);
        }
        const j = v.at | 0, f = v.at - j;
        left[i]! += (pcm[j]! * (1 - f) + pcm[j + 1]! * f) * v.gain;
      }
      return true;
    };
    if (this.piece && !add(this.piece)) this.piece = null;
    for (const bank of [this.samples, this.channels]) bank.forEach((v, i) => { if (v && !add(v) && bank[i] === v) bank[i] = null; });
    if (this.line && !add(this.line)) { this.line = null; this.next(); }
    for (let i = 0; i < left.length; i++) left[i] = Math.max(-1, Math.min(1, left[i]!));
    right.set(left);
  }
}

/** a mono WAV of 16 or 8 bits, as `wavBytes` and `wav8` write them */
export function wavClip(bytes: ArrayBuffer): Clip | null {
  if (bytes.byteLength < 45) return null;
  const d = new DataView(bytes), rate = d.getUint32(24, true);
  if (d.getUint16(34, true) === 8) {
    const n = Math.min(d.getUint32(40, true), bytes.byteLength - 44);
    return { rate, pcm: Float32Array.from({ length: n }, (_, i) => (d.getUint8(44 + i) - 128) / 128) };
  }
  return { rate, pcm: Float32Array.from({ length: (bytes.byteLength - 44) >> 1 }, (_, i) => d.getInt16(44 + 2 * i, true) / 32768) };
}

/** the mixer over the made files, or null when they have not been made */
export async function loadSounds(base: string): Promise<LolMixer | null> {
  const json = <T>(name: string) => fetch(`${base}/${name}`).then(r => (r.ok ? r.json() as Promise<T> : null)).catch(() => null);
  const [index, speech] = await Promise.all([json<LolSoundIndex>('index.json'), json<LolSpeechIndex>('speech.json')]);
  if (!index?.fm) return null;
  return new LolMixer(index, file => fetch(`${base}/${file}`).then(async r => (r.ok ? wavClip(await r.arrayBuffer()) : null)).catch(() => null), speech ?? {});
}
