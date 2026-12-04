/**
 * Minimal real-mode 8086 interpreter for the MM1 `.OVR` map-script overlays (and the few MM.EXE helper routines they call:
 * `stanp`, `erase`, `random`, `encountr`).  It supports exactly the instruction subset the executed code uses (about 45 opcode
 * forms); anything else throws, so a new overlay path can never be silently mis-executed.
 *
 * Memory is a `StrictMem` (rules-mem.ts): DS offsets below 0xF000 are the tracked data segment, `0x10000 + n` is the code segment as
 * data (`cs:` prefix), DS offsets >= 0xF000 are the (untracked) stack.  Code is fetched from a table `addr -> bytes` of the
 * instructions the oracle actually executed (so the port can never run an instruction the game did not).
 * Flags modelled: CF, ZF, SF, OF (jb/jbe/je/js/jl/jle and their negations; parity jumps throw).
 */
import { type Mem, CS } from './rules-mem.ts';

export const SENT = 0xfff0;
export const SP0 = 0xfe00;
const TRACK_END = 0xf000;

export type StubDef = { name: string; args?: (m: X86) => number[]; fn?: (m: X86) => void };
/** a saved CPU state (`X86.cpuSave` / `resume`): registers ax bx cx dx sp bp si di, flags cf zf sf of df, ds / es, ip, the stack from sp up (base64) */
export interface CpuState { r: number[]; f: number[]; s: number[]; ip: number; stack: string }
/** the data segment's paragraph (CS 0x1000 + 0x107B, emu.py): DS = ES = SS at entry, and the only segment the tracked memory holds */
export const DSEG = 0x207b;
/** a memory segment outside DS (video memory, the back buffer, the shape buffer): byte reads and writes at segment offsets */
export interface SegMem { r8(o: number): number; w8(o: number, v: number): void }
export interface X86Opts {
  mem: Mem;
  /** recorded mode: the bytes of every instruction the oracle executed (`addr -> bytes`); an address outside it throws */
  code?: Map<number, number[]>;
  /** image-fetch mode (`mm1-x86-runtime`): up to 8 code bytes at CS:ip from the running image; the instruction length comes from the decoder.
   *  Used only when `code` has no entry for ip. */
  fetch?: (ip: number) => number[];
  stubs: Map<number, StubDef>;
  stops?: number[];
  /** null-control variants: an interpreter that drops the carry-in of ADC/SBB */
  wrong?: 'noCarryIn';
  /** segments other than DS (`mm1-runtime-puts`: A000 video memory, the back buffer): an access to a segment this returns nothing for throws
   *  `X86Unsupported`. Without it only DS (and CS through `cs:`) exist, as in rounds 1-2. */
  segs?: (seg: number) => SegMem | undefined;
  /** `out` port writes (byte; `out dx, ax` is two byte writes, dx then dx + 1); without it an `out` throws `X86Unsupported` */
  port?: (port: number, v: number) => void;
  /** `in al, dx` (byte port reads; `mach_set_`'s calibration loop, game-rules 12.1); without it an `in` throws `X86Unsupported` */
  portIn?: (port: number) => number;
  /** `int n`; without it an `int` throws `X86Unsupported` */
  int?: (x: X86, n: number) => void;
  /** observers called before the instruction at an address executes (the routine itself still runs; used to read `puts`'s string for a text log) */
  watch?: Map<number, (x: X86) => void>;
  /** `mm1-remake-sound`: the timer interrupt (IRQ 0 -> INT 8, the game's sound player); without it there are no interrupts, as before */
  timer?: X86Timer;
}

/**
 * The PC's timer interrupt as the interpreter delivers it (`mm1-remake-sound`, game-rules 14; harness `sound`, units_sound.py). A clock in arbitrary units
 * advances `insn` per instruction executed (and whatever the caller's stubs add: a keyboard poll, a delay); tick k is due at the first instruction boundary
 * where `clock >= next` (next = phase + k * period), IF is set and no tick is in service (the 8259 holds IRQ 0 until the BIOS handler's EOI). Delivery:
 * push flags, CS, IP; IF cleared; IP = `vector` (the game's handler CODE+0x18ED). The handler ends with a far return to the old INT 8 vector it keeps at
 * CS:0x154A / 0x154C; a far return to `bios` stands for the BIOS handler: EOI (no longer in service), then `iret`. Port writes made inside the handler
 * carry the tick (`cur`); `steps` counts the instructions executed while the timer is attached.
 */
export interface X86Timer {
  clock: number; next: number; period: number; insn: number;
  /** ticks delivered so far; with `limit`, the run stops (stop = -2) instead of delivering tick `limit` */
  k: number; limit?: number;
  insvc: boolean; cur: number; steps: number;
  vector: number;
  /** segment, offset of the old INT 8 vector that stands for the BIOS handler */
  bios: [number, number];
}

type Seg = 'd' | 'c' | 'e' | 's';

/** an opcode / form outside the modelled subset (image-fetch mode reaches code no vector recorded; the engine reports it as unmodelled) */
export class X86Unsupported extends Error {}

export class X86 {
  ax = 0; bx = 0; cx = 0; dx = 0; sp = 0; bp = 0; si = 0; di = 0;
  cf = 0; zf = 0; sf = 0; of = 0; df = 0;
  /** segment registers (SS stays DSEG: the stack lives in the DS image, as in the oracle) */
  ds = DSEG; es = DSEG;
  ip = 0;
  calls: [string, number[]][] = [];
  stop = -1;
  steps = 0;
  /** pass 6 (cost model, delay-clock.ts `busClocks`): instruction bytes decoded and string-op iterations run */
  ibytes = 0; repIters = 0;
  private stack = new Uint8Array(0x10000 - TRACK_END);
  readonly mem: Mem;
  private code?: Map<number, number[]>;
  private fetch?: (ip: number) => number[];
  private stubs: Map<number, StubDef>;
  private stops: Set<number>;
  private wrong?: 'noCarryIn';
  private segs?: (seg: number) => SegMem | undefined;
  private port?: (port: number, v: number) => void;
  private portIn?: (port: number) => number;
  private intr?: (x: X86, n: number) => void;
  /** the interrupt flag (modelled only with a timer: pushf / popf carry it then) */
  ifl = 1;
  timer?: X86Timer;
  constructor(o: X86Opts) {
    this.mem = o.mem; this.code = o.code; this.fetch = o.fetch; this.stubs = o.stubs; this.stops = new Set(o.stops ?? []); this.wrong = o.wrong;
    this.segs = o.segs; this.port = o.port; this.portIn = o.portIn; this.intr = o.int; this.watch = o.watch; this.timer = o.timer;
  }
  /** the flags word as pushf builds it (modelled flags; IF only with a timer) */
  private flagsWord(): number {
    return this.cf | (this.zf << 6) | (this.sf << 7) | (this.of << 11) | (this.df << 10) | 2 | (this.timer ? this.ifl << 9 : 0);
  }
  private setFlags(f: number) {
    this.cf = f & 1; this.zf = (f >> 6) & 1; this.sf = (f >> 7) & 1; this.of = (f >> 11) & 1; this.df = (f >> 10) & 1;
    if (this.timer) this.ifl = (f >> 9) & 1;
  }
  private watch?: Map<number, (x: X86) => void>;
  private seg(seg: number): SegMem {
    const s = this.segs?.(seg);
    if (!s) throw new X86Unsupported(`segment ${seg.toString(16)} not mapped`);
    return s;
  }
  /** a byte at seg:off for an operand segment: DS / ES when they hold DSEG go to the tracked memory (and the stack), as before */
  sr8(s: Seg, a: number): number {
    a &= 0xffff;
    if (s === 'c') return this.cr8(a);
    const v = s === 's' ? DSEG : s === 'e' ? this.es : this.ds;
    return v === DSEG ? this.r8(a) : this.seg(v).r8(a);
  }
  sw8(s: Seg, a: number, x: number) {
    a &= 0xffff;
    if (s === 'c') { this.cw8(a, x); return; }
    const v = s === 's' ? DSEG : s === 'e' ? this.es : this.ds;
    if (v === DSEG) this.w8(a, x); else this.seg(v).w8(a, x & 255);
  }
  sr16(s: Seg, a: number): number { return this.sr8(s, a) | (this.sr8(s, a + 1) << 8); }
  sw16(s: Seg, a: number, x: number) { this.sw8(s, a, x); this.sw8(s, a + 1, x >> 8); }

  // ---- memory (DS space, stack above TRACK_END) ----
  r8(a: number): number { a &= 0xffff; return a >= TRACK_END ? this.stack[a - TRACK_END] : this.mem.r8(a); }
  r16(a: number): number { return this.r8(a) | (this.r8(a + 1) << 8); }
  w8(a: number, v: number) { a &= 0xffff; if (a >= TRACK_END) this.stack[a - TRACK_END] = v & 255; else this.mem.w8(a, v & 255); }
  w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
  cr8(a: number) { return this.mem.r8(CS + (a & 0xffff)); }
  cw8(a: number, v: number) { this.mem.w8(CS + (a & 0xffff), v & 255); }

  getR(r: number, w: boolean): number {
    if (w) return [this.ax, this.cx, this.dx, this.bx, this.sp, this.bp, this.si, this.di][r];
    const x = [this.ax, this.cx, this.dx, this.bx][r & 3];
    return r < 4 ? x & 255 : (x >> 8) & 255;
  }
  setR(r: number, w: boolean, v: number) {
    if (w) {
      v &= 0xffff;
      switch (r) { case 0: this.ax = v; break; case 1: this.cx = v; break; case 2: this.dx = v; break; case 3: this.bx = v; break;
        case 4: this.sp = v; break; case 5: this.bp = v; break; case 6: this.si = v; break; default: this.di = v; }
      return;
    }
    v &= 255;
    const k = r & 3, cur = [this.ax, this.cx, this.dx, this.bx][k];
    const nv = r < 4 ? (cur & 0xff00) | v : (cur & 0x00ff) | (v << 8);
    if (k === 0) this.ax = nv; else if (k === 1) this.cx = nv; else if (k === 2) this.dx = nv; else this.bx = nv;
  }
  push(v: number) { this.sp = (this.sp - 2) & 0xffff; this.w16(this.sp, v); }
  pop(): number { const v = this.r16(this.sp); this.sp = (this.sp + 2) & 0xffff; return v; }

  // ---- ALU ----
  private alu(op: number, a: number, b: number, w: boolean): number | null {
    const mask = w ? 0xffff : 0xff, top = w ? 0x8000 : 0x80;
    let r: number, rr: number;
    switch (op) {
      case 0: rr = a + b; r = rr & mask; this.cf = rr > mask ? 1 : 0; this.of = ((a ^ r) & (b ^ r) & top) ? 1 : 0; break;
      case 1: r = (a | b) & mask; this.cf = 0; this.of = 0; break;
      case 2: { const c = this.wrong ? 0 : this.cf; rr = a + b + c; r = rr & mask; this.cf = rr > mask ? 1 : 0; this.of = ((a ^ r) & (b ^ r) & top) ? 1 : 0; break; }
      case 3: { const c = this.wrong ? 0 : this.cf; rr = a - b - c; r = rr & mask; this.cf = rr < 0 ? 1 : 0; this.of = ((a ^ b) & (a ^ r) & top) ? 1 : 0; break; }
      case 4: r = (a & b) & mask; this.cf = 0; this.of = 0; break;
      case 5: case 7: rr = a - b; r = rr & mask; this.cf = rr < 0 ? 1 : 0; this.of = ((a ^ b) & (a ^ r) & top) ? 1 : 0; break;
      default: r = (a ^ b) & mask; this.cf = 0; this.of = 0;
    }
    this.zf = r === 0 ? 1 : 0; this.sf = (r & top) ? 1 : 0;
    return op === 7 ? null : r;
  }
  private shift(kind: number, v: number, n: number, w: boolean): number {
    const bits = w ? 16 : 8, mask = w ? 0xffff : 0xff, top = 1 << (bits - 1);
    for (let i = 0; i < n; i++) {
      switch (kind) {
        case 0: { const c = (v & top) ? 1 : 0; v = ((v << 1) | c) & mask; this.cf = c; break; }                  // rol
        case 1: { const c = v & 1; v = ((v >> 1) | (c ? top : 0)) & mask; this.cf = c; break; }                  // ror
        case 2: { const c = (v & top) ? 1 : 0; v = ((v << 1) | this.cf) & mask; this.cf = c; break; }           // rcl
        case 3: { const c = v & 1; v = ((v >> 1) | (this.cf ? top : 0)) & mask; this.cf = c; break; }           // rcr
        case 4: case 6: { this.cf = (v & top) ? 1 : 0; v = (v << 1) & mask; break; }                             // shl
        case 5: { this.cf = v & 1; v = v >> 1; break; }                                                         // shr
        default: { this.cf = v & 1; v = (v >> 1) | (v & top); break; }                                         // sar
      }
    }
    if (n > 0 && (kind >= 4)) { this.zf = v === 0 ? 1 : 0; this.sf = (v & top) ? 1 : 0; }
    return v;
  }

  // ---- ModRM ----
  private ea(b: number[], p: { i: number }, ov: Seg | null): { reg: number; mem: boolean; rm: number; addr: number; seg: Seg } {
    const m = b[p.i++]; const mod = m >> 6, reg = (m >> 3) & 7, rm = m & 7;
    // the default segment is SS for bp-based forms, else DS; a prefix overrides it
    const seg: Seg = ov ?? ((rm === 2 || rm === 3 || (rm === 6 && mod !== 0)) ? 's' : 'd');
    if (mod === 3) return { reg, mem: false, rm, addr: 0, seg };
    let a = 0;
    if (mod === 0 && rm === 6) { a = b[p.i] | (b[p.i + 1] << 8); p.i += 2; }
    else {
      a = [this.bx + this.si, this.bx + this.di, this.bp + this.si, this.bp + this.di, this.si, this.di, this.bp, this.bx][rm];
      if (mod === 1) { const d = b[p.i++]; a += d > 127 ? d - 256 : d; }
      else if (mod === 2) { a += b[p.i] | (b[p.i + 1] << 8); p.i += 2; }
    }
    return { reg, mem: true, rm, addr: a & 0xffff, seg };
  }
  private rd(e: { mem: boolean; rm: number; addr: number; seg: Seg }, w: boolean): number {
    if (!e.mem) return this.getR(e.rm, w);
    return w ? this.sr16(e.seg, e.addr) : this.sr8(e.seg, e.addr);
  }
  private wr(e: { mem: boolean; rm: number; addr: number; seg: Seg }, w: boolean, v: number) {
    if (!e.mem) { this.setR(e.rm, w, v); return; }
    if (w) this.sw16(e.seg, e.addr, v); else this.sw8(e.seg, e.addr, v);
  }
  /** positive condition for an even jcc nibble (jo/jb/je/jbe/js); odd nibbles negate it. Parity (jp/jnp) is not modelled. */
  private cond(c: number): boolean {
    switch (c) {
      case 0: return this.of === 1;
      case 2: return this.cf === 1;
      case 4: return this.zf === 1;
      case 6: return this.cf === 1 || this.zf === 1;
      case 8: return this.sf === 1;
      case 12: return this.sf !== this.of;
      case 14: return this.zf === 1 || this.sf !== this.of;
      default: throw new X86Unsupported('unsupported condition ' + c);
    }
  }

  /** the CPU state (registers, flags, segment registers, ip and the live stack above sp) to continue a run later (round 4: the remake's event runs
   *  stop at a key wait and go on from there with the next key instead of replaying from their start) */
  cpuSave(): CpuState {
    let st = '';
    for (let a = this.sp & 0xffff; a < 0x10000; a++) st += String.fromCharCode(this.r8(a));
    return { r: [this.ax, this.bx, this.cx, this.dx, this.sp, this.bp, this.si, this.di], f: [this.cf, this.zf, this.sf, this.of, this.df], s: [this.ds, this.es], ip: this.ip, stack: btoa(st) };
  }
  /** continue at a saved state (the memory and the segments are the caller's: the state they were in when `cpuSave` ran) */
  resume(c: CpuState, maxSteps = 40_000_000, enterStop = false): void {
    [this.ax, this.bx, this.cx, this.dx, this.sp, this.bp, this.si, this.di] = c.r;
    [this.cf, this.zf, this.sf, this.of, this.df] = c.f;
    [this.ds, this.es] = c.s;
    const st = atob(c.stack);
    for (let i = 0; i < st.length; i++) this.w8(this.sp + i, st.charCodeAt(i));
    this.loop(c.ip, maxSteps, enterStop);
  }

  /** run from `ip` with regs preset; two sentinel return addresses are pushed like the oracle's Emu.call */
  run(ip: number, maxSteps = 40_000_000, enterStop = false): void {
    this.sp = SP0 - 4; this.w16(this.sp, SENT); this.w16(this.sp + 2, SENT); this.cf = 0; this.zf = 0; this.sf = 0; this.of = 0; this.ifl = 1;
    this.loop(ip, maxSteps, enterStop);
  }
  private loop(ip: number, maxSteps: number, enterStop: boolean): void {
    this.ip = ip;
    let first = enterStop;
    for (;;) {
      if (this.ip === SENT) return;
      if (this.stops.has(this.ip) && !first) { this.stop = this.ip; return; }
      first = false;
      const st = this.stubs.get(this.ip);
      if (st) {
        this.calls.push([st.name, st.args ? st.args(this) : []]);
        if (st.fn) st.fn(this);
        this.ip = this.pop();
        continue;
      }
      const t = this.timer;
      if (t && t.clock >= t.next && this.ifl && !t.insvc) {
        if (t.limit !== undefined && t.k >= t.limit) { this.stop = -2; return; }
        this.push(this.flagsWord()); this.push(0x1000); this.push(this.ip); this.ifl = 0;
        t.insvc = true; t.cur = t.k; t.k++; t.next += t.period;
        this.ip = t.vector;
        continue;
      }
      if (++this.steps > maxSteps) throw new Error('step limit');
      if (t) { t.steps++; t.clock += t.insn; }
      this.watch?.get(this.ip)?.(this);
      this.step();
      this.ibytes += this.cp.i;
    }
  }

  // the instruction being decoded (fields, not per-step closures: the interpreter runs every instruction of the game's screens at run time)
  private cb: ArrayLike<number> = [];
  private cp = { i: 0 };
  private crec: number[] | undefined;
  /** the next instruction's address: the decoder's length (all operand bytes consumed before this is used); a recorded instruction must
   *  have exactly that length, so the decoder is checked on every replayed vector */
  private nx(): number {
    if (this.crec && this.cp.i !== this.crec.length) throw new Error(`decoded length ${this.cp.i} != recorded ${this.crec.length} at CS:${this.ip.toString(16)}`);
    return (this.ip + this.cp.i) & 0xffff;
  }
  private i8(): number { return this.cb[this.cp.i++]; }
  private i16(): number { const v = this.cb[this.cp.i] | (this.cb[this.cp.i + 1] << 8); this.cp.i += 2; return v; }
  private s8(): number { const d = this.cb[this.cp.i++]; return d > 127 ? d - 256 : d; }
  private s16(): number { const v = this.i16(); return v > 32767 ? v - 65536 : v; }

  private step() {
    const rec = this.code?.get(this.ip);
    const b = (rec ?? this.fetch?.(this.ip)) as number[];
    if (!b) throw new Error(`no recorded instruction at CS:${this.ip.toString(16)}`);
    const p = { i: 0 };
    this.cb = b; this.cp = p; this.crec = rec;
    let seg: Seg | null = null;
    let rep: 0 | 0xf2 | 0xf3 = 0;
    let op = b[p.i++];
    for (;;) {
      if (op === 0x2e) seg = 'c'; else if (op === 0x26) seg = 'e'; else if (op === 0x3e) seg = 'd'; else if (op === 0x36) seg = 's';
      else if (op === 0xf3 || op === 0xf2) rep = op; else break;
      op = b[p.i++];
    }
    if (op < 0x40 && (op & 7) < 6) {                        // ALU family
      const aop = op >> 3, form = op & 7;
      if (form < 4) {
        const w = (form & 1) === 1, e = this.ea(b, p, seg);
        if (form < 2) { const r = this.alu(aop, this.rd(e, w), this.getR(e.reg, w), w); if (r !== null) this.wr(e, w, r); }
        else { const r = this.alu(aop, this.getR(e.reg, w), this.rd(e, w), w); if (r !== null) this.setR(e.reg, w, r); }
      } else if (form === 4) { const r = this.alu(aop, this.ax & 255, this.i8(), false); if (r !== null) this.setR(0, false, r); }
      else { const r = this.alu(aop, this.ax, this.i16(), true); if (r !== null) this.ax = r; }
      this.ip = this.nx(); return;
    }
    if (op >= 0x40 && op <= 0x4f) {                           // inc/dec r16 (CF kept)
      const r = op & 7, cf = this.cf; const v = this.alu(op < 0x48 ? 0 : 5, this.getR(r, true), 1, true)!; this.setR(r, true, v); this.cf = cf; this.ip = this.nx(); return;
    }
    if (op >= 0x50 && op <= 0x57) { this.push(this.getR(op & 7, true)); this.ip = this.nx(); return; }
    if (op >= 0x58 && op <= 0x5f) { this.setR(op & 7, true, this.pop()); this.ip = this.nx(); return; }
    if (op >= 0x70 && op <= 0x7f) { const d = this.s8(); const pos = this.cond(op & 14); const take = (op & 1) ? !pos : pos; this.ip = take ? (this.nx() + d) & 0xffff : this.nx(); return; }
    switch (op) {
      case 0x80: case 0x81: case 0x83: {
        const w = op !== 0x80, e = this.ea(b, p, seg);
        const imm = op === 0x81 ? this.i16() : (op === 0x83 ? (() => { const d = this.i8(); return d > 127 ? (d - 256) & 0xffff : d; })() : this.i8());
        const r = this.alu(e.reg, this.rd(e, w), imm, w); if (r !== null) this.wr(e, w, r); break;
      }
      case 0x84: case 0x85: { const w = op === 0x85, e = this.ea(b, p, seg); this.alu(4, this.rd(e, w), this.getR(e.reg, w), w); break; }
      case 0x88: case 0x89: { const w = op === 0x89, e = this.ea(b, p, seg); this.wr(e, w, this.getR(e.reg, w)); break; }
      case 0x8a: case 0x8b: { const w = op === 0x8b, e = this.ea(b, p, seg); this.setR(e.reg, w, this.rd(e, w)); break; }
      case 0x8d: { const e = this.ea(b, p, seg); this.setR(e.reg, true, e.addr); break; }
      case 0x8f: { const e = this.ea(b, p, seg); this.wr(e, true, this.pop()); break; }
      case 0x06: this.push(this.es); break;                                            // push es / ds (DSEG unless the code loaded another segment)
      case 0x1e: this.push(this.ds); break;
      case 0x0e: this.push(0x1000); break;                                             // push cs (CS paragraph of the oracle's layout)
      case 0x16: this.push(DSEG); break;                                               // push ss
      case 0x07: this.es = this.pop(); break;                                          // pop es / ds
      case 0x1f: this.ds = this.pop(); break;
      case 0x8c: { const e = this.ea(b, p, seg); this.wr(e, true, [this.es, 0x1000, DSEG, this.ds][e.reg & 3]); break; }
      case 0x8e: {                                                                     // mov sreg, r/m16 (ES, DS; SS / CS are not changed by the game)
        const e = this.ea(b, p, seg); const v = this.rd(e, true);
        if (e.reg === 0) this.es = v; else if (e.reg === 3) this.ds = v; else throw new X86Unsupported('mov ss/cs');
        break;
      }
      case 0xc4: case 0xc5: {                                                          // les / lds r16, m32
        const e = this.ea(b, p, seg); const off = this.sr16(e.seg, e.addr), sg = this.sr16(e.seg, e.addr + 2);
        this.setR(e.reg, true, off); if (op === 0xc4) this.es = sg; else this.ds = sg; break;
      }
      case 0x90: break;
      case 0x98: this.ax = (this.ax & 0x80) ? (this.ax | 0xff00) : (this.ax & 0xff); break;            // cbw
      case 0x99: this.dx = (this.ax & 0x8000) ? 0xffff : 0; break;                                     // cwd
      case 0x86: case 0x87: { const w = op === 0x87, e = this.ea(b, p, seg); const t = this.rd(e, w); this.wr(e, w, this.getR(e.reg, w)); this.setR(e.reg, w, t); break; }
      case 0x9c: this.push(this.flagsWord()); break;                                    // pushf (modelled flags only)
      case 0x9d: this.setFlags(this.pop()); break;
      case 0xfa: this.ifl = 0; break;                                                  // cli / sti
      case 0xfb: this.ifl = 1; break;
      case 0xe4: { const pt = this.i8(); if (!this.portIn) throw new X86Unsupported('in'); this.ax = (this.ax & 0xff00) | (this.portIn(pt) & 255); break; }   // in al, imm8
      case 0xcb: {                                                                     // retf: within CS, or to the old INT 8 vector (the BIOS handler)
        const off = this.pop(), sg = this.pop(), t = this.timer;
        if (t && sg === t.bios[0] && off === t.bios[1]) { this.ip = this.pop(); this.pop(); this.setFlags(this.pop()); t.insvc = false; t.cur = -1; return; }
        if (sg !== 0x1000) throw new X86Unsupported(`far return to ${sg.toString(16)}:${off.toString(16)}`);
        this.ip = off; return;
      }
      case 0xcf: { this.ip = this.pop(); this.pop(); this.setFlags(this.pop()); return; }   // iret
      case 0xa0: { const a = this.i16(); this.setR(0, false, this.sr8(seg ?? 'd', a)); break; }
      case 0xa1: { const a = this.i16(); this.ax = this.sr16(seg ?? 'd', a); break; }
      case 0xa2: { const a = this.i16(); this.sw8(seg ?? 'd', a, this.ax & 255); break; }
      case 0xa3: { const a = this.i16(); this.sw16(seg ?? 'd', a, this.ax); break; }
      case 0xa4: case 0xa5: case 0xaa: case 0xab: case 0xac: case 0xad: {              // movs / stos / lods (rep: cx times; cmps / scas are not modelled)
        const w = (op & 1) === 1, n = w ? 2 : 1, d = this.df ? -n : n, src: Seg = seg ?? 'd';
        const once = () => {
          if (op <= 0xa5) { const v = w ? this.sr16(src, this.si) : this.sr8(src, this.si); if (w) this.sw16('e', this.di, v); else this.sw8('e', this.di, v); this.si = (this.si + d) & 0xffff; this.di = (this.di + d) & 0xffff; }
          else if (op <= 0xab) { if (w) this.sw16('e', this.di, this.ax); else this.sw8('e', this.di, this.ax & 255); this.di = (this.di + d) & 0xffff; }
          else { const v = w ? this.sr16(src, this.si) : this.sr8(src, this.si); this.setR(0, w, v); this.si = (this.si + d) & 0xffff; }
        };
        if (rep) { while (this.cx !== 0) { once(); this.repIters++; this.cx = (this.cx - 1) & 0xffff; } } else once();
        break;
      }
      case 0xe6: case 0xee: case 0xe7: case 0xef: {                                    // out imm8 / dx, al / ax
        const prt = op < 0xe8 ? this.i8() : this.dx;
        if (!this.port) throw new X86Unsupported('out');
        this.port(prt, this.ax & 255); if (op & 1) this.port((prt + 1) & 0xffff, (this.ax >> 8) & 255); break;
      }
      case 0xcd: { const n = this.i8(); if (!this.intr) throw new X86Unsupported('int ' + n.toString(16)); this.intr(this, n); break; }
      case 0xc2: { const n = this.i16(); this.ip = this.pop(); this.sp = (this.sp + n) & 0xffff; return; }
      case 0xfd: this.df = 1; break;
      case 0xa8: this.alu(4, this.ax & 255, this.i8(), false); break;
      case 0xa9: this.alu(4, this.ax, this.i16(), true); break;
      case 0xc3: this.ip = this.pop(); return;
      case 0xc6: case 0xc7: { const w = op === 0xc7, e = this.ea(b, p, seg); this.wr(e, w, w ? this.i16() : this.i8()); break; }
      case 0xd0: case 0xd1: case 0xd2: case 0xd3: {
        const w = (op & 1) === 1, e = this.ea(b, p, seg); const n = op < 0xd2 ? 1 : this.cx & 31;
        this.wr(e, w, this.shift(e.reg, this.rd(e, w), n, w)); break;
      }
      case 0xe2: { const d = this.s8(); this.cx = (this.cx - 1) & 0xffff; this.ip = this.cx !== 0 ? (this.nx() + d) & 0xffff : this.nx(); return; }   // loop
      case 0xe0: case 0xe1: {                                                          // loopne / loope (mach_set_; flags unchanged)
        const d = this.s8(); this.cx = (this.cx - 1) & 0xffff;
        const go = this.cx !== 0 && (op === 0xe0 ? !this.zf : !!this.zf);
        this.ip = go ? (this.nx() + d) & 0xffff : this.nx(); return;
      }
      case 0xec: { if (!this.portIn) throw new X86Unsupported('in'); this.ax = (this.ax & 0xff00) | (this.portIn(this.dx & 0xffff) & 255); break; }   // in al, dx
      case 0xe8: { const d = this.s16(); this.push(this.nx()); this.ip = (this.nx() + d) & 0xffff; return; }
      case 0xe9: { const d = this.s16(); this.ip = (this.nx() + d) & 0xffff; return; }
      case 0xeb: { const d = this.s8(); this.ip = (this.nx() + d) & 0xffff; return; }
      case 0xf6: case 0xf7: {
        const w = op === 0xf7, e = this.ea(b, p, seg);
        switch (e.reg) {
          case 0: case 1: this.alu(4, this.rd(e, w), w ? this.i16() : this.i8(), w); break;                           // test rm, imm
          case 2: this.wr(e, w, ~this.rd(e, w)); break;                                                          // not
          case 3: { const v = this.alu(5, 0, this.rd(e, w), w)!; this.wr(e, w, v); break; }                      // neg
          case 4: {                                                                                              // mul (unsigned)
            if (w) { const r = this.ax * this.rd(e, true); this.ax = r & 0xffff; this.dx = (r >>> 16) & 0xffff; this.cf = this.dx ? 1 : 0; }
            else { const r = (this.ax & 255) * this.rd(e, false); this.ax = r & 0xffff; this.cf = (r >> 8) ? 1 : 0; }
            break;
          }
          case 6: {                                                                                              // div (unsigned)
            const d = this.rd(e, w); if (d === 0) throw new Error('divide by zero');
            if (w) { const n = (this.dx * 65536) + this.ax; const q = Math.floor(n / d); if (q > 0xffff) throw new Error('divide overflow'); this.ax = q; this.dx = n % d; }
            else { const n = this.ax; const q = Math.floor(n / d); if (q > 255) throw new Error('divide overflow'); this.setR(0, false, q); this.setR(4, false, n % d); }
            break;
          }
          default: throw new X86Unsupported('unsupported f6/f7 form ' + e.reg);
        }
        break;
      }
      case 0xf5: this.cf ^= 1; break;
      case 0xf8: this.cf = 0; break;
      case 0xf9: this.cf = 1; break;
      case 0xfc: this.df = 0; break;
      case 0xfe: case 0xff: {
        const w = op === 0xff, e = this.ea(b, p, seg);
        if (e.reg === 0 || e.reg === 1) { const cf = this.cf; const v = this.alu(e.reg === 0 ? 0 : 5, this.rd(e, w), 1, w)!; this.wr(e, w, v); this.cf = cf; }
        else if (op === 0xff && e.reg === 2) { const t = this.rd(e, true); this.push(this.nx()); this.ip = t; return; }
        else if (op === 0xff && e.reg === 4) { this.ip = this.rd(e, true); return; }
        else if (op === 0xff && e.reg === 6) { this.push(this.rd(e, true)); }
        else throw new X86Unsupported('unsupported ff/fe form ' + e.reg);
        break;
      }
      default:
        if (op >= 0xb0 && op <= 0xb7) { this.setR(op & 7, false, this.i8()); break; }
        if (op >= 0xb8 && op <= 0xbf) { this.setR(op & 7, true, this.i16()); break; }
        if (op >= 0x91 && op <= 0x97) { const t = this.ax; this.ax = this.getR(op & 7, true); this.setR(op & 7, true, t); break; }
        throw new X86Unsupported(`unsupported opcode ${op.toString(16)} at CS:${this.ip.toString(16)}`);
    }
    this.ip = this.nx();
  }
}
