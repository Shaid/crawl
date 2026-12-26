/**
 * The interpreter of Lands of Lore's script files (`FORM EMC2`), ported from the user's own `MAIN.EXE`: the loader
 * (0f28:0114), the reset (032c), the function start (035f) and the step (04a0). It works on the program's own state
 * record, byte for byte (so that a stack index out of range reaches the same neighbouring fields), and is checked
 * against the program's routine on made-up scripts (`rules_oracle/oracle.py`, group `emc`;
 * `__tests__/emc.test.ts`). The instruction split is the one of `decode-emc.ts`.
 *
 * The record: instruction pointer (4 bytes, kept here as `ip`, a word index into the code), data pointer (4), result
 * (+8), frame (+0xa), stack index (+0xc), 15 variables (+0xe), a stack growing down from index 100 (+0x2c), a
 * "busy" word (+0xf4).
 */

export interface EmcScript {
  /** the code words, big-endian as stored */
  code: Uint8Array;
  /** one start per function, in words; 0xFFFF: none */
  order: number[];
  /** the text chunk as stored */
  text: Uint8Array;
}

export function loadEmc(file: Uint8Array): EmcScript {
  const id = (at: number) => String.fromCharCode(...file.subarray(at, at + 4));
  const be32 = (at: number) => ((file[at]! << 24) | (file[at + 1]! << 16) | (file[at + 2]! << 8) | file[at + 3]!) >>> 0;
  const out: EmcScript = { code: new Uint8Array(0), order: [], text: new Uint8Array(0) };
  if (file.length < 12 || id(0) !== 'FORM') throw new Error('loadEmc: not a FORM file');
  for (let at = 12; at + 8 <= file.length;) {
    const size = be32(at + 4), body = file.subarray(at + 8, at + 8 + size);
    if (id(at) === 'DATA') out.code = body;
    else if (id(at) === 'TEXT') out.text = body;
    else if (id(at) === 'ORDR') for (let i = 0; i + 1 < body.length; i += 2) out.order.push((body[i]! << 8) | body[i + 1]!);
    at += 8 + size + (size & 1);
  }
  return out;
}

/** a native function of the game: it reads its arguments from the script's stack and returns a word */
export type Native = (fn: number, s: EmcState) => number;

export const EMC = { result: 8, frame: 0xa, sp: 0xc, vars: 0xe, stack: 0x2c, busy: 0xf4, size: 0xf6 } as const;

export class EmcState {
  /** word index into the code; -1: stopped */
  ip = -1;
  /** the record from +0 on, as words; a whole segment so that any index stays inside */
  readonly w = new Uint16Array(0x8000);
  readonly script: EmcScript;
  constructor(script: EmcScript) { this.script = script; }

  get(off: number) { return this.w[(off & 0xffff) >> 1]!; }
  set(off: number, v: number) { this.w[(off & 0xffff) >> 1] = v; }
  get result() { return this.get(EMC.result); }
  variable(i: number) { return this.get(EMC.vars + 2 * i); }
  setVariable(i: number, v: number) { this.set(EMC.vars + 2 * i, v); }
  /** argument `n` of a native call (0 = the first), as the game's natives read it */
  arg(n: number) { return this.get(EMC.stack + 2 * ((this.get(EMC.sp) + n) & 0xffff)); }
  /** the same, signed */
  sarg(n: number) { return (this.arg(n) << 16) >> 16; }
  push(v: number) {
    const sp = (this.get(EMC.sp) - 1) & 0xffff;
    this.set(EMC.sp, sp);
    this.set(EMC.stack + 2 * sp, v);
  }
  pop(): number {
    const sp = this.get(EMC.sp);
    this.set(EMC.sp, (sp + 1) & 0xffff);
    return this.get(EMC.stack + 2 * sp);
  }

  /** 0f28:032c */
  reset(): void {
    this.ip = -1;
    this.set(EMC.busy, 0);
    this.set(EMC.frame, 102);
    this.set(EMC.sp, 100);
  }
  /** 0f28:035f: the first word at a function's start is skipped (the level scripts keep an event mask there) */
  start(fn: number): boolean {
    const at = this.script.order[fn] ?? 0xffff;
    this.ip = at === 0xffff ? -1 : at + 1;
    return this.ip >= 0;
  }
  /** the word before the current position (0845:1343 reads a level function's event mask there) */
  mask(): number { return this.word(this.ip - 1); }
  word(i: number): number {
    const c = this.script.code;
    return ((c[2 * i] ?? 0) << 8) | (c[2 * i + 1] ?? 0);
  }

  private stop(): false { this.ip = -1; return false; }

  /** 0f28:04a0: one instruction; false when the script has stopped */
  step(native: Native): boolean {
    if (this.ip < 0) return false;
    const w = this.word(this.ip++);
    let op = (w >> 8) & 0x1f, p = 0;
    if (w & 0x8000) { op = 0; p = w & 0x7fff; }
    else if (w & 0x4000) p = ((w << 24) >> 24) & 0xffff;
    else if (w & 0x2000) p = this.word(this.ip++);
    const signed = (v: number) => (v << 16) >> 16;
    const frame = this.get(EMC.frame);
    switch (op) {
      case 0: this.ip = p; break;
      case 1: this.set(EMC.result, p); break;
      case 2:
        if (p === 0) this.push(this.result);
        else if (p === 1) {
          this.push(this.ip + 1);              // past the jump that follows
          this.push(this.get(EMC.frame));
          this.set(EMC.frame, this.get(EMC.sp) + 2);
        } else return this.stop();
        break;
      case 3: case 4: this.push(p); break;
      case 5: this.push(this.variable(p)); break;
      case 6: this.push(this.get(EMC.stack + 2 * ((frame - (p + 2)) & 0xffff))); break;
      case 7: this.push(this.get(EMC.stack + 2 * ((frame + p - 1) & 0xffff))); break;
      case 8:
        if (p === 0) this.set(EMC.result, this.pop());
        else if (p === 1) {
          if (this.get(EMC.sp) === 100) return this.stop();
          this.set(EMC.frame, this.pop());
          this.ip = this.pop() & 0x7fff;
        } else return this.stop();
        break;
      case 9: { const v = this.pop(); this.setVariable(p, v); break; }
      case 10: { const v = this.pop(); this.set(EMC.stack + 2 * ((frame - (p + 2)) & 0xffff), v); break; }
      case 11: { const v = this.pop(); this.set(EMC.stack + 2 * ((frame + p - 1) & 0xffff), v); break; }
      case 12: this.set(EMC.sp, this.get(EMC.sp) + p); break;
      case 13: this.set(EMC.sp, this.get(EMC.sp) - p); break;
      case 14: this.set(EMC.result, native(p & 0xff, this)); break;
      case 15: if (this.pop() === 0) this.ip = p & 0x7fff; break;
      case 16: {
        const v = this.pop();
        if (p === 0) this.push(v ? 0 : 1);
        else if (p === 1) this.push(-v);
        else if (p === 2) this.push(~v);
        else return this.stop();
        break;
      }
      case 17: {
        const b = signed(this.pop()), a = signed(this.pop());
        if (p > 17) return this.stop();
        if ((p === 11 || p === 16) && (b === 0 || (a === -32768 && b === -1))) throw new Error('emc: division fault');
        const n = b & 31;
        const r = [
          () => +(a !== 0 && b !== 0), () => +(a !== 0 || b !== 0), () => +(a === b), () => +(a !== b),
          () => +(a < b), () => +(a <= b), () => +(a > b), () => +(a >= b),
          () => a + b, () => a - b, () => Math.imul(a, b), () => Math.trunc(a / b),
          () => a >> Math.min(n, 15), () => (n > 15 ? 0 : a << n), () => a & b, () => a | b,
          () => a % b, () => a ^ b,
        ][p]!();
        this.push(r);
        break;
      }
      case 18:
        if (this.get(EMC.sp) === 100) return this.stop();
        this.set(EMC.result, this.pop());
        this.ip = this.pop() & 0x7fff;
        this.set(EMC.busy, 0);
        break;
      default: return this.stop();
    }
    return true;
  }
}
