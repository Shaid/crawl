/**
 * The AdLib driver inside `EOB.EXE` (the first code segment; entries 3f77 init, 400c play, 3e66 timer interrupt), ported
 * onto a copy of that segment so that every variable stays at its own address. Its constant tables are read from the
 * user's executable and its program data from the user's `ADLIB.DAT`, loaded at 0x416 as the game loads it.
 * The second game's `START.EXE` carries the same driver at other addresses, with room for 250 programs and instruments
 * and with its jumps counted from where they stand: `AdlProfile`.
 * Compared with the program under Unicorn: the sequence of port writes and the driver's memory
 * (`rules_oracle/adl.py`). Names are ours.
 */

/** what differs between the two programs' drivers */
export interface AdlProfile {
  /** where the program data is read to, and the most of it there is room for */
  data: number; dataMax: number;
  /** programs (and instruments) the two tables at the front of the data hold */
  programs: number;
  instruments: number; alarms: number; programPointer: number; priority: number;
  /** what the other variables and the routines are moved by */
  shift: number;
  relativeJumps: boolean;
  /** a sound table entry from here up names no program */
  silent: number;
}
export const EOB1_ADL: AdlProfile = { data: 0x416, dataMax: 13000, programs: 150, instruments: 0x542, alarms: 0x20c, programPointer: 0x39c, priority: 0x3a0, shift: 0, relativeJumps: false, silent: 150 };
export const EOB2_ADL: AdlProfile = { data: 0x2c6, dataMax: 0x41d4 - 0x2c6, programs: 250, instruments: 0x4ba, alarms: 0x58a2, programPointer: 0x24c, priority: 0x250, shift: 0x87a, relativeJumps: true, silent: 250 };
export const DATA = EOB1_ADL.data, DATA_MAX = EOB1_ADL.dataMax;
/** the timer's divisor (ports 40h, 43h), and how many interrupts make one step of the programs */
export const PIT_DIVISOR = 0x555, STEP = 12, INTERRUPT_HZ = 1193182 / PIT_DIVISOR, STEP_HZ = INTERRUPT_HZ / STEP;

const CHANNELS = 0x3e31, OPERATORS = 0x3e45, NOTES = 0x3e4e, BENDS = 0x395a;

const NONE = 0x4e7d, VIBRATO = 0x4e7e, SLIDE = 0x4f00, TREMOLO = 0x4ed7;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;

/** the driver segment as it stands in the executable, its program data laid over it; 3fa (2aa in START.EXE) then turns
 * the program and instrument offsets at the front of the data into addresses */
export function driverImage(exe: Uint8Array, data: Uint8Array, p: AdlProfile = EOB1_ADL): Uint8Array {
  const header = (exe[8]! | exe[9]! << 8) * 16, m = new Uint8Array(0x10000);
  m.set(exe.subarray(header, header + 0x10000));
  m.set(data.subarray(0, p.dataMax), p.data);
  for (let i = 0; i < 2 * p.programs; i++) {
    const at = p.data + 2 * i, v = (m[at]! | m[at + 1]! << 8) + p.data;
    m[at] = v;
    m[at + 1] = v >> 8;
  }
  return m;
}

/** a sound data file: 120 bytes, sound number to driver program (0xFF = none), then the program data */
export function splitSoundFile(file: Uint8Array, p: AdlProfile = EOB1_ADL) {
  return { table: file.subarray(0, 120), data: file.subarray(120, 120 + p.dataMax) };
}

export class AdlDriver {
  private ch = 0;      // [3b3e]
  private cl = 0;      // the register the volume routines leave behind
  readonly m: Uint8Array;
  readonly p: AdlProfile;
  /** how far this program's driver has its variables and routines from EOB.EXE's */
  private readonly k: number;
  private out: (port: number, value: number) => void;
  constructor(m: Uint8Array, out: (port: number, value: number) => void, p: AdlProfile = EOB1_ADL) { this.m = m; this.out = out; this.p = p; this.k = p.shift; }
  /** where this driver keeps its channel records' addresses */
  get channelTable(): number { return this.k + CHANNELS; }

  private u8(a: number) { return this.m[a & 0xffff]!; }
  private u16(a: number) { return this.u8(a) | this.u8(a + 1) << 8; }
  private w8(a: number, v: number) { this.m[a & 0xffff] = v; }
  private w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
  private channel(n: number) { return this.u16((this.k + CHANNELS) + 2 * n); }
  private op(n: number) { return this.u8((this.k + OPERATORS) + n); }
  private setChannel(n: number) { this.ch = n; this.w8((this.k + 0x3b3e), n); }

  private reg(r: number, v: number) { this.out(0x388, r & 0xff); this.out(0x389, v & 0xff); }

  /** 3f77 with 413b: every channel cleared and silenced */
  init(): void {
    this.w16((this.k + 0x3b64), this.u16(this.p.programPointer));
    this.w8((this.k + 0x3b3f), 0);
    this.w16((this.k + 0x3b47), 0x1234);
    this.reg(1, 0x20); this.reg(8, 0); this.reg(0xbd, 0);
    this.w8((this.k + 0x3b42), 0);
    for (let n = 9; n >= 0; n--) {
      if (n !== 9) { this.reg(0x40 + this.op(n), 0x3f); this.reg(0x43 + this.op(n), 0x3f); }
      this.clear(this.channel(n));
    }
    this.w16((this.k + 0x3b81), 0); this.w16((this.k + 0x3b7f), 0);
  }

  /** 400c: a program joins the queue the next step reads */
  play(program: number): void {
    const at = this.u16((this.k + 0x3b7f));
    this.w16((this.k + 0x3b83) + at, program);
    this.w16((this.k + 0x3b7f), (at + 1) & 0xf);
  }

  /** 3ca / 3b0: a byte of a program (0 channel, 1 priority) */
  param(program: number, at: number): number { return this.u8(this.u16(this.p.data + 2 * program) + at); }
  setParam(program: number, at: number, v: number): void { this.w8(this.u16(this.p.data + 2 * program) + at, v); }

  /** 3e66: one timer interrupt */
  interrupt(): void {
    if (this.u8((this.k + 0x3b42))) {
      this.w8((this.k + 0x3b44), this.u8((this.k + 0x3b44)) - 1);
      if (!this.u8((this.k + 0x3b44))) {
        const rec = (this.k + 0x3b93);
        this.w8((this.k + 0x3b49), this.u8((this.k + 0x3b49)) ^ 0xff);
        const v = (this.u8(rec + 0x28) & 0x1f) | (this.u8((this.k + 0x3b49)) & 0x20);
        this.w8(rec + 0x28, v);
        this.reg(0xb0, v);
        this.w8((this.k + 0x3b44), this.u8((this.k + 0x3b43)));
      }
    }
    if (this.u8((this.k + 0x3b36))) this.w8((this.k + 0x3b36), this.u8((this.k + 0x3b36)) - 1);
    this.w8((this.k + 0x3b6e), this.u8((this.k + 0x3b6e)) - 1);
    if (!this.u8((this.k + 0x3b6e))) { this.w8((this.k + 0x3b6e), STEP); this.queue(); this.step(); this.beat(); }
    this.w8((this.k + 0x3b6f), this.u8((this.k + 0x3b6f)) - 1);
    if (!this.u8((this.k + 0x3b6f))) this.w8((this.k + 0x3b6f), 0x30);      // here the BIOS timer is passed on
  }

  /** any channel still running a program */
  get busy(): boolean { return this.u16((this.k + 0x3b81)) !== this.u16((this.k + 0x3b7f)) || Array.from({ length: 10 }, (_, n) => this.u8(this.channel(n) + 5)).some(v => v !== 0); }

  /** 402c */
  private queue(): void {
    for (let at = this.u16((this.k + 0x3b81)); at !== this.u16((this.k + 0x3b7f)); at = this.u16((this.k + 0x3b81))) {
      this.start(this.u16((this.k + 0x3b83) + at) & 0xff);
      this.w16((this.k + 0x3b81), (this.u16((this.k + 0x3b81)) + 1) & 0xf);
    }
  }

  /** a program takes its channel unless what runs there ranks higher; a program that starts another (command 2) does
   * so without the two special cases of the queue (channel 0 and the control channel) */
  private start(program: number, fromCommand = false): void {
    const si = this.u16(this.u16((this.k + 0x3b64)) + 2 * program), channel = this.u8(si), priority = this.u8(si + 1);
    if (channel === 0 && !fromCommand) this.w8((this.k + 0x3b42), 0);
    const di = this.channel(channel);
    if (s8(priority) < s8(this.u8(di + 8))) return;
    this.clear(di);
    this.w8(di + 8, priority);
    this.w16(di + 3, si + 2);
    this.w8(di + 0x25, 0xff);
    this.w8(di + 0x26, 0xff);
    this.w8(di + 5, 1);
    this.w8((this.k + 0x3b3f), 1);
    if (channel !== 9 || fromCommand) this.quiet(channel);
  }

  /** 4d95 */
  private clear(di: number): void {
    for (let i = 3; i < 0x43; i++) this.w8(di + i, 0);
    this.w8(di + 0x25, 0xff);
    this.w16(di + 0x29, (this.k + NONE));
    this.w16(di + 0x2b, (this.k + NONE));
    this.w8(di + 0x35, 1);
  }

  /** 4e34: the channel's envelopes dropped at once */
  private quiet(channel: number): void {
    if (this.u8((this.k + 0x3b40)) && s8(channel) >= 6) return;
    const o = this.op(channel);
    this.reg(0x60 + o, 0xff); this.reg(0x63 + o, 0xff); this.reg(0x80 + o, 0xff); this.reg(0x83 + o, 0xff);
    this.reg(0xb0 + channel, 0); this.reg(0xb0 + channel, 0x20);
  }

  /** 418f */
  private step(): void {
    if (!this.u8((this.k + 0x3b3f))) return;
    for (let n = 9; n >= 0; n--) {
      this.setChannel(n);
      const di = this.channel(n);
      if (!this.u8(di + 5)) continue;
      this.w8((this.k + 0x3b4b), this.op(n));
      if (this.u8(di + 0x40)) this.w8(di + 0x25, this.u8((this.k + 0x3b41)));
      const t = this.u8(di + 0x26) + this.u8(di + 0x25);
      this.w8(di + 0x26, t);
      if (t > 0xff) {
        this.w8(di + 5, this.u8(di + 5) - 1);
        if (!this.u8(di + 5)) { if (!this.events(di)) continue; }
        else {
          let left = this.u8(di + 5);
          // a key let go leaves its register byte where the count was, and that is what the second test sees
          if (left === this.u8(di + 0x21)) left = this.keyOff(di) ?? left;
          if (left === this.u8(di + 0x35) && this.ch !== 9) this.keyOff(di);
        }
      }
      this.effect(di, this.u16(di + 0x29));
      this.effect(di, this.u16(di + 0x2b));
    }
    this.setChannel(0xff);
  }

  /** 41f9: commands until one takes time; false when the channel's effects are not to run this step */
  private events(di: number): boolean {
    let si = this.u16(di + 3);
    const byte = () => { const v = this.u8(si); si = (si + 1) & 0xffff; return v; };
    const word = () => { const a = byte(); return a | byte() << 8; };
    const stop = () => { this.w8(di + 8, 0); this.w16(di + 3, 0); if (this.ch !== 9) this.keyOff(di); return false; };
    /** the duration was set: leave with it, or go on when it is nothing */
    const rest = (d: number) => { this.duration(di, d); this.w16(di + 3, si); return this.u8((this.k + 0x3b3b)) !== 0; };
    for (let guard = 0; guard < 4096; guard++) {
      const code = byte();
      let ah = byte();
      if (code < 0x80) {
        this.note(di, code);
        this.keyOn(di);
        this.duration(di, ah);
        if (this.u16(di + 0x32) || this.u16(di + 0x33)) {
          this.w8(di + 0x34, byte());
          this.reg(this.u8((this.k + 0x3b4b)) + 0x43, this.level(di));
          const v = this.level2(di);
          this.reg(this.u8((this.k + 0x3b4b)) + 0x40, v);
        }
        if (this.u8((this.k + 0x3b3b))) { this.w16(di + 3, si); return true; }
        continue;
      }
      switch (code & 0x7f) {
        case 0: this.w8(di + 6, ah); break;
        case 1:
          this.w8(di + 6, this.u8(di + 6) - 1);
          if (this.u8(di + 6)) { const to = ah | byte() << 8; si = this.p.relativeJumps ? (si + to) & 0xffff : to; } else byte();
          break;
        case 2: if (ah !== 0xff) this.start(ah, true); break;
        case 3: this.w8(di + 0x35, ah); break;
        case 4: { const to = ah | byte() << 8; si = this.p.relativeJumps ? (si + to) & 0xffff : to; break; }
        case 5: {
          si = (si - 1) & 0xffff;
          const n = this.u8(di + 9);
          this.w16(di + 0xa + 2 * n, si + 2);
          this.w8(di + 9, n + 1);
          si = word();
          break;
        }
        case 6: {
          this.w8(di + 9, this.u8(di + 9) - 1);
          si = this.u16(di + 0xa + 2 * this.u8(di + 9));
          break;
        }
        case 7: this.w8(di + 7, ah); break;
        case 9: if (this.holdAndOff(di, ah, si)) return true; break;
        case 10: this.reg(ah, byte()); break;
        case 11: {
          this.note(di, ah);
          if (rest(byte())) return true;
          break;
        }
        case 12: this.w8(di + 0x12, ah); break;
        case 13:
          this.w8(di + 0x3a, ah); this.w8(di + 0x39, ah);
          ah = byte(); this.w8(di + 0x3b, ah); this.w8(di + 0x3c, ah);
          this.w8(di + 0x3d, byte());
          this.w16(di + 0x3e, word());
          this.w16(di + 0x2b, (this.k + TREMOLO));
          break;
        case 14: case 51: {
          const other = this.channel(ah), mine = this.ch;
          if (code === 0x80 + 51 && ah === 0) this.w8((this.k + 0x3b42), 0);
          this.setChannel(ah);
          this.w8(other + 5, 0); this.w8(other + 8, 0); this.w16(other + 3, 0);
          if (code === 0x80 + 51) {
            this.w8(other, 0);
            if (ah !== 9) {
              this.reg(0xc0 + ah, 0); this.reg(0x43 + this.op(ah), 0x3f); this.reg(0x83 + this.op(ah), 0xff); this.reg(0xb0 + ah, 0);
            }
          }
          this.setChannel(mine);
          break;
        }
        case 16: this.instrument(di, this.u16(this.p.instruments + 2 * ah), this.u8((this.k + 0x3b4b))); break;
        case 17: {
          this.w8(di + 0x13, ah);
          const hi = byte();
          this.w16(di + 0x15, byte() | hi << 8);
          this.w16(di + 0x29, (this.k + SLIDE));
          this.w8(di + 0x14, 0xff);
          break;
        }
        case 18: si = (si - 1) & 0xffff; this.w16(di + 0x29, (this.k + NONE)); this.w16(di + 0x15, 0); break;
        case 19: this.w8(di + 0x24, ah); break;
        case 21:
          this.w8(di + 0x1d, ah);
          this.w8(di + 0x19, byte());
          ah = byte();
          this.w8(di + 0x1a, ah + 1);
          this.w8(di + 0x1b, ah << 1);
          this.w8(di + 0x1c, byte());
          this.w16(di + 0x29, (this.k + VIBRATO));
          break;
        case 26: this.w8(di + 8, ah); break;
        case 28: ah >>= 1; this.w8((this.k + 0x3b5b), ah); this.w8((this.k + 0x3b5c), ah); this.w8((this.k + 0x3b5d), 0xff); this.w8((this.k + 0x3b5e), 0); this.w8((this.k + 0x3b5f), 0); break;
        case 29: {
          const seen = this.u8((this.k + 0x3b5f)), bit = ah & this.u8((this.k + 0x3b5e));
          if (!seen) { if (!bit) this.w8((this.k + 0x3b5f), 1); }
          else if (bit) { this.w8((this.k + 0x3b5f), 0); break; }
          this.w8(di + 5, 1);
          this.w16(di + 3, si - 2);
          return false;
        }
        case 30: this.w8(di + 0x20, ah); this.volume(di); break;
        case 32: if (rest(ah)) return true; break;
        case 33:
          this.duration(di, ah);
          this.keyOn(di);
          this.w16(di + 3, si);
          if (this.u8((this.k + 0x3b3b))) return true;
          break;
        case 36: this.w8(di + 0x2d, ah & 7); break;
        case 38: this.w8((this.k + 0x3b41), ah); break;
        case 39: si = (si - 1) & 0xffff; this.w16(di + 0x2b, (this.k + NONE)); break;
        case 41: this.w8(di + 0x25, ah); break;
        case 43: this.w8(di + 0x30, ah); break;
        case 44: case 45: {
          const mine = this.ch;
          let v = byte();
          this.setChannel(ah);
          const other = this.channel(ah);
          if (code === 0x80 + 45) v += this.u8(other);
          this.w8(other, v);
          this.volume(other);
          this.setChannel(mine);
          break;
        }
        case 46: case 47: {
          const bit = code === 0x80 + 46 ? 7 : 6, v = (this.u8((this.k + 0x3b4a)) & ~(1 << bit) & 0xff) | (ah & 1) << bit;
          this.w8((this.k + 0x3b4a), v);
          this.reg(0xbd, v);
          break;
        }
        case 48: this.w8(di + 0x20, ah + this.u8(di + 0x20)); this.volume(di); break;
        case 53: {
          const mask = byte() | ah << 8, cl = this.u8(di + 0x28), r = this.random() & mask;
          const bx = (((cl & 0x1f) << 8 | this.u8(di + 0x27)) + r) & 0xffff;
          this.reg(0xa0 + this.ch, bx);
          this.reg(0xb0 + this.ch, (bx >> 8) | (cl & 0x20));
          break;
        }
        case 54: si = (si - 1) & 0xffff; this.w16(di + 0x29, (this.k + NONE)); break;
        case 57: {
          this.w8(di + 0x42, ah);
          this.pitch(di, this.u8(di + 0x41), s8(ah) < 0 ? -1 : 1);
          break;
        }
        case 58: si = (si - 1) & 0xffff; this.w8(di + 0x25, this.u8((this.k + 0x3b41))); break;
        case 59: si = (si - 1) & 0xffff; break;
        case 60: this.w8(di + 0x36, ah); break;
        case 61: {
          const old = this.u8(di + 0x25);
          let v = ah + old;
          if (ah < 0x80) v = v > 0xff ? 0xff : v;
          else { v &= 0xff; if (v >= old) v = 1; }
          this.w8(di + 0x25, v);
          break;
        }
        case 63: {
          this.w8((this.k + 0x3b42), ah);
          const n = byte();
          this.w16((this.k + 0x3b60), this.u16(this.p.alarms + 2 * n));
          this.w16((this.k + 0x3b62), this.u16(this.p.alarms + 2 * ((n + 1) & 0xff)));
          if (ah === 2) {
            this.w16((this.k + 0x3b45), 0);
            this.w8((this.k + 0x3b43), this.u8(this.u16((this.k + 0x3b60))));
            this.reg(0xa0, this.u8(this.u16((this.k + 0x3b62))));
          }
          break;
        }
        case 64: si = (si - 1) & 0xffff; this.w8((this.k + 0x3b42), 0); break;
        case 65: this.drumSetup(di, ah, byte); break;
        case 66: {
          this.out(0x388, 0xbd);
          this.out(0x389, (((ah & 0x1f) ^ 0xff) & this.u8((this.k + 0x3b40))) | 0x20);
          const on = ah | this.u8((this.k + 0x3b40));
          this.w8((this.k + 0x3b40), on);
          this.out(0x389, on | this.u8((this.k + 0x3b4a)) | 0x20);
          break;
        }
        case 67: si = (si - 1) & 0xffff; this.w8((this.k + 0x3b40), 0); this.reg(0xbd, this.u8((this.k + 0x3b4a)) & 0xc0); break;
        case 68: case 69: case 70: this.drumLevels(code & 0x7f, ah, byte()); break;
        case 71: this.w8(this.p.priority, ah); break;
        case 72: this.w8(di + 0x40, ah); break;
        case 73: this.w8(di + 0x32, ah); this.w8(di + 0x33, byte()); break;
        default:
          if ((code & 0x7f) > 73 && (code & 0x7f) <= 0x70) throw new Error(`sound command ${code & 0x7f} is outside the driver's table`);
          return stop();
      }
    }
    throw new Error('a sound program that never waits');
  }

  /** command 9: the duration, then the key let go; true when the channel is done for this step */
  private holdAndOff(di: number, d: number, si: number): boolean {
    this.duration(di, d);
    this.w16(di + 3, si);
    if (this.ch !== 9) this.keyOff(di);
    return this.u8((this.k + 0x3b3b)) !== 0;
  }

  /** 4b47 */
  private duration(di: number, d: number): void {
    this.w8((this.k + 0x3b3b), d);
    let time = d;
    if (this.u8(di + 0x36)) time = (d + (this.random() & this.u8(di + 0x36))) & 0xff;
    else if (this.u8(di + 0x2d)) this.w8(di + 0x21, (d >> 3) * this.u8(di + 0x2d));
    this.w8(di + 5, time);
  }

  /** 4f84 */
  private random(): number {
    let v = (this.u16((this.k + 0x3b47)) + 0x9248) & 0xffff;
    for (let i = 0; i < 3; i++) v = (v >> 1) | (v & 1) << 15;
    this.w16((this.k + 0x3b47), v);
    return v;
  }

  /** the note's frequency with detune and bend, written and kept; `bend` -1 down, 1 up, 0 none */
  private pitch(di: number, note: number, bend: number): void {
    let block = ((note & 0xf0) + this.u8(di + 7)) & 0xff, n = ((note & 0xf) + this.u8(di + 0x12)) & 0xff;
    if (s8(n) >= 12) { n -= 12; block = (block + 0x10) & 0xff; }
    else if (s8(n) < 0) { n = (n + 12) & 0xff; block = (block - 0x10) & 0xff; }
    const f = (this.u16((this.k + NOTES) + 2 * (n & 0x7f)) + this.u8(di + 0x24)) & 0xffff;
    let cx = ((((block >> 2) & 0x1c) | (f >> 8)) << 8) | (f & 0xff);
    if (bend) {
      const raw = this.u8(di + 0x42), table = this.u16((this.k + BENDS) + 2 * ((this.u8(di + 0x41) & 0xf) + (bend > 0 ? 2 : 0)));
      const d = this.u8(table + (bend > 0 ? raw : (((raw ^ 0xff) + 1) & 0xff)));
      cx = (cx + bend * d) & 0xffff;
    }
    const hi = (cx >> 8) | (this.u8(di + 0x28) & 0x20), lo = cx & 0xff;
    this.w8(di + 0x28, hi);
    this.w8(di + 0x27, lo);
    this.reg(0xa0 + this.ch, lo);
    this.reg(0xb0 + this.ch, hi);
  }

  /** 4a3a */
  private note(di: number, note: number): void {
    this.w8(di + 0x41, note);
    const bend = s8(this.u8(di + 0x42));
    this.pitch(di, note, bend > 0 ? 1 : bend < 0 ? -1 : 0);
  }

  /** 4aef */
  private keyOn(di: number): void {
    const v = this.u8(di + 0x28) | 0x20;
    this.w8(di + 0x28, v);
    this.reg(0xb0 + this.ch, v);
    const shift = (9 - this.u8(di + 0x19)) & 0x1f;
    this.w16(di + 0x17, (((this.u16(di + 0x27) & 0x3ff) >> shift) & 0xff));
    this.w8(di + 0x1f, this.u8(di + 0x1c));
  }

  /** 4b1f; the byte written, if one was */
  private keyOff(di: number): number | undefined {
    if (this.u8((this.k + 0x3b40)) && s8(this.ch) >= 6) return;
    if (this.ch === 9) return;
    const v = this.u8(di + 0x28) & 0xdf;
    this.w8(di + 0x28, v);
    this.reg(0xb0 + this.ch, v);
    return v;
  }

  private clamp(v: number): number { return v <= 0x3f ? v : v >= 0x80 ? 0 : 0x3f; }

  /** 4d1f: the carrier's level byte */
  private level(di: number): number {
    const base = this.u8(di + 0x2f);
    let v = ((base & 0x3f) + this.u8(di + 0x20) + this.u8(di) + this.u8(di + 0x30)) & 0xff;
    if (this.u8(di + 0x33)) {
      this.cl = (this.u8(di + 0x33) + 1) & 0xff;
      v = (v - ((this.u8(di + 0x34) << (this.cl & 0x1f)) >> 8)) & 0xff;
    }
    return this.clamp(v) | (base & 0xc0);
  }

  /** 4d57: the modulator's, which takes the channel's volume only when the two operators add */
  private level2(di: number): number {
    const base = this.u8(di + 0x2e);
    let v = base & 0x3f;
    if (this.u8(di + 0x31)) v = (v + this.u8(di + 0x20) + this.u8(di) + this.u8(di + 0x30)) & 0xff;
    if (this.u8(di + 0x32)) {
      this.cl = (this.u8(di + 0x32) + 1) & 0xff;
      v = (v - ((this.u8(di + 0x34) << (this.cl & 0x1f)) >> 8)) & 0xff;
    }
    return this.clamp(v) | (base & 0xc0);
  }

  /** 4cf0 */
  private volume(di: number): void {
    const v = this.level(di);
    this.reg(0x43 + this.op(this.ch), v);
    if (!this.u8(di + 0x31)) return;
    const w = this.level2(di);
    this.reg(0x40 + this.op(this.ch), w);
  }

  /** 4dc8: an instrument's eleven bytes to the channel's two operators */
  private instrument(di: number, si: number, op: number): void {
    const b = (i: number) => this.u8(si + i);
    this.cl = op;
    this.reg(0x20 + this.cl, b(0));
    this.reg(0x23 + this.cl, b(1));
    this.reg(0xc0 + this.ch, b(2));
    this.w8(di + 0x31, b(2) & 1);
    this.reg(0xe0 + this.cl, b(3));
    this.reg(0xe3 + this.cl, b(4));
    this.w8(di + 0x2e, b(5));
    // the register number is formed before the level routine, which may overwrite the operator offset
    let r = 0x40 + this.cl;
    this.reg(r, this.level2(di));
    r = 0x43 + this.cl;
    this.w8(di + 0x2f, b(6));
    this.reg(r, this.level(di));
    this.reg(0x60 + this.cl, b(7));
    this.reg(0x63 + this.cl, b(8));
    this.reg(0x80 + this.cl, b(9));
    this.reg(0x83 + this.cl, b(10));
  }

  /** command 65: the three rhythm channels' instruments and pitches */
  private drumSetup(di: number, first: number, byte: () => number): void {
    const mine = this.ch, op = this.u8((this.k + 0x3b4b));
    const load = (channel: number, n: number, keep: (si: number) => void) => {
      this.setChannel(channel);
      this.w8((this.k + 0x3b4b), this.op(channel));
      const si = this.u16(this.p.instruments + 2 * n);
      keep(si);
      this.instrument(di, si, this.u8((this.k + 0x3b4b)));
    };
    load(6, first, si => this.w8((this.k + 0x3b4c), this.u8(si + 6)));
    load(7, byte(), si => { this.w8((this.k + 0x3b4e), this.u8(si + 5)); this.w8((this.k + 0x3b4d), this.u8(si + 6)); });
    load(8, byte(), si => { this.w8((this.k + 0x3b4f), this.u8(si + 5)); this.w8((this.k + 0x3b50), this.u8(si + 6)); });
    for (const [rec, r] of [[(this.k + 0x3d4d), 6], [(this.k + 0x3d90), 7], [(this.k + 0x3dd3), 8]] as const) {
      const hi = byte() & 0x2f;
      this.w8(rec, hi);
      this.reg(0xb0 + r, hi);
      this.reg(0xa0 + r, byte());
    }
    this.w8((this.k + 0x3b40), 0x20);
    this.w8((this.k + 0x3b4b), op);
    this.setChannel(mine);
  }

  /** commands 68-70: the five drum voices' levels (set the extra, add to the level, set the level) */
  private drumLevels(command: number, mask: number, v: number): void {
    // [mask bit, instrument level, running level, extra, register]
    const voices = [[1, (this.k + 0x3b4e), (this.k + 0x3b53), (this.k + 0x3b58), 0x51], [2, (this.k + 0x3b50), (this.k + 0x3b55), (this.k + 0x3b5a), 0x55], [4, (this.k + 0x3b4f), (this.k + 0x3b54), (this.k + 0x3b59), 0x52],
      [8, (this.k + 0x3b4d), (this.k + 0x3b52), (this.k + 0x3b57), 0x54], [0x10, (this.k + 0x3b4c), (this.k + 0x3b51), (this.k + 0x3b56), 0x53]] as const;
    for (const [bit, base, running, extra, r] of voices) {
      if (!(mask & bit)) continue;
      let sum: number;
      if (command === 68) { this.w8(extra, v); sum = v + this.u8(base) + this.u8(running) + v; }
      else if (command === 69) sum = v + this.u8(base) + this.u8(running) + this.u8(extra);
      else { this.w8(running, v); sum = v + this.u8(base) + this.u8(extra); }
      const out = Math.min(sum & 0xff, 0x3f);
      if (command === 69) this.w8(running, out);
      this.reg(r, out);
    }
  }

  /** the per-step effects a channel's two pointers name */
  private effect(di: number, routine: number): void {
    if (routine === (this.k + VIBRATO)) {
      if (this.u8(di + 0x1f)) { this.w8(di + 0x1f, this.u8(di + 0x1f) - 1); return; }
      const t = this.u8(di + 0x1e) + this.u8(di + 0x1d);
      this.w8(di + 0x1e, t);
      if (t <= 0xff) return;
      let d = this.u16(di + 0x17);
      this.w8(di + 0x1a, this.u8(di + 0x1a) - 1);
      if (!this.u8(di + 0x1a)) { d = -d & 0xffff; this.w16(di + 0x17, d); this.w8(di + 0x1a, this.u8(di + 0x1b)); }
      const f = ((this.u16(di + 0x27) & 0x3ff) + d) & 0xffff;
      this.w8(di + 0x27, f);
      this.w8(di + 0x28, (this.u8(di + 0x28) & 0xfc) | (f >> 8));
      this.reg(0xa0 + this.ch, this.u8(di + 0x27));
      this.reg(0xb0 + this.ch, this.u8(di + 0x28));
    } else if (routine === (this.k + SLIDE)) {
      const t = this.u8(di + 0x14) + this.u8(di + 0x13);
      this.w8(di + 0x14, t);
      if (t <= 0xff) return;
      let f = this.u8(di + 0x27) | (this.u8(di + 0x28) & 3) << 8, block = this.u8(di + 0x28) & 0x1c;
      const key = this.u8(di + 0x28) & 0x20, d = this.u16(di + 0x15);
      f = (f + d) & 0xffff;
      if (s16(d) < 0) {
        if (s16(f) <= 0x184) {
          f = (f << 1) & 0xffff;
          if (!(f & 0x3ff)) throw new Error('a slide the program itself does not survive');
          block = (block - 4) & 0x1c;
        }
      } else if (s16(f) >= 0x2de) {
        f >>= 1;
        if (!(f & 0x3ff)) throw new Error('a slide the program itself does not survive');
        block = (block + 4) & 0x1c;
      }
      f &= 0x3ff;
      this.w8(di + 0x27, f);
      this.reg(0xa0 + this.ch, f);
      const hi = (f >> 8) | block | key;
      this.w8(di + 0x28, hi);
      this.reg(0xb0 + this.ch, hi);
    } else if (routine === (this.k + TREMOLO)) {
      const t = this.u8(di + 0x3a) + this.u8(di + 0x39);
      this.w8(di + 0x3a, t);
      if (t <= 0xff) return;
      this.w8(di + 0x3c, this.u8(di + 0x3c) - 1);
      if (s8(this.u8(di + 0x3c)) < 0) this.w8(di + 0x3c, this.u8(di + 0x3b));
      this.reg(this.u8(di + 0x3d) + this.u8((this.k + 0x3b4b)), this.u8(this.u16(di + 0x3e) + this.u8(di + 0x3c)));
    } else if (routine !== (this.k + NONE)) throw new Error(`no effect at ${routine.toString(16)}`);
  }

  /** 4c8d: the counter the programs can wait on */
  private beat(): void {
    const t = this.u8((this.k + 0x3b5d)) + this.u8((this.k + 0x3b41));
    this.w8((this.k + 0x3b5d), t);
    if (t <= 0xff) return;
    this.w8((this.k + 0x3b5c), this.u8((this.k + 0x3b5c)) - 1);
    if (this.u8((this.k + 0x3b5c))) return;
    this.w8((this.k + 0x3b5c), this.u8((this.k + 0x3b5b)));
    this.w8((this.k + 0x3b5e), this.u8((this.k + 0x3b5e)) + 1);
  }
}
