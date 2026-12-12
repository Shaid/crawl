/**
 * Generator of the special-cell handlers as TypeScript (`rt-port-mm1-overlays`, inventory phase P5; user decision 2026-12-12). Run by hand, like an
 * extractor, when the generated files need to change:
 *
 *   npx tsx tools/mm1/remake/gen-handlers.ts --all [data/mm1/dosega]      every handler the walk accepts (before a grading run)
 *   npx tsx tools/mm1/remake/grade-handlers.ts                writes generated/handlers-grade.json (+ -detail.json)
 *   npx tsx tools/mm1/remake/gen-handlers.ts [data/mm1/dosega]            only the graded handlers (the committed output)
 *
 * A handler is graded when ovr-explore.ts's coverage-guided scripts reach every segment of it and every script is equal to the image run (ml-parity
 * `play`'s comparison); the others stay on the image by address (ovr-rt.ts `portedAt`).
 *
 * It reads the user's `.OVR` files, decodes the dispatcher at CS:0xF4A1 and every handler its table names (x86-decode.ts, the decoder checked against the
 * interpreter), and writes tools/mm1/remake/handlers/<NAME>.ts (one per overlay) plus handlers/index.ts. The output holds only control flow: case labels and
 * jump targets at code offsets, the instruction counts of each straight segment, and calls into ovr-rt.ts. Every operand (immediate, displacement) is read
 * at run time from the loaded overlay (`$.ib` / `$.iw` / `$.ix` at its code offset); data, tables and texts are read from memory as the game reads them. No
 * byte, string or value of the user's files is written (the guard: handlers.test.ts).
 *
 * Gates (gates.ts: the gate handler entries, DEMON's overlay) are refused by address before any decode: their code is never fetched. A handler whose code
 * jumps, calls or falls into a gate's span (from a gate entry to the next handler entry) is generated up to there: the address is a gate exit
 * (`GATE_EXITS`), where the run goes on in the image with the CPU state (ovr-rt.ts `far`), so only the gate's own code runs by reference. Other refusals (reason in the census, generated/ only): a
 * helper ovr-rt.ts does not stand in for, an instruction form outside the set below, a read of flags a helper left undefined, overlapping code.
 * The census (counts per overlay, every handler's status) goes to tools/mm1/rules_oracle/generated/handlers-census.json (gitignored).
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOvr, tableLayout, OVR_CODE, OVR_DATA, DISPATCH, type Ovr } from '../ovr.ts';
import { decode, type Insn, type Opnd } from '../../mm1-on-mm2/translate/x86-decode.ts';
import { GATE_HANDLERS, GATE_OVERLAYS, guardCs } from '../../mm1-on-mm2/translate/gates.ts';
import { isReturning, isStop, FLAGS_KEPT, FLAGS_SET, EXT } from './ovr-rt.ts';

const ALU = ['add', 'or', 'adc', 'sbb', 'and', 'sub', 'xor', 'cmp'];
const SHIFT = ['rol', 'ror', 'rcl', 'rcr', 'shl', 'shr', 'sal', 'sar'];
const PREFIX = new Set([0x2e, 0x26, 0x3e, 0x36, 0xf2, 0xf3]);
const hex = (a: number) => '0x' + a.toString(16);

class Refuse extends Error {}

/** what the generator knows about one instruction */
interface I { i: Insn; pfx: number; op: number; modrm?: number }

export interface OverlayGen { name: string; code: string; miss: true | string | undefined; handlers: { entry: number; ok: boolean; why?: string; gate?: boolean; insns?: number; exits?: number }[] }

/** the handler entries the dispatcher's scan can reach (bl = 0 .. count - 1, at least 0), as `ovr.ts` `dispatch` reads them */
export function handlerEntries(o: Ovr): number[] {
  const lay = tableLayout(o)!;
  const d = (a: number) => (a - OVR_DATA < o.data.length ? o.data[a - OVR_DATA] : 0);
  const count = Math.max(1, d(lay.countAddr));
  const out = new Set<number>();
  for (let bl = 0; bl < count; bl++) out.add(d(lay.handlers + 2 * bl) | (d(lay.handlers + 2 * bl + 1) << 8));
  return [...out];
}

export function genOverlay(name: string, o: Ovr, grade?: { handlers: number[]; miss: boolean }): OverlayGen {
  const gates = GATE_HANDLERS[name] ?? [];
  const entries = handlerEntries(o);
  const end = OVR_CODE + o.code.length;
  // a gate handler's span: from its entry to the next handler entry (or the code's end); never fetched
  const starts = [...new Set([DISPATCH, ...entries])].filter(a => a >= OVR_CODE && a < end).sort((a, b) => a - b);
  const gateSpans = gates.map(g => [g, starts.find(s => s > g) ?? end] as [number, number]);
  const inGate = (a: number) => gateSpans.some(([s, e]) => a >= s && a < e);
  const fetch = (a: number) => {
    a &= 0xffff;
    if (inGate(a)) throw new Refuse(`reaches gate code at ${hex(a)}`);
    guardCs(name, a);
    if (a < OVR_CODE || a >= end) throw new Refuse(`code outside the overlay at ${hex(a)}`);
    return o.code[a - OVR_CODE];
  };
  const byte = (a: number) => o.code[a - OVR_CODE];
  const cache = new Map<number, I>();
  const insn = (a: number): I => {
    let x = cache.get(a);
    if (x) return x;
    let i: Insn;
    try { i = decode(fetch, a); } catch (e) { if (e instanceof Refuse) throw e; throw new Refuse(`decode at ${hex(a)}: ${(e as Error).message}`); }
    for (let k = 0; k < i.len; k++) fetch(a + k);
    let pfx = 0; while (PREFIX.has(byte(a + pfx))) pfx++;
    const op = byte(a + pfx);
    x = { i, pfx, op };
    if (needsModrm(op)) x.modrm = byte(a + pfx + 1);
    cache.set(a, x);
    return x;
  };

  /** gate exits: addresses in a gate span (a gate handler's entry or the code after it up to the next entry) that accepted code jumps, calls or falls
   *  into. They are never fetched: the generated code hands the run to the image there with its CPU state (ovr-rt.ts `far`), so only the gate routine
   *  runs by reference. */
  const exits = new Set<number>();
  /** dead return sites: the address after a local call whose routine starts by popping its return address (`pop reg`; it returns further up). No
   *  code is generated there and the walk does not follow it; were it ever reached, the run would go on in the image (ovr-rt.ts `far`) */
  const dead = new Set<number>(), deadOf = new Map<number, Set<number>>();
  const popsReturn = (t: number) => { try { const j = insn(t).i; return j.op === 'pop' && j.dst?.k === 'r'; } catch { return false; } };
  /** the instructions of a routine from `entry`; `disp` = the dispatcher (its `call di` allowed); `ex` collects its gate exits */
  const walk = (entry: number, disp: boolean, stop?: number, ex = new Set<number>(), dx = new Set<number>()): Set<number> => {
    if (gates.includes(entry)) throw new Refuse('gate');
    const seen = new Set<number>(), q0: number[] = [entry];
    const q = { pop: () => q0.pop(), push: (...xs: number[]) => { for (const x of xs) { if (inGate(x)) { if (disp) throw new Refuse(`the dispatcher reaches gate code at ${hex(x)}`); ex.add(x); } else q0.push(x); } }, get length() { return q0.length; } };
    while (q.length) {
      const a = q.pop()!;
      if (seen.has(a) || a === stop) continue;
      const x = insn(a); seen.add(a);
      const i = x.i, nx = (a + i.len) & 0xffff;
      check(x, disp);
      switch (i.op) {
        case 'call':
          if (i.target! < OVR_CODE) {
            if (isReturning(i.target!) || i.target === EXT.wait_) q.push(nx);
            else if (!isStop(i.target!)) throw new Refuse(`helper ${hex(i.target!)}`);
          } else if (inGate(i.target!)) q.push(i.target!);              // a call into gate code: the image runs it and what follows its return
          else if (popsReturn(i.target!)) { q.push(i.target!); dx.add(nx); }
          else { q.push(i.target!, nx); }
          break;
        case 'jmp':
          if (i.target! < OVR_CODE) { if (!isStop(i.target!) && !isReturning(i.target!)) throw new Refuse(`helper ${hex(i.target!)}`); }
          else q.push(i.target!);
          break;
        case 'jcc': case 'loop': case 'loope': case 'loopne': q.push(i.target!, nx); break;
        case 'ret': if (i.src) throw new Refuse('ret n'); break;
        case 'calli': q.push(nx); break;
        default: q.push(nx);
      }
    }
    return seen;
  };

  const handlers: OverlayGen['handlers'] = [];
  // the miss path (after the scan's `jb`): some overlays run their own code there (a gate in one): walked on its own, the runtime runs it only when it is here
  let missAt = DISPATCH;
  for (let a = DISPATCH, k = 0; k < 16; k++) { const i = insn(a).i; a = (a + i.len) & 0xffff; if (i.op === 'jcc' && (i.cc! & 15) === 2 && i.target! < a) { missAt = a; break; } }
  if (missAt === DISPATCH) throw new Error(`${name}: no dispatcher scan`);
  const dispSet = walk(DISPATCH, true, missAt);
  let missSet: Set<number> | null = null, missWhy: string | undefined;
  const missEx = new Set<number>();
  const missDead = new Set<number>();
  try { missSet = walk(missAt, false, undefined, missEx, missDead); } catch (err) { if (!(err instanceof Refuse) && !(err instanceof Error && /gate data/.test(err.message))) throw err; missWhy = (err as Error).message; }
  if (missSet) { const why = flagCheck(missAt, missSet, 0, insn); if (why) { missSet = null; missWhy = why; } }
  const ok = new Map<number, Set<number>>(), exOf = new Map<number, Set<number>>();
  for (const e of entries) {
    if (gates.includes(e)) { handlers.push({ entry: e, ok: false, gate: true, why: 'gate' }); continue; }
    try { const ex = new Set<number>(), dx = new Set<number>(); ok.set(e, walk(e, false, undefined, ex, dx)); exOf.set(e, ex); deadOf.set(e, dx); } catch (err) {
      if (!(err instanceof Refuse) && !(err instanceof Error && /gate data/.test(err.message))) throw err;
      handlers.push({ entry: e, ok: false, why: (err as Error).message });
    }
  }
  // overlapping instructions between the dispatcher and the accepted handlers: refuse the handlers involved
  for (;;) {
    const owner = new Map<number, number>();
    let bad = -1;
    const all: [number, number][] = [...[...dispSet].map(a => [a, -1] as [number, number]), ...[...ok].flatMap(([e, s]) => [...s].map(a => [a, e] as [number, number]))];
    for (const [a, e] of all) {
      const len = insn(a).i.len;
      for (let k = 1; k < len; k++) if (owner.has(a + k) || all.some(([b]) => b === a + k)) { bad = e; break; }
      owner.set(a, e);
      if (bad !== -1) break;
    }
    if (bad === -1) break;
    if (bad < 0) throw new Error(`${name}: the dispatcher overlaps other code`);
    ok.delete(bad); handlers.push({ entry: bad, ok: false, why: 'overlapping code' });
  }
  // flags: no read of a flag a helper left undefined
  const flagsOk = (entry: number, set: Set<number>, init: number): string | null => flagCheck(entry, set, init, insn);
  const df = flagsOk(DISPATCH, dispSet, 0);
  if (df) throw new Error(`${name}: dispatcher ${df}`);
  for (const [e, s] of [...ok]) { const why = flagsOk(e, s, 15); if (why) { ok.delete(e); handlers.push({ entry: e, ok: false, why }); } }
  // the grade (handlers.test.ts / ovr-explore.ts, by hand): only handlers whose every segment was reached with parity on every script stay; the rest run on the image
  if (grade) {
    for (const [e, s] of [...ok]) if (!grade.handlers.includes(e)) { ok.delete(e); handlers.push({ entry: e, ok: false, why: 'not graded', insns: s.size }); }
    if (missSet && !grade.miss) { missSet = null; missWhy = 'not graded'; }
  }
  for (const [e, s] of ok) handlers.push({ entry: e, ok: true, insns: s.size, ...(exOf.get(e)?.size ? { exits: exOf.get(e)!.size } : {}) });
  for (const x of missSet ? missEx : []) exits.add(x);
  for (const e of ok.keys()) for (const x of exOf.get(e) ?? []) exits.add(x);
  for (const x of missSet ? missDead : []) dead.add(x);
  for (const e of ok.keys()) for (const x of deadOf.get(e) ?? []) dead.add(x);
  handlers.sort((a, b) => a.entry - b.entry);

  // ---- emit ----
  const code = new Set<number>([...dispSet, ...(missSet ?? [])]);
  for (const s of ok.values()) for (const a of s) code.add(a);
  const addrs = [...code].sort((a, b) => a - b);
  // leaders: entries, targets, the address after every control transfer and every helper call (a resume point after a key wait)
  const lead = new Set<number>([DISPATCH, missAt, ...ok.keys()]);
  for (const a of addrs) {
    const i = insn(a).i, nx = (a + i.len) & 0xffff;
    if (i.target !== undefined && i.target >= OVR_CODE) lead.add(i.target);
    if (['jcc', 'jmp', 'call', 'ret', 'loop', 'loope', 'loopne', 'calli'].includes(i.op)) lead.add(nx);
  }
  const segOf = (a: number) => { let s = a; while (!lead.has(s)) s = addrs[addrs.indexOf(s) - 1]; return s; };
  const lines: string[] = [];
  let seg = -1, k = 0, open = false;
  const flush = (ind: string) => { if (seg >= 0) lines.push(`${ind}$.n(${hex(seg)}, ${k});`); k = 0; };
  for (let idx = 0; idx < addrs.length; idx++) {
    const a = addrs[idx], x = insn(a), i = x.i, nx = (a + i.len) & 0xffff;
    if (lead.has(a)) {
      // a fall-through into a label: an explicit jump (no switch fall-through)
      if (open) { flush('      '); lines.push(`      pc = ${hex(a)}; continue;`); }
      lines.push(`    case ${hex(a)}:`);
      seg = a; k = 0;
    }
    const em = emit(x, a, nx);
    if (em.ext) { flush('      '); lines.push(...em.s.map(s => '      ' + s)); seg = -1; }
    else if (em.ctl) { k++; flush('      '); lines.push(...em.s.map(s => '      ' + s)); seg = -1; }
    else { k++; lines.push(...em.s.map(s => '      ' + s)); }
    // a fall-through into code that is not next in the file (never seen; kept exact)
    const next = addrs[idx + 1];
    open = falls(i) && !em.end;
    if (open && next !== nx) { flush('      '); lines.push(`      pc = ${hex(nx)}; continue;`); open = false; }
    if (em.end) seg = -1;
  }
  // per-handler segments (coverage nodes): the leaders reachable from the entry
  const segs = (s: Set<number>) => [...new Set([...s].map(segOf))].sort((a, b) => a - b);
  const dispSegs = new Set(segs(dispSet));
  const hs = [...ok].sort((a, b) => a[0] - b[0]).map(([e, s]) => `  [${hex(e)}, [${segs(s).filter(x => !dispSegs.has(x)).map(hex).join(', ')}]],`);
  const out = [
    `/**`,
    ` * GENERATED by tools/mm1/remake/gen-handlers.ts from the user's ${name}.OVR: do not edit. Regenerate with \`npx tsx tools/mm1/remake/gen-handlers.ts\``,
    ` * (needs data/mm1/dosega). The special-cell dispatcher (CS:0xF4A1) and the handlers listed in HANDLERS as control flow only: case labels and targets are`,
    ` * code offsets, \`$.n\` carries each straight segment's instruction count, every operand is read at run time from the loaded overlay (ovr-rt.ts).`,
    ` * Gate handlers are not here (never decoded). Rules on what this file may hold: handlers.test.ts \`literals\`.`,
    ` */`,
    `import type { Cpu } from '../ovr-rt.ts';`,
    `import type { MlStop } from '../mainloop.ts';`,
    ``,
    `export const HANDLERS: [number, number[]][] = [`,
    ...hs,
    `];`,
    `export const DISPATCHER: number[] = [${[...dispSegs].map(hex).join(', ')}];`,
    `/** the miss path's segments; empty when it is not here (it runs code the generator refused: the image runs a miss) */`,
    `export const MISS: number[] = [${missSet ? segs(missSet).filter(x => !dispSegs.has(x)).map(hex).join(', ') : ''}];`,
    `export const MISS_OK = ${missSet ? 'true' : 'false'};`,
    `/** gate exits: code offsets inside a gate's span the code above jumps or calls to; the run goes on in the image there (never decoded) */`,
    `export const GATE_EXITS: number[] = [${[...exits].sort((a, b) => a - b).map(hex).join(', ')}];`,
    `/** dead return sites: after a call to a routine that pops its return address first; never generated, the image goes on there if one is reached */`,
    `export const DEAD_RETURNS: number[] = [${[...dead].filter(x => !code.has(x)).sort((a, b) => a - b).map(hex).join(', ')}];`,
    ``,
    `export function run($: Cpu, pc: number): MlStop {`,
    `  for (;;) {`,
    `    switch (pc) {`,
    ...lines,
    `    default: return $.far(pc);`,
    `    }`,
    `  }`,
    `}`,
    ``,
  ];
  return { name, code: out.join('\n'), handlers, miss: missSet ? true : missWhy };
}

const falls = (i: Insn) => !['jmp', 'ret', 'retf', 'iret', 'jmpi', 'calli'].includes(i.op) && !(i.op === 'call' && i.target! < OVR_CODE && isStop(i.target!) && i.target !== EXT.wait_);

function needsModrm(op: number): boolean {
  if (op < 0x40 && (op & 7) < 4) return true;
  return [0x80, 0x81, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8d, 0x8e, 0x8f, 0xc4, 0xc5, 0xc6, 0xc7, 0xd0, 0xd1, 0xd2, 0xd3, 0xf6, 0xf7, 0xfe, 0xff].includes(op);
}

/** instruction forms the generated code supports (everything else refuses the handler) */
function check(x: I, disp: boolean) {
  const i = x.i, o = i.op;
  const okOps = new Set([...ALU, ...SHIFT, 'test', 'mov', 'lea', 'xchg', 'inc', 'dec', 'not', 'neg', 'mul', 'div', 'push', 'pop', 'cbw', 'cwd', 'clc', 'stc', 'cmc',
    'cld', 'std', 'nop', 'jcc', 'jmp', 'call', 'ret', 'loop', 'loope', 'loopne']);
  if (o === 'calli') { if (disp && i.src?.k === 'r') return; throw new Refuse('indirect call'); }
  if (!okOps.has(o)) throw new Refuse(`instruction ${o}`);
  if (i.rep) throw new Refuse('rep prefix');
  for (const p of [i.dst, i.src]) if (p?.k === 's') throw new Refuse('segment register');
  if (o === 'jcc' && (i.cc! & 14) === 10) throw new Refuse('parity jump');
  if ((o === 'push' || o === 'pop') && i.w === false) throw new Refuse('byte push');
}

/** the flags each instruction reads / leaves (bit 0 CF, 1 ZF, 2 SF, 3 OF) */
const CC_READ: Record<number, number> = { 0: 8, 2: 1, 4: 2, 6: 3, 8: 4, 12: 12, 14: 14 };
function flagCheck(entry: number, set: Set<number>, init: number, insn: (a: number) => I): string | null {
  // functions: local call targets; their bodies (not through calls); the return sites of calls to them
  const callers = new Map<number, number[]>();
  for (const a of set) { const i = insn(a).i; if (i.op === 'call' && i.target! >= OVR_CODE) { const l = callers.get(i.target!) ?? []; l.push((a + i.len) & 0xffff); callers.set(i.target!, l); } }
  const retSites = new Map<number, number[]>();      // ret address -> return sites
  for (const [f, sites] of callers) {
    const seen = new Set<number>(), q = [f];
    while (q.length) {
      const a = q.pop()!;
      if (seen.has(a) || !set.has(a)) continue;
      seen.add(a);
      const i = insn(a).i, nx = (a + i.len) & 0xffff;
      if (i.op === 'ret' || (i.op === 'jmp' && i.target! < OVR_CODE && isReturning(i.target!))) { const l = retSites.get(a) ?? []; l.push(...sites); retSites.set(a, l); continue; }
      for (const s of succ(i, nx)) q.push(s);
    }
  }
  const st = new Map<number, number>();
  const q: [number, number][] = [[entry, init]];
  const retOut = new Map<number, number>();
  while (q.length) {
    const [a, b0] = q.pop()!;
    if (!set.has(a)) continue;
    const old = st.get(a);
    const b = old === undefined ? b0 : old | b0;
    if (old === b) continue;
    st.set(a, b);
    const x = insn(a), i = x.i, nx = (a + i.len) & 0xffff;
    let read = 0;
    if (i.op === 'jcc') read = CC_READ[i.cc! & 14] ?? 15;
    if (i.op === 'adc' || i.op === 'sbb' || i.op === 'rcl' || i.op === 'rcr' || i.op === 'cmc') read |= 1;
    if (i.op === 'loope' || i.op === 'loopne') read |= 2;
    if (b & read) return `reads flags a helper left undefined at ${hex(a)}`;
    let out = b;
    if (ALU.includes(i.op) || i.op === 'test' || i.op === 'neg') out = 0;
    else if (i.op === 'inc' || i.op === 'dec') out = b & 1;
    else if (SHIFT.includes(i.op)) { if (i.src?.k === 'i') out = SHIFT.indexOf(i.op) >= 4 ? b & 8 : b & ~1; }
    else if (i.op === 'mul' || i.op === 'clc' || i.op === 'stc') out = b & ~1;
    if (i.op === 'call' && i.target! < OVR_CODE) {
      const t = i.target!;
      if (t === EXT.wait_) { q.push([nx, 15]); continue; }
      if (isStop(t)) continue;
      q.push([nx, FLAGS_KEPT.has(t) ? b : FLAGS_SET.has(t) ? 0 : 15]); continue;
    }
    if (i.op === 'jmp' && i.target! < OVR_CODE) {
      if (isReturning(i.target!)) { const r = FLAGS_KEPT.has(i.target!) ? b : FLAGS_SET.has(i.target!) ? 0 : 15; for (const s of retSitesOfTail(a)) q.push([s, r]); }
      continue;
    }
    if (i.op === 'call' && i.target! >= OVR_CODE) {
      q.push([i.target!, out]);
      const r = retOut.get(i.target!);
      if (r !== undefined) q.push([nx, r]);
      continue;
    }
    if (i.op === 'ret') {
      for (const s of retSites.get(a) ?? []) {
        // the callee's return state, for later calls too
        const f = [...callers].find(([, ss]) => ss.includes(s))?.[0];
        if (f !== undefined) retOut.set(f, (retOut.get(f) ?? 0) | out);
        q.push([s, out]);
      }
      continue;
    }
    if (i.op === 'calli') { q.push([nx, 15]); continue; }
    for (const s of succ(i, nx)) q.push([s, out]);
  }
  return null;
  /** a `jmp helper` that returns goes back to whoever called the routine it sits in: its return sites */
  function retSitesOfTail(a: number): number[] { return retSites.get(a) ?? []; }
}
function succ(i: Insn, nx: number): number[] {
  switch (i.op) {
    case 'jmp': return i.target! >= OVR_CODE ? [i.target!] : [];
    case 'jcc': case 'loop': case 'loope': case 'loopne': return [i.target!, nx];
    case 'ret': return [];
    case 'call': return i.target! >= OVR_CODE ? [nx] : (isReturning(i.target!) || i.target === EXT.wait_ ? [nx] : []);
    default: return [nx];
  }
}

/** one instruction as statements; `ext` = a helper call / jump (counted by ovr-rt.ts), `ctl` = a transfer (counted here, flushed first), `end` = no fall-through */
function emit(x: I, a: number, nx: number): { s: string[]; ext?: boolean; ctl?: boolean; end?: boolean } {
  const i = x.i, w = i.w, S = w ? '16' : '8';
  const immAt = (size: number) => a + i.len - size;
  const imm = (o: Opnd): string => {
    if (x.op === 0x83) return `$.ix(${hex(immAt(1))})`;
    return (o as { w: boolean }).w ? `$.iw(${hex(immAt(2))})` : `$.ib(${hex(immAt(1))})`;
  };
  // memory: the address expression (displacement read from the code at its offset)
  const addr = (o: Opnd & { k: 'm' }): string => {
    if (o.base === null) {
      const at = x.op >= 0xa0 && x.op <= 0xa3 ? a + x.pfx + 1 : a + x.pfx + 2;
      return `$.iw(${hex(at)})`;
    }
    const mod = (x.modrm! >> 6) & 3, at = a + x.pfx + 2;
    if (mod === 0) return `$.eb(${o.base})`;
    if (mod === 1) return `$.ea(${o.base}, $.ix(${hex(at)}))`;
    return `$.ea(${o.base}, $.iw(${hex(at)}))`;
  };
  const rd = (o: Opnd, A?: string): string => {
    if (o.k === 'r') return `$.g${o.w ? '16' : '8'}(${o.r})`;
    if (o.k === 'i') return imm(o);
    if (o.k === 'm') return `$.${o.seg === 'c' ? 'c' : 'm'}${o.w ? '16' : '8'}(${A ?? addr(o)})`;
    throw new Refuse('operand');
  };
  const wr = (o: Opnd, v: string, A?: string): string => {
    if (o.k === 'r') return `$.p${o.w ? '16' : '8'}(${o.r}, ${v});`;
    if (o.k === 'm') return `$.${o.seg === 'c' ? 'cw' : 'w'}${o.w ? '16' : '8'}(${A ?? addr(o)}, ${v});`;
    throw new Refuse('operand');
  };
  /** a statement over the destination (computed once when it is memory) */
  const rmw = (d: Opnd, f: (get: string, A?: string) => string): string[] => {
    if (d.k === 'm') return [`{ const a = ${addr(d)}; ${f(rd(d, 'a'), 'a')} }`];
    return [f(rd(d))];
  };
  const o = i.op;
  if (ALU.includes(o)) {
    const k = ALU.indexOf(o);
    if (o === 'cmp') return { s: [`$.a${S}(7, ${rd(i.dst!)}, ${rd(i.src!)});`] };
    return { s: rmw(i.dst!, (g, A) => wr(i.dst!, `$.a${S}(${k}, ${g}, ${rd(i.src!)})`, A)) };
  }
  switch (o) {
    case 'test': return { s: [`$.a${S}(4, ${rd(i.dst!)}, ${rd(i.src!)});`] };
    case 'mov': return { s: [wr(i.dst!, rd(i.src!))] };
    case 'lea': return { s: [wr(i.dst!, addr(i.src as Opnd & { k: 'm' }))] };
    case 'xchg': {
      const d = i.dst!, s = i.src!;
      if (d.k === 'm') return { s: [`{ const a = ${addr(d)}; const t = ${rd(d, 'a')}; ${wr(d, rd(s), 'a')} ${wr(s, 't')} }`] };
      return { s: [`{ const t = ${rd(d)}; ${wr(d, rd(s))} ${wr(s, 't')} }`] };
    }
    case 'inc': case 'dec': return { s: rmw(i.dst!, (g, A) => wr(i.dst!, `$.${o}${(i.dst as { w: boolean }).w ? '16' : '8'}(${g})`, A)) };
    case 'not': return { s: rmw(i.dst!, (g, A) => wr(i.dst!, `$.not${S}(${g})`, A)) };
    case 'neg': return { s: rmw(i.dst!, (g, A) => wr(i.dst!, `$.neg${S}(${g})`, A)) };
    case 'mul': return { s: [`$.mul${S}(${rd(i.src!)});`] };
    case 'div': return { s: [`$.div${S}(${rd(i.src!)});`] };
    case 'push': return { s: [`$.push(${rd(i.src!)});`] };
    case 'pop': return { s: rmw(i.dst!, (_g, A) => wr(i.dst!, `$.pop()`, A)) };
    case 'cbw': case 'cwd': case 'clc': case 'stc': case 'cmc': case 'cld': case 'std': return { s: [`$.${o}();`] };
    case 'nop': return { s: [] };
    case 'jcc': return { s: [`if ($.cc(${i.cc})) { pc = ${hex(i.target!)}; continue; }`], ctl: true };
    case 'loop': case 'loope': case 'loopne': return { s: [`if ($.loop(${['loop', 'loope', 'loopne'].indexOf(o)})) { pc = ${hex(i.target!)}; continue; }`], ctl: true };
    case 'jmp':
      if (i.target! >= OVR_CODE) return { s: [`pc = ${hex(i.target!)}; continue;`], ctl: true, end: true };
      if (isStop(i.target!)) return { s: [`return $.s(${hex(i.target!)});`], ext: true, end: true };
      return { s: [`$.x(${hex(i.target!)}); pc = $.pop(); continue;`], ext: true, end: true };
    case 'call':
      if (i.target! >= OVR_CODE) return { s: [`$.push(${hex(nx)}); pc = ${hex(i.target!)}; continue;`], ctl: true, end: true };
      if (isStop(i.target!)) return { s: [`return $.s(${hex(i.target!)}, ${hex(nx)});`], ext: true, end: true };
      return { s: [`$.x(${hex(i.target!)});`], ext: true };
    case 'ret': return { s: [`pc = $.pop(); continue;`], ctl: true, end: true };
    case 'calli': return { s: [`$.push(${hex(nx)}); pc = ${rd(i.src!)}; continue;`], ctl: true, end: true };
  }
  if (SHIFT.includes(o)) {
    const kind = SHIFT.indexOf(o), f = i.src!.k === 'i' ? 's1_' : 'sc';
    return { s: rmw(i.dst!, (g, A) => wr(i.dst!, `$.${f}${S}(${kind}, ${g})`, A)) };
  }
  throw new Refuse(`instruction ${o}`);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------

function main() {
  const dir = resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? 'data/mm1/dosega');
  const outDir = resolve(dirname(fileURLToPath(import.meta.url)), 'handlers');
  if (!existsSync(outDir)) mkdirSync(outDir);
  const names = readdirSync(dir).filter(n => n.toUpperCase().endsWith('.OVR')).map(n => n.slice(0, -4).toUpperCase()).sort();
  const census: Record<string, unknown> = {};
  // --all: every handler the walk accepts (for a grading run); else the grade file decides (absent = every accepted handler)
  const gradeFile = resolve(dirname(fileURLToPath(import.meta.url)), '../rules_oracle/generated/handlers-grade.json');
  const grades: Record<string, { handlers: number[]; miss: boolean }> | null = !process.argv.includes('--all') && existsSync(gradeFile) ? JSON.parse(readFileSync(gradeFile, 'utf8')) : null;
  const index: string[] = [];
  let tot = 0, okN = 0, gateN = 0;
  for (const name of names) {
    if (GATE_OVERLAYS.includes(name)) { census[name] = { gateOverlay: true }; continue; }
    const o = parseOvr(name + '.OVR', new Uint8Array(readFileSync(resolve(dir, name + '.OVR'))));
    if (!tableLayout(o)) { census[name] = { custom: true }; continue; }
    const g = genOverlay(name, o, grades ? grades[name] ?? { handlers: [], miss: false } : undefined);
    writeFileSync(resolve(outDir, name + '.ts'), g.code);
    index.push(name);
    census[name] = { miss: g.miss, handlers: g.handlers.map(h => ({ entry: hex(h.entry), ok: h.ok, why: h.why, insns: h.insns, exits: h.exits })) };
    tot += g.handlers.length; okN += g.handlers.filter(h => h.ok).length; gateN += g.handlers.filter(h => h.gate).length;
  }
  const idx = [
    `/**`,
    ` * GENERATED by tools/mm1/remake/gen-handlers.ts: do not edit. The generated special-cell handlers by overlay (the key is the overlay's name as`,
    ` * \`loadmaze\` finds it in the game's own name table at run time).`,
    ` */`,
    ...index.map(n => `import * as ${n} from './${n}.ts';`),
    ``,
    `export const OVR = { ${index.join(', ')} };`,
    ``,
  ];
  writeFileSync(resolve(outDir, 'index.ts'), idx.join('\n'));
  const gen = resolve(dirname(fileURLToPath(import.meta.url)), '../rules_oracle/generated');
  if (!existsSync(gen)) mkdirSync(gen, { recursive: true });
  writeFileSync(resolve(gen, 'handlers-census.json'), JSON.stringify(census, null, 1));
  console.log(`overlays ${index.length}; handlers ${tot}: generated ${okN}, gates ${gateN}, refused ${tot - okN - gateN}`);
}
const HERE = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === HERE) main();
