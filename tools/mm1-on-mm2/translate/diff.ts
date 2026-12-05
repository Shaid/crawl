/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2.4): the differential check. From one bridged state, the original handler runs on the MM1
 * interpreter (tools/mm1/x86.ts, the game's own bytes from the user's MM.EXE and overlay, entered at the overlay's dispatcher CS:0xF4A1) and the translated
 * script runs on the MM2 interpreter (tools/mm2/rules7.ts `cellEvents`, the record the builder made, extension calls through the world's H1 host), with one
 * scripted random stream and the same keys. Observable effects compared: the texts in order (as MM2 shows them), the end (nothing, a pending `inwait`
 * command, a map transition with its square, a fight, a town service), the cell's event bit, the screen scratch (overlay data) and the members' quest bytes,
 * keys and draws consumed. Each translated handler is graded `same` or `diff:<field>`; the scenarios are the lifted tree's paths (one representative input
 * per path) at every (cell, facing) the dispatcher table gives it.
 *
 * Bridge (design 2.4): party size, the members' quest bytes (MM1 record +0x6D..+0x7D <-> the extension quest shadow by roster index), the screen scratch
 * (MM1 DS:0xC940.. <-> the extension scratch), position and facing (DS:3C38 / 3C39 / 3C3A, the facing masks <-> A4-31217 / -31216, the facing letter and its
 * masks). Draws: MM1's `random` (AL = n, 1..n) is stubbed to return the stream's values; the MM2 side's LCG seed (A4-24802) is set before each draw so the
 * game's own `randRange` returns the same value (the seed is solved from the wanted quotient: s0 = (s - 0x3039) * 0x41C64E6D^-1 mod 2^32).
 */
import { X86, SENT } from '../../mm1/x86.ts';
import { imageFetch, OVR_CODE, OVR_DATA, DISPATCH } from '../../mm1/ovr.ts';
import { Mm1Mem, setFacing, MAZE0 } from '../../mm1/remake/image.ts';
import { cellEvents, BattleSuspend, EV, type EventIo } from '../../mm2/rules7.ts';
import { g, type Mem } from '../../mm2/rules-mem.ts';
import { faceMasks } from '../../mm2/rules10.ts';
import { newGameState, type Mm2State } from '../../mm2/remake/engine.ts';
import { H, UI_HELPERS, SERVICE_OF, INWAIT_KEYS, QUEST_LO, QUEST_HI, type Lifted, type Node } from './lift.ts';
import { convertText, type HandlerInfo } from './events.ts';
import { runExt, extEntryOf, OD, QUEST, QUEST_N, REGS, REGS_N, FIGHT, CHEST, CHEST_LEN } from '../ext.ts';
import { EXT_PAGE_OP, EXT } from './emit.ts';
import { FF, CHEST_LO } from './lift.ts';
import { xeval, xconsts, xsyms, type X } from './expr.ts';
import { FIELD_ROWS, toMm1, toMm2, MM2_REC, MM2_ROSTER } from '../tables/fields.ts';
import { mm1MonsterIndex, mm1IndexOfId } from '../tables/monsters.ts';
import { resolveExit, type M1m2World, type Mm1Data } from '../world.ts';

export interface Scenario { screen: number; cell: number; facing: number; nparty: number; keys: number[]; rands: number[]; od: [number, number][]; quest: [number, number, number][]; fields: [number, number, number][] }
export interface Obs { texts: string[]; end: string; erased: boolean; od: number[]; quest: number[]; fields: number[]; chest: number[]; keys: number; rands: number }
export type DiffGrade = 'same' | `diff:${string}`;

const FACE_MASK = [0xc0, 0x30, 0x0c, 0x03];
const LETTERS = [0x4e, 0x45, 0x53, 0x57];
const SEED = -24802, FACE = -31153, CELLS = -21690, PSIZE = -31066;
class OutOfInput extends Error { constructor(w: string) { super('out of ' + w); } }

// ---- scenarios from the lifted tree --------------------------------------------------------------------------------------------------------------------------------------------
/** a representative value of a domain: for keys a letter / digit / space that is not an `inwait` command when there is one, else the first value */
function pick(d: Uint8Array, key: boolean): number {
  if (key) {
    const pref = [0x59, 0x4e, 0x41, 0x31, 0x20, 0x58, ...Array.from({ length: 26 }, (_, i) => 0x41 + i), ...Array.from({ length: 10 }, (_, i) => 0x30 + i)];
    for (const v of pref) if (d[v] && !INWAIT_KEYS.has(v)) return v;
    for (let v = 0x20; v < 0x7f; v++) if (d[v] && !INWAIT_KEYS.has(v) && !(v >= 0x61 && v <= 0x7a)) return v;
  }
  for (let v = 0; v < 256; v++) if (d[v]) return v;
  return -1;
}
/** inputs for a path with tests of several inputs (`ifx`): a seeded search over each input's domain, preferring the constants the trees compare with and
 *  their neighbours; null when no assignment is found (the path is reported as not reached) */
function solve(l: Lifted, ls: number[], dom: Map<number, Uint8Array>, cons: [X, boolean][]): Map<number, number> | null {
  const val = new Map<number, number>();
  for (const s of ls) { const d = dom.get(s); if (!d) return null; const v = pick(d, l.syms[s].kind === 'key'); if (v < 0) return null; val.set(s, v); }
  const ok = () => cons.every(([x, want]) => (xeval(x, s => val.get(s) ?? 0) !== 0) === want);
  if (ok()) return val;
  const hot = new Set<number>([0, 1, 2, 0x7f, 0x80, 0xfe, 0xff]);
  for (const [x] of cons) for (const c of xconsts(x)) for (const d of [-1, 0, 1]) for (const sh of [0, 8, 16, 24]) hot.add(((c >> sh) + d) & 0xff);
  const inX = new Set<number>(); for (const [x] of cons) xsyms(x, inX);
  const cand = new Map<number, number[]>();
  for (const s of inX) { const d = dom.get(s); if (!d) return null; const all = [...d.keys()].filter(v => d[v]); const h = all.filter(v => hot.has(v)); cand.set(s, h.length ? h : all); }
  let seed = 0x1234567 ^ (ls.length * 7919);
  const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  for (let tries = 0; tries < 4000; tries++) {
    for (const s of inX) {
      const d = dom.get(s)!, c = cand.get(s)!;
      if (rnd(5)) val.set(s, c[rnd(c.length)]);
      else { let v = rnd(256); for (let q = 0; q < 256 && !d[v]; q++) v = (v + 1) & 0xff; val.set(s, v); }
    }
    if (ok()) return val;
  }
  return null;
}
/** paths of tests of several inputs for which `solve` found no inputs (by handler variant; reported by the coverage table) */
export const unsolved = { n: 0 };
/** one scenario per path of the tree (inputs in load order); `null` for a path with an empty domain */
export function scenarios(l: Lifted, screen: number, cell: number, facing: number, max = 64): Scenario[] {
  const out: Scenario[] = [];
  const walk = (n: Node, loads: number[], cons: [X, boolean][]) => {
    if (out.length >= max) return;
    const ls = [...loads, ...n.effs.filter(e => e.e === 'load').map(e => (e as { s: number }).s)];
    if (n.end.t === 'if') { walk(n.end.yes, ls, cons); walk(n.end.no, ls, cons); return; }
    if (n.end.t === 'ifx') { walk(n.end.yes, ls, [...cons, [n.end.x, true]]); walk(n.end.no, ls, [...cons, [n.end.x, false]]); return; }
    if (n.end.t === 'retry' || !n.dom) return;
    const val = solve(l, ls, n.dom, cons);
    if (!val) { unsolved.n++; return; }
    const sc: Scenario = { screen, cell, facing, nparty: 6, keys: [], rands: [], od: [], quest: [], fields: [] };
    for (const s of ls) {
      const sym = l.syms[s], v = val.get(s)!;
      if (sym.kind === 'key') sc.keys.push(v);
      else if (sym.kind === 'rand') sc.rands.push(v);
      else if (sym.kind === 'nparty') sc.nparty = v;
      else if (sym.kind === 'od') sc.od.push([sym.addr!, v]);
      else if (sym.kind === 'quest') sc.quest.push([sym.k!, sym.off!, v]);
      else if (sym.kind === 'field') sc.fields.push([sym.k!, sym.off!, v]);
    }
    // a quest byte or field of a member beyond the party is never read by the game: keep the party large enough
    for (const [k] of [...sc.quest, ...sc.fields]) if (k >= sc.nparty) return;
    out.push(sc);
  };
  walk(l.tree, [], []);
  return out;
}

// ---- the MM1 side ----------------------------------------------------------------------------------------------------------------------------------------------------------------
const OV_STOP: Record<number, string> = {
  [H.encountr]: 'fight', [H.encounter]: 'fight', [H.loadnext]: 'loadnext', [H.draw]: 'draw', [H.wait1]: 'wait1', [H.inwait]: 'inwait',
  [H.statue]: 'statue', [H.getinfo]: 'getinfo',
};
/** `code`: instructions by address (the x86 interpreter then checks its own decoded length against each: the decoder test) */
export function runMm1(d: Mm1Data, sc: Scenario, code?: Map<number, number[]>): Obs {
  const s = sc.screen, scr = d.screens[s], o = scr.ovr;
  const m = new Mm1Mem(d.mem.ds.slice(), d.mem.cs.slice());
  m.w16(0x138, (s << 9) & 0xffff);
  for (let i = 0; i < 256; i++) { m.w8(MAZE0 + i, scr.page0[i]); m.w8(MAZE0 + 256 + i, scr.page1[i]); }
  m.cs.set(o.code, OVR_CODE);
  m.ds.set(o.data, OVR_DATA);
  m.ds.fill(0, OVR_DATA + o.data.length, OVR_DATA + o.data.length + o.bss);
  m.w16(0x132, OVR_DATA); m.w16(0x134, DISPATCH);
  for (let a = 0x3cb8; a < 0x3cb8 + 0x40; a++) m.w8(a, 0);
  m.w8(0x3bc0, sc.nparty);
  for (const a of [FF.flags, FF.total, FF.count, FF.given]) m.w8(a, 0);
  for (let i = 0; i < 8; i++) m.w8(CHEST_LO + i, 0);
  for (let k = 0; k < 6; k++) { m.w16(0x3ca8 + 2 * k, 0x45fc + 0x80 * k); m.ds.fill(0, 0x45fc + 0x80 * k, 0x45fc + 0x80 * k + 0x80); }
  for (const [k, off, v] of sc.quest) m.w8(0x45fc + 0x80 * k + off, v);
  for (const [k, off, v] of sc.fields) m.w8(0x45fc + 0x80 * k + off, v);
  for (const [a, v] of sc.od) m.w8(a, v);
  const x0 = sc.cell & 15, y0 = sc.cell >> 4;
  m.w8(0x3c38, x0); m.w8(0x3c39, y0); m.w8(0x3c3a, sc.cell);
  setFacing(m, sc.facing);
  const texts: string[] = [];
  let ki = 0, ri = 0, erased = false;
  const read = (a: number) => m.ds[a & 0xffff];
  const stubs = new Map<number, { name: string; fn?: (x: X86) => void }>();
  for (const a of UI_HELPERS) stubs.set(a, { name: 'ui' });
  for (const a of [H.noises, H.dosound]) stubs.set(a, { name: 'sound' });
  for (const a of [H.stanp, H.stanp2, H.ph2, H.ptext]) stubs.set(a, { name: 'text', fn: x => {
    texts.push(showText(convertText(read, x.r16(0x3bd4))));
    // `ph2`'s column after the string (the lifter's rule, hyp): + length for a string with no line break, else left
    if (a === H.ph2) { let n = 0; const p = x.r16(0x3bd4); while (n < 80 && read(p + n) !== 0 && read(p + n) !== 0x40 && read(p + n) !== 0x0d) n++; if (read(p + n) === 0) m.w8(0x3bc4, (m.r8(0x3bc4) + n) & 0xff); }
  } });
  stubs.set(H.wait_, { name: 'key', fn: x => { if (ki >= sc.keys.length) throw new OutOfInput('keys'); x.ax = (x.ax & 0xff00) | sc.keys[ki++]; } });
  stubs.set(H.random, { name: 'random', fn: x => { if (ri >= sc.rands.length) throw new OutOfInput('draws'); x.ax = (x.ax & 0xff00) | sc.rands[ri++]; } });
  // `erase` clears the square's special bit: an observable change only when the square had it (MM1's page-1 bit 7, which the world keeps)
  stubs.set(H.erase, { name: 'erase', fn: () => { if (scr.page1[sc.cell] & 0x80) erased = true; } });
  const stops = [...Object.keys(OV_STOP).map(Number), ...Object.keys(SERVICE_OF).map(Number)];
  const x = new X86({ mem: m, fetch: imageFetch(a => m.cs[a & 0xffff]), stubs, stops, ...(code ? { code } : {}) });
  let end = 'end';
  try {
    x.run(0xf4a1, 400_000);
    const at = x.stop;
    if (at === -1 || x.ip === SENT) end = 'end';
    else if (SERVICE_OF[at] !== undefined) end = `service ${SERVICE_OF[at]}`;
    else switch (OV_STOP[at]) {
      case 'fight': end = fightMm1(m); break;
      case 'wait1': end = 'end'; break;
      case 'inwait': { const al = x.ax & 0xff; end = INWAIT_KEYS.has(al) ? `cmd ${al}` : 'end'; break; }
      case 'loadnext': {
        const t = resolveExit(d.mem, x.ax & 0xff, x.bx & 0xff, x.bp);
        end = `goto ${t} ${m.r8(0x3c38)} ${m.r8(0x3c39)}`; break;
      }
      case 'draw': end = m.r8(0x3c38) !== x0 || m.r8(0x3c39) !== y0 ? `goto ${s} ${m.r8(0x3c38)} ${m.r8(0x3c39)}` : 'end'; break;
      default: end = `stop ${OV_STOP[at] ?? at.toString(16)}`;
    }
  } catch (e) {
    if (e instanceof OutOfInput) end = e.message; else end = 'error ' + (e as Error).message;
  }
  const od = Array.from(m.ds.subarray(OVR_DATA, OVR_DATA + o.data.length + o.bss));
  const quest: number[] = [];
  for (let k = 0; k < sc.nparty; k++) for (let off = QUEST_LO; off <= QUEST_HI; off++) quest.push(m.r8(0x45fc + 0x80 * k + off));
  const fields: number[] = [];
  for (let k = 0; k < sc.nparty; k++) for (const [off] of FIELD_ROWS) fields.push(m.r8(0x45fc + 0x80 * k + off));
  const chest = Array.from({ length: 8 }, (_, i) => m.r8(CHEST_LO + i));
  return { texts, end, erased, od, quest, fields, chest, keys: ki, rands: ri };
}
/** a fight as the differential compares it (MM1 side): the given group (DS:3C21) with its flags and level total, the monster records MM2's ten slots
 *  plus slot 10's count can hold (MM2 repeats slot 10 for monsters 11..15: the stated cap), and the whole group as MM1 gave it */
function fightMm1(m: Mm1Mem): string {
  const flags = m.r8(FF.flags);
  if (!m.r8(FF.given)) return flags ? `fight flags=${flags}` : 'fight';
  const n = m.r8(FF.count), raw: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) { raw.push(m.r8(FF.levels + i), m.r8(FF.types + i)); idx.push(mm1MonsterIndex(m.r8(FF.levels + i), m.r8(FF.types + i))); }
  const capped = n <= 10 ? idx : [...idx.slice(0, 10), ...new Array(n - 10).fill(idx[10])];
  return `fight fixed flags=${flags} total=${m.r8(FF.total)} mons=${capped.join(',')} group=${raw.join(',')}`;
}
/** the same from the MM2 side: the slots opcode 0x12 left (A4-4574.., A4-30654) read back through the provisional ids, the rest from the extension FIGHT block */
function fightMm2(m: Mem, ext: Uint8Array): string {
  const flags = ext[FIGHT];
  if (m.r8(g(-31083)) !== 0x80) return flags ? `fight flags=${flags}` : 'fight';
  const ids: number[] = [];
  for (let k = 0; k < 10; k++) { const id = m.r8(g(-4574) + k); if (id) ids.push(id); }
  const s10 = m.r8(g(-4564));
  if (s10) for (let k = 0; k < m.r8(g(-30654)); k++) ids.push(s10);
  const n = ext[FIGHT + 2], raw: number[] = [];
  for (let i = 0; i < n; i++) raw.push(ext[FIGHT + 3 + i], ext[FIGHT + 18 + i]);
  return `fight fixed flags=${flags} total=${ext[FIGHT + 1]} mons=${ids.map(mm1IndexOfId).join(',')} group=${raw.join(',')}`;
}
const showText = (b: number[] | null) => (b ? b.map(c => (c === 0x40 ? 0x0a : c)) : []).map(c => String.fromCharCode(c)).join('');

// ---- the MM2 side ----------------------------------------------------------------------------------------------------------------------------------------------------------------
const MUL = 0x41c64e6dn, ADD = 0x3039n, M32 = 1n << 32n;
const INV = (() => { let x = 1n; for (let i = 0; i < 6; i++) x = (x * (2n - MUL * x)) % M32; return ((x % M32) + M32) % M32; })();
/** the seed that makes MM2's `randRange(1, n)` return v */
export function seedFor(n: number, v: number): number {
  const k = Math.floor(0x8000 / n);
  const r = (v - 1) * k;
  const s = BigInt(r) << 16n;
  return Number((((s - ADD) % M32 + M32) * INV) % M32);
}
/** a memory view that sets the seed before each draw (the draw's n is the operand of opcode 0x1C, or the extension call's) */
class SteerMem implements Mem {
  private m: Mem; private rands: number[]; private buf: number; private pc: number;
  ri = 0; extN: number[] = []; over = false;
  constructor(m: Mem, rands: number[]) { this.m = m; this.rands = rands; this.buf = g(EV.buf); this.pc = g(EV.pc); }
  r8(a: number) { return this.m.r8(a); }
  r16(a: number) { return this.m.r16(a); }
  r32(a: number) {
    if (a === g(SEED)) {
      const pc = this.m.r16(this.pc);
      const n = this.extN.length ? this.extN.shift()! : (this.m.r8(this.buf + pc - 2) === 0x1c ? this.m.r8(this.buf + pc - 1) : 0);
      if (this.ri >= this.rands.length || !n) this.over = true;
      else this.m.w32(a, seedFor(n, this.rands[this.ri++]));
    }
    return this.m.r32(a);
  }
  w8(a: number, v: number) { this.m.w8(a, v); }
  w16(a: number, v: number) { this.m.w16(a, v); }
  w32(a: number, v: number) { this.m.w32(a, v); }
}

const bases = new WeakMap<M1m2World, Map<number, Mm2State>>();
function baseState(w: M1m2World, s: number): Mm2State {
  let per = bases.get(w);
  if (!per) bases.set(w, (per = new Map()));
  let st = per.get(s);
  if (!st) { st = newGameState(w, 1, { screen: s, equipAll: false }); per.set(s, st); }
  return st;
}
export function runMm2(w: M1m2World, sc: Scenario): Obs {
  const st = baseState(w, sc.screen);
  const fm = st.mem.clone(), ext = (st.ext ?? new Uint8Array(0)).slice();
  const m = new SteerMem(fm, sc.rands);
  const o = w.mm1.screens[sc.screen].ovr;
  m.w8(g(EV.px), sc.cell & 15); m.w8(g(EV.py), sc.cell >> 4);
  m.w8(g(FACE), LETTERS[sc.facing]); faceMasks(fm);
  m.w16(g(PSIZE), sc.nparty);
  ext.fill(0, REGS, REGS + REGS_N);
  ext.fill(0, CHEST, CHEST + CHEST_LEN); ext.fill(0, FIGHT, FIGHT + 3);
  for (const [a, v] of sc.od) ext[OD + a - OVR_DATA] = v;
  const roster = (k: number) => m.r16(g(-31082) + 2 * k);
  for (let k = 0; k < 6; k++) ext.fill(0, QUEST + roster(k) * QUEST_N, QUEST + (roster(k) + 1) * QUEST_N);
  for (const [k, off, v] of sc.quest) ext[QUEST + roster(k) * QUEST_N + off - QUEST_LO] = v;
  // the bridged member fields: every mapped byte of the six records from the MM1 record the MM1 side starts with (zeros + the scenario's fields)
  const rec = (k: number) => g(MM2_ROSTER) + roster(k) * MM2_REC;
  for (let k = 0; k < 6; k++) for (const [off, o2, tr] of FIELD_ROWS) {
    const f = sc.fields.find(q => q[0] === k && q[1] === off);
    m.w8(rec(k) + o2, toMm2(tr, f ? f[2] : 0));
  }
  const cellAt = g(CELLS) + sc.cell;
  const bit0 = m.r8(cellAt) & 0x80;
  const texts: string[] = [];
  let ki = 0, end = 'end';
  const table = w.ext.events?.ext[sc.screen] ?? [];
  const key = () => {
    if (ki >= sc.keys.length) throw new OutOfInput('keys');
    const pc = m.r16(g(EV.pc)), op = m.r8(g(EV.buf) + pc - 1);
    const k = sc.keys[ki++];
    return op === 0x07 ? 0x20 : k;
  };
  const io: EventIo = {
    calls: [],
    key,
    line: () => { throw new OutOfInput('line'); },
    battle: () => null,
    abort253: () => 0,
    ui: (_w, _op, bytes) => { texts.push(bytes.map(c => String.fromCharCode(c)).join('')); },
    onCall: (name, args) => {
      if (name === 'goto') end = `goto ${args[0]} ${args[1]} ${args[2]}`;
      else if (name.startsWith('svc')) end = `service ${name.slice(3)}`;
      else if (name === 'sound' && args[0] >= 0x80) {
        if (args[0] >= EXT_PAGE_OP) { extEntryOf(table, args[0] - 0x80, ext); return; }
        const e = extEntryOf(table, args[0] - 0x80, ext);
        if (!e) { end = 'error no-entry'; return; }
        // the draws an extension call makes (RAND, also inside a MULTI), in order
        const rands = (q: number[]): number[] => (q[0] === EXT.RAND ? [q[1]] : q[0] === EXT.MULTI ? (() => { const r: number[] = []; for (let i = 1; i < q.length; i += 1 + q[i]) r.push(...rands(q.slice(i + 1, i + 1 + q[i]))); return r; })() : []);
        m.extN = rands(e);
        runExt(e, { mem: m, state: ext, screen: sc.screen, key: () => key(), goto: (s2, x, y) => io.onCall!('goto', [s2, x, y]), log: () => { end = 'log'; } });
      }
    },
  };
  m.w8(g(-31052), 0);
  try { cellEvents(m, io); if (end === 'end' && m.r8(g(-31052)) === 0xfe) end = 'cmd 211'; }
  catch (e) {
    if (e instanceof BattleSuspend) end = fightMm2(m, ext);
    else if (e instanceof OutOfInput) end = e.message;
    else end = 'error ' + (e as Error).message;
  }
  if (m.over) end = 'out of draws';
  const erased = bit0 !== 0 && (m.r8(cellAt) & 0x80) === 0;
  const od = Array.from(ext.subarray(OD, OD + o.data.length + o.bss));
  const quest: number[] = [];
  for (let k = 0; k < sc.nparty; k++) for (let off = QUEST_LO; off <= QUEST_HI; off++) quest.push(ext[QUEST + roster(k) * QUEST_N + off - QUEST_LO]);
  const fields: number[] = [];
  for (let k = 0; k < sc.nparty; k++) for (const [, o2, tr] of FIELD_ROWS) fields.push(toMm1(tr, m.r8(rec(k) + o2)));
  const chest = Array.from(ext.subarray(CHEST, CHEST + CHEST_LEN));
  return { texts, end, erased, od, quest, fields, chest, keys: ki, rands: m.ri };
}

// ---- grading ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
export function compare(a: Obs, b: Obs): DiffGrade {
  if (a.texts.length !== b.texts.length || a.texts.some((t, i) => t !== b.texts[i])) return 'diff:texts';
  if (a.end !== b.end) return 'diff:end';
  if (a.erased !== b.erased) return 'diff:erase';
  if (a.od.some((v, i) => v !== b.od[i])) return 'diff:scratch';
  if (a.quest.some((v, i) => v !== b.quest[i])) return 'diff:quest';
  if (a.fields.some((v, i) => v !== b.fields[i])) return 'diff:fields';
  if (a.chest.some((v, i) => v !== b.chest[i])) return 'diff:chest';
  if (a.keys !== b.keys) return 'diff:keys';
  if (a.rands !== b.rands) return 'diff:draws';
  return 'same';
}
export interface HandlerDiff { h: HandlerInfo; grade: DiffGrade; runs: number; first?: { sc: Scenario; mm1: Obs; mm2: Obs } }
/** grade one translated handler over its scenarios (every (cell, facing) entry, every path) */
export function diffHandler(w: M1m2World, h: HandlerInfo, maxPaths = 64, code?: Map<number, number[]>): HandlerDiff {
  let runs = 0;
  const cases: Scenario[] = [];
  for (const v of h.variants) {
    if (v.cell !== undefined) { cases.push(...scenarios(v.lifted, h.screen, v.cell, v.facing!, maxPaths)); continue; }
    h.cells.forEach(([cell, mask], i) => {
      const f = FACE_MASK.findIndex(fm => fm & mask);
      cases.push(...scenarios(v.lifted, h.screen, cell, f, i === 0 ? maxPaths : 4));
    });
  }
  for (const sc of cases) {
    runs++;
    const a = runMm1(w.mm1, sc, code), b = runMm2(w, sc), gr = compare(a, b);
    if (gr !== 'same') return { h, grade: gr, runs, first: { sc, mm1: a, mm2: b } };
  }
  return { h, grade: 'same', runs };
}

/** per overlay: handlers, translated and graded `same`, translated with a difference, untranslated, gates; `full` = every handler `same` */
export interface OverlayCoverage { ovr: string; screen: number; handlers: number; same: number; diff: number; untranslated: number; gate: number; full: boolean }
export interface Coverage { overlays: OverlayCoverage[]; diffs: HandlerDiff[]; reasons: Map<string, number>; runs: number }
export function coverage(w: M1m2World): Coverage {
  const ev = w.ext.events;
  if (!ev) throw new Error('mm1-on-mm2: the world was built without events');
  const per = new Map<string, OverlayCoverage>(), diffs: HandlerDiff[] = [], reasons = new Map<string, number>();
  let runs = 0;
  for (const h of ev.handlers) {
    let o = per.get(h.ovr);
    if (!o) per.set(h.ovr, (o = { ovr: h.ovr, screen: h.screen, handlers: 0, same: 0, diff: 0, untranslated: 0, gate: 0, full: false }));
    o.handlers++;
    if (h.grade === 'gate') { o.gate++; continue; }
    if (h.grade === 'untranslated') { o.untranslated++; const r = (h.why ?? '?').replace(/[:@][0-9a-f]+$/, ''); reasons.set(r, (reasons.get(r) ?? 0) + 1); continue; }
    const d = diffHandler(w, h);
    runs += d.runs; diffs.push(d);
    if (d.grade === 'same') o.same++; else o.diff++;
  }
  for (const o of per.values()) o.full = o.same === o.handlers;
  return { overlays: [...per.values()], diffs, reasons, runs };
}
