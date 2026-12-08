/**
 * MM1's PC-speaker sound at run time (`mm1-remake-sound`, `rt-port-mm1-sound`; game-rules section 14). Decision 2026-12-08: the play path does NOT run the game's
 * player (it was `dosound` CODE+0x1AD6 / `noises` 0x1AB3 / `Sound_` 0x187A / `Noteoff_` 0x197B and the timer interrupt 0x18ED on the interpreter, X4 of
 * docs/remake-runtime-interpreter-inventory.md). Every sound is a fixed table of (duration in ticks, PIT divisor) pairs in the code segment that nothing writes
 * (census: the only stores into CS:0x154E..0x1873 are none; the player's own words CS:0x1874 / 0x1876 / 0x1878 / 0x1879 are the only state), so each of the ten
 * sounds is recorded once to a clip (`tools/mm1/sound-extract.ts` -> public/assets/mm1/dosega/sound/NNN.wav + index.json, from the user's own MM.EXE, by the
 * original player on the interpreter: `sound-image.ts`) and the engine plays those. This module is what the run needs and nothing more; it imports the
 * interpreter for its TYPES only (`X86Timer`).
 *
 * What the player did that the remake still shows, kept exactly (the timing model is the old one, so nothing moves): a tick is 4 x 65,536 = 262,144 clocks of the
 * reference PC/XT (code + hardware); the clock advances `INSN_CLOCKS` per instruction (hyp), a poll's `POLL_CLOCKS` (hyp), a delay's polls, a load's hold. A sound
 * called at clock c starts at the first tick strictly after c (the handler reads its first pair then), its pairs last d_i ticks, and its terminator (duration 0)
 * is read `ticks` later: the flag CS:0x1878 clears there. So a sound is fully described by its index entry: (start tick, `ticks`). The three behaviours that
 * depend on the length: `dosound` waits for the sound playing (frame 'sound', the new one starting at the first tick after the wait), the battle won waits for the
 * sound before the victory tune (frame 'soundwait'), and a sound still playing when a run stops plays on until the next key silences it (the tail). Without the
 * clips (no extractor run) the clip index is absent: the sounds are silent and take no time (nothing waits), the game plays on.
 */
import type { X86Timer } from '../x86.ts';
import { PC_XT, framePolls } from './delay-clock.ts';

export const SOUND = {
  /** the timer interrupt handler `setint_` 0x18A0 installs on INT 8 (image path only) */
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
  /** the code that clears the playing flag (CS:0x1878 = 0): `start_` 0x19C2, `wait_` 0x45B1 (every key), `alldead`'s Enter 0x662C, Ctrl+A at the battle prompt
   *  0x989B; 0xA237 puts the saved word back (a clear when the saved flag byte is 0, which it always is: Ctrl+A saved it after the clear) */
  FLAG_CLEARS: [0x19c2, 0x45b1, 0x662c, 0x989b] as readonly number[], FLAG_RESTORE: 0xa237,
} as const;

/** CPU clocks of the reference PC/XT a timer tick lasts (code + hardware: PIT divisor 65,536, the 8088 at four PIT clocks) */
export const TICK_CLOCKS = 4 * 65536;
/** the reference machine's clock rate, clocks per ms */
export const CLOCKS_PER_MS = PC_XT.mhz * 1000;
/** one tick in ms of the reference machine (54.96: the model's 4.77 MHz; the real PC's tick is 54.925 ms) */
export const TICK_MS = TICK_CLOCKS / CLOCKS_PER_MS;
/** one keyboard poll (`mykbhit` + DOS function 6) in CPU clocks (delay-clock.ts PC_XT: 195 game + 1,600 DOS, hyp) */
export const POLL_CLOCKS = PC_XT.pollGameClocks + PC_XT.pollDosClocks;
/** CPU clocks per instruction executed (**hyp**: 4.77 MHz x the arrival's 216 ms / 42,000 instructions, delay-clock.ts `ARRIVAL_MS.mid`) */
export const INSN_CLOCKS = 25;
/** how long a tail is run on at most in the image path (the title tune loops for ever; the longest other sound, the victory tune, is 134 ticks) */
export const TAIL_TICKS = 600;

/** the timer handler's instructions on a tick with no sound playing (0x18ED..0x196A, 14 instructions) plus what the delivery costs (fitted on the image clock over 80 walked steps: 428 clocks a tick, hyp); the image path counts them */
export const HANDLER_IDLE_CLOCKS = 428;
/** the clip path has no ticks to deliver, so the time the handler took out of each tick is spread over the instructions and polls (the image clock advanced by it) */
export const TIMER_OVERHEAD = 1 + HANDLER_IDLE_CLOCKS / (4 * 65536 - HANDLER_IDLE_CLOCKS);
/** a tick while a sound plays runs the handler's longer path (the counter step: 8 more instructions); fitted like the idle cost on whole fights (hyp) */
export const HANDLER_PLAY_CLOCKS = HANDLER_IDLE_CLOCKS + 5 * 25;
export const PLAY_OVERHEAD = 1 + HANDLER_PLAY_CLOCKS / (4 * 65536 - HANDLER_PLAY_CLOCKS);

/** the polls-equivalent of a stretch of the clock (a sound-flag wait shown as a frame) */
export const clocksToPolls = (c: number): number => c / POLL_CLOCKS;

/** the image path's timer between runs (saved with the game): the clock, the next tick's due time, ticks so far, the port 0x61 latch (old saves; test oracle) */
export interface SoundState { clock: number; next: number; k: number; p61: number }
/** one port write of the image path's stream: CPU clock (absolute), port, value */
export interface PortWrite { clk: number; port: number; v: number }
/** the image path's step stream (port writes, ms from the step's origin); the oracle's and the speaker model's input */
export interface SoundStream {
  events: { ms: number; port: number; v: number }[];
  starts?: number[];
}

/** what the interpreter's runs need from a sound side: its clock (an `X86Timer`), the ports, the time the game spends outside instructions. Two kinds: `image`
 *  (sound-image.ts, the original player on the interpreter: oracle only) and `clips` (`ClipSink`, the run-time model) */
export interface SoundHost {
  readonly kind: 'image' | 'clips';
  readonly t: X86Timer;
  origin?: number;
  /** the clocks of the run's `Sound_` calls */
  readonly starts: number[];
  out(port: number, v: number): void;
  in(port: number): number;
  polls(n: number): void;
  units(u: number): void;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// the clips

/** one sound's entry in the clip index (written by the extractor from the user's tables; gitignored with the clips) */
export interface ClipEntry {
  id: number;
  /** the WAV, relative to the index's directory */
  file: string;
  /** the sound's length in ticks: first pair read to terminator read (the flag stays set that long after the start tick) */
  ticks: number;
  /** the same in ms of the reference machine (ticks x TICK_MS) */
  ms: number;
  /** the table's CS offset and its pairs' durations in ticks (old saves: where a mid-sound pointer falls; no frequency data) */
  table: number;
  durs: number[];
  /** the notes the player wrote, from the first note: tick offset and PIT divisor (0 = a rest); the last entry is the silence at the terminator */
  notes?: { tick: number; div: number }[];
  /** the title tune restarts after its terminator at pair `loopPair` (the WAV holds one pass; the loop is the part from `loopFromTick` on): the remake never plays it */
  loops?: boolean; loopPair?: number; loopFromTick?: number;
  /** what depends on the length (game-rules 14.3): 'dosound-wait' (a later `dosound` waits this long), 'victory-wait' (0xA1C1), 'tail' (plays on after a run) */
  dependsOn: string[];
}
export interface ClipIndex {
  version: 1;
  /** the WAV format: mono 16-bit PCM at `rate` Hz, square wave of the PIT divisor (speaker.ts rendering, amplitude `amp`) */
  rate: number; amp: number;
  tickClocks: number; clocksPerMs: number; tickMs: number;
  sounds: ClipEntry[];
}

/** where the run-time model finds the clip index (set by the shell's view when it has fetched the user's extracted clips, or by tests); null = silent */
export const mm1Clips: { index: ClipIndex | null } = { index: null };

/** the clip model's state between runs (saved): the clock, the sound playing (id; -1 = none), the clock of its first note */
export interface ClipState { clock: number; id: number; t1: number }
export const newClipState = (): ClipState => ({ clock: 0, id: -1, t1: 0 });

/** a sound the game started: `call` = clock of `Sound_`, `t1` = its first note's tick (clock), `end` = the tick its flag clears; `cut` = the clock a key / the
 *  speaker-off silenced it; `gone` = silenced before its first note */
export interface ClipPlayRec { id: number; call: number; t1: number; end: number; cut?: number; gone?: boolean }
/** a step's sound as the shell plays it, in ms from the step's origin (the key the step began with): each clip with its start (the first tick) */
export interface ClipPlay { id: number; ms: number; /** the ms of the `Sound_` call (a key during `dosound`'s wait keeps it from happening) */ callMs: number; cutMs?: number }
/** `silenced`: a key was read in the step (`wait_` turns the speaker off and clears the flag), so whatever played before it is over even when no sound follows */
export interface ClipStream { plays: ClipPlay[]; silenced: boolean }

/** the step's stream: the sounds that sounded after `origin` (a sound a key silenced before its first note, or after it by less than a ms, is left out) */
export function clipStreamOf(plays: readonly ClipPlayRec[], origin: number, silenced = true): ClipStream {
  const out: ClipPlay[] = [];
  for (const p of plays) {
    if (p.gone || p.t1 < origin) continue;
    if (p.cut !== undefined && p.cut - p.t1 < CLOCKS_PER_MS) continue;
    out.push({ id: p.id, ms: (p.t1 - origin) / CLOCKS_PER_MS, callMs: (p.call - origin) / CLOCKS_PER_MS, ...(p.cut !== undefined ? { cutMs: (p.cut - origin) / CLOCKS_PER_MS } : {}) });
  }
  return { plays: out, silenced };
}

/** the memory the model reads: flat, the code segment at 0x10000 (x86.ts / Mm1Mem) */
export interface FlatMem { r8(a: number): number; w8(a: number, v: number): void }
const CS = 0x10000;

/** a new tick strictly after clock `c` (the first tick the handler can read a new sound at) */
export const tickAfter = (c: number): number => (Math.floor(c / TICK_CLOCKS) + 1) * TICK_CLOCKS;

/** a keyboard poll's loop in `dosound`'s wait (call 25 + the stub's poll + or / js / cmp / jne 4 x 25) in clocks, and the poll alone */
const WAIT_ITER = INSN_CLOCKS * 5 + POLL_CLOCKS, WAIT_POLL = INSN_CLOCKS + POLL_CLOCKS;
/** the handler's instructions from the terminator tick to the flag's clear and back out (0x18ED..0x1935, the tail jump), as the image path counts them */
const HANDLER_END_INSNS = 33;

/**
 * The run-time sound side (no interpreter code, no table bytes: durations come from the index). The runtime's stubs for `noises`, `dosound` and `Noteoff_` call
 * `noises` / `dosound` / `noteoff`; the watches at the flag-clearing code call `stop`; the battle won's wait calls `vicWait`.
 */
export class ClipSink implements SoundHost {
  readonly kind = 'clips' as const;
  readonly t: X86Timer;
  origin?: number;
  readonly starts: number[] = [];
  /** the sounds started during this run */
  readonly plays: ClipPlayRec[] = [];
  /** the sound playing now (flag set): its clip, first note and the tick its flag clears */
  cur: { id: number; t1: number; end: number } | null = null;
  /** a wait the run shows as a frame ('sound': `dosound`'s, 'soundwait': 0xA1C1) lasting `clocks`; returns the frame (the sink sets `soundAt` on it for a 'sound' wait) */
  onWait?: (via: 'sound' | 'soundwait', clocks: number) => { soundAt?: number } | undefined;
  private readonly byId = new Map<number, ClipEntry>();
  /** the instruction cost is the playing scale from a sound's start; `settle` takes the excess back when it is seen to have ended */
  private playing_ = false;
  readonly idx: ClipIndex | null;
  constructor(s: ClipState | undefined, idx: ClipIndex | null = mm1Clips.index) {
    this.idx = idx;
    // never due: the clock only counts (x86.ts delivers an interrupt when `clock >= next`)
    this.t = { clock: s?.clock ?? 0, next: Infinity, period: TICK_CLOCKS, insn: INSN_CLOCKS * TIMER_OVERHEAD, k: 0, insvc: false, cur: -1, steps: 0, vector: 0, bios: [0, 0] };
    for (const e of idx?.sounds ?? []) this.byId.set(e.id, e);
    const e = s && s.id >= 0 ? this.byId.get(s.id) : undefined;
    if (s && e) this.cur = { id: s.id, t1: s.t1, end: e.loops ? Infinity : s.t1 + e.ticks * TICK_CLOCKS };
    if (this.cur && this.cur.end !== Infinity && this.cur.end > this.t.clock) { this.playing_ = true; this.t.insn = INSN_CLOCKS * PLAY_OVERHEAD; }
  }
  /** the sound has ended (or been stopped) at `at`: the instructions since ran at the idle scale */
  private settle(at: number) {
    if (!this.playing_) return;
    this.playing_ = false;
    this.t.insn = INSN_CLOCKS * TIMER_OVERHEAD;
    const over = this.t.clock - at;
    if (over > 0) this.t.clock -= over * (1 - TIMER_OVERHEAD / PLAY_OVERHEAD);
  }
  state(): ClipState { if (this.playing_ && this.cur && this.t.clock >= this.cur.end) this.settle(this.cur.end); else if (this.playing_ && !this.cur) this.settle(this.t.clock);
    const c = this.cur; return { clock: this.t.clock, id: c && c.end > this.t.clock ? c.id : -1, t1: c?.t1 ?? 0 }; }
  /** the game's port writes need no model here: the player does not run (the latch stays what a reset leaves) */
  out(_port: number, _v: number): void { /* none: the speaker is the clip */ }
  in(port: number): number { return port === 0x61 ? 0x30 : 0xff; }
  polls(n: number) { this.t.clock += n * POLL_CLOCKS * (this.t.insn / INSN_CLOCKS); }
  units(u: number) { this.polls(framePolls(u)); }

  /** is a sound playing: the flag set and its terminator not yet reached (a flag left set by a sound that ended meanwhile is cleared, as the handler would have) */
  playing(mem: FlatMem): boolean {
    if (!mem.r8(CS + SOUND.FLAG)) { this.settle(this.cur?.end ?? this.t.clock); this.cur = null; return false; }
    if (!this.cur || this.t.clock >= this.cur.end) { this.settle(this.cur?.end ?? this.t.clock); mem.w8(CS + SOUND.FLAG, 0); this.cur = null; return false; }
    return true;
  }
  /** the run stops: a sound whose end has passed has cleared its flag by now (the handler would have) */
  finish(mem: FlatMem) { this.playing(mem); this.state(); }
  /** `Sound_` 0x187A entered with `n` (the argument word) */
  private sound_(mem: FlatMem, n: number) {
    const I = INSN_CLOCKS, c = this.t.clock, sn = n >= 0x8000 ? n - 0x10000 : n;
    this.starts.push(c);
    if (sn > 9) { this.t.clock += 7 * I; return; }
    const e = this.byId.get(n);
    if (e) {
      const t1 = tickAfter(c), end = e.loops ? Infinity : t1 + e.ticks * TICK_CLOCKS;
      mem.w8(CS + SOUND.FLAG, 1);
      this.cur = { id: n, t1, end };
      if (!this.playing_ && end !== Infinity) { this.playing_ = true; this.t.insn = INSN_CLOCKS * PLAY_OVERHEAD; }
      this.plays.push({ id: n, call: c, t1, end });
    }
    this.t.clock += 16 * I;
  }
  /** `dosound` 0x1AD6 with AX = `ax` (the sound; AL is compared with 9) */
  dosound(mem: FlatMem, ax: number) {
    const I = INSN_CLOCKS;
    if (mem.r8(CS + SOUND.MUTE)) { this.t.clock += 2 * I; return; }
    if (!this.playing(mem)) { this.t.clock += 6 * I; this.sound_(mem, ax & 0xffff); this.t.clock += 2 * I; return; }
    this.t.clock += 7 * I;
    if ((ax & 255) === 9) { this.t.clock += 2 * I; return; }        // a monster's death is dropped while a sound plays
    // the wait: `mykbhit` polls (no key in the remake) until the flag clears; the poll after the terminator tick ends it
    const w0 = this.t.clock, end = this.cur!.end;
    const k = Math.max(1, Math.ceil((end - w0 - WAIT_POLL) / WAIT_ITER) + 1);
    this.t.clock = w0 + k * WAIT_ITER;
    this.settle(end);
    mem.w8(CS + SOUND.FLAG, 0); this.cur = null;
    const fr = this.onWait?.('sound', this.t.clock + I - (w0 - I));
    this.t.clock += 3 * I;                                            // mov ax, 0 / int 1Ch / call Sound_
    const at = this.t.clock;
    this.sound_(mem, ax & 0xffff);
    if (fr) fr.soundAt = at;
    this.t.clock += 2 * I;
  }
  /** `noises` 0x1AB3 with AL = `al`: 3 = three tones, else sound (AL xor 3) + 5 */
  noises(mem: FlatMem, al: number) {
    const I = INSN_CLOCKS;
    this.t.clock += I;
    if (mem.r8(CS + SOUND.MUTE)) { this.t.clock += I; return; }
    al &= 255;
    this.t.clock += 3 * I;
    if (al === 3) { for (let i = 0; i < 3; i++) { this.t.clock += 4 * I; this.dosound(mem, 6); this.t.clock += 2 * I; } return; }
    this.t.clock += 2 * I;
    this.dosound(mem, (al ^ 3) + 5);
  }
  /** `Noteoff_` 0x197B (the speaker off): the sounding clip is cut here (a flag-clearing site follows when it is a key) */
  noteoff() {
    this.t.clock += 5 * INSN_CLOCKS;                                // the routine's own instructions (call, in, and, out, ret)
    const c = this.t.clock;
    for (const p of this.plays) if (p.cut === undefined && !p.gone && p.t1 <= c && c < p.end) p.cut = c;
  }
  /** the player stops (the playing flag is cleared by the game's own code: a key, the death screen's Enter, Ctrl+A): what is sounding is cut, what has not begun
   *  never does */
  stop() {
    const c = this.t.clock;
    this.settle(this.cur ? Math.min(c, this.cur.end) : c);
    for (const p of this.plays) {
      if (p.cut !== undefined || p.gone || c >= p.end) continue;
      if (p.t1 <= c) p.cut = c; else p.gone = true;
    }
    this.cur = null;
  }
  /** the battle won's wait 0xA1C1 reached with the flag set: the clock goes to the terminator tick and the handler's last instructions; returns the clocks waited */
  vicWait(mem: FlatMem): number {
    if (!mem.r8(CS + SOUND.FLAG) || !this.playing(mem)) return 0;
    const w0 = this.t.clock, I = INSN_CLOCKS;
    this.t.clock = Math.max(this.t.clock, this.cur!.end) + HANDLER_END_INSNS * I + 2 * I;
    this.settle(this.cur!.end);
    mem.w8(CS + SOUND.FLAG, 0); this.cur = null;
    const d = this.t.clock - w0;
    this.onWait?.('soundwait', d);
    return d;
  }
}
/** a mid-sound old save (the image path's words in the code segment) as a clip state: the sound whose table holds the pointer, ending after the counter's
 *  remaining ticks and the pairs from the pointer on (the title's loop is not followed) */
export function clipStateFromImage(snd: SoundState, cs: { flag: number; mute: number; ptr: number; counter: number }, idx: ClipIndex | null): ClipState {
  const none: ClipState = { clock: snd.clock, id: -1, t1: 0 };
  if (!idx || !cs.flag || cs.mute) return none;
  for (const e of idx.sounds) {
    if (e.loops || cs.ptr < e.table || cs.ptr > e.table + 4 * e.durs.length || (cs.ptr - e.table) % 4) continue;
    const first = (cs.ptr - e.table) / 4;
    let rest = 0; for (let i = first; i < e.durs.length; i++) rest += e.durs[i];
    const end = snd.next + (Math.max(1, cs.counter) - 1 + rest) * TICK_CLOCKS;
    return { clock: snd.clock, id: e.id, t1: end - e.ticks * TICK_CLOCKS };
  }
  return none;
}

/** what each sound number is (game-rules 14.2, code: the callers; durations are in the index) */
export const SOUND_NAMES: Record<number, string> = {
  0: 'title tune (start_, loops until a key)', 1: 'encounter (encountr 0x45FD)', 2: 'special places (overlays: dosound(2))', 3: 'victory tune (0xA1CC)',
  4: 'the party is dead (alldead 0x6566)', 5: 'trap (trap 0x3A2D / 0x3B3A)', 6: 'error / refusal beep (noises 2; noises 3 = three of them)',
  7: 'bump (noises 1: a wall, a closed door, the map edge)', 8: 'a member goes down or dies (apdmch 0x9E52 / 0x9E8D)', 9: 'a monster dies (0xC27F, 0xCFAB; dropped while a sound plays)',
};
