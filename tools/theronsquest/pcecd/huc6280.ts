/**
 * HuC6280 (PC Engine CPU) disassembler and a small interpreter for running
 * single routines of the game's own program as a test oracle. Not used by the
 * exporter's output and not for play. Written from the public opcode tables.
 * No video, sound, timer or interrupts; an access outside mapped memory or an
 * unsupported operation throws.
 */

export type Mode =
  | 'imp' | 'acc' | 'imm' | 'zp' | 'zpx' | 'zpy' | 'abs' | 'absx' | 'absy' | 'ind' | 'indx'
  | 'indy' | 'izp' | 'iax' | 'rel' | 'zprel' | 'blk' | 'tzp' | 'tabs' | 'tzpx' | 'tabsx';

export const LENGTH: Record<Mode, number> = {
  imp: 1, acc: 1, imm: 2, zp: 2, zpx: 2, zpy: 2, abs: 3, absx: 3, absy: 3, ind: 3, indx: 2,
  indy: 2, izp: 2, iax: 3, rel: 2, zprel: 3, blk: 7, tzp: 3, tabs: 4, tzpx: 3, tabsx: 4,
};

export interface Op {
  name: string;
  mode: Mode;
}

export const OPCODES: (Op | undefined)[] = [];
const set = (code: number, name: string, mode: Mode) => {
  OPCODES[code] = { name, mode };
};

// The regular block: ORA AND EOR ADC STA LDA CMP SBC.
['ORA', 'AND', 'EOR', 'ADC', 'STA', 'LDA', 'CMP', 'SBC'].forEach((name, i) => {
  const base = i << 5;
  set(base | 0x01, name, 'indx');
  set(base | 0x05, name, 'zp');
  if (name !== 'STA') set(base | 0x09, name, 'imm');
  set(base | 0x0d, name, 'abs');
  set(base | 0x11, name, 'indy');
  set(base | 0x12, name, 'izp');
  set(base | 0x15, name, 'zpx');
  set(base | 0x19, name, 'absy');
  set(base | 0x1d, name, 'absx');
});
['ASL', 'ROL', 'LSR', 'ROR'].forEach((name, i) => {
  const base = i << 5;
  set(base | 0x06, name, 'zp');
  set(base | 0x0a, name, 'acc');
  set(base | 0x0e, name, 'abs');
  set(base | 0x16, name, 'zpx');
  set(base | 0x1e, name, 'absx');
});
const table: [number, string, Mode][] = [
  [0x00, 'BRK', 'imp'], [0x02, 'SXY', 'imp'], [0x03, 'ST0', 'imm'], [0x04, 'TSB', 'zp'], [0x08, 'PHP', 'imp'], [0x0c, 'TSB', 'abs'],
  [0x10, 'BPL', 'rel'], [0x13, 'ST1', 'imm'], [0x14, 'TRB', 'zp'], [0x18, 'CLC', 'imp'], [0x1a, 'INC', 'acc'], [0x1c, 'TRB', 'abs'],
  [0x20, 'JSR', 'abs'], [0x22, 'SAX', 'imp'], [0x23, 'ST2', 'imm'], [0x24, 'BIT', 'zp'], [0x28, 'PLP', 'imp'], [0x2c, 'BIT', 'abs'],
  [0x30, 'BMI', 'rel'], [0x34, 'BIT', 'zpx'], [0x38, 'SEC', 'imp'], [0x3a, 'DEC', 'acc'], [0x3c, 'BIT', 'absx'],
  [0x40, 'RTI', 'imp'], [0x42, 'SAY', 'imp'], [0x43, 'TMA', 'imm'], [0x44, 'BSR', 'rel'], [0x48, 'PHA', 'imp'], [0x4c, 'JMP', 'abs'],
  [0x50, 'BVC', 'rel'], [0x53, 'TAM', 'imm'], [0x54, 'CSL', 'imp'], [0x58, 'CLI', 'imp'], [0x5a, 'PHY', 'imp'],
  [0x60, 'RTS', 'imp'], [0x62, 'CLA', 'imp'], [0x64, 'STZ', 'zp'], [0x68, 'PLA', 'imp'], [0x6c, 'JMP', 'ind'],
  [0x70, 'BVS', 'rel'], [0x73, 'TII', 'blk'], [0x74, 'STZ', 'zpx'], [0x78, 'SEI', 'imp'], [0x7a, 'PLY', 'imp'], [0x7c, 'JMP', 'iax'],
  [0x80, 'BRA', 'rel'], [0x82, 'CLX', 'imp'], [0x83, 'TST', 'tzp'], [0x84, 'STY', 'zp'], [0x86, 'STX', 'zp'], [0x88, 'DEY', 'imp'],
  [0x89, 'BIT', 'imm'], [0x8a, 'TXA', 'imp'], [0x8c, 'STY', 'abs'], [0x8e, 'STX', 'abs'],
  [0x90, 'BCC', 'rel'], [0x93, 'TST', 'tabs'], [0x94, 'STY', 'zpx'], [0x96, 'STX', 'zpy'], [0x98, 'TYA', 'imp'], [0x9a, 'TXS', 'imp'],
  [0x9c, 'STZ', 'abs'], [0x9e, 'STZ', 'absx'],
  [0xa0, 'LDY', 'imm'], [0xa2, 'LDX', 'imm'], [0xa3, 'TST', 'tzpx'], [0xa4, 'LDY', 'zp'], [0xa6, 'LDX', 'zp'], [0xa8, 'TAY', 'imp'],
  [0xaa, 'TAX', 'imp'], [0xac, 'LDY', 'abs'], [0xae, 'LDX', 'abs'],
  [0xb0, 'BCS', 'rel'], [0xb3, 'TST', 'tabsx'], [0xb4, 'LDY', 'zpx'], [0xb6, 'LDX', 'zpy'], [0xb8, 'CLV', 'imp'], [0xba, 'TSX', 'imp'],
  [0xbc, 'LDY', 'absx'], [0xbe, 'LDX', 'absy'],
  [0xc0, 'CPY', 'imm'], [0xc2, 'CLY', 'imp'], [0xc3, 'TDD', 'blk'], [0xc4, 'CPY', 'zp'], [0xc6, 'DEC', 'zp'], [0xc8, 'INY', 'imp'],
  [0xca, 'DEX', 'imp'], [0xcc, 'CPY', 'abs'], [0xce, 'DEC', 'abs'],
  [0xd0, 'BNE', 'rel'], [0xd3, 'TIN', 'blk'], [0xd4, 'CSH', 'imp'], [0xd6, 'DEC', 'zpx'], [0xd8, 'CLD', 'imp'], [0xda, 'PHX', 'imp'],
  [0xde, 'DEC', 'absx'],
  [0xe0, 'CPX', 'imm'], [0xe3, 'TIA', 'blk'], [0xe4, 'CPX', 'zp'], [0xe6, 'INC', 'zp'], [0xe8, 'INX', 'imp'], [0xea, 'NOP', 'imp'],
  [0xec, 'CPX', 'abs'], [0xee, 'INC', 'abs'],
  [0xf0, 'BEQ', 'rel'], [0xf3, 'TAI', 'blk'], [0xf4, 'SET', 'imp'], [0xf6, 'INC', 'zpx'], [0xf8, 'SED', 'imp'], [0xfa, 'PLX', 'imp'],
  [0xfe, 'INC', 'absx'],
];
for (const [code, name, mode] of table) set(code, name, mode);
for (let bit = 0; bit < 8; bit++) {
  set(0x07 + bit * 16, `RMB${bit}`, 'zp');
  set(0x87 + bit * 16, `SMB${bit}`, 'zp');
  set(0x0f + bit * 16, `BBR${bit}`, 'zprel');
  set(0x8f + bit * 16, `BBS${bit}`, 'zprel');
}

const hex = (v: number, w = 2) => '$' + v.toString(16).toUpperCase().padStart(w, '0');

export interface Instruction {
  address: number;
  length: number;
  text: string;
  /** Branch, jump or call destination, if it is fixed. */
  target?: number;
  /** Control does not continue to the next instruction. */
  stops: boolean;
}

export function disassemble(read: (a: number) => number, address: number): Instruction {
  const op = OPCODES[read(address)];
  if (!op) return { address, length: 1, text: `.db ${hex(read(address))}`, stops: true };
  const length = LENGTH[op.mode];
  const b = (i: number) => read(address + i);
  const w = (i: number) => b(i) | (b(i + 1) << 8);
  const rel = (i: number) => (address + length + ((b(i) << 24) >> 24)) & 0xffff;
  let arg = '';
  let target: number | undefined;
  switch (op.mode) {
    case 'acc': arg = 'A'; break;
    case 'imm': arg = '#' + hex(b(1)); break;
    case 'zp': arg = hex(b(1)); break;
    case 'zpx': arg = hex(b(1)) + ',X'; break;
    case 'zpy': arg = hex(b(1)) + ',Y'; break;
    case 'abs': arg = hex(w(1), 4); if (op.name === 'JSR' || op.name === 'JMP') target = w(1); break;
    case 'absx': arg = hex(w(1), 4) + ',X'; break;
    case 'absy': arg = hex(w(1), 4) + ',Y'; break;
    case 'ind': arg = `(${hex(w(1), 4)})`; break;
    case 'iax': arg = `(${hex(w(1), 4)},X)`; break;
    case 'indx': arg = `(${hex(b(1))},X)`; break;
    case 'indy': arg = `(${hex(b(1))}),Y`; break;
    case 'izp': arg = `(${hex(b(1))})`; break;
    case 'rel': target = rel(1); arg = hex(target, 4); break;
    case 'zprel': target = rel(2); arg = `${hex(b(1))},${hex(target, 4)}`; break;
    case 'blk': arg = `${hex(w(1), 4)},${hex(w(3), 4)},${hex(w(5), 4)}`; break;
    case 'tzp': arg = `#${hex(b(1))},${hex(b(2))}`; break;
    case 'tzpx': arg = `#${hex(b(1))},${hex(b(2))},X`; break;
    case 'tabs': arg = `#${hex(b(1))},${hex(w(2), 4)}`; break;
    case 'tabsx': arg = `#${hex(b(1))},${hex(w(2), 4)},X`; break;
  }
  const stops = ['RTS', 'RTI', 'JMP', 'BRA', 'BRK'].includes(op.name);
  return { address, length, text: arg ? `${op.name} ${arg}` : op.name, target, stops };
}

const N = 0x80;
const V = 0x40;
const T = 0x20;
const D = 0x08;
const I = 0x04;
const Z = 0x02;
const C = 0x01;
const STOP = 0xfffe;

/** Memory as the CPU sees it: eight 8 KiB pages chosen by MPR0-7. */
export class Huc6280 {
  a = 0;
  x = 0;
  y = 0;
  sp = 0xff;
  p = I;
  pc = 0;
  readonly mpr = new Uint8Array(8);
  /** Bank number to 8 KiB of memory. Unlisted banks read as open bus and ignore writes. */
  readonly pages: (Uint8Array | undefined)[] = new Array(256).fill(undefined);
  /** Writes to the video chip's three immediate ports and the I/O page, if wanted. */
  onIo?: (port: number, value: number) => void;
  onIoRead?: (port: number) => number;
  /** Routines replaced by the host, by CPU address; they return as by RTS. */
  readonly hooks = new Map<number, (cpu: Huc6280) => void>();
  steps = 0;

  read(address: number): number {
    const a = address & 0xffff;
    const bank = this.mpr[a >> 13]!;
    if (bank === 0xff) return this.onIoRead?.(a & 0x1fff) ?? 0;
    const page = this.pages[bank];
    if (!page) throw new Error(`read of unmapped bank ${bank.toString(16)} at ${a.toString(16)}`);
    return page[a & 0x1fff]!;
  }

  write(address: number, value: number): void {
    const a = address & 0xffff;
    const bank = this.mpr[a >> 13]!;
    if (bank === 0xff) {
      this.onIo?.(a & 0x1fff, value & 0xff);
      return;
    }
    const page = this.pages[bank];
    if (!page) throw new Error(`write to unmapped bank ${bank.toString(16)} at ${a.toString(16)}`);
    page[a & 0x1fff] = value;
  }

  word(address: number): number {
    return this.read(address) | (this.read(address + 1) << 8);
  }

  /** Leave a hooked routine as its RTS would. */
  returnFromHook(): void {
    this.pc = ((this.pull() | (this.pull() << 8)) + 1) & 0xffff;
  }

  /** Run an interrupt handler until its RTI. */
  interrupt(address: number, maxSteps = 2_000_000): void {
    const resume = this.pc;
    const { a, x, y } = this;
    this.push((STOP >> 8) & 0xff);
    this.push(STOP & 0xff);
    this.push(this.p);
    this.pc = address;
    const limit = this.steps + maxSteps;
    while (this.pc !== STOP) {
      if (this.steps >= limit) throw new Error(`no return from interrupt ${address.toString(16)}`);
      this.step();
    }
    [this.a, this.x, this.y] = [a, x, y];
    this.pc = resume;
  }

  /** Run a subroutine until it returns. */
  call(address: number, maxSteps = 2_000_000): void {
    this.push((STOP - 1) >> 8);
    this.push((STOP - 1) & 0xff);
    this.pc = address;
    const limit = this.steps + maxSteps;
    while (this.pc !== STOP) {
      if (this.steps >= limit) throw new Error(`no return from ${address.toString(16)}`);
      const hook = this.hooks.get(this.pc);
      if (hook) {
        hook(this);
        this.returnFromHook();
        continue;
      }
      this.step();
    }
  }

  private push(v: number): void {
    this.write(0x2100 + this.sp, v);
    this.sp = (this.sp - 1) & 0xff;
  }

  private pull(): number {
    this.sp = (this.sp + 1) & 0xff;
    return this.read(0x2100 + this.sp);
  }

  private nz(v: number): number {
    this.p = (this.p & ~(N | Z)) | (v & N) | (v & 0xff ? 0 : Z);
    return v & 0xff;
  }

  private flag(bit: number, on: boolean): void {
    this.p = on ? this.p | bit : this.p & ~bit;
  }

  private adc(acc: number, v: number): number {
    const c = this.p & C;
    if (this.p & D) {
      let lo = (acc & 15) + (v & 15) + c;
      let hi = (acc >> 4) + (v >> 4);
      if (lo > 9) {
        lo -= 10;
        hi++;
      }
      this.flag(C, hi > 9);
      if (hi > 9) hi -= 10;
      return this.nz((hi << 4) | (lo & 15));
    }
    const r = acc + v + c;
    this.flag(C, r > 0xff);
    this.flag(V, ((~(acc ^ v) & (acc ^ r)) & 0x80) !== 0);
    return this.nz(r);
  }

  private sbc(acc: number, v: number): number {
    if (this.p & D) {
      let lo = (acc & 15) - (v & 15) - (this.p & C ? 0 : 1);
      let hi = (acc >> 4) - (v >> 4);
      if (lo < 0) {
        lo += 10;
        hi--;
      }
      this.flag(C, hi >= 0);
      if (hi < 0) hi += 10;
      return this.nz((hi << 4) | lo);
    }
    return this.adc(acc, v ^ 0xff);
  }

  private branch(offset: number): void {
    this.pc = (this.pc + ((offset << 24) >> 24)) & 0xffff;
  }

  private operand(mode: Mode, ea: number): number {
    return mode === 'acc' ? this.a : this.read(ea);
  }

  private result(mode: Mode, ea: number, v: number): void {
    if (mode === 'acc') this.a = this.nz(v);
    else this.write(ea, this.nz(v));
  }

  private compare(reg: number, v: number): void {
    this.flag(C, reg >= v);
    this.nz(reg - v);
  }

  private zpw(z: number): number {
    return this.read(0x2000 + (z & 0xff)) | (this.read(0x2000 + ((z + 1) & 0xff)) << 8);
  }

  step(): void {
    const at = this.pc;
    const opcode = this.read(at);
    const op = OPCODES[opcode];
    if (!op) throw new Error(`unknown opcode ${opcode.toString(16)} at ${at.toString(16)}`);
    this.steps++;
    const length = LENGTH[op.mode];
    const b1 = length > 1 ? this.read(at + 1) : 0;
    const b2 = length > 2 ? this.read(at + 2) : 0;
    const w1 = b1 | (b2 << 8);
    this.pc = (at + length) & 0xffff;
    const tMode = (this.p & T) !== 0;
    this.p &= ~T;

    let ea = -1;
    switch (op.mode) {
      case 'imm': ea = at + 1; break;
      case 'zp': ea = 0x2000 + b1; break;
      case 'zpx': ea = 0x2000 + ((b1 + this.x) & 0xff); break;
      case 'zpy': ea = 0x2000 + ((b1 + this.y) & 0xff); break;
      case 'abs': ea = w1; break;
      case 'absx': ea = (w1 + this.x) & 0xffff; break;
      case 'absy': ea = (w1 + this.y) & 0xffff; break;
      case 'indx': ea = this.zpw(b1 + this.x); break;
      case 'indy': ea = (this.zpw(b1) + this.y) & 0xffff; break;
      case 'izp': ea = this.zpw(b1); break;
    }
    const name = op.name;
    // RMB/SMB and BBR/BBS: the bit number is the opcode's high nibble.
    if ((opcode & 0x0f) === 0x0f) {
      const set = (this.read(0x2000 + b1) & (1 << ((opcode >> 4) & 7))) !== 0;
      if (set === opcode >= 0x80) this.branch(b2);
      return;
    }
    if ((opcode & 0x0f) === 0x07) {
      const mask = 1 << ((opcode >> 4) & 7);
      const v = this.read(ea);
      this.write(ea, opcode >= 0x80 ? v | mask : v & ~mask);
      return;
    }
    switch (name) {
      case 'LDA': this.a = this.nz(this.read(ea)); break;
      case 'LDX': this.x = this.nz(this.read(ea)); break;
      case 'LDY': this.y = this.nz(this.read(ea)); break;
      case 'STA': this.write(ea, this.a); break;
      case 'STX': this.write(ea, this.x); break;
      case 'STY': this.write(ea, this.y); break;
      case 'STZ': this.write(ea, 0); break;
      case 'ORA': if (tMode) this.write(0x2000 + this.x, this.nz(this.read(0x2000 + this.x) | this.read(ea))); else this.a = this.nz(this.a | this.read(ea)); break;
      case 'AND': if (tMode) this.write(0x2000 + this.x, this.nz(this.read(0x2000 + this.x) & this.read(ea))); else this.a = this.nz(this.a & this.read(ea)); break;
      case 'EOR': if (tMode) this.write(0x2000 + this.x, this.nz(this.read(0x2000 + this.x) ^ this.read(ea))); else this.a = this.nz(this.a ^ this.read(ea)); break;
      case 'ADC': if (tMode) this.write(0x2000 + this.x, this.adc(this.read(0x2000 + this.x), this.read(ea))); else this.a = this.adc(this.a, this.read(ea)); break;
      case 'SBC': this.a = this.sbc(this.a, this.read(ea)); break;
      case 'CMP': this.compare(this.a, this.read(ea)); break;
      case 'CPX': this.compare(this.x, this.read(ea)); break;
      case 'CPY': this.compare(this.y, this.read(ea)); break;
      case 'ASL': { const v = this.operand(op.mode, ea); this.flag(C, (v & 0x80) !== 0); this.result(op.mode, ea, v << 1); break; }
      case 'LSR': { const v = this.operand(op.mode, ea); this.flag(C, (v & 1) !== 0); this.result(op.mode, ea, v >> 1); break; }
      case 'ROL': { const v = this.operand(op.mode, ea); const r = (v << 1) | (this.p & C); this.flag(C, (v & 0x80) !== 0); this.result(op.mode, ea, r); break; }
      case 'ROR': { const v = this.operand(op.mode, ea); const r = (v >> 1) | ((this.p & C) << 7); this.flag(C, (v & 1) !== 0); this.result(op.mode, ea, r); break; }
      case 'INC': this.result(op.mode, ea, this.operand(op.mode, ea) + 1); break;
      case 'DEC': this.result(op.mode, ea, this.operand(op.mode, ea) - 1); break;
      case 'INX': this.x = this.nz(this.x + 1); break;
      case 'INY': this.y = this.nz(this.y + 1); break;
      case 'DEX': this.x = this.nz(this.x - 1); break;
      case 'DEY': this.y = this.nz(this.y - 1); break;
      case 'TAX': this.x = this.nz(this.a); break;
      case 'TAY': this.y = this.nz(this.a); break;
      case 'TXA': this.a = this.nz(this.x); break;
      case 'TYA': this.a = this.nz(this.y); break;
      case 'TSX': this.x = this.nz(this.sp); break;
      case 'TXS': this.sp = this.x; break;
      case 'SXY': [this.x, this.y] = [this.y, this.x]; break;
      case 'SAX': [this.a, this.x] = [this.x, this.a]; break;
      case 'SAY': [this.a, this.y] = [this.y, this.a]; break;
      case 'CLA': this.a = 0; break;
      case 'CLX': this.x = 0; break;
      case 'CLY': this.y = 0; break;
      case 'CLC': this.p &= ~C; break;
      case 'SEC': this.p |= C; break;
      case 'CLI': this.p &= ~I; break;
      case 'SEI': this.p |= I; break;
      case 'CLD': this.p &= ~D; break;
      case 'SED': this.p |= D; break;
      case 'CLV': this.p &= ~V; break;
      case 'SET': this.p |= T; break;
      case 'CSH': case 'CSL': case 'NOP': break;
      case 'PHA': this.push(this.a); break;
      case 'PHX': this.push(this.x); break;
      case 'PHY': this.push(this.y); break;
      case 'PHP': this.push(this.p); break;
      case 'PLA': this.a = this.nz(this.pull()); break;
      case 'PLX': this.x = this.nz(this.pull()); break;
      case 'PLY': this.y = this.nz(this.pull()); break;
      case 'PLP': this.p = this.pull(); break;
      case 'BPL': if (!(this.p & N)) this.branch(b1); break;
      case 'BMI': if ((this.p & N) !== 0) this.branch(b1); break;
      case 'BVC': if (!(this.p & V)) this.branch(b1); break;
      case 'BVS': if ((this.p & V) !== 0) this.branch(b1); break;
      case 'BCC': if (!(this.p & C)) this.branch(b1); break;
      case 'BCS': if ((this.p & C) !== 0) this.branch(b1); break;
      case 'BNE': if (!(this.p & Z)) this.branch(b1); break;
      case 'BEQ': if ((this.p & Z) !== 0) this.branch(b1); break;
      case 'BRA': this.branch(b1); break;
      case 'JMP':
        this.pc = op.mode === 'abs' ? w1 : this.word(op.mode === 'iax' ? (w1 + this.x) & 0xffff : w1);
        break;
      case 'JSR': case 'BSR': {
        const ret = this.pc - 1;
        this.push(ret >> 8);
        this.push(ret & 0xff);
        if (name === 'BSR') this.branch(b1);
        else this.pc = w1;
        break;
      }
      case 'RTI': this.p = this.pull(); this.pc = this.pull() | (this.pull() << 8); break;
      case 'RTS': this.pc = ((this.pull() | (this.pull() << 8)) + 1) & 0xffff; break;
      case 'TAM': for (let i = 0; i < 8; i++) if (b1 & (1 << i)) this.mpr[i] = this.a; break;
      case 'TMA': for (let i = 0; i < 8; i++) if (b1 & (1 << i)) this.a = this.mpr[i]!; break;
      case 'ST0': this.onIo?.(0, b1); break;
      case 'ST1': this.onIo?.(2, b1); break;
      case 'ST2': this.onIo?.(3, b1); break;
      case 'BIT': case 'TST': {
        const mask = name === 'TST' ? b1 : this.a;
        const b3 = length > 3 ? this.read(at + 3) : 0;
        let target = ea;
        if (op.mode === 'tzp') target = 0x2000 + b2;
        else if (op.mode === 'tzpx') target = 0x2000 + ((b2 + this.x) & 0xff);
        else if (op.mode === 'tabs') target = b2 | (b3 << 8);
        else if (op.mode === 'tabsx') target = ((b2 | (b3 << 8)) + this.x) & 0xffff;
        const v = this.read(target);
        this.flag(Z, (v & mask) === 0);
        this.flag(N, (v & N) !== 0);
        this.flag(V, (v & V) !== 0);
        break;
      }
      case 'TSB': case 'TRB': {
        const v = this.read(ea);
        this.flag(Z, (v & this.a) === 0);
        this.flag(N, (v & N) !== 0);
        this.flag(V, (v & V) !== 0);
        this.write(ea, name === 'TSB' ? v | this.a : v & ~this.a);
        break;
      }
      case 'TII': case 'TDD': case 'TIN': case 'TIA': case 'TAI': {
        const src = this.word(at + 1);
        const dst = this.word(at + 3);
        const len = this.word(at + 5) || 0x10000;
        for (let i = 0; i < len; i++) {
          const s = name === 'TDD' ? src - i : name === 'TAI' ? src + (i & 1) : src + i;
          const d = name === 'TDD' ? dst - i : name === 'TIN' ? dst : name === 'TIA' ? dst + (i & 1) : dst + i;
          this.write(d & 0xffff, this.read(s & 0xffff));
        }
        break;
      }
      default: throw new Error(`unsupported ${name} at ${at.toString(16)}`);
    }
  }
}
