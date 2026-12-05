/**
 * A 68000 interpreter (user mode, integer instructions) written for the MM2 remake: it runs routines of the user's own `mm2` executable at run time (the services'
 * screens, the explore commands, the main loop's messages; game-rules 24), the way the Unicorn oracle ran them. Original code, written from the Motorola
 * programmer's reference; memory semantics follow the oracle's core where they differ from the hardware (no read cycle on CLR / Scc / MOVE destinations, no
 * address errors), so a recorded read / write footprint replays byte for byte.
 *
 * The bus is the caller's: data reads and writes go through `Bus`, instruction fetches through `fetch16` (code, and the DATA hunk's jump table, are not data reads in
 * the oracle). `stubs` replaces the routine at an address by a host function (a C call: arguments on the stack above the return address, the result in D0).
 */
export interface Bus {
  r8(a: number): number; r16(a: number): number; r32(a: number): number;
  w8(a: number, v: number): void; w16(a: number, v: number): void; w32(a: number, v: number): void;
  /** an instruction word (not a data read) */
  fetch16(a: number): number;
}
/** a host routine standing in for the game's: `sp` points at the first argument; a returned number goes to D0 */
export type Stub = (cpu: M68k, sp: number) => number | void;

export class CpuError extends Error {}

const MASK = [0, 0xff, 0xffff, 0, 0xffffffff];
const MSB = [0, 0x80, 0x8000, 0, 0x80000000];
const sx8 = (v: number) => (v << 24) >> 24;
const sx16 = (v: number) => (v << 16) >> 16;
const IMM = -17;
/** a value cut to the operand size, unsigned */
const u = (v: number, sz: number) => (sz === 4 ? v >>> 0 : v & MASK[sz]);

export class M68k {
  d = [0, 0, 0, 0, 0, 0, 0, 0];
  a = [0, 0, 0, 0, 0, 0, 0, 0];
  pc = 0;
  x = 0; n = 0; z = 0; v = 0; c = 0;
  /** the supervisor / interrupt half of SR (kept, never used) */
  srHi = 0;
  stubs = new Map<number, Stub>();
  /** debugging: called before every instruction and stub */
  trace: ((cpu: M68k) => void) | null = null;
  /** remake-only patches: called before the instruction at an address, which then runs as usual (null = none; the MM1-on-MM2 item page, cpu.ts `ITEM_SITES`) */
  hooks: Map<number, (cpu: M68k) => void> | null = null;
  /** instructions executed */
  count = 0;
  /** the address of the instruction being executed (for errors) */
  at = 0;
  private imm = 0;
  bus: Bus;
  constructor(bus: Bus) { this.bus = bus; }

  // ---- fetch ----------------------------------------------------------------------------------------------------------------------------------------------------------------------
  private iw(): number { const w = this.bus.fetch16(this.pc); this.pc = (this.pc + 2) >>> 0; return w; }
  private il(): number { const h = this.iw(); return ((h << 16) | this.iw()) >>> 0; }

  // ---- effective addresses: a location is a memory address (>= 0), -1-n for Dn, -9-n for An, IMM for an immediate -----------------------------------------------------------
  private index(base: number): number {
    const ext = this.iw();
    const r = (ext >> 12) & 7;
    let xi = ext & 0x8000 ? this.a[r] : this.d[r];
    if (!(ext & 0x800)) xi = sx16(xi & 0xffff);
    return (base + sx8(ext & 0xff) + xi) >>> 0;
  }
  ea(mode: number, reg: number, sz: number): number {
    switch (mode) {
      case 0: return -1 - reg;
      case 1: return -9 - reg;
      case 2: return this.a[reg];
      case 3: { const p = this.a[reg]; this.a[reg] = (p + (sz === 1 && reg === 7 ? 2 : sz)) >>> 0; return p; }
      case 4: { this.a[reg] = (this.a[reg] - (sz === 1 && reg === 7 ? 2 : sz)) >>> 0; return this.a[reg]; }
      case 5: { const dd = sx16(this.iw()); return (this.a[reg] + dd) >>> 0; }
      case 6: return this.index(this.a[reg]);
      case 7:
        switch (reg) {
          case 0: return sx16(this.iw()) >>> 0;
          case 1: return this.il();
          case 2: { const b = this.pc; return (b + sx16(this.iw())) >>> 0; }
          case 3: { const b = this.pc; return this.index(b); }
          case 4:
            if (sz === 4) this.imm = this.il(); else if (sz === 2) this.imm = this.iw(); else this.imm = this.iw() & 0xff;
            return IMM;
        }
    }
    throw new CpuError(`bad effective address mode ${mode}/${reg} at ${this.at.toString(16)}`);
  }
  read(loc: number, sz: number): number {
    if (loc >= 0) return sz === 1 ? this.bus.r8(loc) : sz === 2 ? this.bus.r16(loc) : this.bus.r32(loc);
    if (loc === IMM) return u(this.imm, sz);
    if (loc >= -8) return u(this.d[-1 - loc], sz);
    return u(this.a[-9 - loc], sz);
  }
  write(loc: number, sz: number, v: number) {
    v = (v & MASK[sz]) >>> 0;
    if (loc >= 0) { if (sz === 1) this.bus.w8(loc, v); else if (sz === 2) this.bus.w16(loc, v); else this.bus.w32(loc, v); return; }
    if (loc >= -8) {
      const r = -1 - loc;
      this.d[r] = sz === 4 ? v : ((this.d[r] & ~MASK[sz]) | v) >>> 0;
      return;
    }
    if (loc === IMM) throw new CpuError(`write to an immediate at ${this.at.toString(16)}`);
    this.a[-9 - loc] = sz === 2 ? sx16(v) >>> 0 : v;
  }

  // ---- stack and calls ------------------------------------------------------------------------------------------------------------------------------------------------------------
  push32(v: number) { this.a[7] = (this.a[7] - 4) >>> 0; this.bus.w32(this.a[7], v >>> 0); }
  pop32(): number { const v = this.bus.r32(this.a[7]); this.a[7] = (this.a[7] + 4) >>> 0; return v; }
  get ccr(): number { return (this.x << 4) | (this.n << 3) | (this.z << 2) | (this.v << 1) | this.c; }
  set ccr(v: number) { this.x = (v >> 4) & 1; this.n = (v >> 3) & 1; this.z = (v >> 2) & 1; this.v = (v >> 1) & 1; this.c = v & 1; }

  // ---- flags ----------------------------------------------------------------------------------------------------------------------------------------------------------------------
  private nz(v: number, sz: number) { this.n = v & MSB[sz] ? 1 : 0; this.z = (v & MASK[sz]) === 0 ? 1 : 0; }
  private logic(v: number, sz: number) { this.nz(v, sz); this.v = 0; this.c = 0; }
  private add(sz: number, s: number, d: number, x = 0, keepZ = false): number {
    const m = MASK[sz], r = (d + s + x);
    const res = (r & m) >>> 0;
    const sm = (s & MSB[sz]) !== 0, dm = (d & MSB[sz]) !== 0, rm = (res & MSB[sz]) !== 0;
    this.c = this.x = r > m ? 1 : 0;
    this.v = sm === dm && rm !== dm ? 1 : 0;
    this.n = rm ? 1 : 0;
    if (keepZ) { if (res !== 0) this.z = 0; } else this.z = res === 0 ? 1 : 0;
    return res;
  }
  private sub(sz: number, s: number, d: number, x = 0, keepZ = false, setX = true): number {
    const m = MASK[sz], r = d - s - x;
    const res = (r & m) >>> 0;
    const sm = (s & MSB[sz]) !== 0, dm = (d & MSB[sz]) !== 0, rm = (res & MSB[sz]) !== 0;
    this.c = r < 0 ? 1 : 0;
    if (setX) this.x = this.c;
    this.v = sm !== dm && rm !== dm ? 1 : 0;
    this.n = rm ? 1 : 0;
    if (keepZ) { if (res !== 0) this.z = 0; } else this.z = res === 0 ? 1 : 0;
    return res;
  }
  cond(cc: number): boolean {
    switch (cc) {
      case 0: return true; case 1: return false;
      case 2: return !this.c && !this.z; case 3: return !!(this.c || this.z);
      case 4: return !this.c; case 5: return !!this.c;
      case 6: return !this.z; case 7: return !!this.z;
      case 8: return !this.v; case 9: return !!this.v;
      case 10: return !this.n; case 11: return !!this.n;
      case 12: return this.n === this.v; case 13: return this.n !== this.v;
      case 14: return !this.z && this.n === this.v; default: return !!this.z || this.n !== this.v;
    }
  }

  // ---- running --------------------------------------------------------------------------------------------------------------------------------------------------------------------
  /** run until the PC reaches `stop` (a return address) or `max` instructions were executed */
  run(stop: number, max = 50_000_000) {
    const lim = this.count + max;
    while (this.pc !== stop) {
      if (this.count++ >= lim) throw new CpuError(`instruction limit at ${this.pc.toString(16)}`);
      if (this.trace) this.trace(this);
      if (this.hooks) { const h = this.hooks.get(this.pc); if (h) h(this); }
      const s = this.stubs.get(this.pc);
      if (s) {
        const sp = this.a[7];
        const ret = this.bus.r32(sp);
        const r = s(this, (sp + 4) >>> 0);
        this.d[0] = (typeof r === 'number' ? r : 0) >>> 0;
        this.pc = ret; this.a[7] = (sp + 4) >>> 0;
        continue;
      }
      this.step();
    }
  }

  step() {
    this.at = this.pc;
    const op = this.iw();
    switch (op >>> 12) {
      case 0x0: return this.op0(op);
      case 0x1: return this.move(op, 1);
      case 0x2: return this.move(op, 4);
      case 0x3: return this.move(op, 2);
      case 0x4: return this.op4(op);
      case 0x5: return this.op5(op);
      case 0x6: return this.op6(op);
      case 0x7: {
        if (op & 0x100) break;
        const v = sx8(op & 0xff) >>> 0; this.d[(op >> 9) & 7] = v; this.logic(v, 4); return;
      }
      case 0x8: return this.op8(op);
      case 0x9: return this.addsub(op, false);
      case 0xb: return this.opB(op);
      case 0xc: return this.opC(op);
      case 0xd: return this.addsub(op, true);
      case 0xe: return this.opE(op);
    }
    throw new CpuError(`unimplemented opcode ${op.toString(16)} at ${this.at.toString(16)}`);
  }

  private move(op: number, sz: number) {
    const src = this.read(this.ea((op >> 3) & 7, op & 7, sz), sz);
    const dm = (op >> 6) & 7, dr = (op >> 9) & 7;
    if (dm === 1) { this.a[dr] = sz === 2 ? sx16(src) >>> 0 : src >>> 0; return; }
    this.write(this.ea(dm, dr, sz), sz, src);
    this.logic(src, sz);
  }

  private bitop(kind: number, bit: number, loc: number) {
    const sz = loc >= -8 && loc < 0 ? 4 : 1;
    bit &= sz === 4 ? 31 : 7;
    const v = this.read(loc, sz), m = (1 << bit) >>> 0;
    this.z = v & m ? 0 : 1;
    if (kind === 0) return;
    const r = kind === 1 ? v ^ m : kind === 2 ? v & ~m : v | m;
    this.write(loc, sz, r >>> 0);
  }

  private op0(op: number) {
    const mode = (op >> 3) & 7, reg = op & 7;
    if (op & 0x100) {
      if (mode === 1) throw new CpuError(`MOVEP at ${this.at.toString(16)}`);
      const bit = this.d[(op >> 9) & 7];
      return this.bitop((op >> 6) & 3, bit, this.ea(mode, reg, 1));
    }
    const kind = (op >> 9) & 7;
    if (kind === 4) { const bit = this.iw() & 0xff; return this.bitop((op >> 6) & 3, bit, this.ea(mode, reg, 1)); }
    const sz = [1, 2, 4, 0][(op >> 6) & 3];
    if (!sz) throw new CpuError(`bad size ${op.toString(16)} at ${this.at.toString(16)}`);
    if ((op & 0x3f) === 0x3c && (kind === 0 || kind === 1 || kind === 5)) {
      const i = this.iw();
      if (sz === 1) { const c = this.ccr; this.ccr = kind === 0 ? c | i : kind === 1 ? c & i : c ^ i; return; }
      const s = (this.srHi << 8) | this.ccr, r = kind === 0 ? s | i : kind === 1 ? s & i : s ^ i;
      this.srHi = (r >> 8) & 0xff; this.ccr = r & 0x1f; return;
    }
    const iv = sz === 4 ? this.il() : sz === 2 ? this.iw() : this.iw() & 0xff;
    const loc = this.ea(mode, reg, sz);
    const d = this.read(loc, sz);
    switch (kind) {
      case 0: { const r = (d | iv) >>> 0; this.write(loc, sz, r); this.logic(r, sz); return; }
      case 1: { const r = (d & iv) >>> 0; this.write(loc, sz, r); this.logic(r, sz); return; }
      case 2: this.write(loc, sz, this.sub(sz, iv, d)); return;
      case 3: this.write(loc, sz, this.add(sz, iv, d)); return;
      case 5: { const r = (d ^ iv) >>> 0; this.write(loc, sz, r); this.logic(r, sz); return; }
      case 6: this.sub(sz, iv, d, 0, false, false); return;
    }
    throw new CpuError(`unimplemented opcode ${op.toString(16)} at ${this.at.toString(16)}`);
  }

  private op4(op: number) {
    const mode = (op >> 3) & 7, reg = op & 7;
    switch (op) {
      case 0x4e75: this.pc = this.pop32(); return;
      case 0x4e71: return;
      case 0x4e77: { this.ccr = this.bus.r16(this.a[7]) & 0x1f; this.a[7] = (this.a[7] + 2) >>> 0; this.pc = this.pop32(); return; }
      case 0x4e76: if (this.v) throw new CpuError(`TRAPV at ${this.at.toString(16)}`); return;
    }
    if ((op & 0xfff8) === 0x4e50) { const dd = sx16(this.iw()); this.push32(this.a[reg]); this.a[reg] = this.a[7]; this.a[7] = (this.a[7] + dd) >>> 0; return; }
    if ((op & 0xfff8) === 0x4e58) { this.a[7] = this.a[reg]; this.a[reg] = this.pop32(); return; }
    if ((op & 0xffc0) === 0x4e80) { const t = this.ea(mode, reg, 4); this.push32(this.pc); this.pc = t; return; }
    if ((op & 0xffc0) === 0x4ec0) { this.pc = this.ea(mode, reg, 4); return; }
    if ((op & 0xf1c0) === 0x41c0) { this.a[(op >> 9) & 7] = this.ea(mode, reg, 4) >>> 0; return; }
    if ((op & 0xfff8) === 0x4840) { const v = this.d[reg]; const r = ((v >>> 16) | (v << 16)) >>> 0; this.d[reg] = r; this.logic(r, 4); return; }
    if ((op & 0xffc0) === 0x4840) { const t = this.ea(mode, reg, 4); this.push32(t); return; }
    if ((op & 0xfff8) === 0x4880) { const v = sx8(this.d[reg] & 0xff) & 0xffff; this.write(-1 - reg, 2, v); this.logic(v, 2); return; }
    if ((op & 0xfff8) === 0x48c0) { const v = sx16(this.d[reg] & 0xffff) >>> 0; this.d[reg] = v; this.logic(v, 4); return; }
    if ((op & 0xfb80) === 0x4880) return this.movem(op);
    if ((op & 0xf1c0) === 0x4180) {
      const bound = sx16(this.read(this.ea(mode, reg, 2), 2)), v = sx16(this.d[(op >> 9) & 7] & 0xffff);
      if (v < 0 || v > bound) throw new CpuError(`CHK trap at ${this.at.toString(16)}`);
      return;
    }
    const sz = [1, 2, 4, 0][(op >> 6) & 3];
    switch (op & 0xff00) {
      case 0x4000: {
        if (!sz) { this.write(this.ea(mode, reg, 2), 2, (this.srHi << 8) | this.ccr); return; }
        const loc = this.ea(mode, reg, sz); this.write(loc, sz, this.sub(sz, this.read(loc, sz), 0, this.x, true)); return;
      }
      case 0x4200: {
        if (!sz) break;
        this.write(this.ea(mode, reg, sz), sz, 0); this.n = 0; this.z = 1; this.v = 0; this.c = 0; return;
      }
      case 0x4400: {
        if (!sz) { this.ccr = this.read(this.ea(mode, reg, 2), 2) & 0x1f; return; }
        const loc = this.ea(mode, reg, sz); this.write(loc, sz, this.sub(sz, this.read(loc, sz), 0)); return;
      }
      case 0x4600: {
        if (!sz) { const v = this.read(this.ea(mode, reg, 2), 2); this.srHi = (v >> 8) & 0xff; this.ccr = v & 0x1f; return; }
        const loc = this.ea(mode, reg, sz); const r = (~this.read(loc, sz) & MASK[sz]) >>> 0; this.write(loc, sz, r); this.logic(r, sz); return;
      }
      case 0x4800: {
        if ((op & 0xffc0) === 0x4800) { const loc = this.ea(mode, reg, 1); this.write(loc, 1, this.bcdSub(this.read(loc, 1), 0)); return; }
        break;
      }
      case 0x4a00: {
        if (op === 0x4afc) break;
        if (!sz) { const loc = this.ea(mode, reg, 1); const v = this.read(loc, 1); this.logic(v, 1); this.write(loc, 1, v | 0x80); return; }
        this.logic(this.read(this.ea(mode, reg, sz), sz), sz); return;
      }
    }
    throw new CpuError(`unimplemented opcode ${op.toString(16)} at ${this.at.toString(16)}`);
  }

  private movem(op: number) {
    const sz = op & 0x40 ? 4 : 2, toReg = (op & 0x400) !== 0, mode = (op >> 3) & 7, reg = op & 7;
    const mask = this.iw();
    if (!toReg && mode === 4) {
      let p = this.a[reg];
      for (let i = 0; i < 16; i++) {
        if (!(mask & (1 << i))) continue;
        const r = 15 - i;   // bit 0 = A7 ... bit 15 = D0
        const v = r < 8 ? this.d[r] : this.a[r - 8];
        p = (p - sz) >>> 0;
        if (sz === 4) this.bus.w32(p, v); else this.bus.w16(p, v & 0xffff);
      }
      this.a[reg] = p; return;
    }
    let p = mode === 3 ? this.a[reg] : this.ea(mode, reg, sz);
    if (p < 0) throw new CpuError(`MOVEM to a register at ${this.at.toString(16)}`);
    for (let i = 0; i < 16; i++) {
      if (!(mask & (1 << i))) continue;
      if (toReg) {
        const v = sz === 4 ? this.bus.r32(p) : sx16(this.bus.r16(p)) >>> 0;
        if (i < 8) this.d[i] = v; else this.a[i - 8] = v;
      } else {
        const v = i < 8 ? this.d[i] : this.a[i - 8];
        if (sz === 4) this.bus.w32(p, v); else this.bus.w16(p, v & 0xffff);
      }
      p = (p + sz) >>> 0;
    }
    if (mode === 3) this.a[reg] = p;
  }

  private op5(op: number) {
    const mode = (op >> 3) & 7, reg = op & 7, cc = (op >> 8) & 15;
    if (((op >> 6) & 3) === 3) {
      if (mode === 1) {
        const disp = sx16(this.iw()), base = (this.pc - 2) >>> 0;
        if (this.cond(cc)) return;
        const w = (this.d[reg] - 1) & 0xffff;
        this.d[reg] = ((this.d[reg] & 0xffff0000) | w) >>> 0;
        if (w !== 0xffff) this.pc = (base + disp) >>> 0;
        return;
      }
      this.write(this.ea(mode, reg, 1), 1, this.cond(cc) ? 0xff : 0); return;
    }
    const sz = [1, 2, 4][(op >> 6) & 3];
    let q = (op >> 9) & 7; if (!q) q = 8;
    if (mode === 1) { this.a[reg] = (op & 0x100 ? this.a[reg] - q : this.a[reg] + q) >>> 0; return; }
    const loc = this.ea(mode, reg, sz), d = this.read(loc, sz);
    this.write(loc, sz, op & 0x100 ? this.sub(sz, q, d) : this.add(sz, q, d));
  }

  private op6(op: number) {
    const cc = (op >> 8) & 15, base = this.pc;
    let disp = sx8(op & 0xff);
    if (disp === 0) disp = sx16(this.iw());
    if (cc === 1) { this.push32(this.pc); this.pc = (base + disp) >>> 0; return; }
    if (this.cond(cc)) this.pc = (base + disp) >>> 0;
  }

  private op8(op: number) {
    const mode = (op >> 3) & 7, reg = op & 7, dn = (op >> 9) & 7, om = (op >> 6) & 7;
    if (om === 3 || om === 7) {
      const s = this.read(this.ea(mode, reg, 2), 2);
      if (s === 0) throw new CpuError(`division by zero at ${this.at.toString(16)}`);
      const dv = this.d[dn];
      if (om === 3) {
        const q = Math.floor(dv / s), r = dv % s;
        if (q > 0xffff) { this.v = 1; this.c = 0; return; }
        this.d[dn] = (((r & 0xffff) << 16) | q) >>> 0; this.nz(q, 2); this.v = 0; this.c = 0; return;
      }
      const sd = dv | 0, ss = sx16(s), q = Math.trunc(sd / ss), r = sd - q * ss;
      if (q > 32767 || q < -32768) { this.v = 1; this.c = 0; return; }
      this.d[dn] = (((r & 0xffff) << 16) | (q & 0xffff)) >>> 0; this.nz(q & 0xffff, 2); this.v = 0; this.c = 0; return;
    }
    if ((op & 0x1f0) === 0x100) return this.bcd(op, false);
    return this.logicOp(op, (a, b) => a | b);
  }
  private logicOp(op: number, f: (a: number, b: number) => number) {
    const mode = (op >> 3) & 7, reg = op & 7, dn = (op >> 9) & 7;
    const sz = [1, 2, 4][(op >> 6) & 3];
    if (op & 0x100) { const loc = this.ea(mode, reg, sz); const r = f(this.read(loc, sz), this.d[dn]) >>> 0; this.write(loc, sz, r); this.logic(r & MASK[sz], sz); }
    else { const r = f(this.read(this.ea(mode, reg, sz), sz), this.d[dn]) >>> 0; this.write(-1 - dn, sz, r); this.logic(r & MASK[sz], sz); }
  }
  private bcdAdd(s: number, d: number): number {
    let lo = (s & 15) + (d & 15) + this.x, hi = (s >> 4) + (d >> 4);
    if (lo > 9) { lo -= 10; hi++; }
    let c = 0; if (hi > 9) { hi -= 10; c = 1; }
    const r = ((hi << 4) | lo) & 0xff;
    this.c = this.x = c; if (r) this.z = 0;
    return r;
  }
  private bcdSub(s: number, d: number): number {
    let lo = (d & 15) - (s & 15) - this.x, hi = (d >> 4) - (s >> 4);
    if (lo < 0) { lo += 10; hi--; }
    let c = 0; if (hi < 0) { hi += 10; c = 1; }
    const r = ((hi << 4) | lo) & 0xff;
    this.c = this.x = c; if (r) this.z = 0;
    return r;
  }
  private bcd(op: number, add: boolean) {
    const rx = (op >> 9) & 7, ry = op & 7;
    if (op & 8) {
      const s = this.read(this.ea(4, ry, 1), 1), loc = this.ea(4, rx, 1), d = this.read(loc, 1);
      this.write(loc, 1, add ? this.bcdAdd(s, d) : this.bcdSub(s, d));
    } else {
      const s = this.d[ry] & 0xff, d = this.d[rx] & 0xff;
      this.write(-1 - rx, 1, add ? this.bcdAdd(s, d) : this.bcdSub(s, d));
    }
  }

  private addsub(op: number, isAdd: boolean) {
    const mode = (op >> 3) & 7, reg = op & 7, dn = (op >> 9) & 7, om = (op >> 6) & 7;
    if (om === 3 || om === 7) {
      const sz = om === 3 ? 2 : 4;
      let s = this.read(this.ea(mode, reg, sz), sz); if (sz === 2) s = sx16(s);
      this.a[dn] = (isAdd ? this.a[dn] + s : this.a[dn] - s) >>> 0; return;
    }
    const sz = [1, 2, 4][om & 3];
    if (om >= 4 && (mode === 0 || mode === 1)) {   // ADDX / SUBX
      if (mode === 0) { const r = isAdd ? this.add(sz, u(this.d[reg], sz), u(this.d[dn], sz), this.x, true) : this.sub(sz, u(this.d[reg], sz), u(this.d[dn], sz), this.x, true); this.write(-1 - dn, sz, r); return; }
      const s = this.read(this.ea(4, reg, sz), sz), loc = this.ea(4, dn, sz), d = this.read(loc, sz);
      this.write(loc, sz, isAdd ? this.add(sz, s, d, this.x, true) : this.sub(sz, s, d, this.x, true)); return;
    }
    if (om >= 4) { const loc = this.ea(mode, reg, sz), d = this.read(loc, sz), s = u(this.d[dn], sz); this.write(loc, sz, isAdd ? this.add(sz, s, d) : this.sub(sz, s, d)); return; }
    const s = this.read(this.ea(mode, reg, sz), sz), d = u(this.d[dn], sz);
    this.write(-1 - dn, sz, isAdd ? this.add(sz, s, d) : this.sub(sz, s, d));
  }

  private opB(op: number) {
    const mode = (op >> 3) & 7, reg = op & 7, dn = (op >> 9) & 7, om = (op >> 6) & 7;
    if (om === 3 || om === 7) {
      const sz = om === 3 ? 2 : 4;
      let s = this.read(this.ea(mode, reg, sz), sz); if (sz === 2) s = sx16(s) >>> 0;
      this.sub(4, s >>> 0, this.a[dn], 0, false, false); return;
    }
    const sz = [1, 2, 4][om & 3];
    if (om < 4) { const s = this.read(this.ea(mode, reg, sz), sz); this.sub(sz, s, u(this.d[dn], sz), 0, false, false); return; }
    if (mode === 1) {   // CMPM (Ay)+,(Ax)+
      const s = this.read(this.ea(3, reg, sz), sz), d = this.read(this.ea(3, dn, sz), sz);
      this.sub(sz, s, d, 0, false, false); return;
    }
    const loc = this.ea(mode, reg, sz); const r = (this.read(loc, sz) ^ this.d[dn]) & MASK[sz];
    this.write(loc, sz, r >>> 0); this.logic(r >>> 0, sz);
  }

  private opC(op: number) {
    const mode = (op >> 3) & 7, reg = op & 7, dn = (op >> 9) & 7, om = (op >> 6) & 7;
    if (om === 3) { const s = this.read(this.ea(mode, reg, 2), 2); const r = (s * (this.d[dn] & 0xffff)) >>> 0; this.d[dn] = r; this.logic(r, 4); return; }
    if (om === 7) { const s = sx16(this.read(this.ea(mode, reg, 2), 2)); const r = Math.imul(s, sx16(this.d[dn] & 0xffff)) >>> 0; this.d[dn] = r; this.logic(r, 4); return; }
    if ((op & 0x1f0) === 0x100) return this.bcd(op, true);
    if ((op & 0x1f8) === 0x140) { const t = this.d[dn]; this.d[dn] = this.d[reg]; this.d[reg] = t; return; }
    if ((op & 0x1f8) === 0x148) { const t = this.a[dn]; this.a[dn] = this.a[reg]; this.a[reg] = t; return; }
    if ((op & 0x1f8) === 0x188) { const t = this.d[dn]; this.d[dn] = this.a[reg]; this.a[reg] = t; return; }
    return this.logicOp(op, (a, b) => a & b);
  }

  private shift(type: number, left: boolean, sz: number, v: number, cnt: number): number {
    const m = MASK[sz], top = MSB[sz];
    v = (v & m) >>> 0;
    this.v = 0;
    if (cnt === 0) {
      this.c = type === 2 ? this.x : 0;
      this.nz(v, sz); return v;
    }
    for (let i = 0; i < cnt; i++) {
      if (left) {
        const out = (v & top) ? 1 : 0;
        let nv = ((v * 2) & m) >>> 0;
        if (type === 3) nv = (nv | out) >>> 0;
        else if (type === 2) nv = (nv | this.x) >>> 0;
        if (type === 0 && ((nv & top) !== 0) !== (out === 1)) this.v = 1;
        v = nv; this.c = out;
        if (type !== 3) this.x = out;
      } else {
        const out = v & 1;
        let nv = Math.floor(v / 2) >>> 0;
        if (type === 0 && (v & top)) nv = (nv | top) >>> 0;
        else if (type === 3 && out) nv = (nv | top) >>> 0;
        else if (type === 2 && this.x) nv = (nv | top) >>> 0;
        v = nv; this.c = out;
        if (type !== 3) this.x = out;
      }
    }
    this.nz(v, sz);
    return v;
  }
  private opE(op: number) {
    const left = (op & 0x100) !== 0;
    if (((op >> 6) & 3) === 3) {
      const loc = this.ea((op >> 3) & 7, op & 7, 2);
      this.write(loc, 2, this.shift((op >> 9) & 3, left, 2, this.read(loc, 2), 1)); return;
    }
    const sz = [1, 2, 4][(op >> 6) & 3], reg = op & 7, type = (op >> 3) & 3, cr = (op >> 9) & 7;
    const cnt = op & 0x20 ? this.d[cr] & 63 : cr === 0 ? 8 : cr;
    this.write(-1 - reg, sz, this.shift(type, left, sz, this.d[reg], cnt));
  }
}
