/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.1): a static length / operand decoder for the 8086 subset the MM1 interpreter
 * `tools/mm1/x86.ts` executes. `x86.ts` decodes inside its `step()`; the translator needs the same decoding without executing, so this file decodes the
 * same opcode forms (and throws on any other, as the interpreter does). `__tests__/translate.test.ts` checks it against `x86.ts` on every instruction
 * start the translator reaches in the user's overlays: the same length (the interpreter's `ibytes`) and, for direct transfers, the same target.
 * Original code (no third-party decoder).
 */

export type Reg16 = 'ax' | 'cx' | 'dx' | 'bx' | 'sp' | 'bp' | 'si' | 'di';
export const R16: readonly Reg16[] = ['ax', 'cx', 'dx', 'bx', 'sp', 'bp', 'si', 'di'];
/** 8-bit register r (0..7 = al cl dl bl ah ch dh bh) as [16-bit register index, high byte] */
export const r8of = (r: number): [number, boolean] => [r & 3, r >= 4];
export type Seg = 'd' | 'c' | 'e' | 's';

export type Opnd =
  | { k: 'r'; r: number; w: boolean }                               // register (w: 16-bit index into R16; else 8-bit index 0..7)
  | { k: 'm'; base: number | null; disp: number; seg: Seg; w: boolean } // memory: base = ModRM rm 0..7 (bx+si .. bx) or null (direct)
  | { k: 'i'; v: number; w: boolean }                               // immediate
  | { k: 's'; s: number };                                          // segment register (0 es, 1 cs, 2 ss, 3 ds)

export interface Insn {
  addr: number;
  len: number;
  /** mnemonic (lower case; alu ops by name; 'jcc' with `cc`) */
  op: string;
  w: boolean;
  dst?: Opnd;
  src?: Opnd;
  /** jcc condition nibble (0..15, as the opcode's low nibble) */
  cc?: number;
  /** direct transfer target (call / jmp / jcc / loop) */
  target?: number;
  /** rep prefix */
  rep?: 0xf2 | 0xf3;
}

export class DecodeError extends Error {}

const ALU = ['add', 'or', 'adc', 'sbb', 'and', 'sub', 'xor', 'cmp'];
const SHIFT = ['rol', 'ror', 'rcl', 'rcr', 'shl', 'shr', 'sal', 'sar'];

/** decode the instruction at `addr`; `fetch(a)` = the code byte at CS:a */
export function decode(fetch: (a: number) => number, addr: number): Insn {
  let p = 0;
  const b = () => fetch((addr + p++) & 0xffff);
  const i8 = () => b();
  const i16 = () => { const lo = b(); return lo | (b() << 8); };
  const s8 = () => { const v = b(); return v > 127 ? v - 256 : v; };
  const s16 = () => { const v = i16(); return v > 32767 ? v - 65536 : v; };
  let seg: Seg | null = null;
  let rep: 0 | 0xf2 | 0xf3 = 0;
  let op = b();
  for (;;) {
    if (op === 0x2e) seg = 'c'; else if (op === 0x26) seg = 'e'; else if (op === 0x3e) seg = 'd'; else if (op === 0x36) seg = 's';
    else if (op === 0xf3 || op === 0xf2) rep = op; else break;
    op = b();
  }
  const modrm = (w: boolean): { reg: number; rm: Opnd } => {
    const m = b(), mod = m >> 6, reg = (m >> 3) & 7, rm = m & 7;
    if (mod === 3) return { reg, rm: { k: 'r', r: rm, w } };
    const dseg: Seg = seg ?? ((rm === 2 || rm === 3 || (rm === 6 && mod !== 0)) ? 's' : 'd');
    if (mod === 0 && rm === 6) return { reg, rm: { k: 'm', base: null, disp: i16(), seg: dseg, w } };
    const disp = mod === 1 ? s8() : mod === 2 ? i16() : 0;
    return { reg, rm: { k: 'm', base: rm, disp: disp & 0xffff, seg: dseg, w } };
  };
  const reg = (r: number, w: boolean): Opnd => ({ k: 'r', r, w });
  const imm = (v: number, w: boolean): Opnd => ({ k: 'i', v, w });
  const done = (o: Omit<Insn, 'addr' | 'len'>): Insn => ({ addr, len: p, ...o, ...(rep ? { rep } : {}) });
  const next = () => (addr + p) & 0xffff;

  if (op < 0x40 && (op & 7) < 6) {
    const name = ALU[op >> 3], form = op & 7, w = (form & 1) === 1;
    if (form < 2) { const e = modrm(w); return done({ op: name, w, dst: e.rm, src: reg(e.reg, w) }); }
    if (form < 4) { const e = modrm(w); return done({ op: name, w, dst: reg(e.reg, w), src: e.rm }); }
    if (form === 4) return done({ op: name, w: false, dst: reg(0, false), src: imm(i8(), false) });
    return done({ op: name, w: true, dst: reg(0, true), src: imm(i16(), true) });
  }
  if (op >= 0x40 && op <= 0x4f) return done({ op: op < 0x48 ? 'inc' : 'dec', w: true, dst: reg(op & 7, true) });
  if (op >= 0x50 && op <= 0x57) return done({ op: 'push', w: true, src: reg(op & 7, true) });
  if (op >= 0x58 && op <= 0x5f) return done({ op: 'pop', w: true, dst: reg(op & 7, true) });
  if (op >= 0x70 && op <= 0x7f) { const d = s8(); return done({ op: 'jcc', w: false, cc: op & 15, target: (next() + d) & 0xffff }); }
  if (op >= 0xb0 && op <= 0xb7) return done({ op: 'mov', w: false, dst: reg(op & 7, false), src: imm(i8(), false) });
  if (op >= 0xb8 && op <= 0xbf) return done({ op: 'mov', w: true, dst: reg(op & 7, true), src: imm(i16(), true) });
  if (op >= 0x91 && op <= 0x97) return done({ op: 'xchg', w: true, dst: reg(0, true), src: reg(op & 7, true) });
  switch (op) {
    case 0x80: case 0x81: case 0x83: {
      const w = op !== 0x80, e = modrm(w);
      const v = op === 0x81 ? i16() : op === 0x83 ? ((d: number) => (d > 127 ? (d - 256) & 0xffff : d))(i8()) : i8();
      return done({ op: ALU[e.reg], w, dst: e.rm, src: imm(v, w) });
    }
    case 0x84: case 0x85: { const w = op === 0x85, e = modrm(w); return done({ op: 'test', w, dst: e.rm, src: reg(e.reg, w) }); }
    case 0x86: case 0x87: { const w = op === 0x87, e = modrm(w); return done({ op: 'xchg', w, dst: e.rm, src: reg(e.reg, w) }); }
    case 0x88: case 0x89: { const w = op === 0x89, e = modrm(w); return done({ op: 'mov', w, dst: e.rm, src: reg(e.reg, w) }); }
    case 0x8a: case 0x8b: { const w = op === 0x8b, e = modrm(w); return done({ op: 'mov', w, dst: reg(e.reg, w), src: e.rm }); }
    case 0x8c: { const e = modrm(true); return done({ op: 'mov', w: true, dst: e.rm, src: { k: 's', s: e.reg & 3 } }); }
    case 0x8d: { const e = modrm(true); return done({ op: 'lea', w: true, dst: reg(e.reg, true), src: e.rm }); }
    case 0x8e: { const e = modrm(true); if (e.reg !== 0 && e.reg !== 3) throw new DecodeError('mov ss/cs'); return done({ op: 'mov', w: true, dst: { k: 's', s: e.reg }, src: e.rm }); }
    case 0x8f: { const e = modrm(true); return done({ op: 'pop', w: true, dst: e.rm }); }
    case 0x06: case 0x0e: case 0x16: case 0x1e: return done({ op: 'push', w: true, src: { k: 's', s: op >> 3 } });
    case 0x07: case 0x1f: return done({ op: 'pop', w: true, dst: { k: 's', s: op >> 3 } });
    case 0xc4: case 0xc5: { const e = modrm(true); return done({ op: op === 0xc4 ? 'les' : 'lds', w: true, dst: reg(e.reg, true), src: e.rm }); }
    case 0x90: return done({ op: 'nop', w: false });
    case 0x98: return done({ op: 'cbw', w: false });
    case 0x99: return done({ op: 'cwd', w: true });
    case 0x9c: return done({ op: 'pushf', w: true });
    case 0x9d: return done({ op: 'popf', w: true });
    case 0xfa: return done({ op: 'cli', w: false });
    case 0xfb: return done({ op: 'sti', w: false });
    case 0xe4: return done({ op: 'in', w: false, src: imm(i8(), false) });
    case 0xec: return done({ op: 'in', w: false });
    case 0xcb: return done({ op: 'retf', w: true });
    case 0xcf: return done({ op: 'iret', w: true });
    case 0xa0: case 0xa1: { const w = op === 0xa1; return done({ op: 'mov', w, dst: reg(0, w), src: { k: 'm', base: null, disp: i16(), seg: seg ?? 'd', w } }); }
    case 0xa2: case 0xa3: { const w = op === 0xa3; return done({ op: 'mov', w, dst: { k: 'm', base: null, disp: i16(), seg: seg ?? 'd', w }, src: reg(0, w) }); }
    case 0xa4: case 0xa5: return done({ op: 'movs', w: op === 0xa5 });
    case 0xaa: case 0xab: return done({ op: 'stos', w: op === 0xab });
    case 0xac: case 0xad: return done({ op: 'lods', w: op === 0xad });
    case 0xe6: case 0xe7: return done({ op: 'out', w: op === 0xe7, src: imm(i8(), false) });
    case 0xee: case 0xef: return done({ op: 'out', w: op === 0xef });
    case 0xcd: return done({ op: 'int', w: false, src: imm(i8(), false) });
    case 0xc2: return done({ op: 'ret', w: true, src: imm(i16(), true) });
    case 0xc3: return done({ op: 'ret', w: true });
    case 0xfd: return done({ op: 'std', w: false });
    case 0xfc: return done({ op: 'cld', w: false });
    case 0xf5: return done({ op: 'cmc', w: false });
    case 0xf8: return done({ op: 'clc', w: false });
    case 0xf9: return done({ op: 'stc', w: false });
    case 0xa8: return done({ op: 'test', w: false, dst: reg(0, false), src: imm(i8(), false) });
    case 0xa9: return done({ op: 'test', w: true, dst: reg(0, true), src: imm(i16(), true) });
    case 0xc6: case 0xc7: { const w = op === 0xc7, e = modrm(w); return done({ op: 'mov', w, dst: e.rm, src: imm(w ? i16() : i8(), w) }); }
    case 0xd0: case 0xd1: case 0xd2: case 0xd3: {
      const w = (op & 1) === 1, e = modrm(w);
      return done({ op: SHIFT[e.reg], w, dst: e.rm, src: op < 0xd2 ? imm(1, false) : reg(1, false) });
    }
    case 0xe0: case 0xe1: case 0xe2: { const d = s8(); return done({ op: op === 0xe2 ? 'loop' : op === 0xe1 ? 'loope' : 'loopne', w: true, target: (next() + d) & 0xffff }); }
    case 0xe8: { const d = s16(); return done({ op: 'call', w: true, target: (next() + d) & 0xffff }); }
    case 0xe9: { const d = s16(); return done({ op: 'jmp', w: true, target: (next() + d) & 0xffff }); }
    case 0xeb: { const d = s8(); return done({ op: 'jmp', w: true, target: (next() + d) & 0xffff }); }
    case 0xf6: case 0xf7: {
      const w = op === 0xf7, e = modrm(w);
      switch (e.reg) {
        case 0: case 1: return done({ op: 'test', w, dst: e.rm, src: imm(w ? i16() : i8(), w) });
        case 2: return done({ op: 'not', w, dst: e.rm });
        case 3: return done({ op: 'neg', w, dst: e.rm });
        case 4: return done({ op: 'mul', w, src: e.rm });
        case 6: return done({ op: 'div', w, src: e.rm });
        default: throw new DecodeError('f6/f7 form ' + e.reg);
      }
    }
    case 0xfe: case 0xff: {
      const w = op === 0xff, e = modrm(w);
      if (e.reg === 0 || e.reg === 1) return done({ op: e.reg === 0 ? 'inc' : 'dec', w, dst: e.rm });
      if (w && e.reg === 2) return done({ op: 'calli', w, src: e.rm });
      if (w && e.reg === 4) return done({ op: 'jmpi', w, src: e.rm });
      if (w && e.reg === 6) return done({ op: 'push', w, src: e.rm });
      throw new DecodeError('fe/ff form ' + e.reg);
    }
    default: throw new DecodeError(`opcode ${op.toString(16)} at CS:${addr.toString(16)}`);
  }
}

/** instructions that end a straight run (no fall-through) */
export const isEnd = (i: Insn) => i.op === 'jmp' || i.op === 'ret' || i.op === 'retf' || i.op === 'iret' || i.op === 'jmpi';
