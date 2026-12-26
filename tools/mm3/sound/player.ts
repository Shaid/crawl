/**
 * The program's music and effect player (root hunk `0x347A..0x5162`, loader `0x52C4`), ported routine by routine onto
 * the program's own variable layout (`memory.ts`) and compared with the program under Unicorn: every audio.device
 * request and the whole player memory after every call (`rules_oracle/rules20.py`, `__tests__/sound.test.ts`).
 *
 * Not modelled: the pool of twelve write requests (at most two a channel are ever out), audio.device errors (the
 * program holds all four channels at top priority), and the two beam waits around the DMA switch.
 */
import { parseMx } from './mx.ts';
import { D, SoundMemory, SIDE_AT } from './memory.ts';

/** one request the player hands to audio.device (`unit` = channel mask) */
export type Request =
  /** `CMD_WRITE`: `cycles` 0 = for ever; period and volume apply only with `ADIOF_PERVOL` (flags bit 4) */
  | ['write', number /* unit */, number /* flags */, number /* data */, number /* length */, number /* period */, number /* volume */, number /* cycles */]
  | ['pervol', number /* unit */, number /* period */, number /* volume */]
  | ['flush', number /* unit */]
  | ['read', number /* unit */]
  /** the audio filter bit: 1 = bit cleared (LED bright, filter on) */
  | ['filter', number];

export interface Device {
  send(r: Request): void;
  /** `CMD_READ` on a channel: is a write still under way there */
  playing(channel: number): boolean;
}

const INSTR = D(0x1488), CHAN = D(0x1a08), VOICE = D(0x1ad8), FXVOICE = D(0x1c18);
const G = D(0x1c6c), P = D(0x1c72), TRACKS = D(0x1c2c), SAMPLES = D(0x1d6e);
const STATUS = D(0x1c70), FLAGS = D(0x1ce1), SLOT = D(0x1ce0), DEPTH = D(0x1cde), ACTIVE = D(0x1cdf);
const TRACKPTR = D(0x1c9a), EVENT = D(0x1c9e), TRACKCOUNT = D(0x1ccc), FILTER = D(0x1cd0), TEMPO = D(0x1cd2), VBL = D(0x1cca);
const OPEN = D(0x1d6a);   // the device base: not zero while the device is open

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
/** `DIVS.W`: the low word of the quotient, or the dividend's own low word when it does not fit (register unchanged) */
function divsw(d: number, by: number): number {
  if (by === 0) return d & 0xffff;   // ours: the program would trap
  const q = Math.trunc((d | 0) / by);
  return q < -32768 || q > 32767 ? d & 0xffff : q & 0xffff;
}
const udiv = (a: number, b: number) => Math.floor((a >>> 0) / (b >>> 0)) >>> 0;

export class Player {
  readonly m: SoundMemory;
  /** the table of period values at `R+0x3C76` (the program's data, 257 words) */
  private readonly periods: Uint8Array;
  private readonly dev: Device;
  private readonly heapStart: number;
  /** the output filter bit as the program last set it (1 = on, as at power-on) */
  private filter = 1;
  /** `VHPOSR` bit 15 at the tick: the beam is low on the screen and the events wait for the next tick */
  beamLow = false;
  /** how often each path ran (for the comparison's coverage count) */
  readonly seen: Record<string, number> = {};
  private note(k: string) { this.seen[k] = (this.seen[k] ?? 0) + 1; }

  constructor(periodTable: Uint8Array, dev: Device, m = new SoundMemory()) {
    this.m = m;
    this.periods = periodTable;
    this.dev = dev;
    this.install();
    this.heapStart = m.mark;
  }

  /** `R+0x3E78`: at the program's start */
  private install() {
    const { m } = this;
    const pool = m.alloc(0x440);
    let a = pool + 0x330;
    m.w32(D(0x1d52), pool);
    for (const at of [D(0x1d56), D(0x1d5a), D(0x1d5e)]) { m.w32(at, a); a += 0x44; }
    for (const at of [D(0x1d62), D(0x1d66)]) { m.w8(a + 8, 4); m.w8(a + 14, 2); m.w32(at, a); a += 0x22; }
    m.w16(VBL, 50);
    m.w32(P + 0x10, udiv(0x3e800, 50));
    m.w32(P + 0x28, TRACKS);
    m.w16(P + 0x5c, 0x40);
    m.w8(D(0x1c6e), 0x40);
    m.w32(P + 0x14, 0);
    m.w32(P, 0);
    m.w8(P + 0x6f, 0);
    // the clock word at +4 ends up as five times a word of exec's (the program's own branch is wrong) and is never read
    m.w32(P + 4, 0);
    m.w8(FXVOICE + 0xf, 0x10);
    m.w8(FXVOICE + 0x10, 0);
    m.w8(FXVOICE + 0xe, 1);
    this.resetVoice(FXVOICE);
  }

  /** `R+0x3FF6`: the device is opened and everything about playing is set up anew */
  private open() {
    const { m } = this;
    if (m.r32(OPEN)) return;
    m.w8(D(0x1ce2), this.filter);
    m.w8(FLAGS, m.r8(FLAGS) & ~1);
    m.w8(STATUS, m.r8(STATUS) & ~1);
    m.w8(ACTIVE, 0);
    for (let i = 15; i >= 0; i--) {
      const v = VOICE + 0x14 * i;
      m.w32(v, INSTR + 0x16 * i);
      m.w8(v + 0xf, i);
      m.w16(v + 4, 0);
      this.resetVoice(v);
    }
    for (let i = 63; i >= 0; i--) m.w8(INSTR + 0x16 * i + 0x14, i);
    for (let i = 3; i >= 0; i--) { const c = CHAN + 0x34 * i; m.w32(c, 0); m.w8(c + 0x31, 0); m.w8(c + 0x2e, i); }
    // the requests and reply ports are the device's business: not laid out here
    m.w32(OPEN, 1);
  }

  /** `R+0x416E` */
  close() {
    const { m } = this;
    if (!m.r32(OPEN)) return;
    m.w8(FLAGS, m.r8(FLAGS) & ~1);
    m.w8(STATUS, m.r8(STATUS) & ~1);
    this.stopVoices();
    for (let i = 3; i >= 0; i--) {
      const c = CHAN + 0x34 * i;
      if (m.r8(c + 0x32) & 8) this.flush(i);
      m.w8(c + 0x32, 0);
    }
    this.setFilter(m.r8(D(0x1ce2)));
    m.w32(OPEN, 0);
  }

  /** `R+0x52C4` with `R+0x5242`: the old samples and songs are freed, the file is laid out in memory */
  load(file: Uint8Array | null): boolean {
    const { m } = this;
    this.close();
    this.unload();
    if (!file) return false;
    const mx = parseMx(file);
    m.w16(TEMPO, mx.tempo);
    m.w16(FILTER, mx.flags & 1);
    m.w8(FLAGS, (m.r8(FLAGS) & ~8) | (mx.flags & 2 ? 8 : 0));
    m.w8(STATUS, (m.r8(STATUS) & ~8) | (mx.flags & 2 ? 8 : 0));
    let entry = TRACKS;
    for (const t of mx.tracks) {
      if (m.r16(TRACKCOUNT) === 8) continue;
      const at = m.alloc(t.length);
      if (!at) return false;
      m.w32(entry, at);
      m.w32(entry + 4, t.length / 6);
      m.w16(TRACKCOUNT, m.r16(TRACKCOUNT) + 1);
      m.w16(G, m.r16(G) + 1);
      m.put(at, t);
      entry += 8;
    }
    for (const ins of mx.instruments) {
      const table = SAMPLES + 4 * ins.slot, e = INSTR + 0x16 * ins.slot;
      m.w16(e + 0x12, ins.w1);
      m.w16(e + 0x10, ins.w2);
      for (const [data, at, count] of [[ins.envA, 4, 0xc], [ins.envB, 8, 0xe]] as const) {
        const env = m.alloc(data.length);
        if (!env) return false;
        m.w32(e + at, env);
        m.w16(e + count, data.length / 4);
        m.put(env, data);
      }
      let prev = 0;
      for (const o of ins.octaves) {
        const rec = m.alloc(16), data = m.alloc(o.data.length);
        if (!data) return false;
        m.w32(rec + 4, data);
        m.w32(rec + 8, o.oneShot);
        m.w32(rec + 12, o.repeat);
        if (prev) m.w32(prev, rec);
        if (!m.r32(table)) { m.w32(table, rec); m.w32(e, rec); }
        prev = rec;
        m.put(data, o.data);
      }
    }
    for (let i = 0; i < 64; i++) if (m.r32(INSTR + 0x16 * i)) return true;
    return false;
  }

  /** `R+0x5242` (mode 0) */
  private unload() {
    const { m } = this;
    for (let i = 63; i >= 0; i--) m.w32(SAMPLES + 4 * i, 0);
    for (let i = 63; i >= 0; i--) { const e = INSTR + 0x16 * i; m.w32(e + 4, 0); m.w32(e + 8, 0); m.w32(e, 0); }
    m.w32(TRACKPTR, TRACKS);
    for (let i = m.r16(TRACKCOUNT) - 1; i >= 0; i--) if (m.r32(TRACKS + 8 * i + 4)) { m.w32(TRACKS + 8 * i, 0); m.w32(TRACKS + 8 * i + 4, 0); }
    m.w16(TRACKCOUNT, 0);
    m.w16(G, 0);
    m.w16(TEMPO, 0x78);
    m.w16(FILTER, 1);
    m.release(this.heapStart);
  }

  /** `R+0x4A84`: from the current track's start; `loop` is `R+0x4B24` */
  start(loop: boolean, seek = 0): boolean {
    const { m } = this;
    this.open();
    m.w8(FLAGS, m.r8(FLAGS) & ~1);
    m.w8(STATUS, m.r8(STATUS) & ~1);
    m.w8(FLAGS, m.r8(FLAGS) & ~0x10);
    this.stopVoices();
    const track = m.r32(m.r32(TRACKPTR));
    m.w32(EVENT, track);
    // with no song loaded the program goes on to play from address 0; here nothing starts (ours)
    if (!track) return false;
    this.seek(seek);
    for (const i of [0, 1, 2, 3]) m.w8(D(0x1cb2) + 6 * i, 0xff);
    this.setTempo(m.r16(TEMPO) << 4);
    this.setFilter(m.r16(FILTER));
    m.w8(DEPTH, 0);
    m.w32(P + 0x24, 0);
    m.w32(P + 0x14, 0);
    m.w32(P + 8, 0);
    m.w8(FLAGS, m.r8(FLAGS) | 1);
    m.w8(STATUS, m.r8(STATUS) | 1);
    if (loop) m.w8(FLAGS, m.r8(FLAGS) | 0x10);
    return true;
  }

  /** `R+0x4A04` */
  private seek(n: number) {
    const { m } = this;
    let a0 = m.r32(EVENT), a1 = a0;
    while (n > 0) {
      if (m.r8(a1) === 0xff) { a0 = m.r32(m.r32(TRACKPTR)); a1 = a0; n--; this.note('seek wraps'); }
      else if (m.r8(a1) === 0xa0 && m.r8(a1 + 4) === 0) { a1 += 6; a0 = a1; n--; this.note('seek to a marker'); }
      else a1 += 6;
    }
    m.w32(EVENT, a0);
  }

  /** `R+0x4B38` */
  stop() {
    const { m } = this;
    m.w8(FLAGS, m.r8(FLAGS) & ~1);
    m.w8(STATUS, m.r8(STATUS) & ~1);
    for (let i = 0; i < 4; i++) if (m.r32(CHAN + 0x34 * i)) this.freeChannel(CHAN + 0x34 * i);
  }
  /** `R+0x4B6C` */
  resume() { const { m } = this; m.w8(FLAGS, m.r8(FLAGS) | 1); m.w8(STATUS, m.r8(STATUS) | 1); }
  /** `R+0x4B7E` */
  selectTrack(n: number): boolean {
    const { m } = this;
    if (s16(n - m.r16(TRACKCOUNT)) >= 0) return false;
    m.w8(FLAGS, m.r8(FLAGS) & ~1);
    m.w8(STATUS, m.r8(STATUS) & ~1);
    m.w32(TRACKPTR, TRACKS + 8 * n);
    this.stopVoices();
    return true;
  }

  /** the program's master volume (`$1C6E`, with the flag that makes the next tick apply it) */
  setVolume(v: number) { this.m.w8(D(0x1c6e), v); this.m.w8(D(0x1c71), 1); }
  get volume() { return this.m.r8(D(0x1c6e)); }
  get songPlaying() { return !!(this.m.r8(FLAGS) & 1); }
  get opened() { return !!this.m.r32(OPEN); }

  private setFilter(v: number) {
    this.filter = v & 0xffff ? 1 : 0;
    this.dev.send(['filter', this.filter]);
  }

  /** `R+0x45BA` */
  private setTempo(tempo: number) {
    const { m } = this;
    m.w16(P + 0x62, tempo);
    const n = (((tempo & 0xffff) >> 4) * 0xc000) >>> 0;
    m.w32(P + 0xc, udiv(n, m.r16(VBL) * 0x3c));
  }

  /** `R+0x3980` */
  private resetVoice(v: number) {
    const { m } = this;
    m.w16(v + 6, 0x1f4);
    m.w16(v + 8, 0x2000);
    m.w16(v + 0xa, 0);
    m.w8(v + 0xc, 0x18);
    m.w8(v + 0xd, 0x80);
    let f = m.r8(v + 0x10);
    f = m.r8(v + 0xf) & 1 ? f | 1 : f & ~1;
    m.w8(v + 0x10, (f & ~0x14) | 0x80);
  }

  /** `R+0x3902` */
  private flush(channel: number) { this.dev.send(['flush', 1 << channel]); }

  /** `R+0x394E`: the channel's voice lets go of it and the device's queue there is emptied */
  private freeChannel(c: number) {
    const { m } = this, v = m.r32(c);
    // every caller has checked that the channel has a voice
    if (v && m.r8(v + 0xf) !== 0x10) { m.w8(v + 0xe, m.r8(v + 0xe) - 1); m.w8(ACTIVE, m.r8(ACTIVE) - 1); }
    m.w32(c, 0);
    m.w8(c + 0x31, 0);
    m.w8(c + 0x32, 0);
    m.w8(c + 0x30, 0);
    m.w32(c + 0xc, 0);
    this.flush(m.r8(c + 0x2e));
  }

  /** `R+0x455C` */
  private stopVoices() {
    const { m } = this;
    for (let i = 0; i < 4; i++) if (m.r32(CHAN + 0x34 * i)) this.freeChannel(CHAN + 0x34 * i);
    for (let i = 0; i < 16; i++) {
      const v = VOICE + 0x14 * i;
      this.resetVoice(v);
      m.w8(v + 0x10, m.r8(v + 0x10) & ~2);
      m.w8(v + 0x11, 0xff);
    }
  }

  /** `R+0x452A`: the voice's notes are released (held ones only marked) */
  private releaseVoice(v: number) {
    const { m } = this;
    if (!m.r8(v + 0xe)) return;
    for (let i = 0; i < 4; i++) {
      const c = CHAN + 0x34 * i;
      if (m.r32(c) !== v) continue;
      if (m.r8(v + 0x10) & 8) m.w8(c + 0x32, m.r8(c + 0x32) | 4);
      else m.w8(c + 0x31, 3);
    }
  }

  /** `R+0x44D0`: a note's time is up */
  private noteOff(v: number, note: number) {
    const { m } = this;
    if (!m.r8(v + 0xe)) return;
    const c = CHAN + 0x34 * m.r8(SLOT);
    if (m.r32(c) !== v) { this.note('note off: channel taken'); return; }
    if (s8(m.r8(c + 0x31)) <= 3) return;
    if (note !== m.r8(c + (m.r8(c + 0x32) & 2 ? 0x2d : 0x2c))) return;
    if (m.r8(v + 0x10) & 8) { m.w8(c + 0x32, m.r8(c + 0x32) | 4); this.note('note off held by the pedal'); }
    else m.w8(c + 0x31, 3);
  }

  /** `R+0x359E`: of the two channels on a side, the one in the lower state; a tie goes to the other one than last time */
  private pickOfSide(d0: number): [number, number] {
    const { m } = this, d1 = d0 ^ 3, last = SIDE_AT + (((d0 - 1) & 2) ? 1 : 0);
    const diff = (m.r8(CHAN + 0x34 * d0 + 0x31) - m.r8(CHAN + 0x34 * d1 + 0x31)) & 0xff;
    if (diff & 0x80) return [d0, last];
    if (diff === 0 && (d0 & 2) !== m.r8(last)) return [d0, last];
    return [d1, last];
  }

  /** `R+0x34B2`: a channel for a note of this side and priority (bit 3: keep the side); 0 = none */
  private allocate(side: number, priority: number): number {
    const { m } = this;
    let d0 = side;
    const d5 = priority & ~8, state = (i: number) => m.r8(CHAN + 0x34 * i + 0x31);
    if (!(priority & 8)) {
      const other = d0 ^ 1;
      const here = Math.min(state(d0), state(d0 ^ 3)), there = Math.min(state(other), state(other ^ 3));
      if (s8(here) > 3 && s8(there) <= 3) { d0 = other; this.note('the other side is freer'); }
    }
    let flag = SIDE_AT;
    const usable = (i: number) => {
      const c = CHAN + 0x34 * i;
      return !(m.r8(c + 0x32) & 8) && !((d5 - m.r8(c + 0x30)) & 0x80);
    };
    const found = (i: number) => { m.w8(flag, i & 2); return CHAN + 0x34 * i; };
    [d0, flag] = this.pickOfSide(d0);
    if (usable(d0)) return found(d0);
    d0 ^= 3;
    if (usable(d0)) return found(d0);
    [d0, flag] = this.pickOfSide(d0 ^ 1);
    if (usable(d0)) return found(d0);
    d0 ^= 3;
    if (usable(d0)) return found(d0);
    this.note('no channel');
    return 0;
  }

  /** `R+0x3C30`: the period value of a pitch, from the program's table */
  private period(pitch: number): number {
    const t = this.periods, low = pitch & 0xffff, i = (low >>> 8) * 2;
    const t0 = (t[i]! << 8) | t[i + 1]!, t1 = (t[i + 2]! << 8) | t[i + 3]!;
    const step = (((low << 8) + 0x80) & 0xffff) * ((t1 - t0) & 0xffff);
    const sum = t0 + Math.floor(step / 0x10000);
    const value = (0x80000000 + (sum & 0xffff) * 0x8000) >>> 0;
    const hi = pitch >>> 16;
    if (hi >= 0x20) return 0;
    const n = hi ^ 0x1f;
    // from hi 16 up the result also takes in bits a register happens to hold from the caller: not reproduced
    if (n <= 15) this.note(`period far below the table`);
    return (n === 0 ? value + (sum > 0xffff ? 1 : 0) : (value >>> n) + ((value >>> (n - 1)) & 1)) & 0xffff;
  }

  /** `R+0x35DA`: the channel's period (at `+0x2A`, 0 above the table) and the octave sample it is to play */
  private pitch(c: number): number {
    const { m } = this, v = m.r32(c);
    const bend = s16(m.r16(v + 0xa));
    let glide = 0;
    m.w16(c + 0x2a, 0);
    if (m.r8(c + 0x32) & 2) {
      const interval = s8((m.r8(c + 0x2d) - m.r8(c + 0x2c)) & 0xff);
      const along = Math.imul(m.r32(c + 0x18), interval) >>> 0;
      glide = s16(divsw(along, s16(m.r16(v + 6))));
      this.note('pitch glides');
    }
    let d2 = (bend + glide + (m.r8(c + 0x2c) << 8)) | 0;
    const ins = m.r32(c + 4);
    d2 = (d2 + s16(divsw(s16(m.r16(ins + 0x12)) << 8, 0x18))) | 0;
    d2 = (Math.imul((d2 - 0x2d00) | 0, 4)) | 0;
    d2 = s16(divsw(d2, 3));
    d2 = (0x9fd77 - (d2 << 4)) | 0;
    let rec = m.r32(ins);
    if (!(m.r8(c + 0x32) & 0x10)) {
      m.w32(c + 0x20, 0);
      while (d2 > 0x8fd77 && m.r32(rec)) {
        rec = m.r32(rec);
        m.w32(c + 0x20, m.r32(c + 0x20) + 0x10000);
        d2 -= 0x10000;
        this.note('a higher octave sample');
      }
    } else d2 = (d2 - m.r32(c + 0x20)) | 0;
    if (d2 >= 0x6f73d) m.w16(c + 0x2a, this.period(d2 >>> 0));
    else this.note('pitch above the table');
    return rec;
  }

  /** `R+0x347A`: master volume by velocity by envelope, at most 64 */
  private loudness(c: number) {
    const { m } = this;
    let d0 = m.r16(P + 0x5c);
    for (const d1 of [m.r16(c + 0x26), m.r8(c + 0x28)])
      if ((d1 - 0x80) & 0x8000) { const x = Math.imul(d0, d1) >>> 0; d0 = (x & 0xffff) >>> 7; }
    if (!((d0 - 0x41) & 0x8000)) d0 = 0x40;
    m.w8(c + 0x33, d0);
    return d0 & 0xffff;
  }

  /** `R+0x369A`: the step of an envelope a tick: `change` over `ms` milliseconds */
  private slope(change: number, ms: number): number {
    if (!ms) return change >>> 0;
    const d = change | 0, size = d < 0 ? -d >>> 0 : d;
    const q = udiv(((size & 0xffff) * 1000) >>> 0, Math.imul(ms, this.m.r16(VBL)) >>> 0);
    if ((size - q) & 0x8000) return d >>> 0;
    return (d >= 0 ? q : -q) >>> 0;
  }

  /** `R+0x41DA`: a note for a voice; `velocity` 0 does nothing */
  private noteOn(v: number, priority: number, key: number, velocity: number) {
    const { m } = this;
    if (!velocity) { this.note('velocity 0'); return; }
    if (!m.r32(m.r32(v))) { this.note('no instrument'); return; }
    const flags = () => m.r8(v + 0x10);
    const loud = () => (m.r8(FLAGS) & 8 ? (velocity + 1) & 0xff : 0x80);
    let c = 0;
    if (flags() & 2 && m.r8(v + 0xe)) {
      for (let i = 0; i < 4; i++) if (m.r32(CHAN + 0x34 * i) === v) { c = CHAN + 0x34 * i; break; }
      if (!c) return;
      if (s8((m.r8(c + 0x31) - 4) & 0xff) >= 0 && flags() & 4) {
        this.note('one voice, gliding to the new note');
        m.w32(c + 0x18, 0);
        const was = m.r8(c + 0x32);
        m.w8(c + 0x32, was | 2);
        if (was & 2) m.w8(c + 0x2c, m.r8(c + 0x2d));
        m.w8(c + 0x2d, key);
        m.w8(v + 0x11, key);
        m.w16(c + 0x26, loud());
        m.w8(FLAGS, m.r8(FLAGS) | 2);
        m.w8(SLOT, m.r8(c + 0x2e));
        return;
      }
    } else {
      c = this.allocate(flags() & 1, priority);
      if (!c) return;
    }
    if (m.r32(c)) { this.note('a channel is taken over'); this.freeChannel(c); m.w8(c + 0x32, 1); }
    else m.w8(c + 0x32, 0);
    m.w32(c, v);
    m.w32(c + 4, m.r32(v));
    m.w8(c + 0x2c, key);
    const rec = this.pitch(c);
    m.w8(c + 0x30, priority);
    m.w8(c + 0x31, 6);
    let level = loud();
    const scale = m.r8(v + 0xd);
    if (!(scale & 0x80)) level = ((Math.imul(scale, level) >>> 0) & 0xffff) >>> 7;
    m.w16(c + 0x26, level);
    m.w16(c + 0x28, 0);
    m.w32(c + 0x10, 0);
    const period = m.r16(c + 0x2a) || 0x3e8, unit = 1 << m.r8(c + 0x2e);
    const once = m.r32(rec + 8), repeat = m.r32(rec + 12), data = m.r32(rec + 4);
    if (once) { this.note('a first part'); this.dev.send(['write', unit, 0x11, data, once, period, 0, 1]); }
    if (repeat) {
      this.note('a repeating part');
      this.dev.send(['write', unit, once ? 1 : 0x11, data + once, repeat, once ? 0 : period, 0, 0]);
    }
    if (m.r8(v + 0xf) !== 0x10) {
      m.w8(v + 0xe, m.r8(v + 0xe) + 1);
      m.w8(ACTIVE, m.r8(ACTIVE) + 1);
      if (flags() & 2 && flags() & 4) {
        const last = m.r8(v + 0x11);
        if (!(last & 0x80) && last !== m.r8(c + 0x2c)) {
          this.note('a glide from the note before');
          m.w32(c + 0x18, 0);
          m.w8(c + 0x2d, m.r8(c + 0x2c));
          m.w8(c + 0x2c, last);
          m.w8(c + 0x32, m.r8(c + 0x32) | 2);
        }
      }
      if (flags() & 4) m.w8(v + 0x11, key);
    }
    m.w8(FLAGS, m.r8(FLAGS) | 2);
    m.w8(SLOT, m.r8(c + 0x2e));
  }

  /** `R+0x39C6`: a control change; `at` is the event being read (the program writes through it, see 65) */
  private control(v: number, num: number, value: number, at: number) {
    const { m } = this;
    const bit = (n: number, on: boolean) => m.w8(v + 0x10, on ? m.r8(v + 0x10) | (1 << n) : m.r8(v + 0x10) & ~(1 << n));
    this.note(`control ${num}`);
    if (num === 0x05) m.w16(v + 6, value << 7);
    else if (num === 0x25) m.w16(v + 6, (m.r16(v + 6) & 0x3f80) | value);
    else if (num === 0x06) {
      if (m.r16(v + 4)) return;
      const range = s8(value) <= 0x18 ? value : 0x18;
      m.w8(v + 0xc, range);
      const d1 = (m.r16(v + 8) - 0x2000) & 0xffff;
      if (!d1) return;
      const x = (Math.imul(d1, range) << 8) >>> 0, q = Math.floor(x / 0x2000);
      m.w16(v + 0xa, q > 0xffff ? x & 0xffff : q);
      bit(7, true);
    } else if (num === 0x07) m.w8(v + 0xd, value ? value + 1 : 0);
    else if (num === 0x0a) {
      if (value === 0x40) bit(0, !(m.r8(v + 0xf) & 1) === true);
      else bit(0, !!((value - 0x40) & 0x80));
    } else if (num === 0x40) {
      if (value & 0x40) bit(3, true);
      else {
        bit(3, false);
        for (let i = 0; i < 4; i++) {
          const c = CHAN + 0x34 * i;
          if (m.r32(c) !== v) continue;
          const was = m.r8(c + 0x32);
          m.w8(c + 0x32, was & ~4);
          if (was & 4) m.w8(c + 0x31, 3);
        }
      }
    } else if (num === 0x41) {
      if (value & 0x40) bit(2, true);
      // the program clears a byte of the song itself here: the register holds the event, not a voice
      else { bit(2, false); m.w8(at + 0x11, 0xff); }
    } else if (num === 0x51) {
      this.setFilter(value === 0x40 ? m.r16(FILTER) : (value - 0x40) & 0x80 ? 0 : 1);
    } else if (num === 0x64) m.w8(v + 5, value);
    else if (num === 0x65) m.w8(v + 4, value);
    else if (num === 0x79) this.resetVoice(v);
    else if (num === 0x7b) this.releaseVoice(v);
    else if (num === 0x7e) { bit(1, true); this.releaseVoice(v); }
    else if (num === 0x7f) { bit(1, false); this.releaseVoice(v); }
  }

  /** `R+0x3B64` */
  private bend(v: number, low: number, high: number) {
    const { m } = this;
    const word = ((high << 7) & 0xff00) | (((high << 7) + low) & 0xff);
    m.w16(v + 8, word);
    const d0 = (word - 0x2000) & 0xffff;
    const product = Math.imul(s16(d0), s16(m.r8(v + 0xc) << 8));
    m.w16(v + 0xa, divsw(product >>> 0, 0x2000));
    m.w8(v + 0x10, m.r8(v + 0x10) | 0x80);
  }

  /** `R+0x36CC`: one channel's envelope, glide and volume for this tick */
  private updateChannel(c: number, ms: number) {
    const { m } = this, v = m.r32(c);
    if (!v) return;
    m.w32(c + 0x10, m.r32(c + 0x10) + ms);
    const state = () => m.r8(c + 0x31);
    let volume: number | null = null;
    if (state() === 4) {
      if (!(m.r8(v + 0x10) & 0x80) && !(m.r8(c + 0x32) & 2)) return;
    } else if (state() === 1) {
      this.note('a released channel is freed');
      this.freeChannel(c);
      return;
    } else {
      const ins = m.r32(c + 4);
      const segment = (env: number) => {
        m.w32(c + 0x14, m.r16(env) << 8);
        m.w32(c + 0x1c, this.slope((m.r16(env + 2) - m.r16(c + 0x28)) | 0, m.r16(env)));
      };
      let run = true;
      if (state() === 6) {
        const env = m.r32(ins + 4);
        m.w32(c + 8, env);
        if (env) {
          this.note('envelope begins');
          m.w16(c + 0x24, m.r16(ins + 0xc));
          m.w32(c + 0x14, m.r16(env) << 8);
          m.w8(c + 0x31, 5);
          m.w32(c + 0x10, ms);
          m.w32(c + 0x1c, this.slope(m.r16(env + 2), m.r16(env)));
        } else {
          this.note('no envelope: a flat level');
          m.w8(c + 0x31, 4);
          m.w16(c + 0x28, m.r16(ins + 0x10));
          m.w32(c + 0x10, ms);
          run = false;
        }
      } else if (state() === 3) {
        const env = m.r32(ins + 8);
        m.w32(c + 8, env);
        if (!env) { m.w8(c + 0x31, 1); volume = 0; run = false; }
        else {
          this.note('release envelope');
          m.w16(c + 0x24, m.r16(ins + 0xe));
          m.w32(c + 0x14, m.r16(env) << 8);
          m.w8(c + 0x31, 2);
          m.w32(c + 0x10, ms);
          segment(env);
        }
      }
      if (run && state() !== 4) {
        if (((ms - m.r32(c + 0x14)) | 0) < 0) {
          let level = (m.r16(c + 0x28) + m.r32(c + 0x1c)) | 0;
          if (level < 0) level = 0;
          else if (((level - 0x8000) | 0) >= 0) level = 0x8000;
          m.w16(c + 0x28, level);
          m.w32(c + 0x14, m.r32(c + 0x14) - ms);
        } else {
          let env = m.r32(c + 8);
          m.w16(c + 0x28, m.r16(env + 2));
          m.w16(c + 0x24, m.r16(c + 0x24) - 1);
          if (!m.r16(c + 0x24)) {
            if (state() === 2) { this.note('the release ends'); m.w8(c + 0x31, 1); volume = 0; }
            else { this.note('the envelope ends and holds'); m.w8(c + 0x31, 4); m.w32(c + 0x10, ms); }
          } else {
            this.note('envelope next point');
            env += 4;
            m.w32(c + 8, env);
            segment(env);
          }
        }
      }
    }
    if (volume === null) {
      volume = this.loudness(c);
      let compute = true;
      if (m.r8(c + 0x32) & 2) {
        m.w32(c + 0x18, m.r32(c + 0x18) + ms);
        if (!(((m.r32(c + 0x18) >>> 8) - m.r16(v + 6)) & 0x8000)) {
          this.note('glide arrives');
          m.w8(c + 0x32, m.r8(c + 0x32) & ~2);
          m.w8(c + 0x2c, m.r8(c + 0x2d));
        }
      } else compute = !!(m.r8(v + 0x10) & 0x80);
      if (compute) {
        m.w8(c + 0x32, m.r8(c + 0x32) | 0x10);
        this.pitch(c);
      }
    }
    const period = m.r16(c + 0x2a), unit = 1 << m.r8(c + 0x2e);
    this.dev.send(['pervol', unit, period || 0x3e8, period ? volume : 0]);
  }

  /** `R+0x38C4` */
  private updateVoices(ms: number) {
    const { m } = this;
    for (let i = 0; i < 4; i++) this.updateChannel(CHAN + 0x34 * i, ms);
    for (let i = 0; i < 16; i++) { const at = VOICE + 0x14 * i + 0x10; m.w8(at, m.r8(at) & 0x7f); }
    m.w8(FXVOICE + 0x10, m.r8(FXVOICE + 0x10) & 0x7f);
  }

  /** `R+0x463E`: the tick, once a screen frame while the device is open (`R+0x5594`) */
  tick() {
    const { m } = this;
    if (!this.opened) return;
    if (m.r8(G + 5)) {
      this.note('master volume changes');
      m.w16(P + 0x5c, m.r8(G + 2));
      m.w8(P + 0x6f, (m.r8(P + 0x6f) & ~8) | (m.r8(G + 4) & 8));
      for (let i = 0; i < 4; i++) { const v = m.r32(CHAN + 0x34 * i); if (v) m.w8(v + 0x10, m.r8(v + 0x10) | 0x80); }
      m.w8(G + 5, 0);
    }
    const step = m.r32(P + 0xc);
    m.w32(P + 8, m.r32(P + 8) + step);
    const now = m.r32(P + 8) >>> 8;
    for (let i = 0; i < 4; i++) {
      m.w8(SLOT, i);
      const entry = P + 0x40 + 6 * i, c = CHAN + 0x34 * i;
      if (!m.r32(c)) continue;
      const key = m.r8(entry), voice = m.r8(entry + 1);
      if (key & 0x80) continue;
      const pass = m.r32(voice === 0x10 ? P + 0x10 : P + 0xc);
      if (((pass - m.r32(entry + 2)) | 0) < 0) { m.w32(entry + 2, m.r32(entry + 2) - pass); continue; }
      this.note(voice === 0x10 ? 'an effect note ends' : 'a song note ends');
      this.noteOff(voice === 0x10 ? FXVOICE : VOICE + 0x14 * voice, key);
      m.w8(entry, 0xff);
    }
    if (m.r8(P + 0x6f) & 1) {
      this.events(now);
      this.tempoSlide();
    }
    this.updateVoices(m.r32(P + 0x10));
    let idle = true;
    for (let i = 0; i < 4; i++) {
      const c = CHAN + 0x34 * i;
      if (m.r32(c)) idle = false;
      else if (m.r8(c + 0x32) & 8) this.rawPlaying(c);
    }
    m.w8(P + 0x6f, (m.r8(P + 0x6f) & ~4) | (idle ? 4 : 0));
    m.w8(G + 4, (m.r8(G + 4) & 0xea) | (m.r8(P + 0x6f) & 0x15));
  }

  private events(now: number) {
    const { m } = this;
    let a2 = m.r32(P + 0x2c);
    for (let guard = 0; ; guard++) {
      if (guard > 100000) throw new Error('mm3 sound: a song with no time in it');
      if (this.beamLow) { this.note('beam low: events wait'); break; }
      const due = (m.r16(a2 + 2) + m.r32(P + 0x24)) >>> 0;
      if (((now - due) | 0) < 0) break;
      m.w32(P + 0x24, due);
      const kind = m.r8(a2);
      const voiceOf = (b: number) => VOICE + 0x14 * (b & 0xf);
      if (!(kind & 0x80)) {
        m.w8(P + 0x6f, m.r8(P + 0x6f) & ~2);
        const b = m.r8(a2 + 1), velocity = (b >>> 1) & 0x78;
        this.noteOn(voiceOf(b), 0, kind, velocity);
        if (m.r8(P + 0x6f) & 2) {
          const entry = P + 0x40 + 6 * m.r8(SLOT);
          m.w8(entry, kind);
          m.w8(entry + 1, m.r8(a2 + 1) & 0xf);
          m.w32(entry + 2, m.r16(a2 + 4) << 8);
        }
      } else if (kind === 0x80) {
        const ticks = m.r32(P + 0xc) >>> 8, over = m.r16(a2 + 4);
        if (!((ticks - over) & 0x8000)) {
          this.note('tempo set');
          this.setTempo(m.r8(a2 + 1) << 4);
          m.w32(P + 0x14, 0);
        } else {
          this.note('tempo slide');
          m.w16(P + 0x64, m.r16(P + 0x62));
          m.w16(P + 0x66, (m.r8(a2 + 1) << 4) - m.r16(P + 0x62));
          m.w32(P + 0x14, over << 8);
          m.w32(P + 0x18, 0);
        }
      } else if (kind === 0xff) {
        if (m.r8(P + 0x6f) & 0x10) {
          this.note('the song starts again');
          a2 = m.r32(m.r32(P + 0x28));
          m.w32(P + 8, 0);
          m.w32(P + 0x24, 0);
        } else { this.note('the song ends'); m.w8(P + 0x6f, m.r8(P + 0x6f) & ~1); }
        break;
      } else if (kind === 0xe0) {
        this.note('bend');
        this.bend(voiceOf(m.r8(a2 + 1)), m.r8(a2 + 5) & 0x7f, m.r8(a2 + 4) & 0x7f);
      } else if (kind === 0xb0) {
        this.control(voiceOf(m.r8(a2 + 1)), m.r8(a2 + 4), m.r8(a2 + 5), a2);
      } else if (kind === 0xc0) {
        this.note('instrument');
        m.w32(voiceOf(m.r8(a2 + 1)), INSTR + 0x16 * (m.r8(a2 + 5) & 0x3f));
      } else if (kind === 0xa0) {
        const what = m.r8(a2 + 4), value = m.r8(a2 + 5);
        if (what === 1) {
          // the program signals a waiting task here; nothing in the game waits for it
          if (m.r32(P + 0x1c)) { this.note('marker signalled'); m.w8(G + 3, value); }
        } else if (what === 2) {
          const depth = m.r8(P + 0x6c);
          if (depth !== 4) {
            this.note('loop begins');
            m.w8(P + 0x6c, depth + 1);
            m.w8(P + 0x68 + depth, value);
            m.w32(P + 0x30 + 4 * depth, a2 + 6);
          }
        } else if (what === 3) {
          const depth = m.r8(P + 0x6c);
          if (depth) {
            const i = depth - 1;
            if (m.r8(P + 0x68 + i)) {
              this.note('loop goes round');
              m.w8(P + 0x68 + i, m.r8(P + 0x68 + i) - 1);
              a2 = m.r32(P + 0x30 + 4 * i);
              m.w32(P + 8, 0);
              m.w32(P + 0x24, 0);
              break;
            }
            this.note('loop done');
            m.w8(P + 0x6c, i);
          }
        }
      } else this.note('unknown event');
      a2 += 6;
    }
    m.w32(P + 0x2c, a2);
  }

  private tempoSlide() {
    const { m } = this, total = m.r32(P + 0x14);
    if (!total) return;
    const along = (m.r32(P + 0x18) + m.r32(P + 0xc)) | 0;
    m.w32(P + 0x18, along);
    if (((along - total) | 0) >= 0) {
      this.setTempo((m.r16(P + 0x64) + m.r16(P + 0x66)) & 0xffff);
      m.w32(P + 0x14, 0);
      return;
    }
    // the change is taken as unsigned: a slide downwards runs through a wrapped product, as in the program
    const product = Math.imul(m.r16(P + 0x66), along) | 0;
    const t = m.r32(P + 0x14) | 0;
    let q = udiv(Math.abs(product) >>> 0, Math.abs(t) >>> 0);
    if ((product < 0) !== (t < 0)) q = -q >>> 0;
    this.setTempo((q + m.r16(P + 0x64)) & 0xffff);
  }

  /** `R+0x4CBA`: a channel given to raw sound is let go once the device has played it */
  private rawPlaying(c: number): boolean {
    const { m } = this;
    if (!(m.r8(c + 0x32) & 8)) return false;
    const channel = m.r8(c + 0x2e);
    this.dev.send(['read', 1 << channel]);
    if (this.dev.playing(channel)) return true;
    this.note('raw sound over');
    m.w8(c + 0x32, m.r8(c + 0x32) & ~8);
    m.w8(c + 0x30, 0);
    m.w32(c + 0xc, 0);
    const pair = m.r8(c + 0x2f);
    if (pair !== channel) this.rawPlaying(CHAN + 0x34 * pair);
    return false;
  }

  // ---- the commands of the software interrupt `R+0x4D80` ------------------------------------------------------------------

  /** command 1 (`R+0x4BB6`): one note of an instrument for `length` milliseconds; true when it took a channel */
  effect(note: number, slot: number, length: number, velocity: number, side: number): boolean {
    const { m } = this;
    m.w16(D(0x1ce4), 0);
    m.w32(D(0x1ce6), 0);
    this.open();
    m.w8(FXVOICE + 0x10, side & 0xffff ? 1 : 0);
    m.w32(FXVOICE, INSTR + 0x16 * slot);
    const key = note & 0x7f;
    m.w8(FLAGS, m.r8(FLAGS) & ~2);
    this.noteOn(FXVOICE, 1, key, velocity & 0xff);
    if (!(m.r8(FLAGS) & 2)) return false;
    const entry = D(0x1cb2) + 6 * m.r8(SLOT);
    m.w8(entry, key);
    m.w8(entry + 1, 0x10);
    m.w32(entry + 2, (length & 0xffff) << 8);
    m.w32(D(0x1ce6), 1);
    return true;
  }

  /**
   * command 2 (`R+0x4C20`): the sample at `data` (in the player's memory) on one channel, or on one of each side when
   * the two low bits of `flags` are set. Gives the sound's number, 0 = no channel.
   */
  raw(data: number, length: number, volume: number, period: number, flags: number): number {
    const { m } = this;
    m.w16(D(0x1ce4), 0);
    m.w32(D(0x1ce6), 0);
    this.open();
    const first = this.allocate(flags & 2 ? 1 : 0, (flags & 8) | 2);
    if (!first) return 0;
    const unit = (c: number) => 1 << m.r8(c + 0x2e);
    const writes: Request[] = [['write', unit(first), 0x11, data, length, period, volume, 1]];
    let second = 0;
    if ((flags & 3) === 3 && !(((m.r8(first + 0x2e) - 1) & 0xff) & 2)) {
      const c = this.allocate(0, (flags & 8) | 2);
      if (c && ((m.r8(c + 0x2e) - 1) & 0xff) & 2) {
        this.note('raw on both sides');
        writes.push(['write', unit(c), 0x11, data, length, period, volume, 1]);
        if (m.r32(c)) this.freeChannel(c);
        m.w8(c + 0x32, m.r8(c + 0x32) | 8);
        second = c;
      }
    }
    if (m.r32(first)) this.freeChannel(first);
    m.w8(first + 0x32, m.r8(first + 0x32) | 8);
    for (const w of writes) this.dev.send(w);
    if (second) { m.w8(second + 0x30, 2); m.w8(second + 0x2f, m.r8(second + 0x2e)); }
    m.w8(first + 0x30, 2);
    m.w8(first + 0x2f, m.r8(first + 0x2e));
    if (second) m.w8(first + 0x2f, m.r8(second + 0x2e));
    const count = m.r32(P);
    const id = (count | m.r8(first + 0x2e) | 0x80000000) >>> 0;
    m.w32(first + 0xc, id);
    m.w32(D(0x1ce6), id);
    const next = (count + 4) >>> 0;
    m.w32(P, (next & 0xffffff00) | (next & 0xfc));
    return id;
  }

  /** command 3 (`R+0x4C8A`): stop a raw sound */
  stopRaw(id: number) {
    const { m } = this;
    m.w16(D(0x1ce4), 0);
    let c = CHAN + 0x34 * (id & 3);
    if (m.r32(c + 0xc) === id >>> 0) {
      const drop = () => {
        this.flush(m.r8(c + 0x2e));
        m.w8(c + 0x31, 0); m.w8(c + 0x32, 0); m.w8(c + 0x30, 0); m.w32(c + 0xc, 0);
      };
      if (m.r8(c + 0x32) & 8) drop();
      const pair = m.r8(c + 0x2f);
      if (pair !== m.r8(c + 0x2e)) { c = CHAN + 0x34 * pair; if (m.r8(c + 0x32) & 8) drop(); }
    }
    m.w32(D(0x1ce6), 0);
  }

  /** command 4 (`R+0x4D4A`): is that raw sound still playing */
  rawBusy(id: number): boolean {
    const { m } = this, c = CHAN + 0x34 * (id & 3);
    m.w16(D(0x1ce4), 0);
    const busy = m.r32(c + 0xc) === id >>> 0 && this.rawPlaying(c);
    m.w32(D(0x1ce6), busy ? 1 : 0);
    return busy;
  }

  /** command 5 (`R+0x4A48`): skip ahead `n` markers in the song */
  skip(n: number): boolean {
    const { m } = this;
    m.w16(D(0x1ce4), 0);
    m.w32(D(0x1ce6), 0);
    if (!(m.r8(FLAGS) & 1)) return false;
    this.seek(n);
    m.w32(D(0x1ce6), 1);
    return true;
  }
}
