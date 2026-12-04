/**
 * MM1's PC-speaker sound at run time (`mm1-remake-sound`, game-rules section 14). The game's own player runs from the image on the interpreter: `dosound`
 * CODE+0x1AD6 / `noises` 0x1AB3 / `Sound_` 0x187A set the player's state in the code segment (pointer CS:0x1876, counter CS:0x1874, playing flag CS:0x1878,
 * mute byte CS:0x1879), and the timer interrupt 0x18ED (INT 8, 18.2 times a second) walks the sound's (duration, divisor) table, programming PIT channel 2
 * (ports 0x43 / 0x42) and the speaker gate (port 0x61). The interpreter delivers that interrupt from a clock (x86.ts `X86Timer`, harness `sound` /
 * `sndretail`): here the clock is in CPU clocks of the reference PC/XT, where a tick is exactly 4 x 65,536 = 262,144 clocks (the 8088 runs at 14.318 MHz / 3,
 * the PIT at 14.318 MHz / 12, and the game leaves channel 0 at the BIOS divisor 65,536: its only write to port 0x40 is `Restoreinterrupt_`'s 0 / 0 at exit).
 *
 * What the clock advances by (the time the game spends): `INSN_CLOCKS` per instruction (**hyp**: the mean of the pass-6 arrival bus estimate, 181-252 ms for
 * 42,000 instructions), one keyboard poll per `mykbhit` (`POLL_CLOCKS`, delay-clock.ts: the poll's own code + DOS's share, hyp), a timed delay its polls
 * (the frames' own count), a disk load its hold. The tick *times* of the stream are the game's (a sound's notes last whole ticks: code); where a tick falls
 * against the code, and so how long a sound-flag wait shows, follows the clock (hyp).
 *
 * The stream: every port write the run makes (inside the handler at the tick's due time, else at the clock's time), from the step's origin (the key the
 * step began with: `wait_` 0x4582 silences the speaker at a key, `Noteoff_` + flag 0), and the tail the sound would play on after the run stops (`tail`:
 * the handler run on, on a copy, until the flag clears or `TAIL_TICKS`).
 */
import { X86, type X86Timer, type StubDef } from '../x86.ts';
import { imageFetch } from '../ovr.ts';
import type { Mm1Mem } from './image.ts';
import { PC_XT, framePolls } from './delay-clock.ts';

export const SOUND = {
  /** the timer interrupt handler `setint_` 0x18A0 installs on INT 8 */
  HANDLER: 0x18ed,
  DOSOUND: 0x1ad6, NOISES: 0x1ab3, SOUND_: 0x187a, NOTEOFF: 0x197b,
  /** CS bytes: playing flag, mute byte (V toggles it, `volume` 0x49F2), counter word, pointer word, the table of ten pointers */
  FLAG: 0x1878, MUTE: 0x1879, COUNTER: 0x1874, PTR: 0x1876, TABLE: 0x154e,
  /** the old INT 8 vector the handler returns through (CS:0x154A segment, 0x154C offset): 0000:0000 in the image (setint_ never ran in the engine) */
  OLDVEC: 0x154a,
  /** `dosound`'s wait for a playing sound (0x1AE7: reached only with the flag set) and its exits: flag cleared (0x1AFA), dropped (0x1B06) */
  DOS_WAIT: 0x1ae7, DOS_DONE: 0x1afa, DOS_DROP: 0x1b06,
  /** `mykbhit`'s return address inside `dosound`'s wait */
  DOS_POLL_RET: 0x1aee,
  /** the battle won's wait for the sound before the victory tune (0xA1C1: `cmp byte cs:[1878], 0 / jne`), its exit */
  VIC_WAIT: 0xa1c1, VIC_DONE: 0xa1c9,
} as const;

/** CPU clocks of the reference PC/XT a timer tick lasts (code + hardware: PIT divisor 65,536, the 8088 at four PIT clocks) */
export const TICK_CLOCKS = 4 * 65536;
/** the reference machine's clock rate, clocks per ms */
export const CLOCKS_PER_MS = PC_XT.mhz * 1000;
/** one keyboard poll (`mykbhit` + DOS function 6) in CPU clocks (delay-clock.ts PC_XT: 195 game + 1,600 DOS, hyp) */
export const POLL_CLOCKS = PC_XT.pollGameClocks + PC_XT.pollDosClocks;
/** CPU clocks per instruction executed (**hyp**: 4.77 MHz x the arrival's 216 ms / 42,000 instructions, delay-clock.ts `ARRIVAL_MS.mid`) */
export const INSN_CLOCKS = 25;
/** how long a tail is run on at most (the title tune loops for ever; the longest other sound, the victory tune, is 134 ticks) */
export const TAIL_TICKS = 600;

/** the timer between runs (saved with the game): the clock, the next tick's due time, ticks so far, the port 0x61 latch */
export interface SoundState { clock: number; next: number; k: number; p61: number }
export const newSoundState = (): SoundState => ({ clock: 0, next: TICK_CLOCKS, k: 0, p61: 0x30 });

/** one port write of the stream: CPU clock (absolute), port, value */
export interface PortWrite { clk: number; port: number; v: number }
/** a step's sound as the shell plays it: port writes, ms from the step's origin */
export interface SoundStream {
  events: { ms: number; port: number; v: number }[];
  /** `mm1-remake-sound-edges`: the ms of every `Sound_` call of the step (a sound's writes run from its start to the next start or its end; the shell drops a
   *  sound `dosound` would not have started, game-rules 14.6) */
  starts?: number[];
}

/** what a run's sound side carries: the timer (x86.ts), the latch, the writes, the origin (clock at the step's first key read) */
export class SoundSink {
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

/** the polls-equivalent of a stretch of the clock (a sound-flag wait shown as a frame) */
export const clocksToPolls = (c: number): number => c / POLL_CLOCKS;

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

/** what each sound number is (game-rules 14.2, code: the callers; durations from the tables are ticks of 54.9 ms) */
export const SOUND_NAMES: Record<number, string> = {
  0: 'title tune (start_, loops until a key)', 1: 'encounter (encountr 0x45FD)', 2: 'special places (overlays: dosound(2))', 3: 'victory tune (0xA1CC)',
  4: 'the party is dead (alldead 0x6566)', 5: 'trap (trap 0x3A2D / 0x3B3A)', 6: 'error / refusal beep (noises 2; noises 3 = three of them)',
  7: 'bump (noises 1: a wall, a closed door, the map edge)', 8: 'a member goes down or dies (apdmch 0x9E52 / 0x9E8D)', 9: 'a monster dies (0xC27F, 0xCFAB; dropped while a sound plays)',
};
