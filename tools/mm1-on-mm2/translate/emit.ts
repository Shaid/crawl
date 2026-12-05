/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.1, 2.6): the emitter. Lifted IR (lift.ts) -> one MM2 event-script segment (rules7's opcodes,
 * MM2 game-rules 16) plus remake-only extension calls `0D x` (x >= 0x80 = entry x - 0x80 of the screen's extension table, run by the engine's hook H1).
 *
 * Native opcodes used: 01 text, 07 wait for Space, 09 yes / no, 0C map transition, 0E town service, 0F end, 10 / 11 skip n tokens if cond != 0 / == 0,
 * 12 set fight (R3: fixed fights), 13 random fight, 14 end and clear the cell's event bit, 1B cond < n -> 0, 1C cond = rand(1, n). Everything else is an extension call (EXT below).
 * MM2 scripts have no backward jump: a test is `<cond>; 11 |yes|; yes...; no...`, and every branch ends in a terminal opcode (the tree's leaves), so no
 * jump over `no` is needed (R3: a `yes` too long for a skip swaps with `no` under the opposite skip). R3: extension tables are paged (`0D F0+p`),
 * entries in a row are batched into one MULTI call. A value the script needs after another opcode changed the condition byte is kept in an extension register (STORE / TEST).
 * No operand byte may be 0xFF (rules7 skips a handler's preceding segments by counting 0xFF bytes): such operands go through an extension call.
 */
import { mm1MonsterIndex, mm2FightSlots } from '../tables/monsters.ts';
/** extension registers (ext.ts REGS_N; kept here so the emitter does not import the host) */
export const REGS_N = 0x100;
import { xencode, xsyms } from './expr.ts';
import { INWAIT_KEYS, type Lifted, type Node, type Sym, type Byte, type Leaf } from './lift.ts';

/** extension op numbers (the host is tools/mm1-on-mm2/ext.ts) */
export const EXT = {
  STORE: 1, TEST: 2, KEY: 3, LOAD: 4, ODGET: 5, ODSET: 6, QGET: 7, QSET: 8, ERASE: 9, GOTO: 10, LOG: 11, RAND: 12,
  FIGHT: 13, EVAL: 14, FGET: 15, FSET: 16, INSET: 17, MULTI: 18, CSET: 19, SEARCH: 20, XGATE: 21, ENDING: 22,
} as const;
/** LOAD sources */
export const SRC_NPARTY = 0;
/** an extension table entry: op and integer arguments */
export type ExtEntry = number[];
/** extension call numbers (`0D x`, x >= 0x80): x = 0x80 + i calls entry page * EXT_PAGE + i of the screen's table; x = EXT_PAGE_OP + p selects page p
 *  (kept in the extension state; the emitter selects the page before the first call of a script and whenever it changes) */
export const EXT_PAGE = 0x70, EXT_PAGE_OP = 0xf0, EXT_PAGES = 0xff - EXT_PAGE_OP;

/** MM2 token lengths of the native opcodes this emitter uses (the user's table A4-27848 must agree: checked by the builder at load) */
export const TOKEN_LEN: Record<number, number> = { 0x01: 2, 0x02: 2, 0x07: 1, 0x09: 1, 0x0c: 3, 0x0d: 2, 0x0e: 2, 0x0f: 1, 0x10: 2, 0x11: 2, 0x12: 13, 0x13: 11, 0x14: 1, 0x15: 4, 0x18: 5, 0x1b: 2, 0x1c: 2, 0x24: 3, 0x26: 1, 0x29: 1 };

/** what the emitter needs from the screen's record being built */
export interface EmitScope {
  /** string id of an MM1 text address (the builder copies the bytes from the user's files), or of literal MM1 characters (`ph2one`); null = no room */
  text(addr: number, chars?: number[]): number | null;
  /** extension entry -> its index in the screen's table (deduplicated per screen); null = the table is full */
  ext(e: ExtEntry): number | null;
  /** the screen the handler is on (same-screen moves) */
  screen: number;
  /** MM1 noises / dosound id -> MM2 sound id, or -1 (none) */
  sound(id: number): number;
}
export type EmitResult = { ok: true; bytes: number[]; tokens: number } | { ok: false; why: string };

class EmitFail extends Error {}
type Tok = number[];

const KEY_Y = 0x59, KEY_N = 0x4e;

interface KeyMap { kind: 'any' | 'yn' | 'set'; code: Int16Array; entry?: ExtEntry }

export function emit(l: Lifted, sc: EmitScope, o: { wrong?: 'skipOffByOne' } = {}): EmitResult {
  try {
    const e = new Emitter(l, sc, o.wrong);
    const toks = e.run();
    const bytes = toks.flat();
    if (bytes.some((b, i) => b === 0xff && !isOpcodeAt(toks, i))) throw new EmitFail('operand-ff');
    return { ok: true, bytes, tokens: toks.length };
  } catch (err) {
    if (err instanceof EmitFail) return { ok: false, why: err.message };
    throw err;
  }
}
function isOpcodeAt(toks: Tok[], i: number): boolean { let p = 0; for (const t of toks) { if (p === i) return true; p += t.length; if (p > i) return false; } return false; }

class Emitter {
  private l: Lifted;
  private sc: EmitScope;
  private wrong?: 'skipOffByOne';
  private keys = new Map<number, KeyMap>();
  private store = new Set<number>();
  private regs = new Map<number, number>();
  private used = new Set<number>();
  constructor(l: Lifted, sc: EmitScope, wrong?: 'skipOffByOne') { this.l = l; this.sc = sc; this.wrong = wrong; }

  run(): Tok[] {
    const tree = this.prune(this.l.tree, new Map());
    this.collect(tree);
    for (const s of this.l.syms) if (s.kind === 'key' && this.used.has(s.id)) this.keys.set(s.id, this.keyMap(tree, s));
    for (const s of this.l.syms) if (s.kind === 'key' && !this.keys.has(s.id)) this.keys.set(s.id, { kind: 'any', code: new Int16Array(256) });
    // emit until the set of values that need a register is stable (dry passes: nothing is added to the record's string / extension tables), then for real
    const real = this.sc;
    this.sc = { screen: real.screen, sound: real.sound, text: () => 0, ext: () => 0 };
    let stable = false;
    for (let pass = 0; pass < 4 && !stable; pass++) {
      const before = this.store.size;
      this.page = -1;
      this.node(tree, -1, new Map());
      stable = this.store.size === before;
    }
    this.sc = real;
    if (!stable) throw new EmitFail('store');
    this.page = -1;
    return this.node(tree, -1, new Map());
  }

  // ---- domains ----
  private dom0(s: Sym): Uint8Array {
    const d = new Uint8Array(256);
    if (s.kind === 'rand') for (let v = 1; v <= s.n!; v++) d[v] = 1;
    else if (s.kind === 'nparty') for (let v = 1; v <= 6; v++) d[v] = 1;
    else d.fill(1);
    return d;
  }
  /** the accepted values of a key: those that reach a leaf other than a retry */
  private accepted = new Map<number, Uint8Array>();
  private acc(s: number): Uint8Array {
    let a = this.accepted.get(s);
    if (a) return a;
    a = new Uint8Array(256);
    const bad = new Uint8Array(256);
    const walk = (n: Node) => {
      if (n.end.t === 'if' || n.end.t === 'ifx') { walk(n.end.yes); walk(n.end.no); return; }
      const d = n.dom?.get(s);
      if (!d) return;
      const into = n.end.t === 'retry' ? bad : a!;
      for (let v = 0; v < 256; v++) into[v] |= d[v];
    };
    walk(this.l.tree);
    for (let v = 0; v < 256; v++) if (a[v] && bad[v]) throw new EmitFail('key-retry-mixed');
    this.accepted.set(s, a);
    return a;
  }
  /** drop branches no value can take (a key's retry values are not accepted) */
  private prune(n: Node, cur: Map<number, Uint8Array>): Node {
    if (n.end.t === 'ifx') return { effs: n.effs, end: { t: 'ifx', x: n.end.x, yes: this.prune(n.end.yes, cur), no: this.prune(n.end.no, cur) } };
    if (n.end.t !== 'if') {
      if (n.end.t === 'retry') throw new EmitFail('retry-reachable');
      return n;
    }
    const s = n.end.s, sym = this.l.syms[s];
    let d = cur.get(s) ?? this.dom0(sym);
    if (sym.kind === 'key') { const a = this.acc(s); d = d.map((x, v) => x & a[v]); }
    const set = n.end.set;
    const yes = d.map((x, v) => x & set[v]);
    const no = d.map((x, v) => x & (1 - set[v]));
    const ny = yes.some(x => x), nn = no.some(x => x);
    const sub = (k: Uint8Array, child: Node) => { const m = new Map(cur); m.set(s, k); return this.prune(child, m); };
    if (ny && nn) return { effs: n.effs, end: { t: 'if', s, set: yes, yes: sub(yes, n.end.yes), no: sub(no, n.end.no) } };
    const only = ny ? sub(yes, n.end.yes) : sub(no, n.end.no);
    return { effs: [...n.effs, ...only.effs], end: only.end, dom: only.dom };
  }
  private collect(n: Node) {
    for (const e of n.effs) if (e.e === 'od' || e.e === 'quest' || e.e === 'field' || e.e === 'chest') {
      if ('s' in e.v) this.used.add(e.v.s);
      if ('x' in e.v) for (const q of xsyms(e.v.x)) this.used.add(q);
    }
    if (n.end.t === 'if') { this.used.add(n.end.s); this.collect(n.end.yes); this.collect(n.end.no); }
    if (n.end.t === 'ifx') { for (const q of xsyms(n.end.x)) this.used.add(q); this.collect(n.end.yes); this.collect(n.end.no); }
  }

  // ---- keys ----
  private keyMap(tree: Node, s: Sym): KeyMap {
    const A = this.acc(s.id);
    const preds: Uint8Array[] = [];
    const walk = (n: Node) => { if (n.end.t === 'if') { if (n.end.s === s.id) preds.push(n.end.set); walk(n.end.yes); walk(n.end.no); } else if (n.end.t === 'ifx') { walk(n.end.yes); walk(n.end.no); } };
    walk(tree);
    const cls = new Map<string, number[]>();
    for (let v = 0; v < 256; v++) if (A[v]) { const sig = preds.map(p => p[v]).join(''); const c = cls.get(sig); if (c) c.push(v); else cls.set(sig, [v]); }
    const code = new Int16Array(256).fill(-1);
    const nA = A.reduce((x, y) => x + y, 0);
    if (nA === 2 && A[KEY_Y] && A[KEY_N] && cls.size === 2) { code[KEY_Y] = 1; code[KEY_N] = 0; return { kind: 'yn', code }; }
    if (cls.size === 1 && nA === 256) return { kind: 'any', code: code.fill(0) };
    const groups = [...cls.values()];
    let other: number[] | null = null;
    if (nA > 16) {
      if (nA !== 256) throw new EmitFail('key-set');
      other = groups.reduce((a, b) => (b.length > a.length ? b : a));
    }
    const listed: [number, number][] = [];
    let c = 1;
    for (const g of groups) {
      if (g === other) { for (const v of g) code[v] = 0; continue; }
      for (const v of g) { listed.push([v, c]); code[v] = c; }
      c++;
    }
    if (listed.length > 24) throw new EmitFail('key-set');
    return { kind: 'set', code, entry: [EXT.KEY, other ? 1 : 0, listed.length, ...listed.map(x => x[0]), ...listed.map(x => x[1])] };
  }
  /** the value the script holds for an input (its code) */
  private codeOf(s: number, v: number): number {
    const k = this.keys.get(s);
    return k ? k.code[v] : v;
  }

  // ---- emission ----
  private reg(s: number): number {
    if (!this.store.has(s)) this.store.add(s);
    let r = this.regs.get(s);
    if (r === undefined) { r = this.regs.size; if (r >= REGS_N) throw new EmitFail('registers'); this.regs.set(s, r); }
    return r;
  }
  /** the page selected at this point of the script (-1 = unknown: the start of a script) */
  private page = -1;
  /** while emitting a node's effects: extension entries in a row become one MULTI call (fewer record bytes) */
  private batch: number[][] | null = null;
  private flush(): Tok[] {
    const b = this.batch;
    if (!b || !b.length) return [];
    this.batch = null;
    const t = this.x(b.length === 1 ? b[0] : [EXT.MULTI, ...b.flatMap(e => [e.length, ...e])]);
    this.batch = [];
    return t;
  }
  private x(e: number[]): Tok[] {
    if (this.batch) { this.batch.push(e); return []; }
    const id = this.sc.ext(e);
    if (id === null || id >= EXT_PAGE * EXT_PAGES) throw new EmitFail('ext-table');
    const p = Math.floor(id / EXT_PAGE), out: Tok[] = [];
    if (p !== this.page) { out.push([0x0d, EXT_PAGE_OP + p]); this.page = p; }
    out.push([0x0d, 0x80 + (id % EXT_PAGE)]);
    return out;
  }
  private node(n: Node, holds: number, cur: Map<number, Uint8Array>): Tok[] {
    const out: Tok[] = [];
    const effs = n.effs.slice();
    let erased = false;
    if (n.end.t === 'end' && effs.length && effs[effs.length - 1].e === 'erase') { effs.pop(); erased = true; }
    this.batch = [];
    for (const e of effs) {
      switch (e.e) {
        case 'text': {
          const k = this.sc.text(e.addr, e.chars);
          if (k === null || k >= 0xff) throw new EmitFail('text-room');
          out.push(...this.flush(), [0x01, k]);
          break;
        }
        case 'sound': { const id = this.sc.sound(e.id); if (id >= 0 && id < 0x80) out.push(...this.flush(), [0x0d, id]); break; }
        case 'erase': out.push(...this.x([EXT.ERASE])); break;
        case 'load': {
          const sym = this.l.syms[e.s];
          const t = this.load(sym);
          if (t === null) break;
          if (t.length) out.push(...this.flush(), ...t);
          holds = e.s;
          if (this.store.has(e.s)) out.push(...this.x([EXT.STORE, this.reg(e.s)]));
          break;
        }
        case 'od': out.push(...this.x([EXT.ODSET, e.addr, ...this.val(e.v)])); break;
        case 'quest': out.push(...this.x([EXT.QSET, e.k, e.off, ...this.val(e.v)])); break;
        case 'field': out.push(...this.x([EXT.FSET, e.k, e.off, ...this.val(e.v)])); break;
        case 'chest': out.push(...this.x([EXT.CSET, e.i, ...this.val(e.v)])); break;
      }
    }
    out.push(...this.flush());
    this.batch = null;
    if (n.end.t === 'ifx') {
      // a test of several inputs: the host evaluates the tree into the condition byte
      const test = this.x([EXT.EVAL, ...this.xcode(n.end.x)]);
      const p1 = this.page;
      const yes = this.node(n.end.yes, -1, cur);
      this.page = p1;
      const no = this.node(n.end.no, -1, cur);
      out.push(...test, ...this.arms(0x11, yes, no));
      return out;
    }
    if (n.end.t !== 'if') { out.push(...this.leaf(n.end, erased)); return out; }
    const s = n.end.s, sym = this.l.syms[s];
    const d = cur.get(s) ?? (sym.kind === 'key' ? this.acc(s) : this.dom0(sym));
    // the codes reachable here, and those for which the branch is taken
    const codes = new Set<number>(), yesC = new Set<number>(), noC = new Set<number>();
    for (let v = 0; v < 256; v++) if (d[v]) { const c = this.codeOf(s, v); codes.add(c); (n.end.set[v] ? yesC : noC).add(c); }
    for (const c of yesC) if (noC.has(c)) throw new EmitFail('key-class');
    const set = n.end.set;
    const yd = d.map((x, v) => x & set[v]), nd = d.map((x, v) => x & (1 - set[v]));
    const sub = (k: Uint8Array) => { const m = new Map(cur); m.set(s, k); return m; };
    let test: Tok[] = [], yesHolds = -1, noHolds = -1;
    const nonzero = [...codes].every(c => yesC.has(c) === (c !== 0));
    const zero = [...codes].every(c => yesC.has(c) === (c === 0));
    const ge = (() => { const ys = [...yesC], ns = [...noC]; if (!ys.length || yesC.has(0)) return -1; const t = Math.min(...ys); return ns.every(c => c < t) && t < 0xff ? t : -1; })();
    let skipOp = 0x11;
    if (holds === s && nonzero) { yesHolds = s; noHolds = s; }
    else if (holds === s && zero) { skipOp = 0x10; yesHolds = s; noHolds = s; }
    else if (holds === s && ge > 0) { test = [[0x1b, ge]]; yesHolds = s; }
    else if (holds === s) test = this.x([EXT.INSET, ...yesC]);   // the value is in the condition byte: test it there (no register)
    else test = this.x([EXT.TEST, this.reg(s), ...yesC]);
    const p1 = this.page;
    const yes = this.node(n.end.yes, yesHolds, sub(yd));
    this.page = p1;
    const no = this.node(n.end.no, noHolds, sub(nd));
    out.push(...test, ...this.arms(skipOp, yes, no));
    return out;
  }
  /** `skipOp |yes|; yes; no` (both arms end in a terminal); when `yes` is too long for a skip, the arms swap under the opposite skip */
  private arms(skipOp: number, yes: Tok[], no: Tok[]): Tok[] {
    const extra = this.wrong === 'skipOffByOne' ? 1 : 0;
    if (yes.length + extra <= 0xfe) return [[skipOp, yes.length + extra], ...yes, ...no];
    if (no.length + extra <= 0xfe) return [[skipOp ^ 1, no.length + extra], ...no, ...yes];
    throw new EmitFail('long-branch');
  }
  /** the opcodes that put input `s`'s code in the condition byte (null: nothing to emit, the value is never used) */
  private load(sym: Sym): Tok[] | null {
    if (sym.kind === 'key') {
      const k = this.keys.get(sym.id)!;
      if (k.kind === 'any') return [[0x07]];
      if (k.kind === 'yn') return [[0x09]];
      return this.x(k.entry!);
    }
    if (!this.used.has(sym.id)) {
      if (sym.kind === 'rand') return sym.n! < 0xff ? [[0x1c, sym.n!]] : this.x([EXT.RAND, sym.n!]);   // the draw still happens (the random stream)
      return null;
    }
    switch (sym.kind) {
      case 'rand': return sym.n! < 0xff ? [[0x1c, sym.n!]] : this.x([EXT.RAND, sym.n!]);
      case 'od': return this.x([EXT.ODGET, sym.addr!]);
      case 'quest': return this.x([EXT.QGET, sym.k!, sym.off!]);
      case 'nparty': return this.x([EXT.LOAD, SRC_NPARTY]);
      case 'field': return this.x([EXT.FGET, sym.k!, sym.off!]);
      default: throw new EmitFail(`field-read:${(sym.off ?? 0).toString(16)}`);
    }
  }
  /** an expression's postfix code (its inputs are kept in registers; a key's register holds its code, not the key: refused) */
  private xcode(x: import('./expr.ts').X): number[] {
    for (const q of xsyms(x)) if (this.l.syms[q].kind === 'key') throw new EmitFail('expr-key');
    return xencode(x, q => this.reg(q));
  }
  /** a written byte: [0, constant], [1, register, value by code 0..255] or [2, expression...] */
  private val(v: Byte): number[] {
    if ('c' in v) return [0, v.c];
    if ('x' in v) return [2, ...this.xcode(v.x)];
    if ('s' in v) {
      if (this.l.syms[v.s].kind === 'key') throw new EmitFail('write-from-key');
      return [1, this.reg(v.s), ...v.t];
    }
    throw new EmitFail('write-unknown');
  }
  private leaf(f: Leaf, erased: boolean): Tok[] {
    const pre: Tok[] = erased && f.t !== 'end' ? this.x([EXT.ERASE]) : [];
    switch (f.t) {
      case 'end':
        // a handler that leaves MM1's search key (0xD3) for `inwait` searches after the event: MM2's main loop does the same when an event leaves
        // A4-31052 = 0xFE (LAB_00FB tail, rules10 `loopTail`), extension SEARCH; other pending commands are refused (none in the retail set)
        if (f.al && 'c' in f.al && f.al.c === 0xd3) return [...this.x([EXT.SEARCH]), erased ? [0x14] : [0x0f]];
        if (f.al && 'c' in f.al && INWAIT_KEYS.has(f.al.c)) throw new EmitFail('pending-command:' + f.al.c.toString(16));
        return [erased ? [0x14] : [0x0f]];
      case 'goto': case 'move': {
        const screen = f.t === 'goto' ? f.screen : this.sc.screen, b = (f.y << 4) | f.x;
        if (screen < 0x40 && b !== 0xff) return [...pre, [0x0c, screen, b]];
        return [...pre, ...this.x([EXT.GOTO, screen, f.x, f.y]), [0x0f]];
      }
      case 'fight': {
        if (!f.fixed) return [...pre, [0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]];
        // a fixed fight: MM1's parameters into the extension state (FIGHT: flags, level total, the whole group), then MM2's set fight (0x12) with the
        // the R4 monster ids (tables/monsters.ts: record = MM1 index, 0 -> the mirror 0xE0), or the random fight when the handler gave no group (only flags)
        const fx = f.fixed, idx = fx.mons.map(([l, t]) => mm1MonsterIndex(l, t));
        if (idx.some(i => i < 0)) throw new EmitFail('fight-invalid');
        const info = this.x([EXT.FIGHT, fx.flags, fx.total, fx.mons.length, ...fx.mons.map(m => m[0]), ...fx.mons.map(m => m[1])]);
        if (!fx.mons.length) return [...pre, ...info, [0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]];
        return [...pre, ...info, [0x12, ...mm2FightSlots(idx)]];
      }
      case 'service': return [...pre, [0x0e, f.sel]];
      default: throw new EmitFail('leaf:' + f.t);
    }
  }
}
