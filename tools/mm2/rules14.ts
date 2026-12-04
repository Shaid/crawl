/**
 * Might & Magic II (Amiga): sound, ported from the retail `mm2` (game-rules section 23, harness units `sndinit` / `sndplay` / `sndtune` in
 * `rules_oracle/rules16.py`). The game has no sample bank and never writes Paula's registers: every sound is a note script played through audio.device on a
 * waveform the game computes at start-up. The routines below were run WHOLE in the oracle; a port must read only what the game read, write the same bytes and
 * issue the same audio.device requests (BeginIO / CheckIO / WaitIO with the same fields) between the same Delay(1) ticks (`__tests__/rules14.test.ts`).
 *
 * - CODE+0x7070 the audio start-up: ten 68-byte IOAudio requests in one allocation (A4-3848): block 0 opens the device and is then the PERVOL request (A4-3840,
 *   command 0x0C), block 9 the FINISH request (A4-3844, command 0x0B), blocks 1..4 / 5..8 the two write requests of each voice (A4-3836[v] / A4-3820[v]).
 * - CODE+0x766E the wave: 1024 bytes of chip memory (A4-3802, not cleared); CODE+0x75E2 a 256-byte sawtooth wave[i] = i; CODE+0x760A six copies decimated by
 *   2, 4, .. 64 after it (offsets 256, 384, 448, 480, 496, 504).
 * - CODE+0x6FB8(id) a sound: ids below 10; id 0 is gated by A4-31151, the others by A4-31152; the input flushed; pairs (note + 0x10, duration index into A4-29266)
 *   from the script A4-29234[id] until 0xFF or a key at the raw reader (polled before each note); each pair through CODE+0x77AA.
 * - CODE+0x77AA(note, ticks) a note on all four voices (0 / 1 an octave down), volume 32 falling each tick, one Delay(1) a tick, then the voices silenced.
 * - CODE+0x76AC(note, voice, volume), CODE+0x738C (a new looping write), CODE+0x7532 (PERVOL).
 *
 * Host side (`SndIo`): `beginIO` gets the request's address (the request fields are in memory), `checkIO` answers whether it is done (0 = still playing),
 * `waitIO`, `delay` (one tick of dos Delay(1), 1/50 s), `poll` (the raw key reader: a non-zero key stops a sound and is consumed), `flush`. Retail tables and
 * scripts are never in this file: they are read from the user's executable at runtime.
 */
import { type Mem, g } from './rules-mem.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
export const REQ = 0x44;
/** A4 displacements of the sound state */
export const SND = {
  IOBLK: -3848, FINISH: -3844, PERVOL: -3840, OLD: -3836, NEW: -3820, WAVE: -3802, ERR: -3804,
  ACTIVE: -29522, LAST: -29452, UNIT: -29526, UNITS: -29542, ALLOC: -29544, PERIODS: -29478, OCTOFF: -29514, OCTLEN: -29496,
  SCRIPTS: -29234, DURS: -29266, SOUND_ON: -31152, STEP_ON: -31151, PORTS: -29436,
} as const;
export interface SndIo {
  beginIO(req: number): void;
  checkIO(req: number): number;
  waitIO(req: number): void;
  delay(): void;
  /** CODE+0x22586: the raw key reader (0 = none) */
  poll(): number;
  flush(): void;
}
export interface SndInitIo {
  /** exec AllocMem(size, flags): the address */
  alloc(size: number, flags: number): number;
  /** CreatePort(name, 0): a port (name = the string's address) */
  port(name: number): number;
  /** OpenDevice: 0 = success */
  open(): number;
}
export interface SndOpts { /** null controls */ noDecay?: boolean; noOctaveDown?: boolean; alwaysWrite?: boolean }

/** CODE+0x7070: open audio.device on all four voices and lay out the ten requests (the failure exits, CODE+0x72A6 cases 1..4, are not ported) */
export function soundInit(m: Mem, io: SndInitIo) {
  const base = io.alloc(680, 0x10001);
  m.w32(A(SND.IOBLK), base);
  if (!base) throw new Error('mm2 sound: no memory');
  for (let v = 0; v < 4; v++) {
    m.w32(A(SND.OLD) + 4 * v, (base + (v + 1) * REQ) >>> 0);
    m.w32(A(SND.NEW) + 4 * v, (base + (v + 5) * REQ) >>> 0);
  }
  m.w32(A(SND.PERVOL), m.r32(A(SND.IOBLK)));
  m.w32(A(SND.FINISH), (m.r32(A(SND.IOBLK)) + 0x264) >>> 0);
  const b0 = m.r32(A(SND.IOBLK));
  m.w8(b0 + 9, 0x0a);
  m.w32(m.r32(A(SND.IOBLK)) + 14, io.port(0x10728e));   // CreatePort("Audio zero", 0): the string at CODE+0x728E (not read)
  if (!m.r32(m.r32(A(SND.IOBLK)) + 14)) throw new Error('mm2 sound: no port');
  m.w32(m.r32(A(SND.IOBLK)) + 34, A(SND.ALLOC));
  m.w32(m.r32(A(SND.IOBLK)) + 38, 1);
  m.r32(A(SND.IOBLK));   // OpenDevice("audio.device", 0, A4-3848's request, 0)
  const e = io.open() & 0xffff;
  m.w16(A(SND.ERR), e);
  if (m.r16(A(SND.ERR))) throw new Error('mm2 sound: OpenDevice failed');
  // (the device's own fields of block 0 are filled by OpenDevice: the harness's stub leaves them as they were)
  // the FINISH request is a copy of block 0 (17 longs), then the two command requests' flags and commands
  { const src = m.r32(A(SND.IOBLK)), dst = m.r32(A(SND.FINISH)); for (let i = 0; i < 17; i++) m.w32(dst + 4 * i, m.r32(src + 4 * i)); }
  m.w8(m.r32(A(SND.FINISH)) + 30, 1);
  m.w8(m.r32(A(SND.PERVOL)) + 30, 1);
  m.w16(m.r32(A(SND.FINISH)) + 28, 0x0b);
  m.w16(m.r32(A(SND.PERVOL)) + 28, 0x0c);
  for (let v = 0; v < 4; v++) {
    { const dst = m.r32(A(SND.NEW) + 4 * v), src = m.r32(A(SND.IOBLK)); for (let i = 0; i < 17; i++) m.w32(dst + 4 * i, m.r32(src + 4 * i)); }
    { const dst = m.r32(A(SND.OLD) + 4 * v), src = m.r32(A(SND.IOBLK)); for (let i = 0; i < 17; i++) m.w32(dst + 4 * i, m.r32(src + 4 * i)); }
    const p1 = io.port(m.r32(A(SND.PORTS) + 4 * v));
    m.w32(m.r32(A(SND.NEW) + 4 * v) + 14, p1);
    const p2 = io.port(m.r32(A(SND.PORTS) + 4 * (v + 4)));
    m.w32(m.r32(A(SND.OLD) + 4 * v) + 14, p2);
  }
  for (let v = 0; v < 4; v++) if (!m.r32(m.r32(A(SND.NEW) + 4 * v) + 14) || !m.r32(m.r32(A(SND.OLD) + 4 * v) + 14)) throw new Error('mm2 sound: no port');
}
/** CODE+0x766E: the wave buffer (1024 bytes of chip memory, not cleared): the sawtooth CODE+0x75E2 and its six decimated copies CODE+0x760A */
export function waveInit(m: Mem, io: SndInitIo) {
  const w = io.alloc(1024, 2);
  m.w32(A(SND.WAVE), w);
  if (!m.r32(A(SND.WAVE))) throw new Error('mm2 sound: no chip memory');
  const buf = m.r32(A(SND.WAVE));
  for (let i = 0; i < 256; i++) m.w8(buf + i, i);
  let step = 1, out = buf + 0x100;
  for (let k = 0; k < 6; k++) {
    step *= 2;
    for (let j = 0; j < 0x100; j += step) m.w8(out++, m.r8(buf + j));
  }
}

/** CODE+0x7532: period and volume of voice `unit` through the PERVOL request */
function perVol(m: Mem, io: SndIo, period: number, vol: number) {
  const r = m.r32(A(SND.PERVOL));
  m.w16(r + 42, period); m.w16(r + 44, vol);
  m.w32(r + 24, m.r32(A(SND.UNIT)));
  io.beginIO(m.r32(A(SND.PERVOL)));
}
/** CODE+0x738C: a new looping write of `len` bytes at `data` on voice `v` (FINISH and WaitIO on the voice's playing request first; the two requests swapped after) */
function write(m: Mem, io: SndIo, data: number, len: number, period: number, vol: number, v: number) {
  const nw = () => m.r32(A(SND.NEW) + 4 * v);
  m.w16(nw() + 28, 3);
  m.w8(nw() + 30, 0x11);
  m.w16(nw() + 46, 0);
  m.w32(nw() + 24, m.r32(A(SND.UNIT)));
  m.w32(m.r32(A(SND.FINISH)) + 24, m.r32(A(SND.UNIT)));
  m.w32(nw() + 34, data);
  m.w32(nw() + 38, s16(len) >>> 0);
  m.w16(nw() + 42, period);
  m.w16(nw() + 44, vol);
  if (m.r16(A(SND.ACTIVE) + 2 * v)) {
    io.beginIO(m.r32(A(SND.FINISH)));
    io.waitIO(m.r32(A(SND.OLD) + 4 * v));
    m.w16(A(SND.ACTIVE) + 2 * v, 0);
  }
  io.beginIO(nw());
  const e = io.checkIO(nw()) & 0xffff;
  m.w16(A(SND.ERR), e);
  if (m.r16(A(SND.ERR))) io.waitIO(nw());
  m.w16(A(SND.ACTIVE) + 2 * v, 1);
  const old = m.r32(A(SND.OLD) + 4 * v);
  m.w32(A(SND.OLD) + 4 * v, m.r32(A(SND.NEW) + 4 * v));
  m.w32(A(SND.NEW) + 4 * v, old);
}
/** CODE+0x76AC(note, voice, volume) */
export function voiceNote(m: Mem, io: SndIo, note: number, v: number, vol: number, o: SndOpts = {}) {
  m.w32(A(SND.UNIT), m.r32(A(SND.UNITS) + 4 * v));
  note = s16(note);
  if (note >= 100) {
    if (m.r16(A(SND.ACTIVE) + 2 * v)) perVol(m, io, 0xc8, 0);
    return;
  }
  const oct = Math.trunc(note / 12), semi = note - oct * 12;
  const period = m.r16(A(SND.PERIODS) + 2 * semi);
  const data = (m.r32(A(SND.WAVE)) + s16(m.r16(A(SND.OCTOFF) + 2 * oct))) >>> 0;
  if (s16(vol) > 0x20) vol = 0x20;
  if (s16(vol) < 0) vol = 0;
  if (m.r32(A(SND.LAST) + 4 * v) === data && !o.alwaysWrite) { perVol(m, io, period, vol); return; }
  write(m, io, data, m.r16(A(SND.OCTLEN) + 2 * oct), period, vol, v);
  m.w32(A(SND.LAST) + 4 * v, data);
}
/** CODE+0x77AA(note, ticks): the note on the four voices (0 / 1 an octave down; a negative note there is skipped) with the volume falling each tick, then note 100 */
export function playNote(m: Mem, io: SndIo, note: number, ticks: number, o: SndOpts = {}) {
  let vol = 0x20, dec = 6;
  const lo = s16(note) - (o.noOctaveDown ? 0 : 12);
  let t = ticks & 0xffff;
  while (t) {
    if (lo >= 0) { voiceNote(m, io, lo, 0, vol, o); }
    if (lo >= 0) { voiceNote(m, io, lo, 1, vol, o); }
    voiceNote(m, io, note, 2, vol, o);
    voiceNote(m, io, note, 3, vol, o);
    io.delay();
    t = (t - 1) & 0xffff;
    if (o.noDecay) continue;
    vol = (vol - dec) & 0xffff;
    if (dec) dec -= 2;
    else if (s16(vol) > 10) vol = (vol - 1) & 0xffff;
    else if (s16(vol) > 0 && (t & 1)) vol = (vol - 1) & 0xffff;
  }
  for (let v = 0; v < 4; v++) voiceNote(m, io, 100, v, 0, o);
}
/** CODE+0x6FB8(id): sound `id` (game-rules 23.2); returns the notes played */
export function playSound(m: Mem, io: SndIo, id: number, o: SndOpts = {}): number {
  if (s16(id) >= 10) return 0;
  let on = m.r8(A(SND.SOUND_ON));
  if (s16(id) === 0) on = m.r8(A(SND.STEP_ON));
  if (!on) return 0;
  let p = m.r32(A(SND.SCRIPTS) + 4 * s16(id));
  io.flush();
  let n = 0;
  for (;;) {
    if (m.r8(p) === 0xff) break;
    if (io.poll() & 0xffff) break;
    const note = (m.r8(p++) - 0x10) & 0xffff;
    let dur = m.r16(A(SND.DURS) + 2 * m.r8(p++));
    if (!dur) dur = 1;
    playNote(m, io, note, dur, o);
    n++;
  }
  return n;
}

/** OVL+0x2AC0 mode 0's tune (game-rules 19.5): 0xC5 bytes at A4-0x6285, pairs (note + 0x10, duration index into A4-0x61BC, 0 counted as 1), stopped by any input */
export const TUNE_BYTES = -0x6285, TUNE_DURS = -0x61bc, TUNE_LEN = 0xc5;
/** OVL+0x2AC0(0): the clip state cleared (rules9 `titleAnim`), the tune, then the input drain CODE+0x22B7A (`io.drain`) */
export function playTune(m: Mem, io: SndIo & { drain(): void }, o: SndOpts = {}) {
  m.w32(A(-22058), 0); m.w32(A(-22054), 0); m.w32(A(-22050), 0); m.w16(A(-22060), 0);
  tuneNotes(m, io, o);
  io.drain();
}
/** the tune's notes alone (the remake's title plays them on its own copy of the memory) */
export function tuneNotes(m: Mem, io: SndIo, o: SndOpts = {}) {
  for (let i = 0; i < TUNE_LEN;) {
    if (io.poll() & 0xffff) break;
    const note = ((((m.r8(A(TUNE_BYTES) + i++) << 24) >> 24) - 0x10) & 0xffff);
    const di = (m.r8(A(TUNE_BYTES) + i++) << 24) >> 24;
    let dur = m.r16(A(TUNE_DURS) + 2 * di);
    if (!dur) dur = 1;
    playNote(m, io, note, dur, o);
  }
}
