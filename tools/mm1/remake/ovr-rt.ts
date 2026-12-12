/**
 * The run-time side of the generated special-cell handlers (`rt-port-mm1-overlays`, inventory phase P5; docs/mm1/remake-plan.md "Run-time ports, P5").
 *
 * User decision (2026-12-12): each overlay's dispatcher (CS:0xF4A1) and its handlers are **generated TypeScript** (tools/mm1/remake/handlers/*.ts, written once by
 * gen-handlers.ts from the user's `.OVR` files and committed). The generated code holds only the control flow (case labels and jumps at code offsets, the
 * instruction counts) and calls into this file; every value that comes from the game - an immediate, a displacement, a table byte, a text - is read at run
 * time from the loaded overlay in the engine's memory: operands through `ib` / `iw` / `ix` (CS:offset), data through the memory accessors. No retail byte,
 * string or derived constant is in the committed files (the guard is `handlers.test.ts` `literals`).
 *
 * `Cpu` is the 8086 state the generated code works on: the registers, the four flags the game's interpreter models (CF ZF SF OF, x86.ts is the oracle:
 * its flag rules are copied here, no parity flag), DF, and the stack above DS:0xF000 (kept out of the engine's memory, as the interpreter keeps it). Calls the
 * handlers make into MM.EXE go to the existing TypeScript ports (`ext` / `stop`): the screen layer (screen-ports.ts `PORTS`), `random` (explore-keys.ts
 * `rnd`), the sound requests (the clip sink), `stanp` / `stanp2` / `erase` (here, off the listing), `getinfo` (sheet.ts), and the stops: `wait_` (an engine
 * key wait: the CPU state goes into `EventRun.mlRet`), `draw`, `wait1`, `inwait`, `encountr`, `loadnext`, the town services. The helpers' own call
 * instruction is counted here, the instructions around it by the generated code (`n`).
 *
 * The special cell's entry (`special` 0xD2E: `mov di, [134h]`, `call di`, then `ret` back to the main loop) is `special` below. It runs the generated
 * dispatcher only when the dispatcher's own decision (read from the overlay's tables in memory) is a miss, a facing miss or a handler the generated file
 * lists as ported; anything else (a gate handler, a handler not ported yet, DEMON's custom dispatcher) returns undefined and the caller hands the cell to the
 * image (X1, now only those).
 */
import type { Host } from './battle-driver.ts';
import { waitBegin, chkall, inwait, cellKind, type MlRegs, type MlStop } from './mainloop.ts';
import { rnd } from './explore-keys.ts';
import { encountr } from './arrival.ts';
import { loadnext } from './load.ts';
import { service } from './services.ts';
import { getinf } from './sheet.ts';
import { saveros } from './menu.ts';
import { town } from './inn.ts';
import { ROSTER, ROSTER_SIZE } from './image.ts';
import { PORTS } from '../screen-ports.ts';
import { OVR_CODE, OVR_DATA, DISPATCH, tableLayout, dispatch, type Ovr } from '../ovr.ts';
import { OVR } from './handlers/index.ts';
import type { CpuState } from '../x86.ts';

/** a generated overlay module (handlers/<NAME>.ts) */
export interface OvrModule {
  run($: Cpu, pc: number): MlStop;
  /** the handler entries the file runs (the ported ones); [entry, the code offsets of its segments (`n` sites), dispatcher's excluded] */
  HANDLERS: [number, number[]][];
  /** the dispatcher's segments; the miss path's, and whether it is generated */
  DISPATCHER: number[];
  MISS: number[];
  MISS_OK: boolean;
  /** code offsets inside a gate's span the generated code jumps or calls to: the run goes on in the image there with the CPU state (`far`) */
  GATE_EXITS?: number[];
  /** return sites after a call to a routine that pops its return address first (gen-handlers.ts): never generated; `far` hands the run to the image */
  DEAD_RETURNS?: number[];
}

/** MM.EXE addresses the generated code may call or jump to (the helpers this file stands in for); everything else is refused by the generator */
export const EXT = {
  wait_: 0x4582, mykbhit: 0x306, stanp: 0x4436, stanp2: 0x4438, erase: 0x4449, random: 0x451b, noises: 0x1ab3, dosound: 0x1ad6, getinfo: 0x46cb,
  draw: 0xf45, wait1: 0x4cd6, inwait: 0x4cdc, encountr: 0x45fd, loadnext: 0x509d, resgrph: 0x45f7, loadgo: 0x511f, retfmaze: 0x5123,
  training: 0x1b08, food: 0x1df3, temple: 0x1f2d, blacks: 0x2196, tavern: 0x2544, statue: 0x276c,
} as const;
/** helpers that return to the handler (the rest are stops: the handler does not come back, or comes back only after a key) */
const RETURNING = new Set<number>([EXT.mykbhit, EXT.stanp, EXT.stanp2, EXT.erase, EXT.random, EXT.noises, EXT.dosound, EXT.getinfo, EXT.loadgo,
  ...Object.keys(PORTS).map(Number).filter(a => a !== 0xf45 && a !== 0x45eb && a !== 0xbcc)]);
const SERVICE_ENTRIES = new Set<number>([EXT.training, EXT.food, EXT.temple, EXT.blacks, EXT.tavern, EXT.statue]);
/** the stops */
const STOPS = new Set<number>([EXT.wait_, EXT.draw, EXT.wait1, EXT.inwait, EXT.encountr, EXT.loadnext, EXT.resgrph, EXT.retfmaze, ...SERVICE_ENTRIES]);
export const isReturning = (a: number) => RETURNING.has(a);
export const isStop = (a: number) => STOPS.has(a);
/** helpers whose flags on return the generated code may read: `noises` / `dosound` / `mykbhit` (stubs on the image path: no instruction runs, the flags
 *  stay) and `loadgo` (kept); `erase` and `random` (set here as their last instructions leave them). Every other helper leaves the flags undefined (the
 *  generator refuses a handler that reads them). */
export const FLAGS_KEPT = new Set<number>([EXT.noises, EXT.dosound, EXT.loadgo, EXT.mykbhit]);
export const FLAGS_SET = new Set<number>([EXT.erase, EXT.random]);

/** `special` 0xD2E's `call di` return address (its `ret` goes back to the main loop) */
const SPECIAL_RET = 0xd34;
/** the stack at `special`'s first instruction in an image run (x86.ts `run`: SP0 - 4, two sentinel words) */
const SP_SPECIAL = 0xfdfc, SENT = 0xfff0;
const STACK_LO = 0xf000;
/** the interpreter's data segment (x86.ts `DSEG`, its DS = ES = SS; a type-only import keeps x86.ts out of the run-time graph, handlers.test.ts checks they agree) */
export const RUN_DSEG = 0x207b;

/** tests: segment hits (coverage) and a count added at one segment (null control) */
export const ovrDbg: { hits?: Map<number, number>; extra?: (at: number) => number;
  /** the grading search (ovr-explore.ts): a Cpu subclass that logs the compares and where their operands were read from */
  cpu?: new (h: Host, kind: 'cell' | 'explore', exits?: number[]) => Cpu } = {};

export class Cpu {
  /** ax cx dx bx sp bp si di (the 8086 register numbers) */
  R = [0, 0, 0, 0, 0, 0, 0, 0];
  cf = 0; zf = 0; sf = 0; of = 0; df = 0;
  /** flags the code may not read (bit 0 CF, 1 ZF, 2 SF, 3 OF): left undefined by a helper */
  bad = 0;
  stk = new Uint8Array(0x10000 - STACK_LO);
  readonly h: Host;
  readonly kind: 'cell' | 'explore';
  /** where the run goes on in the image: the module's gate exits and dead return sites (`OvrModule.GATE_EXITS`, `DEAD_RETURNS`) */
  readonly exits: number[];
  constructor(h: Host, kind: 'cell' | 'explore', exits: number[] = []) { this.h = h; this.kind = kind; this.exits = exits; }

  // ---- the generated code's accessors: operands from the loaded overlay's code (CS) ----
  /** immediate byte at CS:a */
  ib(a: number): number { return this.h.m.cs[a & 0xffff]; }
  /** immediate word at CS:a */
  iw(a: number): number { return this.h.m.cs[a & 0xffff] | (this.h.m.cs[(a + 1) & 0xffff] << 8); }
  /** immediate byte at CS:a sign-extended to a word */
  ix(a: number): number { const d = this.h.m.cs[a & 0xffff]; return d > 127 ? (d - 256) & 0xffff : d; }

  /** instructions executed (the segment at code offset `at`) */
  n(at: number, k: number) {
    const d = ovrDbg;
    if (d.hits) d.hits.set(at, (d.hits.get(at) ?? 0) + 1);
    this.h.charge(k + (d.extra?.(at) ?? 0));
  }

  // ---- registers ----
  g16(r: number): number { return this.R[r]; }
  p16(r: number, v: number) { this.R[r] = v & 0xffff; }
  g8(r: number): number { const x = this.R[r & 3]; return r < 4 ? x & 255 : (x >> 8) & 255; }
  p8(r: number, v: number) { const k = r & 3, x = this.R[k]; this.R[k] = r < 4 ? (x & 0xff00) | (v & 255) : (x & 0xff) | ((v & 255) << 8); }

  // ---- memory: DS (and ES / SS: the same segment), the stack above DS:0xF000 kept here, CS through `cs:` ----
  m8(a: number): number { a &= 0xffff; return a >= STACK_LO ? this.stk[a - STACK_LO] : this.h.m.ds[a]; }
  m16(a: number): number { return this.m8(a) | (this.m8(a + 1) << 8); }
  w8(a: number, v: number) { a &= 0xffff; if (a >= STACK_LO) this.stk[a - STACK_LO] = v & 255; else this.h.m.ds[a] = v & 255; }
  w16(a: number, v: number) { this.w8(a, v); this.w8(a + 1, v >> 8); }
  c8(a: number): number { return this.h.m.cs[a & 0xffff]; }
  c16(a: number): number { return this.c8(a) | (this.c8(a + 1) << 8); }
  cw8(a: number, v: number) { this.h.m.cs[a & 0xffff] = v & 255; }
  cw16(a: number, v: number) { this.cw8(a, v); this.cw8(a + 1, v >> 8); }
  /** ModRM base (bx+si, bx+di, bp+si, bp+di, si, di, bp, bx) + displacement */
  ea(rm: number, d: number): number {
    const R = this.R;
    const b = rm === 0 ? R[3] + R[6] : rm === 1 ? R[3] + R[7] : rm === 2 ? R[5] + R[6] : rm === 3 ? R[5] + R[7] : rm === 4 ? R[6] : rm === 5 ? R[7] : rm === 6 ? R[5] : R[3];
    return (b + d) & 0xffff;
  }
  eb(rm: number): number { return this.ea(rm, 0); }

  push(v: number) { this.R[4] = (this.R[4] - 2) & 0xffff; this.w16(this.R[4], v); }
  pop(): number { const v = this.m16(this.R[4]); this.R[4] = (this.R[4] + 2) & 0xffff; return v; }

  // ---- ALU (x86.ts's flag rules) ----
  private alu(op: number, a: number, b: number, w: boolean): number {
    const mask = w ? 0xffff : 0xff, top = w ? 0x8000 : 0x80;
    let r: number, rr: number;
    if (op === 2 || op === 3) this.need(1);
    switch (op) {
      case 0: rr = a + b; r = rr & mask; this.cf = rr > mask ? 1 : 0; this.of = ((a ^ r) & (b ^ r) & top) ? 1 : 0; break;
      case 1: r = (a | b) & mask; this.cf = 0; this.of = 0; break;
      case 2: rr = a + b + this.cf; r = rr & mask; this.cf = rr > mask ? 1 : 0; this.of = ((a ^ r) & (b ^ r) & top) ? 1 : 0; break;
      case 3: rr = a - b - this.cf; r = rr & mask; this.cf = rr < 0 ? 1 : 0; this.of = ((a ^ b) & (a ^ r) & top) ? 1 : 0; break;
      case 4: r = a & b & mask; this.cf = 0; this.of = 0; break;
      case 5: case 7: rr = a - b; r = rr & mask; this.cf = rr < 0 ? 1 : 0; this.of = ((a ^ b) & (a ^ r) & top) ? 1 : 0; break;
      default: r = (a ^ b) & mask; this.cf = 0; this.of = 0;
    }
    this.zf = r === 0 ? 1 : 0; this.sf = (r & top) ? 1 : 0; this.bad = 0;
    return r;
  }
  /** add or adc sbb and sub xor cmp (0..7) on bytes / words: the result (the caller does not store cmp's) */
  a8(op: number, a: number, b: number): number { return this.alu(op, a, b, false); }
  a16(op: number, a: number, b: number): number { return this.alu(op, a, b, true); }
  /** inc / dec (CF kept) */
  inc8(v: number): number { const c = this.cf, b = this.bad & 1; const r = this.alu(0, v, 1, false); this.cf = c; this.bad = b; return r; }
  dec8(v: number): number { const c = this.cf, b = this.bad & 1; const r = this.alu(5, v, 1, false); this.cf = c; this.bad = b; return r; }
  inc16(v: number): number { const c = this.cf, b = this.bad & 1; const r = this.alu(0, v, 1, true); this.cf = c; this.bad = b; return r; }
  dec16(v: number): number { const c = this.cf, b = this.bad & 1; const r = this.alu(5, v, 1, true); this.cf = c; this.bad = b; return r; }
  not8(v: number): number { return ~v & 0xff; }
  not16(v: number): number { return ~v & 0xffff; }
  neg8(v: number): number { return this.alu(5, 0, v, false); }
  neg16(v: number): number { return this.alu(5, 0, v, true); }
  /** shifts and rotates (kind = ModRM reg: rol ror rcl rcr shl shr sal sar) by `n` (x86.ts: OF is not modelled for them; ZF / SF only for the shifts) */
  private shift(kind: number, v: number, n: number, w: boolean): number {
    const mask = w ? 0xffff : 0xff, top = w ? 0x8000 : 0x80;
    if ((kind === 2 || kind === 3) && n > 0) this.need(1);
    for (let i = 0; i < n; i++) {
      switch (kind) {
        case 0: { const c = (v & top) ? 1 : 0; v = ((v << 1) | c) & mask; this.cf = c; break; }
        case 1: { const c = v & 1; v = ((v >> 1) | (c ? top : 0)) & mask; this.cf = c; break; }
        case 2: { const c = (v & top) ? 1 : 0; v = ((v << 1) | this.cf) & mask; this.cf = c; break; }
        case 3: { const c = v & 1; v = ((v >> 1) | (this.cf ? top : 0)) & mask; this.cf = c; break; }
        case 4: case 6: { this.cf = (v & top) ? 1 : 0; v = (v << 1) & mask; break; }
        case 5: { this.cf = v & 1; v = v >> 1; break; }
        default: { this.cf = v & 1; v = (v >> 1) | (v & top); break; }
      }
    }
    if (n > 0) { this.bad &= ~1; if (kind >= 4) { this.zf = v === 0 ? 1 : 0; this.sf = (v & top) ? 1 : 0; this.bad &= ~6; } }
    return v;
  }
  /** by one (opcodes D0 / D1) */
  s1_8(kind: number, v: number): number { return this.shift(kind, v, 1, false); }
  s1_16(kind: number, v: number): number { return this.shift(kind, v, 1, true); }
  /** by CL (D2 / D3) */
  sc8(kind: number, v: number): number { return this.shift(kind, v, this.R[1] & 31, false); }
  sc16(kind: number, v: number): number { return this.shift(kind, v, this.R[1] & 31, true); }
  mul8(v: number) { const r = (this.R[0] & 255) * v; this.R[0] = r & 0xffff; this.cf = (r >> 8) ? 1 : 0; this.bad &= ~1; }
  mul16(v: number) { const r = this.R[0] * v; this.R[0] = r & 0xffff; this.R[2] = (r >>> 16) & 0xffff; this.cf = this.R[2] ? 1 : 0; this.bad &= ~1; }
  div8(d: number) {
    if (d === 0) throw new Error('divide by zero');
    const n = this.R[0], q = Math.floor(n / d); if (q > 255) throw new Error('divide overflow');
    this.p8(0, q); this.p8(4, n % d);
  }
  div16(d: number) {
    if (d === 0) throw new Error('divide by zero');
    const n = this.R[2] * 65536 + this.R[0], q = Math.floor(n / d); if (q > 0xffff) throw new Error('divide overflow');
    this.R[0] = q; this.R[2] = n % d;
  }
  cbw() { const a = this.R[0]; this.R[0] = (a & 0x80) ? (a | 0xff00) : (a & 0xff); }
  cwd() { this.R[2] = (this.R[0] & 0x8000) ? 0xffff : 0; }
  clc() { this.cf = 0; this.bad &= ~1; }
  stc() { this.cf = 1; this.bad &= ~1; }
  cmc() { this.need(1); this.cf ^= 1; }
  cld() { this.df = 0; }
  std() { this.df = 1; }
  /** a read of flags a helper left undefined: the generator refuses such code, so this is an assertion */
  private need(mask: number) { if (this.bad & mask) throw new Error('overlay code read a flag a helper left undefined'); }
  /** jcc condition (the opcode's low nibble; odd = negated); no parity */
  cc(c: number): boolean {
    let p: boolean;
    switch (c & 14) {
      case 0: this.need(8); p = this.of === 1; break;
      case 2: this.need(1); p = this.cf === 1; break;
      case 4: this.need(2); p = this.zf === 1; break;
      case 6: this.need(3); p = this.cf === 1 || this.zf === 1; break;
      case 8: this.need(4); p = this.sf === 1; break;
      case 12: this.need(12); p = this.sf !== this.of; break;
      case 14: this.need(14); p = this.zf === 1 || this.sf !== this.of; break;
      default: throw new Error('unsupported condition');
    }
    return (c & 1) ? !p : p;
  }
  /** loop / loope / loopne (0 / 1 / 2): CX decremented, the jump taken? */
  loop(k: number): boolean {
    this.R[1] = (this.R[1] - 1) & 0xffff;
    if (k === 0) return this.R[1] !== 0;
    this.need(2);
    return this.R[1] !== 0 && (k === 1 ? this.zf === 1 : this.zf === 0);
  }

  // ---- MM.EXE: the helpers that return (their `call` counted here) ----
  regs(): MlRegs { const R = this.R; return { ax: R[0], bx: R[3], cx: R[1], dx: R[2], si: R[6], di: R[7], bp: R[5], sp: R[4] }; }
  setRegs(r: MlRegs) { const R = this.R; R[0] = r.ax & 0xffff; R[3] = r.bx & 0xffff; R[1] = r.cx & 0xffff; R[2] = r.dx & 0xffff; R[6] = r.si & 0xffff; R[7] = r.di & 0xffff; R[5] = r.bp & 0xffff; }
  /** a screen port as the run's stub runs it (screen-ports.ts): its registers and flags as the routine leaves them, its instruction count */
  private port(a: number, call = false) {
    const h = this.h, x = h.scr(), R = this.R;
    if (call) h.charge(1);
    const ad = { ax: R[0], bx: R[3], cx: R[1], dx: R[2], bp: R[5], si: R[6], di: R[7], push() { throw new Error('port pushes'); } };
    PORTS[a][1](x, ad as never);
    h.charge(x.n);
    R[0] = ad.ax & 0xffff;
    const o = x.out;
    if (o.ax !== undefined) R[0] = o.ax & 0xffff;
    if (o.bx !== undefined) R[3] = o.bx & 0xffff;
    if (o.cx !== undefined) R[1] = o.cx & 0xffff;
    if (o.dx !== undefined) R[2] = o.dx & 0xffff;
    if (o.si !== undefined) R[6] = o.si & 0xffff;
    if (o.di !== undefined) R[7] = o.di & 0xffff;
    if (o.bp !== undefined) R[5] = o.bp & 0xffff;
    if (o.al !== undefined) this.p8(0, o.al);
    if (o.f) { [this.cf, this.zf, this.sf, this.of] = o.f; this.bad = 0; } else this.bad = 15;
  }
  /** `call a` to a helper that returns */
  x(a: number) {
    const h = this.h, m = h.m;
    if (a === EXT.random) {
      // `rnd` counts the call itself
      const r = this.regs();
      rnd(h, r, this.R[0] & 255);
      this.setRegs(r);
      // the last flag writers: `cmp al, [3BC8]` (below: CF 1), then `inc al`
      const al = this.R[0] & 255;
      this.cf = 1; this.zf = al === 0 ? 1 : 0; this.sf = (al & 0x80) ? 1 : 0; this.of = al === 0x80 ? 1 : 0; this.bad = 0;
      return;
    }
    h.charge(1);                                             // the call
    switch (a) {
      case EXT.noises: h.sink.noises(m, this.R[0] & 255); return;
      case EXT.dosound: h.sink.dosound(m, this.R[0]); return;
      // `mykbhit` 0x306 outside `wait_`: the run's keyboard policy (runtime.ts `kbk`, Host.kbhit; one poll on the sound clock), AL = 0 (no key) or 0xFF
      case EXT.mykbhit: this.p8(0, h.kbhit() ? 0xff : 0); return;
      case EXT.stanp: this.p8(0, 0); h.charge(1); this.stanp2(); return;
      case EXT.stanp2: this.stanp2(); return;
      case EXT.erase: {
        // mov al, [3C10]; and al, 7Fh; mov [3C10], al; mov bp, [3C3A]; and bp, 0FFh; mov [bp+3DFAh], al; ret
        const al = m.r8(0x3c10) & 0x7f; m.w8(0x3c10, al); this.p8(0, al);
        const bp = m.r16(0x3c3a) & 0xff; this.R[5] = bp; m.w8((bp + 0x3dfa) & 0xffff, al);
        this.cf = 0; this.of = 0; this.zf = bp === 0 ? 1 : 0; this.sf = 0; this.bad = 0;
        h.charge(7); return;
      }
      case EXT.loadgo: {
        // call readrost_ (the file layer: ROSTER.DTA as the engine keeps it into DS:0x3CFA); ret
        h.charge(1);
        const ro = h.rosterOut ?? h.rosterIn;
        if (!ro) throw new Error('overlay: loadgo without the roster');
        for (let i = 0; i < ROSTER_SIZE; i++) m.w8(ROSTER + i, ro[i] ?? 0);
        h.charge(1); return;
      }
      case EXT.getinfo: { const r = this.regs(); getinf(h, r, this.R[0] & 255); this.setRegs(r); this.bad = 15; return; }
    }
    if (PORTS[a]) { this.port(a); return; }
    throw new Error(`overlay: no helper at ${a.toString(16)}`);
  }
  /** `stanp2` 0x4438: mov [3BC4], al; mov al, 2; call noises; mov [3BC3], 15h; call ph2; ret */
  private stanp2() {
    const h = this.h, m = h.m;
    m.w8(0x3bc4, this.R[0] & 255); this.p8(0, 2); h.charge(3); h.sink.noises(m, 2);
    m.w8(0x3bc3, 0x15); h.charge(2); this.port(0x40e1);
    h.charge(1);
  }

  // ---- MM.EXE: the stops (their `call` / `jmp` counted here); `ret` = the return address a `call` pushed ----
  s(a: number, ret?: number): MlStop {
    const h = this.h;
    if (ret !== undefined) this.push(ret);
    h.charge(1);                                             // the call / jmp
    const r = this.regs();
    if (a === EXT.wait_) {
      waitBegin(h);
      return { t: 'wait', at: ret!, regs: r, ret: this.save(), kind: this.kind };
    }
    if (a === EXT.draw) return { t: 'draw' };
    // `resgrph` 0x45F7: call pnames; jmp draw
    if (a === EXT.resgrph) { this.port(0x4118, true); h.charge(1); return { t: 'draw' }; }
    if (a === EXT.retfmaze) return this.retfmaze();
    if (a === EXT.wait1) return chkall(h, r);
    if (a === EXT.inwait) return inwait(h, r);
    if (a === EXT.encountr) return encountr(h, r);
    if (a === EXT.loadnext) { r.sp = this.R[4]; return loadnext(h, r); }
    if (SERVICE_ENTRIES.has(a)) return service(h, a, r, this.kind);
    throw new Error(`overlay: no stop at ${a.toString(16)}`);
  }
  /** a `ret` (or the dispatcher's `call di`) to an address outside the generated file: `special`'s own `ret` back to the main loop, or a gate exit */
  far(pc: number): MlStop {
    if (pc === SPECIAL_RET) {
      this.h.charge(1);                                      // special's ret (to the main loop's run sentinel)
      if (this.pop() !== SENT) throw new Error('overlay: special returned into an unknown frame');
      return { t: 'idle' };
    }
    // a gate exit (or a dead return site): the gate's code (never decoded) and everything after it run in the image from here, with the registers, flags and stack as they stand
    // (the jump / call that led here is counted by the generated code; flags a helper left undefined go over as they stand, as a port stub leaves them)
    if (this.exits.includes(pc)) return { t: 'image', entry: pc, regs: this.regs(), kind: this.kind, cpu: this.cpuState(pc) };
    throw new Error(`overlay: no generated code at ${pc.toString(16)}`);
  }
  /** the interpreter's CPU state at `ip` (x86.ts `CpuState`: the stack from SP to the top of the segment) */
  private cpuState(ip: number): CpuState {
    const R = this.R; let st = '';
    for (let a = R[4]; a < 0x10000; a++) st += String.fromCharCode(this.m8(a));
    return { r: [R[0], R[3], R[1], R[2], R[4], R[5], R[6], R[7]], f: [this.cf, this.zf, this.sf, this.of, this.df], s: [RUN_DSEG, RUN_DSEG], ip, stack: btoa(st) };
  }

  /** `retfmaze` 0x5123 (an inn cell, after `loadgo`): the town digit kept, the party slots cleared (0x51F1), each member's record written back to its roster
   *  slot (DS:0x2132 / 0x2134 walk the party table; the slot from the record's byte 0x7E), the members' town bytes (DS:0x45E8 + slot), `saveros`, the party slots
   *  reversed, then `jmp town` (inn.ts) with AL = the town digit. Counts off the listing. */
  private retfmaze(): MlStop {
    const h = this.h, m = h.m, R = this.R;
    m.w8(0x3bbc, R[0] & 255);
    R[3] = 0; this.p8(0, 0xff);
    for (let bl = 0; bl < 6; bl++) m.w8(0x2395 + bl, 0xff);
    R[3] = 6; h.charge(2 + 2 + 6 * 4 + 1);                    // mov [3BBC], al; call 51F1; mov bx, 0; mov al, 0FFh; 6 x (mov, inc, cmp, jb); ret
    let bl = m.r8(0x3bc0); R[3] = bl;
    R[0] = 0x3ca8; m.w16(0x2132, 0x3ca8); m.w16(0x2134, 0x3ca8); h.charge(5);
    for (;;) {
      R[0] = 0x3cfa; m.w16(0x3bd6, 0x3cfa); R[5] = 0x7e; R[7] = m.r16(0x2132); R[6] = m.r16(R[7]);
      const al = m.r8((0x7e + R[6]) & 0xffff); this.p8(0, al); m.w8((R[3] + 0x2394) & 0xffff, al);
      h.charge(9);
      if (al !== 0) {
        R[5] = al; h.charge(2);
        for (let k = al; k > 0; k--) { m.w16(0x3bd6, m.r16(0x3bd6) + 0x7f); h.charge(4); }
        R[5] = 0;
      }
      R[5] = 0; h.charge(1);
      for (let bp = 0; bp < 0x7e; bp++) {
        R[7] = m.r16(0x2134); R[6] = m.r16(R[7]); const v = m.r8((bp + R[6]) & 0xffff); this.p8(0, v);
        R[7] = m.r16(0x3bd6); m.w8((bp + R[7]) & 0xffff, v); h.charge(10);
      }
      R[5] = 0x7e; R[1] = 0x7e;
      bl = (bl - 1) & 0xff; R[3] = bl; m.w8(0x3bc0, bl); h.charge(3);
      if (bl === 0) break;
      m.w16(0x2132, m.r16(0x2132) + 2); m.w16(0x2134, m.r16(0x2134) + 2); h.charge(5);
    }
    R[3] = 0; h.charge(1);
    for (let b = 0; b < 6; b++) {
      const al = m.r8(0x2395 + b); this.p8(0, al); h.charge(3);
      if (!(al & 0x80)) {
        R[5] = R[0] & 0xff; const v = (m.r8(0x3bbc) - 0x30) & 0xff; this.p8(0, v); m.w8((R[5] + 0x45e8) & 0xffff, v); h.charge(8);
      }
      R[3] = b + 1; h.charge(3);
    }
    h.charge(1); saveros(h);
    for (const [x, y] of [[0x2395, 0x239a], [0x2396, 0x2399], [0x2397, 0x2398]]) { const a = m.r8(x), b = m.r8(y); m.w8(y, a); m.w8(x, b); this.p8(0, a); this.p8(3, b); }
    h.charge(12);
    this.p8(0, m.r8(0x3bbc)); h.charge(2);                    // mov al, [3BBC]; jmp town
    return town(h, this.regs());
  }

  // ---- the CPU state at a key wait (EventRun.mlRet): sp, df, then the stack words from sp up ----
  save(): number[] {
    const sp = this.R[4], out = [sp, this.df];
    for (let a = sp; a < SP_SPECIAL + 4; a += 2) out.push(this.m16(a));
    return out;
  }
  load(s: number[]) {
    const sp = s[0]; this.R[4] = sp; this.df = s[1];
    for (let i = 2, a = sp; i < s.length; i++, a += 2) this.w16(a, s[i]);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------

/** the loaded overlay's name: MAZEDATA screen = the long DS:0x138 / 512 (`loadmaze`), its name pointer at DS:0x1E9 + 2 x screen */
export function loadedOverlay(m: Host['m']): string {
  const scr = (((m.r16(0x13a) << 16) | m.r16(0x138)) >>> 9) & 0xff;
  let p = m.r16((0x1e9 + 2 * scr) & 0xffff), s = '';
  for (let i = 0; i < 16; i++) { const c = m.r8(p++ & 0xffff); if (!c) break; s += String.fromCharCode(c); }
  return s.toUpperCase();
}
/** the dispatcher's decision on the overlay as it is in memory (its tables read where its own instructions point) */
export function decision(m: Host['m']): 'miss' | 'nomask' | number | null {
  const o = { code: m.cs.subarray(OVR_CODE), data: m.ds.subarray(OVR_DATA) } as unknown as Ovr;
  if (m.r16(0x134) !== DISPATCH) return null;
  const lay = tableLayout(o);
  if (!lay) return null;
  return dispatch(o, lay, m.r8(0x3c3a), m.r8(0x3c3d));
}
/** the generated module of the loaded overlay, if any */
export function moduleOf(m: Host['m']): OvrModule | undefined {
  return (OVR as Record<string, OvrModule | undefined>)[loadedOverlay(m)];
}
/** tests / the census: the overlay and handler the cell would run, and whether it is ported */
export function portedAt(m: Host['m']): { mod?: OvrModule; target: ReturnType<typeof decision>; ported: boolean } {
  const mod = moduleOf(m), target = decision(m);
  const ported = !!mod && target !== null && (target === 'nomask' || (target === 'miss' ? mod.MISS_OK : mod.HANDLERS.some(([e]) => e === target)));
  return { mod, target, ported };
}
/** tests: route every special cell to the image (the oracle side of a parity test runs with `mm1Oracle.image` anyway) */
export const ovrSwitch = { off: false };

/** `special` 0xD2E reached by `jmp` (counted by the caller): the generated dispatcher and handler, or undefined (the image runs the cell) */
export function special(h: Host, r: MlRegs, kind: 'cell' | 'explore'): MlStop | undefined {
  if (ovrSwitch.off) return undefined;
  const { mod, ported } = portedAt(h.m);
  if (!mod || !ported) return undefined;
  const $ = new (ovrDbg.cpu ?? Cpu)(h, kind, [...(mod.GATE_EXITS ?? []), ...(mod.DEAD_RETURNS ?? [])]);
  $.setRegs(r);
  // x86.ts `run`: SP0 - 4 with two sentinels, the flags clear, DF clear
  $.R[4] = SP_SPECIAL; $.w16(SP_SPECIAL, SENT); $.w16(SP_SPECIAL + 2, SENT);
  // mov di, [134h]; call di
  $.R[7] = h.m.r16(0x134); h.charge(2); $.push(SPECIAL_RET);
  return cellKind(mod.run($, DISPATCH), kind);
}
/** a key at a generated handler's wait (`at` = the return address of its `call wait_`, inside the overlay): `wait_`'s end has run (mainloop.ts `mlKey`) */
export function ovrKey(h: Host, at: number, r: MlRegs, ret: number[] | undefined, kind?: string): MlStop {
  const mod = moduleOf(h.m);
  if (!mod || !ret) throw new Error('overlay key wait without its module or state');
  const $ = new (ovrDbg.cpu ?? Cpu)(h, kind === 'explore' ? 'explore' : 'cell', [...(mod.GATE_EXITS ?? []), ...(mod.DEAD_RETURNS ?? [])]);
  $.setRegs(r);
  $.load(ret);
  $.bad = 15;                                                // wait_'s flags
  $.pop();                                                   // wait_'s ret (counted by waitEnd)
  return cellKind(mod.run($, at), $.kind);
}
/** the generated code's start offset: a wait inside an overlay */
export const isOverlayWait = (at: number) => at >= OVR_CODE;
