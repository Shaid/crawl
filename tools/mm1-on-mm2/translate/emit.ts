/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.1, 2.6): the emitter. Lifted IR (lift.ts) -> one MM2 event-script segment (rules7's opcodes,
 * MM2 game-rules 16) plus remake-only extension calls `0D x` (x >= 0x80 = entry x - 0x80 of the screen's extension table, run by the engine's hook H1).
 *
 * Native opcodes used: 01 text, 07 wait for Space, 09 yes / no, 0C map transition, 0E town service, 0F end, 10 / 11 skip n tokens if cond != 0 / == 0,
 * 13 random fight, 14 end and clear the cell's event bit, 1B cond < n -> 0, 1C cond = rand(1, n). Everything else is an extension call (EXT below).
 * MM2 scripts have no backward jump: a test is `<cond>; 11 |yes|; yes...; no...`, and every branch ends in a terminal opcode (the tree's leaves), so no
 * jump over `no` is needed. A value the script needs after another opcode changed the condition byte is kept in an extension register (STORE / TEST).
 * No operand byte may be 0xFF (rules7 skips a handler's preceding segments by counting 0xFF bytes): such operands go through an extension call.
 */
import { INWAIT_KEYS, type Lifted, type Node, type Sym, type Byte, type Leaf } from './lift.ts';

/** extension op numbers (the host is tools/mm1-on-mm2/ext.ts) */
export const EXT = {
  STORE: 1, TEST: 2, KEY: 3, LOAD: 4, ODGET: 5, ODSET: 6, QGET: 7, QSET: 8, ERASE: 9, GOTO: 10, LOG: 11, RAND: 12,
} as const;
/** LOAD sources */
export const SRC_NPARTY = 0;
/** an extension table entry: op and integer arguments */
export type ExtEntry = number[];

/** MM2 token lengths of the native opcodes this emitter uses (the user's table A4-27848 must agree: checked by the builder at load) */
export const TOKEN_LEN: Record<number, number> = { 0x01: 2, 0x07: 1, 0x09: 1, 0x0c: 3, 0x0d: 2, 0x0e: 2, 0x0f: 1, 0x10: 2, 0x11: 2, 0x13: 11, 0x14: 1, 0x1b: 2, 0x1c: 2 };

/** what the emitter needs from the screen's record being built */
export interface EmitScope {
  /** string id of an MM1 text address (the builder copies the bytes from the user's files), or of literal MM1 characters (`ph2one`); null = no room */
  text(addr: number, chars?: number[]): number | null;
  /** extension entry -> its call number 0x80.. (deduplicated per screen); null = the table is full */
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
    this.sc = { screen: real.screen, sound: real.sound, text: () => 0, ext: () => 0x80 };
    let stable = false;
    for (let pass = 0; pass < 4 && !stable; pass++) {
      const before = this.store.size;
      this.node(tree, -1, new Map());
      stable = this.store.size === before;
    }
    this.sc = real;
    if (!stable) throw new EmitFail('store');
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
      if (n.end.t === 'if') { walk(n.end.yes); walk(n.end.no); return; }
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
    for (const e of n.effs) if ((e.e === 'od' || e.e === 'quest') && 's' in e.v) this.used.add(e.v.s);
    if (n.end.t === 'if') { this.used.add(n.end.s); this.collect(n.end.yes); this.collect(n.end.no); }
  }

  // ---- keys ----
  private keyMap(tree: Node, s: Sym): KeyMap {
    const A = this.acc(s.id);
    const preds: Uint8Array[] = [];
    const walk = (n: Node) => { if (n.end.t === 'if') { if (n.end.s === s.id) preds.push(n.end.set); walk(n.end.yes); walk(n.end.no); } };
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
    if (r === undefined) { r = this.regs.size; if (r >= 16) throw new EmitFail('registers'); this.regs.set(s, r); }
    return r;
  }
  private x(e: number[]): Tok {
    const id = this.sc.ext(e);
    if (id === null) throw new EmitFail('ext-table');
    return [0x0d, id];
  }
  private node(n: Node, holds: number, cur: Map<number, Uint8Array>): Tok[] {
    const out: Tok[] = [];
    const effs = n.effs.slice();
    let erased = false;
    if (n.end.t === 'end' && effs.length && effs[effs.length - 1].e === 'erase') { effs.pop(); erased = true; }
    for (const e of effs) {
      switch (e.e) {
        case 'text': {
          const k = this.sc.text(e.addr, e.chars);
          if (k === null || k >= 0xff) throw new EmitFail('text-room');
          out.push([0x01, k]);
          break;
        }
        case 'sound': { const id = this.sc.sound(e.id); if (id >= 0 && id < 0x80) out.push([0x0d, id]); break; }
        case 'erase': out.push(this.x([EXT.ERASE])); break;
        case 'load': {
          const sym = this.l.syms[e.s];
          const t = this.load(sym);
          if (t === null) break;
          out.push(...t);
          holds = e.s;
          if (this.store.has(e.s)) out.push(this.x([EXT.STORE, this.reg(e.s)]));
          break;
        }
        case 'od': out.push(this.x([EXT.ODSET, e.addr, ...this.val(e.v)])); break;
        case 'quest': out.push(this.x([EXT.QSET, e.k, e.off, ...this.val(e.v)])); break;
      }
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
    else test = [this.x([EXT.TEST, this.reg(s), ...yesC])];
    const yes = this.node(n.end.yes, yesHolds, sub(yd));
    const no = this.node(n.end.no, noHolds, sub(nd));
    let skip = yes.length;
    if (this.wrong === 'skipOffByOne') skip++;
    if (skip > 0xfe) throw new EmitFail('long-branch');
    out.push(...test, [skipOp, skip], ...yes, ...no);
    return out;
  }
  /** the opcodes that put input `s`'s code in the condition byte (null: nothing to emit, the value is never used) */
  private load(sym: Sym): Tok[] | null {
    if (sym.kind === 'key') {
      const k = this.keys.get(sym.id)!;
      if (k.kind === 'any') return [[0x07]];
      if (k.kind === 'yn') return [[0x09]];
      return [this.x(k.entry!)];
    }
    if (!this.used.has(sym.id)) {
      if (sym.kind === 'rand') return sym.n! < 0xff ? [[0x1c, sym.n!]] : [this.x([EXT.RAND, sym.n!])];   // the draw still happens (the random stream)
      return null;
    }
    switch (sym.kind) {
      case 'rand': return sym.n! < 0xff ? [[0x1c, sym.n!]] : [this.x([EXT.RAND, sym.n!])];
      case 'od': return [this.x([EXT.ODGET, sym.addr!])];
      case 'quest': return [this.x([EXT.QGET, sym.k!, sym.off!])];
      case 'nparty': return [this.x([EXT.LOAD, SRC_NPARTY])];
      default: throw new EmitFail(`field-read:${(sym.off ?? 0).toString(16)}`);
    }
  }
  /** a written byte: [0, constant] or [1, register, value by code 0..255] */
  private val(v: Byte): number[] {
    if ('c' in v) return [0, v.c];
    if ('s' in v) {
      if (this.l.syms[v.s].kind === 'key') throw new EmitFail('write-from-key');
      return [1, this.reg(v.s), ...v.t];
    }
    throw new EmitFail('write-unknown');
  }
  private leaf(f: Leaf, erased: boolean): Tok[] {
    const pre: Tok[] = erased && f.t !== 'end' ? [this.x([EXT.ERASE])] : [];
    switch (f.t) {
      case 'end':
        if (f.al && 'c' in f.al && INWAIT_KEYS.has(f.al.c)) throw new EmitFail('pending-command');
        return [erased ? [0x14] : [0x0f]];
      case 'goto': case 'move': {
        const screen = f.t === 'goto' ? f.screen : this.sc.screen, b = (f.y << 4) | f.x;
        if (screen < 0x40 && b !== 0xff) return [...pre, [0x0c, screen, b]];
        return [...pre, this.x([EXT.GOTO, screen, f.x, f.y]), [0x0f]];
      }
      case 'fight': return [...pre, [0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]];
      case 'service': return [...pre, [0x0e, f.sel]];
      default: throw new EmitFail('leaf:' + f.t);
    }
  }
}
