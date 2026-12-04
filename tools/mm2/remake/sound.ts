/**
 * Might & Magic II (Amiga) sound in the remake (game-rules 23): the game's own sound routines (rules14, harness-verified) run on a private copy of the user's
 * DATA hunk and produce the audio.device request stream the game would issue; `Mm2Mixer` plays that stream the way audio.device and Paula would (code / hyp,
 * game-rules 23.5) as a pull source for the shell's title-blind audio service (`ShellAudio.stream`). No sample bank exists: the wave is the one the game computes
 * at start-up (a 256-byte sawtooth and six decimated copies, rules14 `waveInit`). Nothing of the user's data is stored; the tables and scripts are read from the
 * user's `mm2` at load.
 */
import type { Mem } from '../rules-mem.ts';
import { g as A } from '../rules-mem.ts';
import { dataImage, DATA_BASE, WIN } from './image.ts';
import { type SndIo, REQ, SND, soundInit, waveInit, playSound, playNote, tuneNotes } from '../rules14.ts';
import type { StreamSource } from '../../remake/audio.ts';

/** where the player's allocations live (the oracle's HEAP: the request block and the wave buffer) */
export const SND_HEAP = 0x400000, SND_HEAP_LEN = 0x1000;
const IOBLK_AT = SND_HEAP, WAVE_AT = SND_HEAP + 0x400;

/** a flat memory over the A4 window and the player's heap (bounds-checked) */
export class SoundMem implements Mem {
  win: Uint8Array; heap: Uint8Array;
  constructor(win: Uint8Array, heap = new Uint8Array(SND_HEAP_LEN)) { this.win = win; this.heap = heap; }
  private at(a: number): [Uint8Array, number] {
    if (a >= DATA_BASE && a < DATA_BASE + WIN) return [this.win, a - DATA_BASE];
    if (a >= SND_HEAP && a < SND_HEAP + SND_HEAP_LEN) return [this.heap, a - SND_HEAP];
    throw new Error(`mm2 sound: address ${a.toString(16)} outside the player's memory`);
  }
  r8(a: number) { const [b, o] = this.at(a); return b[o]; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  r32(a: number) { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  w8(a: number, v: number) { const [b, o] = this.at(a); b[o] = v & 0xff; }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v); }
}

/** the request stream (the harness's `calls`, same shapes): what audio.device is asked, between dos Delay(1) ticks */
export type SndEvent =
  | ['pervol', number, number, number] | ['finish', number]
  | ['write', number, number, number, number, number, number, number, number, number]
  | ['check', number, number] | ['wait', number] | ['tick'] | ['poll', number] | ['flush'] | ['drain'];

/** an io that records the stream the way rules16.py's stubs do (shared by the tests and the player) */
export function recordingIo(m: Mem, base: () => number, wave: () => number, keys: number[] = [], checks: number[] = []): SndIo & { drain(): void; log: SndEvent[] } {
  const log: SndEvent[] = [];
  const req = (a: number) => Math.trunc((a - base()) / REQ);
  return {
    log,
    beginIO(a) {
      const k = req(a);
      if (k === 0) log.push(['pervol', m.r32(a + 24), m.r16(a + 42), m.r16(a + 44)]);
      else if (k === 9) log.push(['finish', m.r32(a + 24)]);
      else {
        const d = m.r32(a + 34), w = wave();
        log.push(['write', k, m.r16(a + 28), m.r8(a + 30), m.r32(a + 24), d >= w && d < w + 1024 ? d - w : -1, m.r32(a + 38), m.r16(a + 42), m.r16(a + 44), m.r16(a + 46)]);
      }
    },
    checkIO(a) { const v = checks.length ? checks.shift()! : 0; log.push(['check', req(a), v]); return v; },
    waitIO(a) { log.push(['wait', req(a)]); },
    delay() { log.push(['tick']); },
    poll() { const v = keys.length ? keys.shift()! : 0; log.push(['poll', v]); return v; },
    flush() { log.push(['flush']); },
    drain() { log.push(['drain']); },
  };
}

/**
 * The game's sound state on a private memory: the start-up's two routines run once (rules14 `soundInit` / `waveInit`), then each sound, note or the title tune is
 * run through the verified routines and returns its request stream. The voices' state (active, last wave copy) carries over from sound to sound, as in the game.
 */
export class Mm2Sound {
  readonly m: SoundMem;
  constructor(exe: Uint8Array) {
    this.m = new SoundMem(Uint8Array.from(dataImage(exe)));
    let a = 0, p = 0;
    const io = { alloc: () => [IOBLK_AT, WAVE_AT][a++], port: () => 0x3d0000 + 0x40 * ++p, open: () => 0 };
    soundInit(this.m, io); waveInit(this.m, io);
  }
  get base() { return this.m.r32(A(SND.IOBLK)); }
  get wave() { return this.m.r32(A(SND.WAVE)); }
  /** the 1024 wave bytes (signed 8-bit PCM; bytes 508.. are chip memory the game never wrote: zero here, hyp) */
  waveBytes(): Int8Array { const o = this.wave - SND_HEAP; return new Int8Array(this.m.heap.buffer.slice(o, o + 1024)); }
  private run(f: (io: SndIo) => void, keys: number[] = []): SndEvent[] {
    const io = recordingIo(this.m, () => this.base, () => this.wave, keys);
    f(io);
    return io.log;
  }
  /** CODE+0x6FB8(id) with the engine's two switches (A4-31152 sounds, A4-31151 the step sound id 0) */
  sound(id: number, flags: { sounds: number; step: number } = { sounds: 1, step: 1 }, keys: number[] = []): SndEvent[] {
    this.m.w8(A(SND.SOUND_ON), flags.sounds); this.m.w8(A(SND.STEP_ON), flags.step);
    return this.run(io => playSound(this.m, io, id), keys);
  }
  note(note: number, ticks: number): SndEvent[] { return this.run(io => playNote(this.m, io, note, ticks)); }
  /** the title tune (OVL+0x2AC0 mode 0's notes) */
  tune(keys: number[] = []): SndEvent[] { return this.run(io => tuneNotes(this.m, io), keys); }
}

// ---- playing a request stream --------------------------------------------------------------------------------------------------------------------------------------------
/** dos Delay(1): one tick of 1/50 s (TICKS_PER_SECOND is 50 on both PAL and NTSC machines) */
export const TICK_S = 1 / 50;
interface Voice { on: boolean; off: number; len: number; pos: number; period: number; vol: number }
/**
 * The four voices as audio.device and Paula play the requests (code-read semantics of the RKM, hyp in the details): a write (command 3, cycles 0) starts its
 * bytes from the start on the voices of its unit mask and loops them; PERVOL (0x0C, no ADIOF_SYNCCYCLE) changes period and volume at once; FINISH (0x0B, no
 * SYNCCYCLE) stops the voice at once. Each tick's requests apply at the tick's start. Output: voices 0 / 3 left, 1 / 2 right (Paula's hard stereo), volume / 64.
 */
export class Mm2Mixer implements StreamSource {
  private wave: Int8Array;
  private v: Voice[] = [0, 1, 2, 3].map(() => ({ on: false, off: 0, len: 2, pos: 0, period: 428, vol: 0 }));
  private queue: SndEvent[][] = [];
  private cur: SndEvent[] = [];
  private at = 0;
  /** seconds left in the current tick */
  private left = 0;
  clock: number;
  gain: number;
  constructor(wave: Int8Array, o: { clock?: number; gain?: number } = {}) { this.wave = wave; this.clock = o.clock ?? 3546895; this.gain = o.gain ?? 0.5; }
  /** queue a stream after what is playing */
  push(ev: SndEvent[]) { if (ev.length) this.queue.push(ev); }
  /** stop everything (a key in the game stops a sound at its next note; the remake cuts it) */
  cut() { this.queue = []; this.cur = []; this.at = 0; this.left = 0; for (const x of this.v) x.on = false; }
  get busy() { return this.queue.length > 0 || this.at < this.cur.length || this.left > 0; }
  private apply(e: SndEvent) {
    const each = (unit: number, f: (x: Voice) => void) => { for (let i = 0; i < 4; i++) if (unit & (1 << i)) f(this.v[i]); };
    if (e[0] === 'write') {
      const [, , cmd, , unit, off, len, period, vol] = e;
      if (cmd !== 3 || off < 0) return;
      each(unit, x => { x.on = true; x.off = off; x.len = Math.max(1, len); x.pos = 0; x.period = period; x.vol = vol; });
    } else if (e[0] === 'pervol') { const [, unit, period, vol] = e; each(unit, x => { x.period = period; x.vol = vol; }); }
    else if (e[0] === 'finish') each(e[1], x => { x.on = false; });
  }
  /** run requests up to the next tick; false when nothing is left */
  private nextTick(): boolean {
    for (;;) {
      if (this.at >= this.cur.length) { if (!this.queue.length) return false; this.cur = this.queue.shift()!; this.at = 0; }
      const e = this.cur[this.at++];
      if (e[0] === 'tick') { this.left = TICK_S; return true; }
      this.apply(e);
    }
  }
  render(left: Float32Array, right: Float32Array, rate: number) {
    const dt = 1 / rate;
    for (let i = 0; i < left.length; i++) {
      if (this.left <= 0 && !this.nextTick()) { /* idle: the voices go on as the last requests left them (the game silences them with volume 0) */ }
      this.left -= dt;
      let l = 0, r = 0;
      for (let k = 0; k < 4; k++) {
        const x = this.v[k];
        if (!x.on || !x.vol || x.period <= 0) continue;
        const s = (this.wave[x.off + (Math.floor(x.pos) % x.len)] ?? 0) / 128 * Math.min(64, x.vol) / 64;
        if (k === 0 || k === 3) l += s; else r += s;
        x.pos += this.clock / x.period * dt;
        if (x.pos >= x.len) x.pos %= x.len;
      }
      left[i] = l * this.gain; right[i] = r * this.gain;
    }
  }
}
