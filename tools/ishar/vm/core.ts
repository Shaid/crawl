/**
 * ALIS interpreter core: registers, operand readers, store / add targets, control flow and arithmetic.
 * A literal port of the 68000 interpreter in the game's executable; register names follow the CPU registers the
 * original keeps them in (a3 = program counter, a6 = the entity's variable space, a4 = evaluation stack, d4 = the
 * entity's return-stack offset, d5 = current entity, d6/d7 = expression registers).
 */
import { G } from './layout.ts';
import type { Host } from './host.ts';
import { Ram, s16, s8, type ByteStore } from './mem.ts';

export class VmError extends Error {
  readonly code: number;
  constructor(message: string, code = 0) { super(message); this.code = code; }
}
/** control transfers that leave the running activation */
export class VmSignal {
  readonly kind: 'killedSelf' | 'restart' | 'exit';
  readonly prev: number;
  constructor(kind: 'killedSelf' | 'restart' | 'exit', prev = 0) { this.kind = kind; this.prev = prev; }
}

export type OpFn = (vm: Vm) => void;

export class Vm {
  readonly ram: Ram;
  a3 = 0; a4 = G.evalStack as number; a6 = 0;
  d4 = 0; d5 = 0; d6 = 0; d7 = 0;
  /** set by `cstop`: the running activation is over */
  stop = false;
  /** set by the handlers of `ofin` */
  private fin = false;
  /** opcode handlers, filled by the op modules */
  static ops: (OpFn | undefined)[] = [];
  /** instructions executed since the start, for the engine's time model */
  executed = 0;

  readonly host: Host;
  constructor(store: ByteStore, host: Host) { this.ram = new Ram(store); this.host = host; }

  // ---------------------------------------------------------------- fetch
  u8(): number { const v = this.ram.r8(this.a3); this.a3++; return v; }
  i8(): number { return s8(this.u8()); }
  u16(): number { return (this.u8() << 8) | this.u8(); }
  i16(): number { return s16(this.u16()); }
  i24(): number { const hi = s8(this.u8()); return hi * 0x10000 + this.u16(); }

  /** fetch and execute one instruction */
  stepOp(): void {
    const op = this.u8();
    const fn = Vm.ops[op];
    if (!fn) throw new VmError(`opcode ${op.toString(16)} is not implemented (at ${(this.a3 - 1).toString(16)})`);
    this.executed++;
    fn(this);
  }
  /** the original's run loop: execute until an instruction stops the activation */
  run(limit = 2_000_000): void {
    this.stop = false;
    for (let i = 0; i < limit; i++) {
      this.stepOp();
      if (this.stop) return;
    }
    throw new VmError('activation did not stop');
  }

  // ---------------------------------------------------------------- strings and the evaluation stack
  get strA(): number { return this.ram.r32(G.strA); }
  get strB(): number { return this.ram.r32(G.strB); }
  get strC(): number { return this.ram.r32(G.strC); }
  private swapStr(x: number, y: number): void {
    const a = this.ram.r32(x);
    this.ram.w32(x, this.ram.r32(y));
    this.ram.w32(y, a);
  }
  strcpy(src: number, dst: number): void {
    for (let c = 1; c !== 0;) { c = this.ram.r8(src++); this.ram.w8(dst++, c); }
  }
  strend(a: number): number { while (this.ram.r8(a) !== 0) a++; return a; }
  strcat(src: number, dst: number): void { this.strcpy(src, this.strend(dst)); }
  cstring(a: number): string {
    let s = '';
    for (let c = this.ram.r8(a); c !== 0; c = this.ram.r8(++a)) s += String.fromCharCode(c);
    return s;
  }
  push(v: number): void { this.a4 -= 2; this.ram.w16(this.a4, v); }
  pop(): number { const v = this.ram.r16s(this.a4); this.a4 += 2; return v; }
  private pushStr(): void {
    const start = this.strA;
    let end = this.strend(start) + 1;
    if ((end - start) & 1) this.ram.w8(--this.a4, 0);
    while (end !== start) this.ram.w8(--this.a4, this.ram.r8(--end));
  }
  private popStrInto(dst: number, oddStep: number): void {
    for (let c = 1; c !== 0;) { c = this.ram.r8(this.a4++); this.ram.w8(dst++, c); }
    if (this.a4 & 1) this.a4 += oddStep;
  }

  // ---------------------------------------------------------------- variables
  /** address of a variable of the entity whose atent offset is held in the local word at `handleVar` */
  him(handleVar: number): number {
    const h = this.ram.r16s(this.a6 + s16(handleVar));
    return this.ram.r32(this.ram.r32(G.atent) + h);
  }
  get mainVram(): number { return this.ram.r32(G.mainVram); }

  /** array element offset. `scale`: element size (1 or 2); 0 = strings (element length in the array header) */
  index(base: number, vram: number, scale: 0 | 1 | 2): number {
    const r = this.ram;
    let d0 = base & 0xffff;
    const at = (o: number) => vram + s16(o);
    let n = r.r8s(at(d0) - 1);
    let p = at(d0) - 2;
    if (scale === 0) {
      this.d7 = s16((this.d7 & 0xffff) * r.r8(p));
      d0 = (d0 + this.d7) & 0xffff;
    } else {
      if (scale === 2) this.d7 = s16(this.d7 * 2);
      d0 = (d0 + this.d7) & 0xffff;
    }
    for (; n > 0; n--) {
      const d2 = this.pop();
      p -= 2;
      d0 = (d0 + Math.imul(d2, r.r16s(p))) & 0xffff;
    }
    return s16(d0);
  }

  // ---------------------------------------------------------------- operand readers (opername table)
  /** read one operand into d7; true when it was `ofin` */
  operand(): boolean {
    this.fin = false;
    this.readOperand(this.u8());
    const f = this.fin;
    this.fin = false;
    return f;
  }
  /** `d6 = d7; read operand` */
  operandSave(): void { this.d6 = this.d7; this.operand(); }
  /** swap string registers A and B, then read an operand */
  strOperand(): void { this.swapStr(G.strA, G.strB); this.operand(); }
  /** two operands: first in d7, second in d6 */
  pair(): void {
    const first = this.d7;
    this.operandSave();
    this.d6 = this.d7;
    this.d7 = first;
  }
  /** read an operand and return it */
  ev(): number { this.operand(); return this.d7; }
  private evalList(): void { while (!this.operand()) { /* one step per token */ } }

  private compareStrings(): number {
    const r = this.ram;
    let a = this.strA, b = this.strB;
    for (;;) {
      const x = r.r8(a++), y = r.r8(b++);
      if (x !== y) {
        if (y === 0) return 0;
        return s8(y) < s8(x) ? -1 : 1;
      }
      if (y === 0) return 0;
    }
  }
  private stringRelation(test: (c: number) => boolean): void {
    this.strOperand();
    this.d7 = test(this.compareStrings()) ? -1 : 0;
  }

  private rndStep(seed: number): number { return (Math.imul(seed, 0x7ab7) + 0x32a9f881) & 0xffff; }

  private readOperand(code: number): void {
    const r = this.ram, a6 = this.a6;
    const loc = () => a6 + this.i16();
    const dir = () => a6 + this.u8();
    const main = () => this.mainVram + this.i16();
    const byte = (a: number) => { this.d7 = r.r8s(a); };
    const word = (a: number) => { this.d7 = r.r16s(a); };
    const str = (a: number) => this.strcpy(a, this.strA);
    const arr = (vram: number, base: number, scale: 0 | 1 | 2) => vram + this.index(base, vram, scale);
    const himVar = () => { const h = this.u16(); const v = this.him(h); return v + this.i16(); };
    const himArr = (scale: 0 | 1 | 2) => { const base = this.u16(); const v = this.him(this.u16()); return arr(v, base, scale); };
    switch (code) {
      case 0x00: this.d7 = this.i8(); break;
      case 0x02: this.d7 = this.i16(); break;
      case 0x04: { let p = this.strA; for (let c = 1; c !== 0;) { c = this.u8(); r.w8(p++, c); } break; }
      case 0x06: byte(loc()); break;
      case 0x08: word(loc()); break;
      case 0x0a: str(loc()); break;
      case 0x0c: str(arr(a6, this.u16(), 0)); break;
      case 0x0e: byte(arr(a6, this.u16(), 1)); break;
      case 0x10: word(arr(a6, this.u16(), 2)); break;
      case 0x12: byte(dir()); break;
      case 0x14: word(dir()); break;
      case 0x16: str(dir()); break;
      case 0x18: str(arr(a6, this.u8(), 0)); break;
      case 0x1a: byte(arr(a6, this.u8(), 1)); break;
      case 0x1c: word(arr(a6, this.u8(), 2)); break;
      case 0x1e: byte(main()); break;
      case 0x20: word(main()); break;
      case 0x22: str(main()); break;
      case 0x24: str(arr(this.mainVram, this.u16(), 0)); break;
      case 0x26: byte(arr(this.mainVram, this.u16(), 1)); break;
      case 0x28: word(arr(this.mainVram, this.u16(), 2)); break;
      case 0x2a: byte(himVar()); break;
      case 0x2c: word(himVar()); break;
      case 0x2e: str(himVar()); break;
      case 0x30: str(himArr(0)); break;
      case 0x32: byte(himArr(1)); break;
      case 0x34: word(himArr(2)); break;
      case 0x36: this.d7 = this.d6; this.d6 = this.pop(); break;
      case 0x38: this.evalList(); break;
      case 0x3a: this.fin = true; break;
      case 0x40: this.push(this.d7); break;
      case 0x42: this.operandSave(); this.d7 = s16(this.d7 & this.d6); break;
      case 0x44: this.operandSave(); this.d7 = s16(this.d7 | this.d6); break;
      case 0x46: this.operandSave(); this.d7 = s16(this.d7 ^ this.d6); break;
      case 0x48: this.operandSave(); this.d7 = s16(~(this.d7 ^ this.d6)); break;
      case 0x4a: this.operandSave(); this.d7 = this.d7 === this.d6 ? -1 : 0; break;
      case 0x4c: this.operandSave(); this.d7 = this.d7 !== this.d6 ? -1 : 0; break;
      case 0x4e: this.operandSave(); this.d7 = this.d6 <= this.d7 ? -1 : 0; break;
      case 0x50: this.operandSave(); this.d7 = this.d6 >= this.d7 ? -1 : 0; break;
      case 0x52: this.operandSave(); this.d7 = this.d6 < this.d7 ? -1 : 0; break;
      case 0x54: this.operandSave(); this.d7 = this.d6 > this.d7 ? -1 : 0; break;
      case 0x56: this.operandSave(); this.d7 = s16(this.d7 + this.d6); break;
      case 0x58: this.operandSave(); this.d7 = s16(this.d6 - this.d7); this.d6 = this.d7; break;
      case 0x5a: case 0x5c: {
        this.operandSave();
        if (this.d7 === 0) throw new VmError('division by zero', 2);
        const q = Math.trunc(this.d6 / this.d7), rem = this.d6 % this.d7;
        const overflow = q > 0x7fff || q < -0x8000;
        if (code === 0x5a) this.d7 = overflow ? (this.d6 < 0 ? -1 : 0) : s16(rem);
        else this.d7 = overflow ? s16(this.d6) : s16(q);
        if (!overflow) this.d6 = s16(q);
        break;
      }
      case 0x5e: this.operandSave(); this.d7 = s16(Math.imul(this.d7, this.d6)); break;
      case 0x60: this.d7 = s16(-this.d7); break;
      case 0x62: if (this.d7 < 0) this.d7 = s16(-this.d7); break;
      case 0x64: {
        const seed = this.rndStep(r.r16(G.rndSeed));
        r.w16(G.rndSeed, seed);
        this.d7 = s16(Math.floor(((this.d7 & 0xffff) * seed) / 0x10000));
        break;
      }
      case 0x66: this.d7 = Math.sign(this.d7); break;
      case 0x68: this.d7 = s16(~this.d7); break;
      case 0x6a:
        if (r.r8(G.noOsInput)) this.d7 = s16(code);
        else this.d7 = s16(this.host.query('inkey'));
        break;
      case 0x6c: break;
      case 0x6e: this.d7 = r.r8(G.noOsInput) ? 0 : this.host.query('joy', this.d7 & 0xffff) & 0xff; break;
      case 0x70: {
        const v = this.pop() & 0xffff;
        const seed = this.rndStep(((v >>> 6) | (v << 10)) & 0xffff);
        this.d7 = s16(Math.floor(((this.d7 & 0xffff) * seed) / 0x10000));
        break;
      }
      case 0x72: this.readMessage(); break;
      case 0x74: this.d7 = r.r8(G.noOsInput) ? s16(this.d7 & 0) : this.host.query('shiftKey') & 0xff; break;
      case 0x76: this.systemQuery(); break;
      case 0x78: this.d7 = 0x1770; break;
      case 0x7a: this.d7 = s16(this.host.query('getKey')); break;
      case 0x7c: this.popStrInto(this.strA, 1); r.w8(this.strA + (this.d7 & 0xff), 0); break;
      case 0x7e: {
        this.popStrInto(this.strA, 1);
        let p = this.strend(this.strA) - this.d7;
        if (!(p > this.strA)) p = this.strA;
        this.strcpy(p, this.strA);
        break;
      }
      case 0x80: {
        const from = this.strA + this.pop();
        this.popStrInto(this.strA, 1);
        let src = from, dst = this.strA;
        let n = (this.d7 - 1) & 0xffff;
        for (;;) {
          const c = r.r8(src++);
          r.w8(dst++, c);
          if (c === 0) break;
          n = (n - 1) & 0xffff;
          if (n === 0xffff) break;
        }
        this.d7 = s16(n);
        if (this.d7 < 0) r.w8(dst, 0);
        break;
      }
      case 0x82: this.d7 = s16(this.strend(this.strA) - this.strA); break;
      case 0x84: this.d7 = r.r8(this.strA); break;
      case 0x86: this.formatNumber(this.d7); break;
      case 0x88: {
        this.strOperand();
        this.strcat(this.strA, this.strB);
        this.swapStr(G.strA, G.strB);
        break;
      }
      case 0x8a: this.stringRelation(c => c === 0); break;
      case 0x8c: this.stringRelation(c => c !== 0); break;
      case 0x8e: this.stringRelation(c => c <= 0); break;
      case 0x90: this.stringRelation(c => c >= 0); break;
      case 0x92: this.stringRelation(c => c < 0); break;
      case 0x94: this.stringRelation(c => c > 0); break;
      case 0x96: this.pushStr(); break;
      case 0x98: this.swapStr(G.strA, G.strB); this.popStrInto(this.strB, -1); break;
      case 0x9a: this.parseNumber(); break;
      case 0x9c: this.d7 = this.host.query('fileExists', this.strA) === 0 ? -1 : 0; break;
      case 0x9e: r.w8(this.strA, this.d7); r.w8(this.strA + 1, 0); break;
      case 0xa0: this.driveQuery(); break;
      case 0xa2: this.d7 = r.r8(G.b4d1); break;
      case 0xa4: this.d7 = 0x64; break;
      case 0xa6: this.d7 = r.r8(G.noOsInput) ? 0 : this.host.query('joyKey', this.d7 & 0xffff) & 0xff; break;
      case 0xa8: this.d7 = 0; break;
      default: throw new VmError(`operand ${code.toString(16)} does not exist (at ${(this.a3 - 1).toString(16)})`);
    }
  }

  /**
   * The drive question (operand a0, routine 0x9932 over 0x278C): d7 holds a drive letter or `?`. `?` answers the
   * current drive's letter; a letter A to D asks for that drive; anything else, and a refusal, give -1.
   */
  private driveQuery(): void {
    const c = this.d7 & 0xffff;
    if (c === 0x3f) { this.d7 = s16(this.host.query('drive', 0xffff) + 0x41); return; }
    const unit = 'ABCD'.indexOf(String.fromCharCode(c).toUpperCase());
    const r = unit < 0 ? -1 : s16(this.host.query('drive', unit));
    this.d7 = r < 0 ? -1 : r;
  }

  private formatNumber(v: number): void {
    const s = String(v);
    let p = this.strA;
    for (let i = 0; i < s.length; i++) this.ram.w8(p++, s.charCodeAt(i));
    this.ram.w8(p, 0);
  }

  private parseNumber(): void {
    const r = this.ram;
    let p = this.strA, v = 0, neg = false;
    const digit = (c: number) => c >= 0x30 && c <= 0x39;
    if (r.r8(p) !== 0) {
      if (r.r8(p) === 0x2d) { neg = true; p++; }
      if (r.r8(p) === 0x24) {
        p++;
        for (;;) {
          let c = r.r8(p++);
          if (c === 0 || c < 0x30) break;
          if (c <= 0x39) c -= 0x30;
          else { c &= 0xdf; if (c < 0x41 || c > 0x46) break; c -= 0x37; }
          v = ((v << 4) + c) & 0xffff;
        }
      } else {
        for (;;) {
          const c = r.r8(p++);
          if (!digit(c)) break;
          v = (v * 10 + (c - 0x30)) & 0xffff;
        }
      }
    }
    this.d7 = s16(neg ? -v : v);
  }

  /** next message of the entity's queue, -1 when empty */
  private readMessage(): void {
    const r = this.ram, a6 = this.a6;
    let d1 = r.r16s(a6 - 0x1e);
    if (d1 === r.r16s(a6 - 0x1c)) { this.d7 = -1; return; }
    const size = r.r16(r.r32(a6 - 0x14) + 0x16);
    this.d7 = r.r16s(a6 + d1);
    d1 = s16(d1 + 2);
    if (d1 >= -0x34) d1 = s16(d1 - size);
    r.w16(a6 - 0x1e, d1);
    if (d1 === r.r16s(a6 - 0x1c)) r.w8(a6 - 0x24, r.r8(a6 - 0x24) & 0x7f);
  }

  private systemQuery(): void {
    const r = this.ram, q = this.d7;
    const k = (v: number) => s16(Math.floor((v >>> 0) / 1000));
    if (q === 0) this.d7 = k(r.r32(G.memEnd) - r.r32(G.scriptPtr500));
    else if (q === 1) this.d7 = k(r.r32(G.spriteBase) - r.r32(G.vramPtr));
    else if (q === 2) this.d7 = s16(r.r16(G.maxScripts) - r.r16(G.scriptCount));
    else if (q === 3) this.d7 = s16(r.r16(G.maxEnt) - r.r16(G.entCount));
    else if ((q >= 0x41 && q <= 0x48) || (q >= 0x61 && q <= 0x68)) this.d7 = s16(this.host.query('driveFree', (q - (q >= 0x61 ? 0x61 : 0x41)) & 0xffff));
    else this.d7 = -1;
  }

  // ---------------------------------------------------------------- store targets (cstore)
  store(): void {
    this.swapStr(G.strA, G.strC);
    this.storeTo(this.u8());
  }
  /** add to a target; returns the CPU zero flag the original leaves, used by the counting branches */
  add(): boolean {
    this.swapStr(G.strA, G.strC);
    return this.addTo(this.u8());
  }

  /** resolve a target code to its kind and address */
  private target(code: number): { kind: 'b' | 'w' | 's'; a: number } {
    const a6 = this.a6, mv = () => this.mainVram;
    const loc = () => a6 + this.i16();
    const dir = () => a6 + this.u8();
    const main = () => mv() + this.i16();
    const himVar = () => { const h = this.u16(); const v = this.him(h); return v + this.i16(); };
    // arrays: the index is consumed from d7 / the stack, then the value is popped
    const arr = (vram: number, base: number, scale: 0 | 1 | 2) => {
      const a = vram + this.index(base, vram, scale);
      if (scale !== 0) this.d7 = this.pop();
      return a;
    };
    const himArr = (scale: 0 | 1 | 2) => { const base = this.u16(); const v = this.him(this.u16()); return arr(v, base, scale); };
    switch (code) {
      case 0x06: return { kind: 'b', a: loc() };
      case 0x08: return { kind: 'w', a: loc() };
      case 0x0a: return { kind: 's', a: loc() };
      case 0x0c: return { kind: 's', a: arr(a6, this.u16(), 0) };
      case 0x0e: return { kind: 'b', a: arr(a6, this.u16(), 1) };
      case 0x10: return { kind: 'w', a: arr(a6, this.u16(), 2) };
      case 0x12: return { kind: 'b', a: dir() };
      case 0x14: return { kind: 'w', a: dir() };
      case 0x16: return { kind: 's', a: dir() };
      case 0x18: return { kind: 's', a: arr(a6, this.u8(), 0) };
      case 0x1a: return { kind: 'b', a: arr(a6, this.u8(), 1) };
      case 0x1c: return { kind: 'w', a: arr(a6, this.u8(), 2) };
      case 0x1e: return { kind: 'b', a: main() };
      case 0x20: return { kind: 'w', a: main() };
      case 0x22: return { kind: 's', a: main() };
      case 0x24: return { kind: 's', a: arr(mv(), this.u16(), 0) };
      case 0x26: return { kind: 'b', a: arr(mv(), this.u16(), 1) };
      case 0x28: return { kind: 'w', a: arr(mv(), this.u16(), 2) };
      case 0x2a: return { kind: 'b', a: himVar() };
      case 0x2c: return { kind: 'w', a: himVar() };
      case 0x2e: return { kind: 's', a: himVar() };
      case 0x30: return { kind: 's', a: himArr(0) };
      case 0x32: return { kind: 'b', a: himArr(1) };
      case 0x34: return { kind: 'w', a: himArr(2) };
      default: throw new VmError(`target ${code.toString(16)} does not exist (at ${(this.a3 - 1).toString(16)})`);
    }
  }
  private storeTo(code: number): void {
    if (code === 0x36) { this.push(this.d7); return; }
    if (code === 0x38) { this.push(this.d7); this.evalList(); this.storeTo(this.u8()); return; }
    if (code === 0x3a) { this.fin = true; return; }
    const t = this.target(code);
    if (t.kind === 'b') this.ram.w8(t.a, this.d7);
    else if (t.kind === 'w') this.ram.w16(t.a, this.d7);
    else this.strcpy(this.strC, t.a);
  }
  private addTo(code: number): boolean {
    if (code === 0x36) { this.push(this.d7); return this.d7 === 0; }
    if (code === 0x38) { this.push(this.d7); this.evalList(); return this.addTo(this.u8()); }
    if (code === 0x3a) { this.fin = true; return true; }
    const t = this.target(code);
    if (t.kind === 'b') { const v = (this.ram.r8(t.a) + this.d7) & 0xff; this.ram.w8(t.a, v); return v === 0; }
    if (t.kind === 'w') { const v = (this.ram.r16(t.a) + this.d7) & 0xffff; this.ram.w16(t.a, v); return v === 0; }
    this.strcat(this.strC, t.a);
    return true;
  }
}
