/**
 * The game's sound calls on the shell's audio service: the requests of
 * sound.ts. Samples and the tune are played one after another, as the game
 * waits for each; a song runs beside them, stepped every 10 ms of the stream.
 * A title without its sounds stays silent.
 */
import type { ShellAudio, StreamHandle, StreamSource } from '../../remake/audio.ts';
import { SamplePlayer, SONG_CALLS, SONG_STEP, SONG_UNITS, UNITS_PER_SECOND, WAVE_BYTES, type Request, type SongPlayer } from '../sound.ts';
import { fromBase64, type GameJson } from './data.ts';

/** the clock the game works its periods out with */
const CLOCK = 3579545;
/** a computer's turns can ask for many sounds at once: no more than this waits (ours) */
export const QUEUE_SECONDS = 6;

interface Voice { data: Int8Array; step: number; pos: number; volume: number; loop: boolean }
/** what sounds for `seconds`, from the start of the piece */
interface Piece { voices: (Voice | null)[]; seconds: number }

const signed = (b: Uint8Array) => new Int8Array(b.buffer, b.byteOffset, b.byteLength);

const toneVoice = (q: Request & { op: 'tone' }, waves: readonly Uint8Array[]): Voice =>
  ({ data: signed(waves[q.wave].subarray(0, WAVE_BYTES[q.wave])), step: CLOCK / q.period, pos: 0, volume: q.volume / 64, loop: true });

/** the voices a call or a step leaves sounding */
function apply(held: (Voice | null)[], q: Request, waves: readonly Uint8Array[]): void {
  if (q.op === 'tone') held[q.voice] = toneVoice(q, waves);
  else if (q.op === 'off') held[q.voice] = null;
  else if (q.op === 'silence') held.fill(null);
}

/** the requests of one call as pieces */
export function pieces(out: readonly Request[], samples: readonly Uint8Array[], waves: readonly Uint8Array[]): Piece[] {
  const done: Piece[] = [];
  const held: (Voice | null)[] = [null, null, null, null];
  let sample = -1, seconds = 0;
  const two: (Voice | null)[] = [null, null, null, null];
  for (const q of out) {
    if (q.op === 'copy') sample = q.sample;
    else if (q.op === 'write') {
      const data = signed(samples[sample]);
      two[q.channel] = { data, step: CLOCK / q.period, pos: 0, volume: q.volume / 64, loop: false };
      seconds = data.length / (CLOCK / q.period);
    } else if (q.op === 'pause') done.push({ voices: held.map((v) => v && { ...v }), seconds: q.units / UNITS_PER_SECOND });
    else apply(held, q, waves);
  }
  if (seconds) done.push({ voices: two, seconds });
  return done;
}

/** plays queued pieces and the song; voices 0 and 3 to the left, 1 and 2 to the right */
export class Queue implements StreamSource {
  private list: Piece[] = [];
  private done = 0;
  private readonly held: (Voice | null)[] = [null, null, null, null];
  /** the part of a step of the song not yet come */
  private due = 0;
  private readonly player: SamplePlayer | null;
  private readonly waves: readonly Uint8Array[];

  constructor(player: SamplePlayer | null = null, waves: readonly Uint8Array[] = []) {
    this.player = player;
    this.waves = waves;
  }

  get seconds() { return this.list.reduce((n, p) => n + p.seconds, 0) - this.done; }
  add(more: Piece[]) { if (this.seconds < QUEUE_SECONDS) this.list.push(...more); }
  clear() { this.list = []; this.done = 0; this.held.fill(null); }
  /** what a call asked of the song's voices */
  now(out: readonly Request[]) { for (const q of out) apply(this.held, q, this.waves); }

  render(left: Float32Array, right: Float32Array, rate: number): void {
    const song: SongPlayer | null = this.player?.song ?? null;
    for (let i = 0; i < left.length; i++) {
      let l = 0, r = 0;
      const mix = (v: Voice | null, n: number) => {
        if (!v || (!v.loop && v.pos >= v.data.length)) return;
        const s = (v.data[Math.floor(v.pos) % v.data.length] / 128) * v.volume * 0.5;
        if (n === 0 || n === 3) l += s; else r += s;
        v.pos += v.step / rate;
      };
      if (song?.playing) {
        this.due += SONG_UNITS / SONG_STEP / rate;
        if (this.due >= 1) {
          this.due--;
          this.player!.now += SONG_STEP;
          this.now(song.step(this.player!.now));
        }
      }
      this.held.forEach(mix);
      const piece = this.list[0];
      if (piece) {
        piece.voices.forEach(mix);
        this.done += 1 / rate;
        if (this.done >= piece.seconds) { this.list.shift(); this.done = 0; }
      }
      left[i] = l;
      right[i] = r;
    }
  }
}

export class GatewaySound {
  private readonly player: SamplePlayer | null;
  private readonly samples: Uint8Array[];
  private readonly waves: Uint8Array[];
  private readonly queue: Queue;
  private stream: StreamHandle | null = null;

  private readonly audio: ShellAudio | null;

  constructor(sounds: GameJson['sounds'], audio: ShellAudio | null) {
    this.audio = audio;
    this.samples = sounds?.samples.map((s) => fromBase64(s.data)) ?? [];
    this.waves = sounds?.waves.map(fromBase64) ?? [];
    // (an export made before the songs has none)
    const songs = sounds?.songs && sounds.periods ? { songs: sounds.songs.map(fromBase64), periods: sounds.periods } : undefined;
    this.player = sounds ? new SamplePlayer(sounds.samples.map((s, i) => ({ rate: s.rate, data: this.samples[i] })), sounds.tune, songs) : null;
    this.queue = new Queue(this.player, this.waves);
  }

  /** `after`: seconds the game pauses behind the call */
  call(n: number, after = 0): void {
    // while the page may not sound, nothing is stored up
    if (!this.player || !this.audio?.unlocked) return;
    const out = this.player.call(n);
    this.player.busy = false;
    if (n === 0xff) this.queue.clear();
    // a song's start and end, and the switch, act at once; the rest waits its turn
    if (n === 0xff || n === 0 || n === 1 || n in SONG_CALLS) this.queue.now(out);
    else this.queue.add(pieces(out, this.samples, this.waves));
    if (after) this.queue.add([{ voices: [], seconds: after }]);
    if ((this.queue.seconds > 0 || this.player.song?.playing) && !this.stream) this.stream = this.audio.stream(this.queue, { tag: 'gsf', leadMs: 80, chunk: 1024 });
  }

  toggle(): void {
    if (this.player) this.call(this.player.on ? 0 : 1);
  }

  stop(): void {
    this.player?.song?.stop();
    this.queue.clear();
    this.stream?.stop();
    this.stream = null;
  }
}

/** the songs around a command: a treasure opening or closing (0x3A65C), a script's picture while its flag is set (0x39616) */
export function songCalls(now: { hoardBefore: boolean; hoard: boolean; flag: number; picture: boolean; sang: boolean }): { calls: number[]; sang: boolean } {
  const calls = now.hoard !== now.hoardBefore ? [now.hoardBefore ? 0xff : 16] : [];
  let sang = now.flag !== 0 && now.sang;
  if (now.flag !== 0 && now.picture && !sang) {
    sang = true;
    calls.push(16);
  }
  return { calls, sang };
}

export type TitleSong = 'due' | 'playing' | 'done';

/** the title song (0x2ED3E): over the first choice of a new game once sound may play; ours to stop it there */
export function titleSong(phase: TitleSong, starting: boolean, unlocked: boolean): { phase: TitleSong; call?: number } {
  if (phase === 'due' && starting && unlocked) return { phase: 'playing', call: 13 };
  if (phase === 'playing' && !starting) return { phase: 'done', call: 0xff };
  return { phase };
}
