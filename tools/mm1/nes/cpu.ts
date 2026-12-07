/**
 * Minimal NMOS 6502 interpreter plus the MMC3 PRG banking of the NES Might & Magic I cartridge.
 *
 * Purpose: run single routines of the game's own code (the name / stat loaders, text printers) as an
 * oracle for the table decoders in `tables.ts`. It is NOT an emulator: no PPU, no APU, no timing, no
 * illegal opcodes (an unknown opcode throws). Original code; written from the public 6502 opcode tables.
 *
 * Memory: $0000-$07FF RAM (mirrored), $6000-$7FFF WRAM, $8000-$9FFF bank R6, $A000-$BFFF bank R7,
 * $C000-$FFFF the last two 8 KiB banks (30, 31). Reads of PPU/APU registers return 0; PPU register
 * writes are collected in `ppuWrites` (address / value pairs for $2007 with the $2006 latch).
 */
import type { NesRom } from './rom.ts';

export class Cpu6502 {
  readonly ram = new Uint8Array(0x800);
  readonly wram = new Uint8Array(0x2000);
  /** MMC3 bank registers R0..R7 (only R6 / R7 select PRG here). */
  readonly reg = new Uint8Array(8);
  a = 0;
  x = 0;
  y = 0;
  sp = 0xfd;
  pc = 0;
  p = 0x24;
  steps = 0;
  readonly ppuWrites: Array<[number, number]> = [];
  private bankSel = 0;
  private ppuAddr = 0;
  private ppuLatch = false;
  private ppuInc32 = false;

  private readonly rom: NesRom;

  constructor(rom: NesRom) {
    this.rom = rom;
  }

  private prgByte(bank: number, off: number): number {
    return this.rom.prg[(bank & 31) * 0x2000 + off];
  }

  read(addr: number): number {
    addr &= 0xffff;
    if (addr < 0x2000) return this.ram[addr & 0x7ff];
    if (addr < 0x6000) return 0;
    if (addr < 0x8000) return this.wram[addr - 0x6000];
    if (addr < 0xa000) return this.prgByte(this.reg[6], addr & 0x1fff);
    if (addr < 0xc000) return this.prgByte(this.reg[7], addr & 0x1fff);
    if (addr < 0xe000) return this.prgByte(30, addr & 0x1fff);
    return this.prgByte(31, addr & 0x1fff);
  }

  write(addr: number, v: number): void {
    addr &= 0xffff;
    v &= 0xff;
    if (addr < 0x2000) {
      this.ram[addr & 0x7ff] = v;
    } else if (addr < 0x4000) {
      const r = addr & 7;
      if (r === 0) this.ppuInc32 = (v & 4) !== 0;
      else if (r === 6) {
        this.ppuAddr = this.ppuLatch ? (this.ppuAddr & 0xff00) | v : (v << 8) | (this.ppuAddr & 0xff);
        this.ppuLatch = !this.ppuLatch;
      } else if (r === 7) {
        this.ppuWrites.push([this.ppuAddr & 0x3fff, v]);
        this.ppuAddr += this.ppuInc32 ? 32 : 1;
      }
    } else if (addr >= 0x6000 && addr < 0x8000) {
      this.wram[addr - 0x6000] = v;
    } else if (addr >= 0x8000 && addr < 0xa000) {
      if (addr & 1) this.reg[this.bankSel & 7] = v;
      else this.bankSel = v;
    }
  }

  private read16(a: number): number {
    return this.read(a) | (this.read(a + 1) << 8);
  }
  private push(v: number): void {
    this.write(0x100 + this.sp, v);
    this.sp = (this.sp - 1) & 255;
  }
  private pull(): number {
    this.sp = (this.sp + 1) & 255;
    return this.read(0x100 + this.sp);
  }
  private nz(v: number): number {
    v &= 255;
    this.p = (this.p & 0x7d) | (v & 0x80) | (v === 0 ? 2 : 0);
    return v;
  }
  private adc(m: number): void {
    const r = this.a + m + (this.p & 1);
    const ov = ~(this.a ^ m) & (this.a ^ r) & 0x80 ? 0x40 : 0;
    this.p = (this.p & 0xbe) | (r > 255 ? 1 : 0) | ov;
    this.a = this.nz(r);
  }
  private cmp(r: number, m: number): void {
    const t = r - m;
    this.p = (this.p & 0xfe) | (t >= 0 ? 1 : 0);
    this.nz(t);
  }
  private shift(kind: number, v: number): number {
    const c = this.p & 1;
    let r: number;
    if (kind === 0) {
      this.p = (this.p & 0xfe) | (v >> 7);
      r = (v << 1) & 255;
    } else if (kind === 1) {
      this.p = (this.p & 0xfe) | (v >> 7);
      r = ((v << 1) | c) & 255;
    } else if (kind === 2) {
      this.p = (this.p & 0xfe) | (v & 1);
      r = v >> 1;
    } else {
      this.p = (this.p & 0xfe) | (v & 1);
      r = (v >> 1) | (c << 7);
    }
    return this.nz(r);
  }

  /** Execute one instruction. */
  step(): void {
    const pc0 = this.pc;
    const op = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    this.steps++;
    const imm = (): number => {
      const v = this.read(this.pc);
      this.pc = (this.pc + 1) & 0xffff;
      return v;
    };
    const abs = (): number => {
      const v = this.read16(this.pc);
      this.pc = (this.pc + 2) & 0xffff;
      return v;
    };
    const zpx = (): number => (imm() + this.x) & 255;
    const zpy = (): number => (imm() + this.y) & 255;
    const abx = (): number => (abs() + this.x) & 0xffff;
    const aby = (): number => (abs() + this.y) & 0xffff;
    const inx = (): number => {
      const z = (imm() + this.x) & 255;
      return this.read(z) | (this.read((z + 1) & 255) << 8);
    };
    const iny = (): number => {
      const z = imm();
      return ((this.read(z) | (this.read((z + 1) & 255) << 8)) + this.y) & 0xffff;
    };
    const branch = (c: boolean): void => {
      const o = imm();
      if (c) this.pc = (this.pc + ((o << 24) >> 24)) & 0xffff;
    };
    const bad = (): never => {
      throw new Error(`unsupported opcode ${op.toString(16)} at ${pc0.toString(16)}`);
    };
    const cc = op & 3;
    const aaa = op >> 5;
    const bbb = (op >> 2) & 7;

    if (cc === 1) {
      if (op === 0x89) bad();
      let m = -1;
      let addr = -1;
      if (bbb === 2) m = imm();
      else addr = [inx, imm, bad, abs, iny, zpx, aby, abx][bbb]();
      if (aaa === 4) {
        this.write(addr, this.a);
        return;
      }
      if (m < 0) m = this.read(addr);
      switch (aaa) {
        case 0: this.a = this.nz(this.a | m); break;
        case 1: this.a = this.nz(this.a & m); break;
        case 2: this.a = this.nz(this.a ^ m); break;
        case 3: this.adc(m); break;
        case 5: this.a = this.nz(m); break;
        case 6: this.cmp(this.a, m); break;
        default: this.adc(m ^ 255);
      }
      return;
    }
    if (cc === 2) {
      switch (op) {
        case 0xca: this.x = this.nz(this.x - 1); return;
        case 0xea: return;
        case 0x8a: this.a = this.nz(this.x); return;
        case 0xaa: this.x = this.nz(this.a); return;
        case 0x9a: this.sp = this.x; return;
        case 0xba: this.x = this.nz(this.sp); return;
        default:
      }
      if (bbb === 2 && aaa < 4) {
        this.a = this.shift(aaa, this.a);
        return;
      }
      if (aaa === 4) {
        const ad = [bad, imm, bad, abs, bad, zpy, bad, bad][bbb]();
        this.write(ad, this.x);
        return;
      }
      if (aaa === 5) {
        const m = bbb === 0 ? imm() : this.read([bad, imm, bad, abs, bad, zpy, bad, aby][bbb]());
        this.x = this.nz(m);
        return;
      }
      const ad = [bad, imm, bad, abs, bad, zpx, bad, abx][bbb]();
      let m = this.read(ad);
      if (aaa < 4) m = this.shift(aaa, m);
      else if (aaa === 6) m = this.nz(m - 1);
      else m = this.nz(m + 1);
      this.write(ad, m);
      return;
    }
    if (cc === 0) {
      switch (op) {
        case 0x10: branch(!(this.p & 0x80)); return;
        case 0x30: branch((this.p & 0x80) !== 0); return;
        case 0x50: branch(!(this.p & 0x40)); return;
        case 0x70: branch((this.p & 0x40) !== 0); return;
        case 0x90: branch(!(this.p & 1)); return;
        case 0xb0: branch((this.p & 1) !== 0); return;
        case 0xd0: branch(!(this.p & 2)); return;
        case 0xf0: branch((this.p & 2) !== 0); return;
        case 0x00:
          this.pc++;
          this.push(this.pc >> 8);
          this.push(this.pc & 255);
          this.push(this.p | 0x30);
          this.p |= 4;
          this.pc = this.read16(0xfffe);
          return;
        case 0x20: {
          const t = abs();
          const r = (this.pc - 1) & 0xffff;
          this.push(r >> 8);
          this.push(r & 255);
          this.pc = t;
          return;
        }
        case 0x40: {
          this.p = (this.pull() & 0xcf) | 0x20;
          const l = this.pull();
          this.pc = l | (this.pull() << 8);
          return;
        }
        case 0x60: {
          const l = this.pull();
          this.pc = ((l | (this.pull() << 8)) + 1) & 0xffff;
          return;
        }
        case 0x08: this.push(this.p | 0x30); return;
        case 0x28: this.p = (this.pull() & 0xcf) | 0x20; return;
        case 0x48: this.push(this.a); return;
        case 0x68: this.a = this.nz(this.pull()); return;
        case 0x18: this.p &= ~1; return;
        case 0x38: this.p |= 1; return;
        case 0x58: this.p &= ~4; return;
        case 0x78: this.p |= 4; return;
        case 0xb8: this.p &= ~0x40; return;
        case 0xd8: this.p &= ~8; return;
        case 0xf8: this.p |= 8; return;
        case 0x88: this.y = this.nz(this.y - 1); return;
        case 0xc8: this.y = this.nz(this.y + 1); return;
        case 0xe8: this.x = this.nz(this.x + 1); return;
        case 0x98: this.a = this.nz(this.y); return;
        case 0xa8: this.y = this.nz(this.a); return;
        case 0x4c: this.pc = abs(); return;
        case 0x6c: {
          const t = abs();
          this.pc = this.read(t) | (this.read((t & 0xff00) | ((t + 1) & 0xff)) << 8);
          return;
        }
        default:
      }
      if (bbb === 2 || bbb === 6) bad();
      if (aaa === 4) {
        const ad = [bad, imm, bad, abs, bad, zpx, bad, bad][bbb]();
        this.write(ad, this.y);
        return;
      }
      if (aaa >= 5) {
        const m = bbb === 0 ? imm() : this.read([bad, imm, bad, abs, bad, zpx, bad, abx][bbb]());
        if (aaa === 5) this.y = this.nz(m);
        else if (aaa === 6) this.cmp(this.y, m);
        else this.cmp(this.x, m);
        return;
      }
      if (aaa === 1 && bbb <= 3 && bbb !== 2) {
        const m = this.read([bad, imm, bad, abs][bbb]());
        this.p = (this.p & 0x3d) | (m & 0xc0) | ((m & this.a) === 0 ? 2 : 0);
        return;
      }
    }
    bad();
  }

  /** JSR-style call: runs `addr` until it returns. Banks must be set through `reg[6]` / `reg[7]` first. */
  call(addr: number, regs: { a?: number; x?: number; y?: number } = {}, maxSteps = 5_000_000): void {
    const sentinel = 0x0ffe; // RAM address that is never executed as code by the routines under test
    this.a = regs.a ?? 0;
    this.x = regs.x ?? 0;
    this.y = regs.y ?? 0;
    this.push(((sentinel - 1) >> 8) & 255);
    this.push((sentinel - 1) & 255);
    this.pc = addr;
    let n = 0;
    while (this.pc !== sentinel) {
      this.step();
      if (++n > maxSteps) throw new Error(`routine at ${addr.toString(16)} did not return`);
    }
  }
}
