/**
 * Might & Magic II (Amiga): the event.dat script interpreter, ported from the retail `mm2` (game-rules section 16, harness unit `evcell` in
 * `rules_oracle/rules8.py`). Every routine below is the game's own, written from the disassembly and checked byte for byte (read and write
 * footprint, the order of the host calls) against the routine run in Unicorn:
 *
 * - CODE+0x175E2 `cellEvents`: the party's cell `(y << 4) | x` and facing bit against the location's triplet table, the matching handler,
 *   a deferred handler of a location 60..70 record, and the no-match path (an event cell with no triplet: clear the monster slots and fight).
 * - CODE+0x1754A `parseRecord`, CODE+0x17262 `runHandler` (segment skip, era gate, opcode loop, the 51-entry jump table CODE+0x17494),
 *   the opcode routines CODE+0x155BE..0x171AA and their helpers (variable pointer 0x15620, token skip 0x157FC, member field 0x17766).
 *
 * UI, keys, the map transition, the battle and the town services are host calls (`EventIo`), as the harness stubbed them; a host answers
 * keys, the typed answer line, the battle outcome and the abort byte of service 253. Retail event bytes are never in this file.
 */
import { type Mem, g } from './rules-mem.ts';
import { charPtr, damageChar, randRange } from './rules.ts';
import { payPool, removePackItem } from './rules6.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
export const EV = {
  buf: -18376, pc: -31062, end: -31060, abort: -31210, cond: -31057, flags: -31056, text: -23868, spos: -23876, script0: -23620, defer: -23878,
  screen: -31218, px: -31217, py: -31216, cell: -21974, rerun: -31058, era: -31158, screenEra: -22027, size: -31066, eventFile: -4360,
} as const;
export const EVENT_BUF_LEN = 0x8ac;

export type EvCalls = [string, number[]][];
export interface EventIo {
  calls: EvCalls;
  /** a key: which = 0 (CODE+0x97A2), 1 (0x1E9CE), 2 (0x22586, also the timed wait's poll) */
  key(which: number): number;
  /** the typed answer of opcode 0x2F (CODE+0x3E32): its characters (1..10) */
  line(): number[];
  /** the battle routine CODE+0x51C2's outcome: the latch A4-30653 and the word A4-20302; `null` suspends the interpreter (`BattleSuspend`, resume with `resumeAfterBattle`) */
  battle(): { victory: number; w20302: number } | null;
  /** service 253's answer in the abort byte A4-31210 (0..3) */
  abort253(): number;
  /** optional display hook, not part of the game's call log: the text an opcode 1..6 copied to A4-23868 */
  ui?(what: 'text', op: number, bytes: number[]): void;
  /** optional hook after each logged host call (a host that must act inside the routine, e.g. the map transition's record reload) */
  onCall?(name: string, args: number[]): void;
}
/** where the interpreter stopped for a battle; everything the game does after CODE+0x51C2 returns is fixed by this (see `resumeAfterBattle`) */
export interface BattleTag { site: 'encounter' | 'nomatch' | 'service'; deferred: boolean; pos: number; svc?: string }
/** thrown by a host's service call (opcode 0x0E) that reached its fight and plays it outside the routine: the interpreter stops with a `BattleSuspend` tagged
 * 'service'; after the fight and the service's own rest, `resumeAfterBattle` does what the interpreter does after the call (the script ends: abort set) */
export class ServiceBattle extends Error { constructor() { super('service battle'); } }
export class BattleSuspend extends Error {
  tag: BattleTag;
  constructor(tag: BattleTag) { super('event battle'); this.tag = tag; }
}
export interface EventOpts { noFacing?: boolean; noEraGate?: boolean; noSkipTable?: boolean }

/** member field selector -> record offset (CODE+0x17766's 128-case table; 0 / 1 = the roster index, 2 = the record itself) */
const FIELD = [-1, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 116, 116, 107, 110,
  111, 106, 113, 114, 88, 88, 115, 108, 109, 112, 21, 33, 34, 98, 98, 98, 98, 90, 90, 35, 92, 92, 94, 94, 96, 96, 102, 102, 102, 36, 37, 38, 39, 40, 41,
  42, 43, 44, 45, 58, 59, 60, 61, 62, 63, 46, 47, 48, 49, 50, 51, 64, 65, 66, 67, 68, 69, 52, 53, 54, 55, 56, 57, 70, 71, 72, 73, 74, 75, 76, 77, 78,
  79, 80, 81, 82, 83, 84, 85, 86, 121, 122, 123, 118, 118, 120, 124, 125, 126, 127, 128, 129];
const WORD_FIELDS = [0x20, 0x28, 0x35, 0x38, 0x3a, 0x3c];
const LOW1 = [0x20, 0x28, 0x33, 0x35, 0x38, 0x3a, 0x3c, 0x40, 0x77];
/** opcode 0x0B: the sign picture tables by area type A4-31203 (CODE+0x15756) */
const SIGN_TABLE = [-27746, -27698, -27650, -27724, -27674, -27650, -27674];
/** opcode 0x0E else-branch (CODE+0x15EDC): selector ranges -> location 60..70 and the handler base */
const DEFER_RANGES: [number, number, number, number][] = [[9, 16, 60, 8], [17, 55, 61, 16], [56, 75, 62, 55], [76, 84, 63, 75], [86, 91, 64, 85],
  [92, 94, 65, 91], [101, 105, 66, 100], [106, 124, 67, 105], [151, 152, 68, 150], [227, 243, 69, 226], [244, 251, 70, 243]];
const SERVICES: Record<number, string> = { 1: 'svc1', 2: 'svc2', 3: 'svc3', 4: 'svc4', 5: 'svc5', 6: 'svc6', 7: 'svc7', 8: 'svc8', 100: 'svc100', 126: 'svc126',
  127: 'svc127', 128: 'svc128', 201: 'svc201', 202: 'svc202', 203: 'svc203', 204: 'svc204', 205: 'svc205', 206: 'svc206', 207: 'svc207', 226: 'svc226' };

/** damage_char's three flag pointers point at a zeroed stack byte (opcode 0x31); this overlay holds it */
const LOCAL = 0x3effe0;
function withLocal(m: Mem): Mem {
  const loc = new Map<number, number>([[LOCAL, 0]]);
  return {
    r8: a => (a === LOCAL ? loc.get(a)! : m.r8(a)), r16: a => (m.r16(a)), r32: a => m.r32(a),
    w8: (a, v) => (a === LOCAL ? void loc.set(a, v & 0xff) : m.w8(a, v)), w16: (a, v) => m.w16(a, v), w32: (a, v) => m.w32(a, v),
  };
}

class Vm {
  private inDefer = false;
  private pos = 0;
  private m: Mem;
  private io: EventIo;
  private o: EventOpts;
  constructor(m: Mem, io: EventIo, o: EventOpts) { this.m = m; this.io = io; this.o = o; }
  private size8() { return this.m.r8(A(EV.size) + 1); }
  private sizeW() { return s16(this.m.r16(A(EV.size))); }
  private call(name: string, args: number[] = []) {
    this.io.calls.push([name, args]);
    try { this.io.onCall?.(name, args); } catch (e) {
      if (e instanceof ServiceBattle) throw new BattleSuspend({ site: 'service', deferred: this.inDefer, pos: this.pos, svc: name });
      throw e;
    }
  }
  private key(which: number) { const v = this.io.key(which) & 0xffff; this.io.calls.push(['key', [which, v]]); return v; }
  private toupper(c: number) { c &= 0xff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; }
  private orFlags(b: number) { this.m.w8(A(EV.flags), this.m.r8(A(EV.flags)) | b); }

  /** CODE+0x155BE: the next script byte */
  fetch(): number {
    const m = this.m, p = m.r16(A(EV.pc));
    m.w16(A(EV.pc), p + 1);
    return m.r8(A(EV.buf) + s16(p));
  }
  private le16() { const lo = this.fetch(); return (lo + (this.fetch() << 8)) & 0xffff; }
  private le24() { const w = this.le16(); return (w + (this.fetch() << 16)) >>> 0; }

  /** CODE+0x15620: script variable id -> address (0 for an unknown id, flag bit 0 set) */
  varPtr(id: number): number {
    if (id < 0x18) return A(-31115) + id;
    if (id === 0x23) return A(-31144);
    if (id === 0x2b) return A(-31136);
    if (id === 0x2c) return A(-31135);
    if (id === 0x32) return A(-31126);
    if (id === 0x33) return A(-31120);
    if (id >= 0x27 && id <= 0x2a) return A(-31140) + id - 0x27;
    if (id >= 0x3b && id <= 0x3e) return A(-31125) + id - 0x35;
    if (id === 0x84) return A(-31158) + 1;
    if (id >= 0x80 && id < 0x84) return A(-31125) + id - 0x80;
    this.orFlags(1);
    return 0;
  }
  private rdVar(p: number) { return p === 0 ? 0 : this.m.r8(p); }   // address 0 (unknown id): not data, reads 0 in the harness
  private wrVar(p: number, v: number) { if (p !== 0) this.m.w8(p, v); }

  /** CODE+0x157FC: skip n tokens by the opcode length table A4-27848 */
  skip(n: number) {
    const m = this.m;
    for (n &= 0xff; n > 0; n--) {
      const p = m.r16(A(EV.pc)), op = m.r8(A(EV.buf) + s16(p));
      const len = this.o.noSkipTable ? 1 : m.r16(A(-27848) + 2 * op);
      m.w16(A(EV.pc), p + len);
    }
  }
  /** CODE+0x15884 + 0x158C8: string k of the location's table (from A4-31060) copied to A4-23868 ('@' = line break, bit 7 dropped) */
  private text() {
    const m = this.m, k = this.fetch();
    m.w16(A(EV.spos), m.r16(A(EV.end)));
    for (let i = 0; i < k; i = (i + 1) & 0xff) {
      for (;;) { const p = m.r16(A(EV.spos)); m.w16(A(EV.spos), p + 1); if (m.r8(A(EV.buf) + s16(p)) === 0xff) break; }
    }
    let j = 0, c: number;
    do {
      const p = m.r16(A(EV.spos)); m.w16(A(EV.spos), p + 1);
      c = m.r8(A(EV.buf) + s16(p));
      if (c === 0xff) c = 0; else { c &= 0x7f; if (c === 0x40) c = 0x0a; }
      m.w8(A(EV.text) + j++, c);
    } while (c !== 0);
    if (this.io.ui) { const t: number[] = []; for (let k = 0; k < j - 1; k++) t.push(m.r8(A(EV.text) + k)); this.textOut = t; }
  }
  private textOut: number[] | null = null;
  private flushText(op: number) { if (this.textOut && this.io.ui) this.io.ui('text', op, this.textOut); this.textOut = null; }
  /** CODE+0x171AC: end-of-script cleanup (sign off, redraw flags, A4-31056 cleared) */
  cleanup() {
    const m = this.m;
    this.call('sign', [0xffff, 0, 0]);
    m.w8(A(-21960), 0xff);
    if (m.r8(A(EV.flags)) & 4) m.w8(A(-30046), 0);
    m.w8(A(EV.flags), 0);
  }
  private end() { this.m.w8(A(EV.abort), 1); this.cleanup(); }

  private waitSpace(alt: number) {
    let k: number;
    do k = alt ? this.key(0) : this.key(this.m.r8(A(-31202)) === 0 ? 1 : 2); while (k !== 0x20);
  }
  private yesNo(alt: number) {
    const m = this.m;
    m.w8(A(EV.cond), 0);
    let k: number;
    do { k = this.toupper(alt ? this.key(0) : this.key(m.r8(A(-31202)) === 0 ? 1 : 2)); } while (k !== 0x59 && k !== 0x4e);
    if (k === 0x59) m.w8(A(EV.cond), m.r8(A(EV.cond)) + 1);
  }
  /** CODE+0x15756: the sign picture index */
  private signIndex(a: number): number {
    if (a >= 0x80) return 75;
    const t = SIGN_TABLE[this.m.r8(A(-31203))];
    return t === undefined ? 0 : this.m.r8(A(t) + ((a - 1) & 0xff));   // area type >= 7 reads an uninitialised local in the game (not in the data)
  }

  /** CODE+0x181B0: the roster index of a record pointer (0xFF when none), A4-1192 -> A4-1194 */
  private rosterIdx(p: number) {
    const m = this.m;
    m.w8(A(-1194), 0xff);
    for (let i = 0; ; i++) {
      if (p === ((A(-10814) + s16(i * 0x82)) >>> 0)) m.w8(A(-1194), i);
      if (m.r8(A(-1194)) !== 0xff || i + 1 >= 0x30) break;
    }
    m.w32(A(-1192), A(-1194));
  }
  /** CODE+0x17766: point A4-1192 at member field `sel` (bit 7 = its low byte), width A4-1193, value into A4-1194 / -1196 / -1200 */
  fieldPtr(p: number, sel: number) {
    const m = this.m, low = sel & 0x80;
    sel &= 0x7f;
    m.w8(A(-1193), sel === 0x31 || sel === 0x3e ? 4 : WORD_FIELDS.includes(sel) ? 2 : 1);
    if (sel === 0 || sel === 1) {
      this.rosterIdx(p);
      if (sel === 1 && m.r8(A(-1194)) >= 0x18) m.w8(A(-1194), 0x80);
    } else m.w32(A(-1192), p + FIELD[sel]);
    if (low) {
      const adj = LOW1.includes(sel) ? 1 : sel === 0x32 || sel === 0x3f ? 2 : sel === 0x31 || sel === 0x3e ? 3 : 0;
      if (adj) m.w32(A(-1192), m.r32(A(-1192)) + adj);
      m.w8(A(-1193), 1);
    }
    const w = m.r8(A(-1193)), q = m.r32(A(-1192));
    if (w === 1) m.w8(A(-1194), m.r8(q));
    else if (w === 2) m.w16(A(-1196), m.r16(q));
    else m.w32(A(-1200), m.r32(q));
  }
  /** CODE+0x163CA: member spec (9 = the picked member) -> its field byte (selector A4-23870, low byte) */
  private memberField(sp: number): number {
    const m = this.m;
    let x = sp;
    if (sp === 9) { x = m.r8(A(-23874)); if (x === 0) x = m.r8(A(-23871)); m.w8(A(-23874), x); }
    this.fieldPtr(charPtr(m, x - 1), m.r8(A(-23870)) | 0x80);
    return m.r8(m.r32(A(-1192)));
  }
  /** CODE+0x16426 opcodes 0x15 (test: OR of the masked field bytes into the condition) / 0x18 (write: (field & and) | or) */
  private fieldOp(write: number) {
    const m = this.m;
    let cnt = 1;
    m.w8(A(-23871), m.r8(A(EV.cond)));
    m.w8(A(-23873), 0);
    m.w8(A(EV.cond), 0);
    let a = this.fetch();
    m.w8(A(-23870), this.fetch());
    m.w8(A(-23872), this.fetch());
    if (write) m.w8(A(-23873), this.fetch());
    if (a >= 0x80) m.w8(A(-23873), m.r8(A(-23871)));
    a &= 0x7f;
    if (a !== 0) {
      if (a !== 9 && a > this.size8()) a = 1;
      if (a === 9 && m.r8(A(-23871)) > this.size8()) m.w8(A(-23871), 1);
    }
    if (a === 0) { cnt = this.size8(); a = cnt; }
    do {
      cnt = (cnt - 1) & 0xff;
      const mm = a; a = (a - 1) & 0xff;
      let v = this.memberField(mm);
      if (write) { v = (v & m.r8(A(-23872))) | m.r8(A(-23873)); m.w8(m.r32(A(-1192)), v); }
      else { if (m.r8(A(-23872)) !== 0) v &= m.r8(A(-23872)); m.w8(A(EV.cond), m.r8(A(EV.cond)) | v); }
    } while (cnt !== 0);
  }
  /** CODE+0x167B0: add (mode 0, saturating) or subtract (mode 1, refused below zero: condition 0) into one member's field; `op` bytes written */
  private applyField(member: number, mode: number, op: number, b: number, w: number, l: number) {
    const m = this.m, loc = [0, 0, 0, 0];
    const put = (from: number, v: number, n: number) => { for (let i = 0; i < n; i++) loc[from + i] = (v >>> (8 * (n - 1 - i))) & 0xff; };
    this.fieldPtr(charPtr(m, member - 1), m.r8(A(-23870)));
    const width = m.r8(A(-1193));
    if (mode === 0) {
      if (width === 1) { let t = m.r8(A(-1194)) + b; if (t >= 0x100) t = 0xff; put(2, t, 2); }
      else if (width === 2) { let t = m.r16(A(-1196)) + w; if (t >= 0x10000) t = 0xffff; put(0, t, 4); }
      else { let t = (m.r32(A(-1200)) + l) >>> 0; if (t < l) t = 0xffffffff; put(0, t, 4); }
    } else if (width === 1) {
      const v = m.r8(A(-1194));
      if (v < b) { loc[3] = 0; m.w8(A(EV.cond), 0); } else loc[3] = (v - b) & 0xff;
    } else if (width === 2) {
      const v = m.r16(A(-1196));
      if (v < w) { put(2, 0, 2); m.w8(A(EV.cond), 0); } else put(2, v - w, 2);
    } else {
      const v = m.r32(A(-1200));
      if (v < l) { put(0, 0, 4); m.w8(A(EV.cond), 0); } else put(0, (v - l) >>> 0, 4);
    }
    if (op === 3) op = 4;
    if (m.r8(A(EV.cond)) !== 0) {
      for (let i = (4 - op) & 0xff; i < 4; i++) { const q = m.r32(A(-1192)); m.w32(A(-1192), q + 1); m.w8(q, loc[i]); }
    }
  }
  /** CODE+0x1690E opcodes 0x1F (add) / 0x20 (subtract): member spec, field, byte count, 24-bit value (or the condition, bit 7) */
  private partyEffect(mode: number) {
    const m = this.m;
    let s = this.fetch(), b5 = 0;
    if (s >= 0x80) { s &= 0x7f; b5 = m.r8(A(EV.cond)); }
    if (s === 9) { s = m.r8(A(-23874)); if (s === 0) s = m.r8(A(EV.cond)); }
    m.w8(A(EV.cond), 1);
    if (s > this.size8()) { m.w16(A(EV.pc), m.r16(A(EV.pc)) + 5); return; }
    m.w8(A(-23871), s);
    m.w8(A(-23870), this.fetch());
    const op = this.fetch();
    let l: number;
    if (b5 === 0) l = this.le24(); else { m.w16(A(EV.pc), m.r16(A(EV.pc)) + 3); l = b5; }
    const b = l & 0xff, w = l & 0xffff;
    const who = m.r8(A(-23871));
    if (who !== 0) this.applyField(who, mode, op, b, w, l);
    else for (let k = 1; k <= this.size8(); k = (k + 1) & 0xff) { this.applyField(k, mode, op, b, w, l); if (k === 0xff) break; }
  }
  /** CODE+0x16300 opcodes 0x12 (fixed: 10 monsters, slot 10, count) / 0x13 (random: 10 monsters) -> the battle */
  private encounter(random: number) {
    const m = this.m;
    m.w8(A(-31083), 0x80);
    m.w16(A(-20302), 0);
    if (random) m.w8(A(-31083), 0);
    for (let k = 0; k < 10; k++) m.w8(A(-4574) + k, this.fetch());
    if (m.r8(A(-31083)) === 0x80) { m.w8(A(-4564), this.fetch()); m.w8(A(-30654), this.fetch()); } else { m.w8(A(-4564), 0); m.w8(A(-30654), 0); }
    this.battle({ site: 'encounter', deferred: this.inDefer, pos: this.pos });
    afterEncounter(m);
  }
  private battle(tag: BattleTag) {
    this.call('battle');
    const r = this.io.battle();
    if (!r) throw new BattleSuspend(tag);
    this.m.w8(A(-30653), r.victory); this.m.w16(A(-20302), r.w20302);
  }
  /** CODE+0x160C2 opcode 0x0E: town services (the script ends), or a deferred handler of a location 60..70 record */
  private selector() {
    const m = this.m;
    m.w8(A(EV.abort), 1);
    const v = this.fetch();
    m.w16(A(-31046), 2);
    if (v === 1) { m.w16(A(-31046), 1); this.call('svc1'); return; }
    if (SERVICES[v]) { this.call(SERVICES[v]); return; }
    if (v >= 129 && v <= 131) { this.call('svc129', [v - 129]); return; }
    if (v === 253) {
      this.call('svc253');
      m.w8(A(EV.abort), this.io.abort253());
      const ab = m.r8(A(EV.abort));
      if (ab === 2) { m.w8(A(EV.screen), m.r8(A(-31148))); m.w16(A(-31046), 1); this.call('svc253a'); }
      else if (ab === 3) this.call('svc253b');
      else m.w8(A(EV.abort), 1);
      return;
    }
    const r = DEFER_RANGES.find(([lo, hi]) => v >= lo && v <= hi);
    if (!r) return;   // the game uses an uninitialised local here (no retail selector reaches it)
    const save = m.r8(A(EV.screen));
    m.w8(A(EV.screen), r[2]);
    loadRecord(m);
    m.w8(A(EV.screen), save);
    m.w8(A(EV.defer), (v - r[3]) & 0xff);
  }
  /** CODE+0x16BC0 opcodes 0x26 / 0x27: pick a member (1..party, not dead: condition < 0x81), ESC ends the script */
  private selectMember(alt: number) {
    const m = this.m;
    let k: number, n = 0, ok: boolean;
    do {
      k = alt ? this.key(m.r8(A(-31202)) === 0 ? 1 : 2) : this.key(0);
      ok = k === 0x1b;
      if (!ok) {
        n = s16(k - 0x30);
        ok = n >= 1 && n <= this.sizeW() && m.r8(charPtr(m, n - 1) + 38) < 0x81;
      }
    } while (!ok);
    if (k === 0x1b) { this.end(); return; }
    m.w8(A(EV.cond), n); m.w8(A(-23874), n & 0xff); m.w8(A(-23871), n & 0xff);
  }
  private eachPack(fn: (p: number, k: number) => boolean) {
    const m = this.m;
    for (let i = 0; i < this.sizeW(); i++) {
      const p = charPtr(m, i);
      for (let k = 0; k < 6; k++) if (fn(p, k)) break;
      if (m.r8(A(EV.cond)) !== 0) break;
    }
  }

  exec(op: number) {
    const m = this.m;
    switch (op) {
      case 0x01: this.orFlags(1); this.text(); this.flushText(op); break;
      case 0x02: this.orFlags(2); this.text(); this.flushText(op); break;
      case 0x03: this.orFlags(3); this.orFlags(2); this.text(); this.flushText(op); break;
      case 0x04: case 0x05: this.text(); this.flushText(op); break;
      case 0x06: {
        this.text();
        let p = A(EV.text);
        do { if (m.r8(p) === 0x2d) m.w8(p, 0x7b); p++; } while (m.r8(p) !== 0);
        this.flushText(op);
        break;
      }
      case 0x07: this.waitSpace(0); break;
      case 0x08: m.w8(A(-29148), 0xfd); this.waitSpace(1); break;
      case 0x09: this.yesNo(0); break;
      case 0x0a: m.w8(A(-29148), 0xfd); this.yesNo(1); break;
      case 0x0b: {
        const a = this.fetch(), b = this.fetch();
        m.w8(A(-21960), this.signIndex(a));
        this.call('sign', [0xffff, 0, 0]);
        this.call('signpic', [m.r8(A(-21960))]);
        this.call('sign', [b, 0x40, 0x20]);
        this.orFlags(4);
        break;
      }
      case 0x0c: {
        let a = this.fetch(), b = this.fetch();
        if (a & 0x40) { a = (randRange(m, 1, 20) + 5) & 0xff; if (a >= 0x11) a = (a + 0x10) & 0xff; a |= 0x80; }
        if (a >= 0x80) b = randRange(m, 1, 255) & 0xff;
        m.w8(A(EV.px), b & 15); m.w8(A(EV.py), b >> 4);
        a &= 0x3f;
        this.call('goto', [a, m.r8(A(EV.px)), m.r8(A(EV.py))]);
        this.end();
        m.w8(A(EV.rerun), 1);
        break;
      }
      case 0x0d: this.call('sound', [this.fetch()]); break;
      case 0x0e: this.selector(); break;
      case 0x0f: this.end(); break;
      case 0x10: { const n = this.fetch(); if (m.r8(A(EV.cond)) !== 0) this.skip(n); break; }
      case 0x11: { const n = this.fetch(); if (m.r8(A(EV.cond)) === 0) this.skip(n); break; }
      case 0x12: this.encounter(0); break;
      case 0x13: this.encounter(1); break;
      case 0x14: {
        this.end();
        const at = A(-21690) + (m.r8(A(EV.py)) << 4) + m.r8(A(EV.px));
        m.w8(at, m.r8(at) & 0x7f);
        m.w8(A(EV.cell), m.r8(A(EV.cell)) & 0x7f);
        break;
      }
      case 0x15: this.fieldOp(0); break;
      case 0x16: {
        m.w8(A(EV.cond), 0);
        this.fetch(); const id = this.fetch();
        this.eachPack((p, k) => { if (m.r8(p + 58 + k) === id || m.r8(p + 40 + k) === id) m.w8(A(EV.cond), m.r8(A(EV.cond)) + 1); return false; });
        break;
      }
      case 0x17: m.w8(A(EV.cond), this.rdVar(this.varPtr(this.fetch()))); this.fetch(); break;
      case 0x18: this.fieldOp(1); break;
      case 0x19: {
        const a = this.fetch(); let b = this.fetch(); const c = this.fetch(), d = this.fetch();
        if (a >= 0x80) b = m.r8(A(EV.cond));
        m.w8(A(EV.cond), 0);
        this.eachPack((p, k) => {
          if (m.r8(p + 58 + k) !== 0) return m.r8(A(EV.cond)) !== 0;
          m.w8(p + 58 + k, b); m.w8(p + 64 + k, c); m.w8(p + 70 + k, d);
          m.w8(A(EV.cond), m.r8(A(EV.cond)) + 1);
          return true;
        });
        if (m.r8(A(EV.cond)) === 0) {
          let j = 0;
          while (m.r8(A(-16156) + j) !== 0 && ++j < 2);
          m.w8(A(-16156) + j, b); m.w8(A(-16153) + j, d); m.w8(A(-16150) + j, c);
          m.w8(A(-31052), 0xff);
        }
        break;
      }
      case 0x1a: { const p = this.varPtr(this.fetch()); this.wrVar(p, this.fetch()); break; }
      case 0x1b: { const t = this.fetch(); if (m.r8(A(EV.cond)) < t) m.w8(A(EV.cond), 0); break; }
      case 0x1c: m.w8(A(EV.cond), randRange(m, 1, this.fetch())); break;
      case 0x1d: this.call('tune', [(this.fetch() * 7 + 1) & 0xffff]); break;
      case 0x1e: { for (let n = this.fetch(); n > 0; n--) if (this.key(2) !== 0) break; break; }
      case 0x1f: this.partyEffect(0); break;
      case 0x20: this.partyEffect(1); break;
      case 0x21: {
        const a = this.fetch(), v = this.fetch(), c = this.fetch(), i = ((a >> 4) << 4) + (a & 15);
        m.w8(A(-21946) + i, v); m.w8(A(-21690) + i, c);
        this.orFlags(4);
        break;
      }
      case 0x22: {
        const e = m.r8(A(-31157)), lo = this.fetch(), hi = this.fetch();
        m.w8(A(EV.cond), 0);
        if (!(e < lo) && !(e > hi)) m.w8(A(EV.cond), 1);
        break;
      }
      case 0x23: {
        m.w8(A(EV.cond), 0);
        const d = m.r8(A(-31198) + 2 * s16(m.r16(A(EV.era))) + 1), a = this.fetch(), b = this.fetch();
        const hit = a === 0xb5 ? (d & 1) !== 0 : a === 0xb6 ? (d & 1) === 0 : !(d < a) && !(d > b);
        if (hit) m.w8(A(EV.cond), m.r8(A(EV.cond)) + 1);
        break;
      }
      case 0x24: { const w = this.le16(); m.w8(A(EV.cond), payPool(m, 'gold', w) ? 1 : 0); break; }
      case 0x25: { const w = ((this.fetch() << 8) + this.fetch()) & 0xffff; m.w8(A(EV.cond), payPool(m, 'gems', w) ? 1 : 0); break; }
      case 0x26: this.selectMember(1); break;
      case 0x27: this.selectMember(0); break;
      case 0x28: {
        m.w8(A(EV.cond), 0);
        this.fetch(); const id = this.fetch();
        this.eachPack((p, k) => {
          if (m.r8(p + 58 + k) === id) { m.w8(A(EV.cond), m.r8(A(EV.cond)) + 1); removePackItem(m, p, k); }
          return m.r8(A(EV.cond)) !== 0;
        });
        break;
      }
      case 0x29: m.w8(A(EV.abort), 1); break;
      case 0x2a: {
        m.w32(A(-16144), this.le24());
        m.w16(A(-16146), this.le16());
        for (let i = 0; i < 3; i++) { m.w8(A(-16156) + i, this.fetch()); m.w8(A(-16150) + i, this.fetch()); m.w8(A(-16153) + i, this.fetch()); }
        m.w8(A(-31052), 0xff);
        break;
      }
      case 0x2b: { const n = this.fetch(); if (m.r8(A(-30653)) !== 0) this.skip(n); break; }
      case 0x2c: { const n = this.fetch(); m.w16(A(-31160), m.r16(A(-31160)) + n); this.orFlags(1); break; }
      case 0x2d: this.partyMatch(); break;
      case 0x2e: {
        let a = this.fetch(); const v = this.fetch();
        let c1 = 4, c2 = 2;
        if (a >= 0x80) { c1 = 3; c2 = 1; a &= 0x7f; }
        a = (a - 0x6e) & 0xff;
        for (let i = 0; i < this.sizeW(); i++) {
          const p = charPtr(m, i);
          if (m.r8(p + 15) === c1 || m.r8(p + 15) === c2) m.w8(p + a + 81, m.r8(p + a + 81) | v);
        }
        break;
      }
      case 0x2f: {
        let n = 0;
        do { const s = this.io.line(); this.io.calls.push(['line', s]); s.forEach((c, i) => m.w8(A(-23632) + i, c)); n = s.length; } while (n === 0);
        while (n !== 10) m.w8(A(-23632) + n++, 0x20);
        m.w8(A(-23622), 0);
        break;
      }
      case 0x30: {
        const exp: number[] = [];
        for (let i = 0; i < 10; i++) exp.push(this.fetch());
        let i = 0;
        while (i < 10 && this.toupper(m.r8(A(-23632) + i)) === ((0x11a - exp[i]) & 0xffff)) i++;
        m.w8(A(EV.cond), i === 10 ? 1 : 0);
        break;
      }
      case 0x31: this.damageIter(); break;
      case 0x32: m.w8(A(EV.cond), titleCount(m, this.fetch())); break;
      default: m.w8(A(EV.abort), 1);   // 0x00 and >= 0x33
    }
  }
  /** CODE+0x16DBA opcode 0x2D: match class (+0x0F), or race (+0x0C, bit 6) / sex (+0x0E, bit 7) against one of two values; all members, or any (bit 5) */
  private partyMatch() {
    const m = this.m;
    const a = this.fetch(), b = this.fetch();
    const f3 = a & 0x80 ? 1 : 0, f4 = a & 0x40 ? 1 : 0, f5 = f3 || f4 ? 0 : 1, f6 = a & 0x20 ? 1 : 0;
    const v7 = a & 15, v8 = (a & 0xe0) === 0 ? b & 15 : a & 15;
    m.w8(A(EV.cond), 0);
    let r = 0;
    for (let i = 0; i < this.sizeW(); i++) {
      const p = charPtr(m, i);
      let cnt = 0;
      if (f5) r = m.r8(p + 15) === v7 ? 1 : 0;
      if (f4) r = m.r8(p + 12) === v7 ? 1 : 0;
      if (f3) r = m.r8(p + 14) === v7 ? 1 : 0;
      if (!r) {
        if (f5) r = m.r8(p + 15) === v8 ? 1 : 0;
        if (f4) r = m.r8(p + 12) === v8 ? 1 : 0;
        if (f3) r = m.r8(p + 14) === v8 ? 1 : 0;
      }
      if (!f6 && !r) cnt++;
      if (f6 && r) cnt++;
      if (cnt) break;
    }
    if (r) m.w8(A(EV.cond), m.r8(A(EV.cond)) + 1);
  }
  /** CODE+0x170BC opcode 0x31: damage one member, the picked one (8) or all, with damage_char (no saves); the script aborts when nobody can act */
  private damageIter() {
    const m = this.m;
    let cnt = 1;
    this.orFlags(2);
    let a = this.fetch(), dmg = this.le16();
    if (a >= 0x80) { a &= 0x7f; dmg = m.r8(A(EV.cond)); }
    if (a === 0) cnt = this.size8();
    else {
      a = (a - 1) & 0xff;
      if (a === 8) { a = m.r8(A(-23874)); if (a === 0) a = m.r8(A(EV.cond)); if (a !== 0) a = (a - 1) & 0xff; }
      else if (!(a < this.size8())) a = 0;
    }
    const lm = withLocal(m);
    for (; cnt > 0; cnt--) { damageChar(lm, charPtr(m, a), dmg, LOCAL, LOCAL, LOCAL); a = (a + 1) & 0xff; }
    if (!partyAble(m)) m.w8(A(EV.abort), 1);
  }

  /** CODE+0x17262 run handler h: skip h segments, the era gate (first opcode 0x22, or A4-22027 == the era), then the opcode loop */
  run(h: number) {
    const m = this.m;
    m.w8(A(EV.abort), 0);
    for (let k = 0; k < h; k++) while (this.fetch() !== 0xff);
    if (s16(m.r16(A(EV.pc))) < s16(m.r16(A(EV.end)))) {
      const op = this.fetch();
      m.w16(A(EV.pc), m.r16(A(EV.pc)) - 1);
      if (op !== 0x22 && m.r8(A(EV.screenEra)) !== m.r8(A(-31157)) && !this.o.noEraGate) return;
      do {
        this.exec(this.fetch());
      } while (m.r8(A(EV.buf) + s16(m.r16(A(EV.pc)))) !== 0xff && m.r8(A(EV.abort)) === 0);
    }
    if (m.r8(A(EV.buf) + s16(m.r16(A(EV.pc)))) === 0xff && m.r8(A(EV.abort)) === 0) this.cleanup();
  }

  /** CODE+0x175E2 */
  cell() {
    const m = this.m;
    let i = 0, hits = 0;
    m.w8(A(-23874), 0);
    m.w8(A(EV.defer), 0xff);
    const f = this.o.noFacing ? 0xff : m.r8(A(-27622) + m.r8(A(-21975)));
    const pos = ((m.r8(A(EV.py)) << 4) + m.r8(A(EV.px))) & 0xff;
    this.pos = pos;
    if (m.r16(A(EV.end)) === 0xffff) parseRecord(m);
    m.w16(A(EV.pc), m.r16(A(EV.script0)));
    m.w8(A(EV.flags), 0);
    m.w8(A(EV.abort), 0);
    m.w8(A(-21960), 0xff);
    for (;;) {
      let a = m.r8(A(EV.buf) + i++), b = m.r8(A(EV.buf) + i++), c = m.r8(A(EV.buf) + i++);
      if (a === pos) {
        hits++;
        if (c & f) { this.run(b); a = b = c = 0; }
      }
      if (a === 0 && b === 0 && c === 0) break;
    }
    if (m.r8(A(EV.defer)) !== 0xff) {
      m.w16(A(EV.end), (m.r8(A(EV.buf) + 1) << 8) + m.r8(A(EV.buf)));
      m.w16(A(EV.pc), 2);
      this.inDefer = true;
      this.run(m.r8(A(EV.defer)));
      this.inDefer = false;
      loadRecord(m);
      parseRecord(m);
    }
    if (hits === 0) {
      for (let k = 0; k < 11; k++) m.w8(A(-4574) + k, 0);
      m.w8(A(-30654), 0);
      m.w8(A(-31083), 0);
      this.battle({ site: 'nomatch', deferred: false, pos });
      afterNoMatch(m, pos);
    }
  }
}

/** what CODE+0x16300 does after the battle routine returns: the script ends; a fight not avoided by a party still able to act re-runs the cell's events */
function afterEncounter(m: Mem) {
  m.w8(A(EV.abort), 1);
  if (partyAble(m) && (m.r8(A(-30653)) !== 0 || m.r16(A(-20302)) !== 0)) m.w8(A(EV.rerun), 1);
}
/** what CODE+0x175E2 does after the no-match battle: still on the cell -> its event bit is cleared (one fight per cell), moved -> re-run at the new cell */
function afterNoMatch(m: Mem, pos: number) {
  const now = ((m.r8(A(EV.py)) << 4) + m.r8(A(EV.px))) & 0xffff;
  if (now === pos) {
    m.w8(A(EV.cell), m.r8(A(EV.cell)) & 0x7f);
    const at = A(-21690) + (m.r8(A(EV.py)) << 4) + m.r8(A(EV.px));
    m.w8(at, m.r8(at) & 0x7f);
  } else m.w8(A(EV.rerun), 1);
}
/**
 * Finish a cell-events call that stopped at its battle (`BattleSuspend`): the outcome bytes (the stub's writes in the harness; in the engine the real
 * encounter rule has already written them, so pass them read back from memory), then the rest of the routine. After the battle routine the interpreter
 * has nothing left but this: the encounter opcode ends its script (abort set: no cleanup), the triplet walk stops, a deferred run reloads the screen's
 * record, and the no-match path clears or re-arms the cell. `rules7.test.ts` checks it against the uninterrupted vectors.
 */
export function resumeAfterBattle(m: Mem, tag: BattleTag, outcome: { victory: number; w20302: number }): void {
  if (tag.site === 'service') {
    // the selector returns to the script loop with the abort byte set; 253 (CODE+0x161B6, the same code as the in-routine path above): the control room's answer
    // 2 (won) sends the party to the home town (A4-31218 = A4-31148, A4-31046 = 1, then the inn's hand-over), 3 (time out) runs the game-over routine, else 1
    if (tag.svc === 'svc253') {
      const ab = m.r8(A(EV.abort));
      if (ab === 2) { m.w8(A(EV.screen), m.r8(A(-31148))); m.w16(A(-31046), 1); }
      else if (ab !== 3) m.w8(A(EV.abort), 1);
    }
    if (tag.deferred) { loadRecord(m); parseRecord(m); }
    return;
  }
  m.w8(A(-30653), outcome.victory); m.w16(A(-20302), outcome.w20302);
  if (tag.site === 'nomatch') { afterNoMatch(m, tag.pos); return; }
  afterEncounter(m);
  if (tag.deferred) { loadRecord(m); parseRecord(m); }
}

/** CODE+0x1754A: walk the triplets to `00 00 00`; A4-31060 = the string table (relative LE word), A4-23620 = the first script */
export function parseRecord(m: Mem): void {
  let i = 0;
  for (;;) { const a = m.r8(A(EV.buf) + i), b = m.r8(A(EV.buf) + i + 1), c = m.r8(A(EV.buf) + i + 2); i += 3; if (!a && !b && !c) break; }
  m.w16(A(EV.end), i);
  const lo = m.r8(A(EV.buf) + i++), hi = m.r8(A(EV.buf) + i++);
  m.w16(A(EV.end), m.r16(A(EV.end)) + ((hi << 8) + lo));
  m.w16(A(EV.script0), i);
}
/** CODE+0x92F2: copy location A4-31218's record (header offset u32 BE + length u16 BE, clamped to 0x8AC) from the resident event file at A4-4360 */
export function loadRecord(m: Mem): void {
  const p = m.r32(A(EV.eventFile));
  if (p === 0) throw new Error('event file not resident (the game reads it from disk: not ported)');
  const e = p + m.r8(A(EV.screen)) * 6;
  const off = m.r32(e);
  let len = m.r16(e + 4);
  if (len > EVENT_BUF_LEN) len = EVENT_BUF_LEN;
  for (let i = 0; i < len; i++) m.w8(A(EV.buf) + i, m.r8(p + off + i));
}
/** CODE+0x47A2: is any member able to act (condition & 0xE0 == 0) */
export function partyAble(m: Mem): boolean {
  for (let i = 0; i < s16(m.r16(A(EV.size))); i++) if ((m.r8(charPtr(m, i) + 38) & 0xe0) === 0) return true;
  return false;
}
/** CODE+0x4614: members (condition < 0x81) whose title nibbles (+0x50 low / high) equal `n`, both nibbles counted */
export function titleCount(m: Mem, n: number): number {
  let sum = 0;
  for (let i = 0; i < s16(m.r16(A(EV.size))); i++) {
    const p = charPtr(m, i);
    const c = ((m.r8(p + 80) & 15) === n ? 1 : 0) + (((m.r8(p + 80) >> 4) & 15) === n ? 1 : 0);
    if (m.r8(p + 38) < 0x81) sum += c;
  }
  return sum & 0xffff;
}

/** CODE+0x175E2: run the events of the party's cell (the main loop calls it while the cell byte has bit 7 and A4-31058 is set) */
export function cellEvents(m: Mem, io: EventIo, o: EventOpts = {}): void {
  new Vm(m, io, o).cell();
}
/** CODE+0x17262 alone (for a host that runs one handler) */
export function runHandler(m: Mem, io: EventIo, h: number, o: EventOpts = {}): void {
  new Vm(m, io, o).run(h);
}
