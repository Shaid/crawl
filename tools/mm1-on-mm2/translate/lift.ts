/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.1-2.3): the lifter. A symbolic executor over the decoded 8086 code of one special-cell
 * handler (x86-decode.ts), from the dispatcher's call to the handler's end, producing a decision tree (the IR) over the helper vocabulary of probe 2.2.
 *
 * Values are bytes: a constant, a function of one symbolic input (a table over the input's 256 values), half of a party member's record pointer, half of a
 * return address, or unknown. Symbolic inputs are loaded where the code first reads them: a key (`wait_`), a draw (`random`), the party size, a per-visit
 * overlay-data byte (written by some handler of the overlay: the screen scratch), a member's quest byte. A conditional jump on a symbolic flag forks the
 * path (the input's domain is split); a value that must be a constant (a text pointer, a teleport operand) forks once per distinct value. A key wait
 * reached again on the same path with only text shown since is a retry (the key's accepted set excludes those values: MM2's key waits loop the same way).
 * Facing or position reads restart the lift specialised to one facing / one cell (the builder then emits one script per facing / cell).
 *
 * The lifter refuses (the handler is `untranslated`, with the reason) on anything outside the vocabulary: an unknown helper, an unknown global, a value
 * mixing two inputs, a symbolic branch it cannot split, a loop beyond its budget, a party loop (R3), fields other than the quest bytes (R3), fixed fights
 * (R3). It never reads gate data (gates.ts): gate handlers are refused by address before any decode.
 * Evidence: code (this file); every translated handler is graded by the differential check (diff.ts).
 */
import { decode, DecodeError, type Insn, type Opnd } from './x86-decode.ts';
import { guardCs, guardDs, GateTouch, isGateHandler } from './gates.ts';
import { OVR_CODE, OVR_DATA, type Ovr } from '../../mm1/ovr.ts';
import { FACING_MASKS } from '../../mm1/remake/image.ts';

// ---- helpers of MM.EXE the handlers call (CODE offsets; names from the game's symbol file, as tools/mm1/ovr.ts's stub table) ----
export const H = {
  stanp: 0x4436, stanp2: 0x4438, ph2: 0x40e1, ptext: 0x4009, noises: 0x1ab3, dosound: 0x1ad6, wait_: 0x4582, random: 0x451b, erase: 0x4449,
  encountr: 0x45fd, encounter: 0x2f87, loadnext: 0x509d, draw: 0xf45, wait1: 0x4cd6, inwait: 0x4cdc, statue: 0x276c, pdec: 0x4030, cout: 0x3fff,
  ph2one: 0x40d6, mykbhit: 0x306, getinfo: 0x46cb,
  training: 0x1b08, food: 0x1df3, temple: 0x1f2d, blacks: 0x2196, tavern: 0x2544, retfmaze: 0x5123, loadgo: 0x511f,
} as const;
/** screen / picture / timing helpers with no game-state effect a handler reads back (their registers are clobbered after the call) */
export const UI_HELPERS = new Set([0x43a8, 0x43fd, 0x4118, 0x4361, 0x45f7, 0x43e6, 0x439b, 0x43ba, 0x4384, 0x8377, 0x2461, 0x837a, 0x661, 0x246b, 0xdc19, 0xdc16,
  0x445e, 0x43c7, 0x42ca, 0x4200, 0x418f, 0x83f0]);
/** MM2 opcode 0x0E selectors for MM1's town routines (design 1.3): inn 1, training 2, tavern 3 (food folded in), temple 4, blacksmith 6 */
export const SERVICE_OF: Record<number, number> = { [H.training]: 2, [H.food]: 3, [H.temple]: 4, [H.blacks]: 6, [H.tavern]: 3, [H.retfmaze]: 1, [H.loadgo]: 1 };
/** MM1 globals (DS) */
export const G = { text: 0x3bd4, row: 0x3bc3, col: 0x3bc4, nparty: 0x3bc0, cur: 0x3bd6, party: 0x3ca8, x: 0x3c38, y: 0x3c39, cell: 0x3c3a, facing: 0x3c3d } as const;
/** globals a handler may write with no effect of its own (the helpers read them: text pointer, cursor, scratch pointer copies, the position before a move) */
export const QUIET_GLOBALS = new Set([0x3bd4, 0x3bd5, 0x3bc3, 0x3bc4, 0x3cb6, 0x3cb7, 0x3c38, 0x3c39, 0x3bb8, 0x3bd6, 0x3bd7]);
/** the fixed-fight tables (monster count / ids / levels): a handler that writes them before `encountr` starts a fixed fight (R3) */
const FIXED_FIGHT = (a: number) => (a >= 0x3c19 && a <= 0x3c21) || (a >= 0x3c29 && a <= 0x3c33) || (a >= 0x3c58 && a <= 0x3c62);
/** the keys `inwait` applies as a pending command (MM1 game-rules 13: forward, back, left, right, R, S, B): a handler that leaves one in AL moves the party */
export const INWAIT_KEYS = new Set([0x0d, 0xc8, 0xd0, 0x08, 0xcb, 0xcd, 0x52, 0x53, 0xd3, 0x42]);
/** the member quest / story bytes (design 1.3: quest shadow) */
export const QUEST_LO = 0x6d, QUEST_HI = 0x7d;

// ---- IR --------------------------------------------------------------------------------------------------------------------------------------------------------------------------
export type SymKind = 'key' | 'rand' | 'od' | 'quest' | 'nparty' | 'field';
export interface Sym { id: number; kind: SymKind; n?: number; addr?: number; k?: number; off?: number }
/** a byte value: constant, a function of one input (table over its 256 values), a member pointer half, a return address half, unknown */
export type Byte = { c: number } | { s: number; t: Uint8Array } | { pb: number; hi: 0 | 1; off: number } | { rb: number; hi: 0 | 1 } | { u: string };
export type Eff =
  | { e: 'text'; addr: number; clear: boolean; chars?: number[] }
  | { e: 'load'; s: number }
  | { e: 'sound'; id: number }
  | { e: 'erase' }
  | { e: 'od'; addr: number; v: Byte }
  | { e: 'quest'; k: number; off: number; v: Byte };
export type Leaf =
  | { t: 'end'; al?: Byte }
  | { t: 'goto'; screen: number; x: number; y: number; key: [number, number, number] }
  | { t: 'move'; x: number; y: number }
  | { t: 'fight' }
  | { t: 'service'; sel: number; helper: number }
  | { t: 'retry'; s: number };
export interface Node { effs: Eff[]; end: Leaf | { t: 'if'; s: number; set: Uint8Array; yes: Node; no: Node }; dom?: Map<number, Uint8Array> }
export interface Lifted { tree: Node; syms: Sym[]; facing?: number; cell?: number; insns: number }
export type LiftResult = { ok: true; l: Lifted } | { ok: false; why: string; gate?: boolean };

export interface LiftCtx {
  ovr: Ovr;
  name: string;
  /** the handler's dispatcher index (BX = 2 * index at the call) and the entry address */
  index: number;
  entry: number;
  /** od addresses some handler of the overlay writes (the screen scratch); other od bytes are constants of the user's file */
  writable: Set<number>;
  /** specialisation: facing index 0..3 (N E S W), the cell (16 y + x) */
  facing?: number;
  cell?: number;
  /** screen key -> MAZEDATA screen (the game's `screenKey`), for `loadnext` */
  screenOf(al: number, bl: number, bp: number): number | null;
  /** MM.EXE data-segment constant reads (none by default: a global read is unknown) */
  dsConst?(a: number): number | null;
  limits?: { steps?: number; nodes?: number; visits?: number; total?: number };
}

class Refuse extends Error { constructor(why: string) { super(why); } }
class Specialize extends Error { what: 'facing' | 'pos'; constructor(w: 'facing' | 'pos') { super('specialize ' + w); this.what = w; } }
class Fork extends Error { s: number; parts: Uint8Array[]; constructor(s: number, parts: Uint8Array[]) { super('fork'); this.s = s; this.parts = parts; } }

const RET_DISP = -1, RET_OUTER = -2;
type Bit = { c: number } | { s: number; t: Uint8Array } | { u: string };
interface Flags { cf: Bit; zf: Bit; sf: Bit; of: Bit }

interface St {
  pc: number; regs: Byte[]; sp: number; mem: Map<number, Byte>; fields: Map<number, Byte>; flags: Flags; doms: Map<number, Uint8Array>;
  effs: Eff[]; visits: Map<number, number>; keyAt: Map<number, { n: number; s: number }>; steps: number; globW: Set<number>;
  /** effects so far on the path, and the count at the last one that is not text / sound / a load (the retry rule) */
  ser: number; hard: number;
}
const cloneSt = (s: St): St => ({ pc: s.pc, regs: s.regs.slice(), sp: s.sp, mem: new Map(s.mem), fields: new Map(s.fields), flags: { ...s.flags },
  doms: new Map([...s.doms].map(([k, v]) => [k, v.slice()])), effs: [], visits: new Map(s.visits), keyAt: new Map(s.keyAt), steps: s.steps, globW: new Set(s.globW), ser: s.ser, hard: s.hard });

const C = (c: number): Byte => ({ c: c & 0xff });
const U = (u: string): Byte => ({ u });
const isC = (b: Byte | Bit): b is { c: number } => 'c' in b;
const isS = (b: Byte | Bit): b is { s: number; t: Uint8Array } => 's' in b;

export function lift(ctx: LiftCtx): LiftResult {
  if (isGateHandler(ctx.name, ctx.entry)) return { ok: false, why: 'gate', gate: true };
  const L = new Lifter(ctx);
  try { return { ok: true, l: L.run() }; }
  catch (e) {
    if (e instanceof Refuse && typeof process !== "undefined" && process.env?.M1M2_LIFT_DEBUG) return { ok: false, why: `${e.message}@${L.lastPc.toString(16)}` };
    if (e instanceof GateTouch) return { ok: false, why: 'gate', gate: true };
    if (e instanceof Specialize) return { ok: false, why: 'specialize:' + e.what };
    if (e instanceof Refuse) return { ok: false, why: e.message };
    if (e instanceof DecodeError) return { ok: false, why: 'decode' };
    throw e;
  }
}

class Lifter {
  syms: Sym[] = [];
  nodes = 0;
  lastPc = 0;
  insns = new Set<number>();
  ctx: LiftCtx;
  private lim: { steps: number; nodes: number; visits: number; total: number };
  private total = 0;
  constructor(ctx: LiftCtx) { this.ctx = ctx; this.lim = { steps: 20000, nodes: 200, visits: 300, total: 200_000, ...(ctx.limits ?? {}) }; }

  run(): Lifted {
    const c = this.ctx;
    const regs: Byte[] = new Array(16).fill(null).map((_, i) => U('r' + i));
    // at the call: AL = the facing mask ANDed with the entry's mask (non-zero), BX = 2 * index, DI = the handler address (the dispatcher CS:0xF4A1)
    regs[6] = C(2 * c.index); regs[7] = C((2 * c.index) >> 8);
    regs[14] = C(c.entry); regs[15] = C(c.entry >> 8);
    const st: St = { pc: c.entry, regs, sp: 0xfe00, mem: new Map(), fields: new Map(), flags: { cf: { u: 'f' }, zf: { u: 'f' }, sf: { u: 'f' }, of: { u: 'f' } },
      doms: new Map(), effs: [], visits: new Map(), keyAt: new Map(), steps: 0, globW: new Set(), ser: 0, hard: 0 };
    this.pushW(st, { rb: RET_OUTER, hi: 0 }, { rb: RET_OUTER, hi: 1 });
    this.pushW(st, { rb: RET_DISP, hi: 0 }, { rb: RET_DISP, hi: 1 });
    const tree = this.explore(st);
    return { tree, syms: this.syms, facing: c.facing, cell: c.cell, insns: this.insns.size };
  }

  private eff(st: St, e: Eff) {
    st.effs.push(e); st.ser++;
    if (e.e !== 'text' && e.e !== 'sound' && e.e !== 'load') st.hard = st.ser;
  }
  // ---- symbols, domains ----
  private sym(st: St, kind: SymKind, extra: Partial<Sym> = {}): Byte {
    const id = this.syms.length;
    this.syms.push({ id, kind, ...extra });
    const d = new Uint8Array(256);
    if (kind === 'rand') for (let v = 1; v <= extra.n!; v++) d[v] = 1;
    else if (kind === 'nparty') for (let v = 1; v <= 6; v++) d[v] = 1;
    else d.fill(1);
    st.doms.set(id, d);
    this.eff(st, { e: 'load', s: id });
    const t = new Uint8Array(256); for (let v = 0; v < 256; v++) t[v] = v;
    return { s: id, t };
  }
  /** a constant for `b` on this path, forking when it takes several values over its input's domain */
  private need(st: St, b: Byte | Bit, what: string): number {
    if (isC(b)) return b.c;
    if (isS(b)) {
      const d = st.doms.get(b.s)!, vals = new Map<number, Uint8Array>();
      for (let v = 0; v < 256; v++) if (d[v]) { const o = b.t[v]; let p = vals.get(o); if (!p) vals.set(o, (p = new Uint8Array(256))); p[v] = 1; }
      if (vals.size === 1) return [...vals.keys()][0];
      if (vals.size > 24) throw new Refuse(`many-values:${what}`);
      throw new Fork(b.s, [...vals.values()]);
    }
    throw new Refuse(`unknown:${what}:${'u' in b ? b.u : 'ptr'}`);
  }

  // ---- the path explorer ----
  private explore(st: St): Node {
    if (++this.nodes > this.lim.nodes) throw new Refuse('paths');
    for (;;) {
      // a snapshot to re-run the instruction from, only before an instruction that can fork (a helper call, an indexed operand, a shift / loop / string op)
      const snap = this.risky(st.pc) ? cloneSt(st) : null;
      if (snap) snap.effs = st.effs.slice();
      let r: Leaf | Node | null;
      try { r = this.step(st); }
      catch (e) {
        if (!(e instanceof Fork)) throw e;
        if (!snap || !snap.doms.has(e.s)) throw new Refuse('fork');
        // re-run the instruction from the state before it, once per part of the input's domain: a chain of tests
        const run = (i: number): Node => {
          const child = cloneSt(snap);
          const d = child.doms.get(e.s)!;
          for (let v = 0; v < 256; v++) d[v] &= e.parts[i][v];
          return this.explore(child);
        };
        const chain = (i: number): Node['end'] => (i === e.parts.length - 1 ? { t: 'if', s: e.s, set: e.parts[i].slice(), yes: run(i), no: { effs: [], end: { t: 'end' } } }
          : { t: 'if', s: e.s, set: e.parts[i].slice(), yes: run(i), no: { effs: [], end: chain(i + 1) } });
        return { effs: snap.effs, end: chain(0) };
      }
      if (r === null) continue;
      if ('effs' in r) return r;
      return { effs: st.effs, end: r, dom: st.doms };
    }
  }

  private risky(pc: number): boolean {
    let i: Insn;
    try { i = decode(a => { guardCs(this.ctx.name, a); return this.code(a); }, pc); } catch { return true; }
    if (i.op === 'call' || i.op === 'jmp') return i.target === undefined || i.target < OVR_CODE || i.target >= OVR_CODE + this.ctx.ovr.csz;
    if ((i.src?.k === 'm' && i.src.base !== null) || (i.dst?.k === 'm' && i.dst.base !== null)) return true;
    return /^(sh|sa|ro|rc|loop|mul|div|movs|stos|lods)/.test(i.op);
  }
  private branch(st: St, bit: Bit, target: number, fall: number): Node | null {
    if (isC(bit)) { st.pc = bit.c ? target : fall; return null; }
    if (!isS(bit)) throw new Refuse(`branch:${bit.u}`);
    const d = st.doms.get(bit.s)!;
    const yes = new Uint8Array(256), no = new Uint8Array(256);
    let ny = 0, nn = 0;
    for (let v = 0; v < 256; v++) if (d[v]) { if (bit.t[v]) { yes[v] = 1; ny++; } else { no[v] = 1; nn++; } }
    if (!ny || !nn) { st.pc = ny ? target : fall; return null; }
    const a = cloneSt(st), b = cloneSt(st);
    a.doms.set(bit.s, yes); a.pc = target;
    b.doms.set(bit.s, no); b.pc = fall;
    return { effs: st.effs, end: { t: 'if', s: bit.s, set: yes, yes: this.explore(a), no: this.explore(b) } };
  }

  // ---- registers ----
  private getR(st: St, o: { r: number; w: boolean }): [Byte, Byte] | Byte {
    if (o.w) {
      if (o.r === 4) return [C(st.sp), C(st.sp >> 8)];
      return [st.regs[o.r * 2], st.regs[o.r * 2 + 1]];
    }
    return st.regs[(o.r & 3) * 2 + (o.r >= 4 ? 1 : 0)];
  }
  private setR(st: St, o: { r: number; w: boolean }, v: [Byte, Byte] | Byte) {
    if (o.w) {
      const [lo, hi] = v as [Byte, Byte];
      if (o.r === 4) { if (!isC(lo) || !isC(hi)) throw new Refuse('sp'); st.sp = lo.c | (hi.c << 8); return; }
      st.regs[o.r * 2] = lo; st.regs[o.r * 2 + 1] = hi; return;
    }
    st.regs[(o.r & 3) * 2 + (o.r >= 4 ? 1 : 0)] = v as Byte;
  }
  private clobber(st: St, keepAl = false) { for (let i = keepAl ? 1 : 0; i < 16; i++) if (i !== 8 && i !== 9) st.regs[i] = U('clobber'); }

  // ---- memory ----
  private inOd(a: number) { return a >= OVR_DATA && a < OVR_DATA + this.ctx.ovr.dsz + this.ctx.ovr.bss; }
  private readMem(st: St, a: number): Byte {
    a &= 0xffff;
    if (a >= 0xf000) return st.mem.get(a) ?? U('stack');
    guardDs(this.ctx.name, a);
    const m = st.mem.get(a);
    if (m) return m;
    const c = this.ctx;
    let v: Byte;
    if (this.inOd(a)) {
      if (c.writable.has(a)) v = this.sym(st, 'od', { addr: a });
      else v = C(a - OVR_DATA < c.ovr.dsz ? c.ovr.data[a - OVR_DATA] : 0);
    } else if (a >= G.facing && a < G.facing + 8) {
      if (c.facing === undefined) throw new Specialize('facing');
      v = C(FACING_MASKS[c.facing][a - G.facing]);
    } else if (a >= G.x && a <= G.cell + 1) {
      if (c.cell === undefined) throw new Specialize('pos');
      v = C(a === G.x ? c.cell & 15 : a === G.y ? c.cell >> 4 : c.cell);
    } else if (a === G.nparty) v = this.sym(st, 'nparty');
    else if (a >= G.party && a < G.party + 12) v = { pb: (a - G.party) >> 1, hi: ((a - G.party) & 1) as 0 | 1, off: 0 };
    else if (a === G.cur || a === G.cur + 1) v = { pb: -1, hi: (a - G.cur) as 0 | 1, off: 0 };
    else { const k = c.dsConst?.(a); v = k === null || k === undefined ? U('g' + a.toString(16)) : C(k); }
    st.mem.set(a, v);
    return v;
  }
  private writeMem(st: St, a: number, v: Byte) {
    a &= 0xffff;
    if (a >= 0xf000) { st.mem.set(a, v); return; }
    guardDs(this.ctx.name, a);
    st.mem.set(a, v);
    if (this.inOd(a)) this.eff(st, { e: 'od', addr: a, v });
    else st.globW.add(a);
  }
  private fieldKey = (k: number, off: number) => (k + 1) * 0x10000 + (off & 0xffff);
  private readField(st: St, k: number, off: number): Byte {
    const key = this.fieldKey(k, off), m = st.fields.get(key);
    if (m) return m;
    if (k < 0) throw new Refuse('field:current-member');
    const v = off >= QUEST_LO && off <= QUEST_HI ? this.sym(st, 'quest', { k, off }) : this.sym(st, 'field', { k, off });
    st.fields.set(key, v);
    return v;
  }
  private writeField(st: St, k: number, off: number, v: Byte) {
    if (k < 0) throw new Refuse('field:current-member');
    st.fields.set(this.fieldKey(k, off), v);
    if (off >= QUEST_LO && off <= QUEST_HI) this.eff(st, { e: 'quest', k, off, v });
    else throw new Refuse(`field-write:${off.toString(16)}`);
  }
  /** effective address: a constant, a member field, or an indexed constant table (a function of one input) */
  private ea(st: St, o: Extract<Opnd, { k: 'm' }>): { a: number } | { k: number; off: number } | { s: number; t: Uint16Array } {
    if (o.seg === 'e' || o.seg === 'c') { /* checked by callers */ }
    const parts: [Byte, Byte][] = [];
    if (o.base !== null) {
      const idx: number[][] = [[3, 6], [3, 7], [5, 6], [5, 7], [6], [7], [5], [3]];
      for (const r of idx[o.base]) parts.push([st.regs[r * 2], st.regs[r * 2 + 1]]);
    }
    let c = o.disp, ptr: { k: number; off: number } | null = null, sym: { s: number; t: Uint16Array } | null = null;
    for (const [lo, hi] of parts) {
      if (isC(lo) && isC(hi)) { c += lo.c | (hi.c << 8); continue; }
      if ('pb' in lo && 'pb' in hi && lo.pb === hi.pb && lo.hi === 0 && hi.hi === 1 && lo.off === hi.off && !ptr) { ptr = { k: lo.pb, off: lo.off }; continue; }
      const w = this.word(lo, hi);
      if (w && !sym) { sym = w; continue; }
      throw new Refuse('address');
    }
    if (ptr && sym) throw new Refuse('address');
    if (ptr) return { k: ptr.k, off: (ptr.off + c) & 0xffff };
    if (sym) { const t = new Uint16Array(256); for (let v = 0; v < 256; v++) t[v] = (sym.t[v] + c) & 0xffff; return { s: sym.s, t }; }
    return { a: c & 0xffff };
  }
  /** two bytes as a 16-bit function of one input (or a constant), else null */
  private word(lo: Byte, hi: Byte): { s: number; t: Uint16Array } | null {
    const s = isS(lo) ? lo.s : isS(hi) ? hi.s : -1;
    if (s < 0) return null;
    if ((isS(lo) && lo.s !== s) || (isS(hi) && hi.s !== s) || !(isC(lo) || isS(lo)) || !(isC(hi) || isS(hi))) return null;
    const t = new Uint16Array(256);
    for (let v = 0; v < 256; v++) t[v] = (isC(lo) ? lo.c : lo.t[v]) | ((isC(hi) ? hi.c : hi.t[v]) << 8);
    return { s, t };
  }
  private rdOp(st: St, o: Opnd, w: boolean): [Byte, Byte] | Byte {
    if (o.k === 'r') return this.getR(st, { r: o.r, w });
    if (o.k === 'i') return w ? [C(o.v), C(o.v >> 8)] : C(o.v);
    if (o.k === 's') { if (o.s === 3 || o.s === 0 || o.s === 2) return [C(0x7b), C(0x20)]; return [C(0), C(0x10)]; }
    if (o.seg === 'c') {
      const e = this.ea(st, o);
      if (!('a' in e)) throw new Refuse('cs-address');
      const one = (a: number) => { guardCs(this.ctx.name, a); return C(this.code(a)); };
      return w ? [one(e.a), one(e.a + 1)] : one(e.a);
    }
    if (o.seg === 'e') throw new Refuse('es');
    const e = this.ea(st, o);
    if ('a' in e) return w ? [this.readMem(st, e.a), this.readMem(st, e.a + 1)] : this.readMem(st, e.a);
    if ('k' in e) return w ? [this.readField(st, e.k, e.off), this.readField(st, e.k, e.off + 1)] : this.readField(st, e.k, e.off);
    // indexed read of constant bytes: a function of the same input
    const d = st.doms.get(e.s)!;
    const at = (delta: number): Byte => {
      const t = new Uint8Array(256);
      for (let v = 0; v < 256; v++) {
        if (!d[v]) continue;
        const a = (e.t[v] + delta) & 0xffff;
        guardDs(this.ctx.name, a);
        if (st.mem.has(a) || !this.inOd(a) || this.ctx.writable.has(a)) {
          // not a constant table: fork on the index (at most a few distinct addresses)
          throw new Fork(e.s, this.partsOf(d, e.t));
        }
        t[v] = a - OVR_DATA < this.ctx.ovr.dsz ? this.ctx.ovr.data[a - OVR_DATA] : 0;
      }
      return { s: e.s, t };
    };
    return w ? [at(0), at(1)] : at(0);
  }
  private partsOf(d: Uint8Array, t: Uint16Array | Uint8Array): Uint8Array[] {
    const m = new Map<number, Uint8Array>();
    for (let v = 0; v < 256; v++) if (d[v]) { let p = m.get(t[v]); if (!p) m.set(t[v], (p = new Uint8Array(256))); p[v] = 1; }
    if (m.size > 24) throw new Refuse('many-addresses');
    if (m.size === 1) throw new Refuse('address-fork');
    return [...m.values()];
  }
  private wrOp(st: St, o: Opnd, w: boolean, v: [Byte, Byte] | Byte) {
    if (o.k === 'r') { this.setR(st, { r: o.r, w }, v); return; }
    if (o.k === 's') { const [lo, hi] = v as [Byte, Byte]; if (!(isC(lo) && isC(hi) && lo.c === 0x7b && hi.c === 0x20)) throw new Refuse('segment'); return; }
    if (o.k !== 'm' || o.seg === 'c' || o.seg === 'e') throw new Refuse('write-seg');
    const e = this.ea(st, o);
    if ('s' in e) throw new Fork(e.s, this.partsOf(st.doms.get(e.s)!, e.t));
    const bytes = w ? (v as [Byte, Byte]) : [v as Byte];
    bytes.forEach((b, i) => { if ('a' in e) this.writeMem(st, e.a + i, b); else this.writeField(st, e.k, e.off + i, b); });
  }
  private code(a: number): number {
    const o = this.ctx.ovr;
    if (a < OVR_CODE || a >= OVR_CODE + o.csz) throw new Refuse('code-outside');
    return o.code[a - OVR_CODE];
  }
  private pushW(st: St, lo: Byte, hi: Byte) { st.sp = (st.sp - 2) & 0xffff; st.mem.set(st.sp, lo); st.mem.set(st.sp + 1, hi); }
  private popW(st: St): [Byte, Byte] { const v: [Byte, Byte] = [st.mem.get(st.sp) ?? U('stack'), st.mem.get(st.sp + 1) ?? U('stack')]; st.sp = (st.sp + 2) & 0xffff; return v; }

  // ---- arithmetic over bytes / words: constants and functions of one input ----
  /** run `f` over the values of the inputs (at most one symbolic input); null when the inputs mix two inputs or are unknown */
  private lift1<T>(ins: (Byte | Bit)[], f: (vals: number[]) => T): { c: T } | { s: number; t: T[] } | null {
    let s = -1;
    for (const b of ins) { if (isS(b)) { if (s >= 0 && b.s !== s) return null; s = b.s; } else if (!isC(b)) return null; }
    if (s < 0) return { c: f(ins.map(b => (b as { c: number }).c)) };
    const t: T[] = new Array(256);
    for (let v = 0; v < 256; v++) t[v] = f(ins.map(b => (isC(b) ? b.c : (b as { t: Uint8Array }).t[v])));
    return { s, t };
  }
  private toByte(r: { c: number } | { s: number; t: number[] } | null, why: string): Byte {
    if (!r) return U(why);
    if ('c' in r) return C(r.c);
    return { s: r.s, t: Uint8Array.from(r.t, x => x & 0xff) };
  }
  private toBit(r: { c: number } | { s: number; t: number[] } | null, why: string): Bit {
    if (!r) return { u: why };
    if ('c' in r) return { c: r.c ? 1 : 0 };
    return { s: r.s, t: Uint8Array.from(r.t, x => (x ? 1 : 0)) };
  }
  /** an ALU op on bytes or words: [result bytes, flags]; opName as x86 */
  private alu(st: St, op: string, a: Byte[], b: Byte[], w: boolean): Byte[] {
    const n = w ? 2 : 1, mask = w ? 0xffff : 0xff, top = w ? 0x8000 : 0x80;
    // pointer arithmetic: a member pointer word plus / minus a constant
    if (w && 'pb' in a[0] && 'pb' in a[1] && (op === 'add' || op === 'sub') && isC(b[0]) && isC(b[1])) {
      const d = (b[0].c | (b[1].c << 8)) * (op === 'add' ? 1 : -1), p = a[0] as { pb: number; off: number };
      return [{ pb: p.pb, hi: 0, off: (p.off + d) & 0xffff }, { pb: p.pb, hi: 1, off: (p.off + d) & 0xffff }];
    }
    // logic ops work byte by byte (no carry between bytes): an AND with 0 / an OR with 0xFF is a constant whatever the other byte holds
    if (op === 'and' || op === 'test' || op === 'or' || op === 'xor') {
      const out: Byte[] = [];
      for (let k = 0; k < n; k++) {
        const x = a[k], y = b[k];
        if ((op === 'and' || op === 'test') && ((isC(y) && y.c === 0) || (isC(x) && x.c === 0))) { out.push(C(0)); continue; }
        if (op === 'or' && ((isC(y) && y.c === 0xff) || (isC(x) && x.c === 0xff))) { out.push(C(0xff)); continue; }
        if ((op === 'and' || op === 'test') && isC(y) && y.c === 0xff && !isC(x) && !isS(x)) { out.push(x); continue; }
        if (op === 'or' && isC(y) && y.c === 0 && !isC(x) && !isS(x)) { out.push(x); continue; }
        out.push(this.toByte(this.lift1([x, y], v => (op === 'or' ? v[0] | v[1] : op === 'xor' ? v[0] ^ v[1] : v[0] & v[1])), 'logic'));
      }
      const zf = this.toBit(this.lift1(out, v => (v.every(q => q === 0) ? 1 : 0)), 'flags');
      const sf = this.toBit(this.lift1([out[n - 1]], v => (v[0] & 0x80 ? 1 : 0)), 'flags');
      st.flags = { cf: { c: 0 }, of: { c: 0 }, zf, sf };
      return out;
    }
    const cin: Byte | Bit = op === 'adc' || op === 'sbb' ? st.flags.cf : { c: 0 };
    const ins: (Byte | Bit)[] = [...a.slice(0, n), ...b.slice(0, n), cin];
    let s = -1;
    for (const q of ins) { if (isS(q)) { if (s >= 0 && q.s !== s) { s = -2; break; } s = q.s; } else if (!isC(q)) { s = -2; break; } }
    if (s === -2) {
      st.flags = { cf: { u: 'flags' }, of: { u: 'flags' }, zf: { u: 'flags' }, sf: { u: 'flags' } };
      return w ? [U('alu'), U('alu')] : [U('alu')];
    }
    const N = s < 0 ? 1 : 256;
    const R = new Uint16Array(N), CF = new Uint8Array(N), OF = new Uint8Array(N), ZF = new Uint8Array(N), SF = new Uint8Array(N);
    const val = (q: Byte | Bit, v: number) => (isC(q) ? q.c : (q as { t: Uint8Array }).t[v]);
    const adc = op === 'adc', sbb = op === 'sbb', add = op === 'add' || adc, sub = op === 'sub' || op === 'cmp' || sbb;
    if (!add && !sub) throw new Refuse('alu:' + op);
    for (let v = 0; v < N; v++) {
      const x = w ? val(ins[0], v) | (val(ins[1], v) << 8) : val(ins[0], v), y = w ? val(ins[n], v) | (val(ins[n + 1], v) << 8) : val(ins[n], v), c = val(ins[2 * n], v);
      let r: number;
      if (add) { const rr = x + y + (adc ? c : 0); r = rr & mask; CF[v] = rr > mask ? 1 : 0; OF[v] = ((x ^ r) & (y ^ r) & top) ? 1 : 0; }
      else { const rr = x - y - (sbb ? c : 0); r = rr & mask; CF[v] = rr < 0 ? 1 : 0; OF[v] = ((x ^ y) & (x ^ r) & top) ? 1 : 0; }
      R[v] = r; ZF[v] = r === 0 ? 1 : 0; SF[v] = (r & top) ? 1 : 0;
    }
    const bit = (t: Uint8Array): Bit => (s < 0 ? { c: t[0] } : { s, t });
    st.flags = { cf: bit(CF), of: bit(OF), zf: bit(ZF), sf: bit(SF) };
    const lo = new Uint8Array(N), hi = new Uint8Array(N);
    for (let v = 0; v < N; v++) { lo[v] = R[v] & 0xff; hi[v] = R[v] >> 8; }
    const byte = (t: Uint8Array): Byte => (s < 0 ? C(t[0]) : { s, t });
    return w ? [byte(lo), byte(hi)] : [byte(lo)];
  }
  private asArr(v: [Byte, Byte] | Byte): Byte[] { return Array.isArray(v) ? v : [v]; }
  private cond(st: St, cc: number): Bit {
    const f = st.flags;
    const not = (b: Bit): Bit => this.toBit(this.lift1([b], v => (v[0] ? 0 : 1)), 'cond');
    const or = (a: Bit, b: Bit): Bit => this.toBit(this.lift1([a, b], v => v[0] | v[1]), 'cond');
    const ne = (a: Bit, b: Bit): Bit => this.toBit(this.lift1([a, b], v => (v[0] !== v[1] ? 1 : 0)), 'cond');
    let p: Bit;
    switch (cc & 14) {
      case 0: p = f.of; break; case 2: p = f.cf; break; case 4: p = f.zf; break; case 6: p = or(f.cf, f.zf); break;
      case 8: p = f.sf; break; case 12: p = ne(f.sf, f.of); break; case 14: p = or(f.zf, ne(f.sf, f.of)); break;
      default: throw new Refuse('parity');
    }
    return cc & 1 ? not(p) : p;
  }

  // ---- one instruction; a leaf ends the path ----
  private step(st: St): Leaf | Node | null {
    if (++st.steps > this.lim.steps) throw new Refuse('steps');
    if (++this.total > this.lim.total) throw new Refuse('paths');
    const v = (st.visits.get(st.pc) ?? 0) + 1;
    st.visits.set(st.pc, v);
    if (v > this.lim.visits) throw new Refuse('loop');
    this.lastPc = st.pc;
    const i: Insn = decode(a => { guardCs(this.ctx.name, a); return this.code(a); }, st.pc);
    this.insns.add(i.addr);
    const fall = (st.pc + i.len) & 0xffff;
    st.pc = fall;
    const W = i.w;
    switch (i.op) {
      case 'mov': { this.wrOp(st, i.dst!, W, this.rdOp(st, i.src!, W)); return null; }
      case 'lea': {
        const e = this.ea(st, i.src as Extract<Opnd, { k: 'm' }>);
        if (!('a' in e)) throw new Refuse('lea');
        this.setR(st, { r: (i.dst as { r: number }).r, w: true }, [C(e.a), C(e.a >> 8)]); return null;
      }
      case 'xchg': { const a = this.rdOp(st, i.dst!, W), b = this.rdOp(st, i.src!, W); this.wrOp(st, i.dst!, W, b); this.wrOp(st, i.src!, W, a); return null; }
      case 'add': case 'adc': case 'sub': case 'sbb': case 'and': case 'or': case 'xor': case 'cmp': case 'test': {
        const a = this.asArr(this.rdOp(st, i.dst!, W)), b = this.asArr(this.rdOp(st, i.src!, W));
        // xor r, r / sub r, r = 0 whatever r holds
        if ((i.op === 'xor' || i.op === 'sub') && i.dst!.k === 'r' && i.src!.k === 'r' && (i.dst as { r: number }).r === (i.src as { r: number }).r) {
          const z = W ? [C(0), C(0)] : [C(0)];
          st.flags = { cf: { c: 0 }, of: { c: 0 }, zf: { c: 1 }, sf: { c: 0 } };
          this.wrOp(st, i.dst!, W, W ? (z as [Byte, Byte]) : z[0]); return null;
        }
        const r = this.alu(st, i.op, a, b, W);
        if (i.op !== 'cmp' && i.op !== 'test') this.wrOp(st, i.dst!, W, W ? (r as [Byte, Byte]) : r[0]);
        return null;
      }
      case 'inc': case 'dec': {
        const cf = st.flags.cf;
        const a = this.asArr(this.rdOp(st, i.dst!, W));
        const r = this.alu(st, i.op === 'inc' ? 'add' : 'sub', a, W ? [C(1), C(0)] : [C(1)], W);
        st.flags.cf = cf;
        this.wrOp(st, i.dst!, W, W ? (r as [Byte, Byte]) : r[0]); return null;
      }
      case 'not': case 'neg': {
        const a = this.asArr(this.rdOp(st, i.dst!, W));
        const r = i.op === 'neg' ? this.alu(st, 'sub', W ? [C(0), C(0)] : [C(0)], a, W) : a.map(b => this.toByte(this.lift1([b], x => ~x[0] & 0xff), 'not'));
        this.wrOp(st, i.dst!, W, W ? (r as [Byte, Byte]) : r[0]); return null;
      }
      case 'shl': case 'sal': case 'shr': case 'sar': case 'rol': case 'ror': case 'rcl': case 'rcr': {
        const nB = this.rdOp(st, i.src!, false) as Byte;
        const n = this.need(st, nB, 'shift-count') & 31;
        const a = this.asArr(this.rdOp(st, i.dst!, W));
        const bits = W ? 16 : 8, mask = W ? 0xffff : 0xff, top = 1 << (bits - 1);
        const useCf = i.op === 'rcl' || i.op === 'rcr';
        const res = this.lift1([...a, useCf ? st.flags.cf : { c: 0 }], vals => {
          let x = W ? vals[0] | (vals[1] << 8) : vals[0], cf = vals[W ? 2 : 1];
          for (let k = 0; k < n; k++) {
            switch (i.op) {
              case 'rol': { const c = (x & top) ? 1 : 0; x = ((x << 1) | c) & mask; cf = c; break; }
              case 'ror': { const c = x & 1; x = ((x >> 1) | (c ? top : 0)) & mask; cf = c; break; }
              case 'rcl': { const c = (x & top) ? 1 : 0; x = ((x << 1) | cf) & mask; cf = c; break; }
              case 'rcr': { const c = x & 1; x = ((x >> 1) | (cf ? top : 0)) & mask; cf = c; break; }
              case 'shl': case 'sal': cf = (x & top) ? 1 : 0; x = (x << 1) & mask; break;
              case 'shr': cf = x & 1; x >>= 1; break;
              default: cf = x & 1; x = (x >> 1) | (x & top);
            }
          }
          return [x, cf, x === 0 ? 1 : 0, (x & top) ? 1 : 0];
        });
        const pick = (k: number): { c: number } | { s: number; t: number[] } | null => (res === null ? null : 'c' in res ? { c: res.c[k] } : { s: res.s, t: res.t.map(q => q[k]) });
        if (n > 0) {
          st.flags.cf = this.toBit(pick(1), 'shift');
          if (i.op.startsWith('s')) { st.flags.zf = this.toBit(pick(2), 'shift'); st.flags.sf = this.toBit(pick(3), 'shift'); }
        }
        const r = pick(0);
        if (W) {
          const lo = r === null ? null : 'c' in r ? { c: r.c & 0xff } : { s: r.s, t: r.t.map(q => q & 0xff) };
          const hi = r === null ? null : 'c' in r ? { c: r.c >> 8 } : { s: r.s, t: r.t.map(q => q >> 8) };
          this.wrOp(st, i.dst!, true, [this.toByte(lo, 'shift'), this.toByte(hi, 'shift')]);
        } else this.wrOp(st, i.dst!, false, this.toByte(r, 'shift'));
        return null;
      }
      case 'cbw': { const al = st.regs[0]; st.regs[1] = this.toByte(this.lift1([al], v => (v[0] & 0x80 ? 0xff : 0)), 'cbw'); return null; }
      case 'clc': st.flags.cf = { c: 0 }; return null;
      case 'stc': st.flags.cf = { c: 1 }; return null;
      case 'cmc': st.flags.cf = this.toBit(this.lift1([st.flags.cf], v => 1 - v[0]), 'cmc'); return null;
      case 'cld': case 'nop': case 'cli': case 'sti': return null;
      case 'push': { const v2 = this.rdOp(st, i.src!, true) as [Byte, Byte]; this.pushW(st, v2[0], v2[1]); return null; }
      case 'pop': { const v2 = this.popW(st); this.wrOp(st, i.dst!, true, v2); return null; }
      case 'pushf': case 'popf': throw new Refuse('flags-stack');
      case 'jcc': return this.branch(st, this.cond(st, i.cc!), i.target!, fall);
      case 'loop': {
        const cx = this.alu(st, 'sub', [st.regs[2], st.regs[3]], [C(1), C(0)], true);
        st.regs[2] = cx[0]; st.regs[3] = cx[1];
        const z = this.need(st, this.toBit(this.lift1([cx[0], cx[1]], v => (v[0] | v[1]) !== 0 ? 1 : 0), 'loop'), 'loop');
        st.pc = z ? i.target! : fall; return null;
      }
      case 'jmp': case 'call': {
        const t = i.target!;
        if (t >= OVR_CODE && t < OVR_CODE + this.ctx.ovr.csz) {
          if (i.op === 'call') this.pushW(st, { rb: fall, hi: 0 }, { rb: fall, hi: 1 });
          st.pc = t; return null;
        }
        return this.helper(st, t, i.op === 'jmp');
      }
      case 'ret': {
        const [lo, hi] = this.popW(st);
        if (i.src) st.sp = (st.sp + (i.src as { v: number }).v) & 0xffff;
        if (!('rb' in lo) || !('rb' in hi) || lo.rb !== hi.rb) throw new Refuse('ret');
        if (lo.rb < 0) return lo.rb === RET_DISP ? { t: 'end', al: st.regs[0] } : { t: 'end' };
        st.pc = lo.rb; return null;
      }
      case 'movs': case 'stos': case 'lods': return this.strOp(st, i);
      case 'mul': case 'div': {
        const a = this.rdOp(st, i.src!, W);
        const vals = [...this.asArr(a), st.regs[0], st.regs[1], st.regs[4], st.regs[5]].map(b => this.need(st, b, i.op));
        const x = W ? vals[0] | (vals[1] << 8) : vals[0], ax = vals[W ? 2 : 1] | (vals[W ? 3 : 2] << 8), dx = vals[W ? 4 : 3] | (vals[W ? 5 : 4] << 8);
        if (i.op === 'mul') {
          if (W) { const r = ax * x; st.regs[0] = C(r); st.regs[1] = C(r >> 8); st.regs[4] = C(r >>> 16); st.regs[5] = C(r >>> 24); }
          else { const r = (ax & 255) * x; st.regs[0] = C(r); st.regs[1] = C(r >> 8); }
        } else {
          if (x === 0) throw new Refuse('div0');
          if (W) { const nn = dx * 65536 + ax; st.regs[0] = C(Math.floor(nn / x)); st.regs[1] = C(Math.floor(nn / x) >> 8); st.regs[4] = C(nn % x); st.regs[5] = C((nn % x) >> 8); }
          else { st.regs[0] = C(Math.floor(ax / x)); st.regs[1] = C(ax % x); }
        }
        st.flags = { cf: { u: 'mul' }, of: { u: 'mul' }, zf: { u: 'mul' }, sf: { u: 'mul' } };
        return null;
      }
      default: throw new Refuse('insn:' + i.op);
    }
  }
  private strOp(st: St, i: Insn): Leaf | null {
    const W = i.w, n = W ? 2 : 1;
    const reg = (r: number) => this.need(st, st.regs[r * 2], 'str') | (this.need(st, st.regs[r * 2 + 1], 'str') << 8);
    let cx = i.rep ? reg(1) : 1;
    if (cx > 256) throw new Refuse('rep');
    while (cx-- > 0) {
      if (i.op === 'movs') { const si = reg(6), di = reg(7); for (let k = 0; k < n; k++) this.writeMem(st, di + k, this.readMem(st, si + k)); st.regs[12] = C(si + n); st.regs[13] = C((si + n) >> 8); st.regs[14] = C(di + n); st.regs[15] = C((di + n) >> 8); }
      else if (i.op === 'stos') { const di = reg(7); for (let k = 0; k < n; k++) this.writeMem(st, di + k, st.regs[k]); st.regs[14] = C(di + n); st.regs[15] = C((di + n) >> 8); }
      else { const si = reg(6); for (let k = 0; k < n; k++) st.regs[k] = this.readMem(st, si + k); st.regs[12] = C(si + n); st.regs[13] = C((si + n) >> 8); }
    }
    if (i.rep) { st.regs[2] = C(0); st.regs[3] = C(0); }
    return null;
  }

  /** a call / jump into MM.EXE: the helper's effect; a terminal helper ends the path; a jump to a helper returns to the caller after it */
  private helper(st: St, t: number, tail: boolean): Leaf | null {
    const word = (a: number) => this.need(st, this.readMem(st, a), 'text') | (this.need(st, this.readMem(st, a + 1), 'text') << 8);
    const after = (): Leaf | null => {
      if (!tail) return null;
      const [lo, hi] = this.popW(st);
      if (!('rb' in lo) || !('rb' in hi) || lo.rb !== hi.rb) throw new Refuse('ret');
      if (lo.rb < 0) return lo.rb === RET_DISP ? { t: 'end', al: st.regs[0] } : { t: 'end' };
      st.pc = lo.rb; return null;
    };
    if (UI_HELPERS.has(t)) { this.clobber(st); return after(); }
    switch (t) {
      case H.stanp: case H.stanp2: case H.ph2: case H.ptext: {
        const a = word(G.text);
        if (t === H.stanp || t === H.stanp2) this.eff(st, { e: 'sound', id: 2 });
        this.eff(st, { e: 'text', addr: a, clear: t === H.stanp || t === H.stanp2 });
        this.clobber(st); return after();
      }
      case H.ph2one: {
        // `ph2one` CODE+0x40D6: AL (+ NUL) to DS:3C0E, the text pointer to it, then `ph2`: one character (a constant here; an echoed key is refused)
        const c = this.need(st, st.regs[0], 'char');
        this.eff(st, { e: 'text', addr: 0x3c0e, clear: false, chars: [c] });
        this.clobber(st); return after();
      }
      case H.noises: case H.dosound: {
        const id = isC(st.regs[0]) ? st.regs[0].c : -1;
        if (id >= 0) this.eff(st, { e: 'sound', id: t === H.dosound ? 0x100 | id : id });
        this.clobber(st); return after();
      }
      case H.wait_: {
        // a key wait reached again with only text / sound since the last one on this path: a retry (the accepted set excludes the key values that led here)
        const k = st.keyAt.get(st.pc * 0x10000 + st.sp);
        if (k && st.hard <= k.n) return { t: 'retry', s: k.s };
        const b = this.sym(st, 'key');
        st.keyAt.set(st.pc * 0x10000 + st.sp, { n: st.ser, s: (b as { s: number }).s });
        this.clobber(st); st.regs[0] = b; st.regs[1] = U('key-ah');
        return after();
      }
      case H.random: {
        let n = this.need(st, st.regs[0], 'random-n');
        if (n === 0) n = 2;
        const b = this.sym(st, 'rand', { n });
        this.clobber(st); st.regs[0] = b; st.regs[1] = U('rand-ah');
        return after();
      }
      case H.erase: this.eff(st, { e: 'erase' }); this.clobber(st); return after();
      case H.encountr: {
        for (const a of st.globW) if (FIXED_FIGHT(a)) throw new Refuse('fixed-fight');
        return { t: 'fight' };
      }
      case H.loadnext: {
        const al = this.need(st, st.regs[0], 'loadnext'), bl = this.need(st, st.regs[6], 'loadnext');
        const bp = this.need(st, st.regs[10], 'loadnext') | (this.need(st, st.regs[11], 'loadnext') << 8);
        const x = this.need(st, this.readMem(st, G.x), 'x'), y = this.need(st, this.readMem(st, G.y), 'y');
        const screen = this.ctx.screenOf(al, bl, bp);
        if (screen === null) throw new Refuse('loadnext-key');
        this.checkGlobals(st);
        return { t: 'goto', screen, x, y, key: [al, bl, bp] };
      }
      case H.draw: {
        if (!st.globW.has(G.x) && !st.globW.has(G.y)) { this.checkGlobals(st); return { t: 'end' }; }
        const x = this.need(st, this.readMem(st, G.x), 'x'), y = this.need(st, this.readMem(st, G.y), 'y');
        this.checkGlobals(st);
        return { t: 'move', x, y };
      }
      case H.wait1: this.checkGlobals(st); return { t: 'end' };
      case H.inwait: this.checkGlobals(st); return { t: 'end', al: st.regs[0] };
      default:
        if (SERVICE_OF[t] !== undefined) { this.checkGlobals(st); return { t: 'service', sel: SERVICE_OF[t], helper: t }; }
        throw new Refuse(`helper:${t.toString(16)}`);
    }
  }
  /** a global written with an effect the translation does not carry (R3) refuses the handler */
  private checkGlobals(st: St) {
    for (const a of st.globW) if (!QUIET_GLOBALS.has(a)) throw new Refuse(`global-write:${a.toString(16)}`);
  }
}
/** od addresses the overlay's code writes (a static scan of every decodable instruction start reached from the handlers): the screen scratch */
export function writableOd(ovr: Ovr, starts: number[], name: string): Set<number> {
  const out = new Set<number>(), seen = new Set<number>(), work = [...starts];
  const fetch = (a: number) => { guardCs(name, a); if (a < OVR_CODE || a >= OVR_CODE + ovr.csz) throw new DecodeError('outside'); return ovr.code[a - OVR_CODE]; };
  while (work.length) {
    let a = work.pop()!;
    for (;;) {
      if (seen.has(a) || a < OVR_CODE || a >= OVR_CODE + ovr.csz) break;
      seen.add(a);
      let i: Insn;
      try { i = decode(fetch, a); } catch { break; }
      const d = i.dst;
      if (d && d.k === 'm' && i.op !== 'cmp' && i.op !== 'test' && d.disp >= OVR_DATA) {
        // a direct write, or an indexed one (the table's whole span is scratch: up to 256 bytes from the displacement)
        if (d.base === null) { out.add(d.disp); if (i.w) out.add(d.disp + 1); }
        else for (let k = 0; k < 256; k++) out.add((d.disp + k) & 0xffff);
      }
      if (i.op === 'stos' || i.op === 'movs') for (let k = OVR_DATA; k < OVR_DATA + ovr.dsz + ovr.bss; k++) out.add(k);
      if (i.target !== undefined && i.target >= OVR_CODE) work.push(i.target);
      if (i.op === 'jmp' || i.op === 'ret' || i.op === 'retf' || i.op === 'jmpi') break;
      a = (a + i.len) & 0xffff;
    }
  }
  // bss is zeroed at every load: always scratch
  for (let k = OVR_DATA + ovr.dsz; k < OVR_DATA + ovr.dsz + ovr.bss; k++) out.add(k);
  return out;
}
