/**
 * The game's sound calls on the shell's audio service: the requests of
 * sound.ts (samples on two voices, the tune on three) played one after another,
 * as the game waits for each. A title without its sounds stays silent.
 */
import type { ShellAudio, StreamHandle, StreamSource } from '../../remake/audio.ts';
import { SamplePlayer, UNITS_PER_SECOND, WAVE_BYTES, type Request } from '../sound.ts';
import { fromBase64, type GameJson } from './data.ts';

/** the clock the game works its periods out with */
const CLOCK = 3579545;
/** a computer's turns can ask for many sounds at once: no more than this waits (ours) */
export const QUEUE_SECONDS = 6;

interface Voice { data: Int8Array; step: number; pos: number; volume: number; loop: boolean }
/** what sounds for `seconds`, from the start of the piece */
interface Piece { voices: (Voice | null)[]; seconds: number }

const signed = (b: Uint8Array) => new Int8Array(b.buffer, b.byteOffset, b.byteLength);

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
    } else if (q.op === 'tone') held[q.voice] = { data: signed(waves[q.wave].subarray(0, WAVE_BYTES[q.wave])), step: CLOCK / q.period, pos: 0, volume: q.volume / 64, loop: true };
    else if (q.op === 'off') held[q.voice] = null;
    else if (q.op === 'silence') held.fill(null);
    else if (q.op === 'pause') done.push({ voices: held.map((v) => v && { ...v }), seconds: q.units / UNITS_PER_SECOND });
  }
  if (seconds) done.push({ voices: two, seconds });
  return done;
}

/** plays queued pieces; voices 0 and 3 to the left, 1 and 2 to the right */
export class Queue implements StreamSource {
  private list: Piece[] = [];
  private done = 0;

  get seconds() { return this.list.reduce((n, p) => n + p.seconds, 0) - this.done; }
  add(more: Piece[]) { if (this.seconds < QUEUE_SECONDS) this.list.push(...more); }
  clear() { this.list = []; this.done = 0; }

  render(left: Float32Array, right: Float32Array, rate: number): void {
    for (let i = 0; i < left.length; i++) {
      let l = 0, r = 0;
      const piece = this.list[0];
      if (piece) {
        piece.voices.forEach((v, n) => {
          if (!v || (!v.loop && v.pos >= v.data.length)) return;
          const s = (v.data[Math.floor(v.pos) % v.data.length] / 128) * v.volume * 0.5;
          if (n === 0 || n === 3) l += s; else r += s;
          v.pos += v.step / rate;
        });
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
  private readonly queue = new Queue();
  private stream: StreamHandle | null = null;

  private readonly audio: ShellAudio | null;

  constructor(sounds: GameJson['sounds'], audio: ShellAudio | null) {
    this.audio = audio;
    this.samples = sounds?.samples.map((s) => fromBase64(s.data)) ?? [];
    this.waves = sounds?.waves.map(fromBase64) ?? [];
    this.player = sounds ? new SamplePlayer(sounds.samples.map((s, i) => ({ rate: s.rate, data: this.samples[i] })), sounds.tune) : null;
  }

  call(n: number): void {
    // while the page may not sound, nothing is stored up
    if (!this.player || !this.audio?.unlocked) return;
    const out = this.player.call(n);
    this.player.busy = false;
    if (n === 0xff) this.queue.clear();
    else this.queue.add(pieces(out, this.samples, this.waves));
    if (this.queue.seconds > 0 && !this.stream) this.stream = this.audio.stream(this.queue, { tag: 'gsf', leadMs: 80, chunk: 1024 });
  }

  stop(): void {
    this.queue.clear();
    this.stream?.stop();
    this.stream = null;
  }
}
