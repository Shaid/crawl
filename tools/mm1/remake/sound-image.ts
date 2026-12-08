/**
 * The PC-speaker player run FROM THE IMAGE: test oracle and offline extractor only (never imported by the shell's graph; tools/mm1/remake/runtime-guard.test.ts).
 * Until 2026-12-08 this was the remake's sound: the game's own player (`dosound` 0x1AD6 / `noises` 0x1AB3 / `Sound_` 0x187A / `Noteoff_` 0x197B and the timer
 * interrupt 0x18ED, game-rules 14) ran on the 8086 interpreter with a clock (the timing model of `sound.ts`: 262,144 clocks a tick, 25 an instruction, 1,795 a
 * poll). Since the decision of 2026-12-08 the play path plays clips that `tools/mm1/sound-extract.ts` records from this code, and `sound.ts`' `ClipSink` models
 * the player's observable behaviour (which sound starts at which tick, how long a wait lasts) from the clip index. This module keeps the original: the
 * extractor runs every sound through it, and the engine-level parity tests run the engine with it (`mm1Oracle.sound`) against the clip path.
 */
import { X86, type StubDef } from '../x86.ts';
import { imageFetch } from '../ovr.ts';
import type { Mm1Mem } from './image.ts';
import type { X86Timer } from '../x86.ts';
import { SOUND, TICK_CLOCKS, CLOCKS_PER_MS, POLL_CLOCKS, INSN_CLOCKS, TAIL_TICKS, type SoundState, type PortWrite, type SoundStream, type SoundHost } from './sound.ts';
import { framePolls } from './delay-clock.ts';
import type { SoundOracle } from './engine.ts';

export const newSoundState = (): SoundState => ({ clock: 0, next: TICK_CLOCKS, k: 0, p61: 0x30 });

/** what a run's sound side carries: the timer (x86.ts), the latch, the writes, the origin (clock at the step's first key read) */
export class SoundSink implements SoundHost {
  readonly kind = 'image' as const;
  readonly t: X86Timer;
  p61: number;
  readonly writes: PortWrite[] = [];
  /** the clocks of the run's `Sound_` calls (0x187A entered) */
  readonly starts: number[] = [];
  origin?: number;
  constructor(s: SoundState) {
    this.t = { clock: s.clock, next: s.next, period: TICK_CLOCKS, insn: INSN_CLOCKS, k: s.k, insvc: false, cur: -1, steps: 0, vector: SOUND.HANDLER, bios: [0, 0] };
    this.p61 = s.p61;
  }
  state(): SoundState { return { clock: this.t.clock, next: this.t.next, k: this.t.k, p61: this.p61 }; }
  /** a port write (x86.ts `port`): the speaker's ports only */
  out(port: number, v: number) {
    if (port !== 0x42 && port !== 0x43 && port !== 0x61) return;
    if (port === 0x61) this.p61 = v & 255;
    this.writes.push({ clk: this.t.cur >= 0 ? this.t.next - this.t.period : this.t.clock, port, v: v & 255 });
  }
  /** a port read (`in al, 61h`): the latch */
  in(port: number): number { return port === 0x61 ? this.p61 : 0xff; }
  /** time the game spends outside instructions */
  polls(n: number) { this.t.clock += n * POLL_CLOCKS; }
  units(u: number) { this.polls(framePolls(u)); }
}


/**
 * The rest of a playing sound after a run stops (the player waits for a key while it plays on; a key silences it): on a copy of the code segment, the
 * handler is delivered tick by tick through the game's own wait loop 0xA1C1 (the clock jumps to each tick: the loop's iterations change nothing) until the
 * flag clears or `TAIL_TICKS`. The writes go to `sink` (not committed: the run's state is untouched).
 */
export function tail(m: Mm1Mem, s: SoundState, sink: SoundSink): void {
  if (!m.cs[SOUND.FLAG] || m.cs[SOUND.MUTE]) return;
  const mem = { r8: (a: number) => (a < 0x10000 ? m.ds[a] : cs[a - 0x10000]), r16: (a: number) => mem.r8(a) | (mem.r8(a + 1) << 8),
    w8: (a: number, v: number) => { if (a >= 0x10000) cs[(a - 0x10000) & 0xffff] = v & 255; }, w16: (a: number, v: number) => { mem.w8(a, v); mem.w8(a + 1, v >> 8); } };
  const cs = m.cs.slice();
  Object.assign(sink.t, { clock: s.clock, next: s.next, k: s.k, insvc: false, cur: -1, limit: s.k + TAIL_TICKS });
  sink.p61 = s.p61;
  const wrapFetch = imageFetch(a => cs[a]);
  const watch = new Map<number, (x: X86) => void>([[SOUND.VIC_WAIT, () => { if (sink.t.clock < sink.t.next) sink.t.clock = sink.t.next; }]]);
  const x = new X86({ mem, fetch: ip => (ip <= 0xfff8 ? cs.subarray(ip, ip + 8) as unknown as number[] : wrapFetch(ip)), stubs: new Map<number, StubDef>(),
    stops: [SOUND.VIC_DONE], timer: sink.t, watch, port: (p, v) => sink.out(p, v), portIn: p => sink.in(p) });
  try { x.run(SOUND.VIC_WAIT, 50_000_000); } catch { /* a stray path: the tail ends there */ }
  delete sink.t.limit;
}

/** the step's stream: the writes from `origin` on, in ms of the reference machine */
export function streamOf(writes: PortWrite[], origin: number, starts: number[] = []): SoundStream {
  return { events: writes.filter(w => w.clk >= origin).map(w => ({ ms: (w.clk - origin) / CLOCKS_PER_MS, port: w.port, v: w.v })),
    starts: starts.filter(c => c >= origin).map(c => (c - origin) / CLOCKS_PER_MS) };
}


/** the engine's sound oracle (`mm1Oracle.sound`, tests only): the game's own player in place of the clip model */
export const imageOracle: SoundOracle = {
  newState: newSoundState,
  sink: s => new SoundSink(s),
  tail: (m, s) => { const ts = new SoundSink(s); tail(m, s, ts); return ts.writes; },
  streamOf,
};
