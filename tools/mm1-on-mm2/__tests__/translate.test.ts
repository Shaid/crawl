/**
 * MM1 on the MM2 engine, rounds R2 and R3 (docs/mm1-on-mm2/design.md 2, 8): the event translator. R3 adds fixed fights, member fields,
 * expressions, if-conversion, chest bytes and the search command, the sound map, the ending override and the gates by reference (wrong paths only).
 *
 * Synthetic (always run, made-up code bytes, no retail): lifter and emitter goldens on small handlers (text + any key, a yes / no retry loop, a draw with a
 * map transition, a quest byte read-modify-write, a fixed fight refused, gates refused before any byte is read), the gate table against the scrub test's.
 * Retail (both titles' files under data/, else skipped): the decoder agrees with the MM1 interpreter (tools/mm1/x86.ts) on every instruction the static walk
 * reaches in every non-gate handler, and on every instruction the differential runs execute (the interpreter checks its own decoded length against ours);
 * the differential check (MM1 interpreter vs MM2 interpreter with the translated record) grades every translated handler `same`; two null controls (a skip
 * off by one, two strings swapped) are caught; coverage floors; the engine runs a translated cell after a step and saves / restores the extension state.
 * Gates: only wrong paths (refusals); no word, letter pair or combination is read or written here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decode, DecodeError } from '../translate/x86-decode';
import { lift, writableOd, H, type LiftCtx } from '../translate/lift';
import { emit, EXT, type EmitScope, type ExtEntry } from '../translate/emit';
import { GATE_HANDLERS, WORD_DS, WORD_CS, guardCs } from '../translate/gates';
import { mm2FacingBits, convertText, tokens } from '../translate/events';
import { xrun } from '../translate/expr';
import { mm2FightSlots, mm1MonsterIndex } from '../tables/monsters';
import { mm2Sound } from '../tables/sounds';
import { endingXp, MM1_NEED_L11 } from '../ext';
import { runGate, GATE_FORBID, GATE_MATCH } from '../gate-run';
import { entriesOf } from '../translate/events';
import { OVR_CODE, OVR_DATA, type Ovr } from '../../mm1/ovr';
import { X86 } from '../../mm1/x86';
import { haveBoth, builtWorld } from '../node-files';
import { coverage, diffHandler, runMm1, scenarios } from '../translate/diff';
import { M1m2Engine } from '../shell-entry';
import { newGameState, stepState } from '../../mm2/remake/engine';
import { mm1Blocked, MASK, DX, DY, type M1m2World } from '../world';

// ---- a tiny assembler for synthetic handlers ------------------------------------------------------------------------------------------------------------------------------------
type Item = number | { rel8: string } | { rel16: string } | { abs: number; rel16: true } | { label: string };
function asm(items: Item[]): { code: Uint8Array; at: Record<string, number> } {
  const at: Record<string, number> = {};
  const size = (i: Item) => (typeof i === 'number' ? 1 : 'label' in i ? 0 : 'rel8' in i ? 1 : 2);
  let p = OVR_CODE;
  for (const i of items) { if (typeof i === 'object' && 'label' in i) at[i.label] = p; p += size(i); }
  const out: number[] = [];
  p = OVR_CODE;
  for (const i of items) {
    if (typeof i === 'number') { out.push(i); p++; continue; }
    if ('label' in i) continue;
    if ('rel8' in i) { const r = at[i.rel8] - (p + 1); out.push(r & 0xff); p++; continue; }
    const t = 'rel16' in i && typeof i.rel16 === 'string' ? at[i.rel16] : (i as { abs: number }).abs;
    const r = (t - (p + 2)) & 0xffff; out.push(r & 0xff, r >> 8); p += 2;
  }
  return { code: Uint8Array.from(out), at };
}
const w16 = (v: number) => [v & 0xff, v >> 8];
/** the entries of a MULTI extension call (or the entry itself) */
const unmulti = (e: ExtEntry): ExtEntry[] => { if (e[0] !== EXT.MULTI) return [e]; const r: ExtEntry[] = []; for (let i = 1; i < e.length; i += 1 + e[i]) r.push(e.slice(i + 1, i + 1 + e[i])); return r; };
const MOV_TEXT = (a: number) => [0xc7, 0x06, ...w16(0x3bd4), ...w16(a)];
const CALL = (t: number): Item[] => [0xe8, { abs: t, rel16: true }];
const RET = 0xc3;
function synth(name: string, items: Item[], data: number[] = [], bss = 0): Ovr {
  const { code } = asm(items);
  return { name: name + '.OVR', magic: 0xf2, cbase: OVR_CODE, csz: code.length, dbase: OVR_DATA, dsz: data.length, bss, entry: 0, code, data: Uint8Array.from(data) };
}
function ctx(ovr: Ovr, extra: Partial<LiftCtx> = {}): LiftCtx {
  return { ovr, name: ovr.name.replace('.OVR', ''), index: 0, entry: OVR_CODE, writable: writableOd(ovr, [OVR_CODE], ovr.name.replace('.OVR', '')), screenOf: () => 7, ...extra };
}
function scope(): EmitScope & { texts: number[]; exts: ExtEntry[] } {
  const texts: number[] = [], exts: ExtEntry[] = [];
  return {
    texts, exts, screen: 3, sound: () => -1,
    text(a, chars) { const v = chars ? -1 - chars[0] : a; let k = texts.indexOf(v); if (k < 0) { k = texts.length; texts.push(v); } return k; },
    ext(e) { let k = exts.findIndex(x => x.join() === e.join()); if (k < 0) { k = exts.length; exts.push(e); } return k; },
  };
}
function liftEmit(ovr: Ovr, extra: Partial<LiftCtx> = {}) {
  const r = lift(ctx(ovr, extra));
  if (!r.ok) throw new Error('refused: ' + r.why);
  const s = scope(), e = emit(r.l, s);
  if (!e.ok) throw new Error('emit: ' + e.why);
  return { bytes: e.bytes, s, l: r.l };
}

describe('mm1-on-mm2 R2: lifter and emitter (synthetic handlers)', () => {
  it('text, any key, end', () => {
    const o = synth('SYNTHA', [...MOV_TEXT(0xc950), ...CALL(H.stanp), ...CALL(H.wait_), RET]);
    const { bytes, s } = liftEmit(o);
    expect(bytes).toEqual([0x01, 0, 0x07, 0x0f]);
    expect(s.texts).toEqual([0xc950]);
  });
  it('a yes / no retry loop becomes opcode 09 and a skip; the yes branch erases the cell (14)', () => {
    const o = synth('SYNTHB', [
      ...MOV_TEXT(0xc950), ...CALL(H.ph2),
      { label: 'ask' }, ...CALL(H.wait_), 0x3c, 0x59, 0x74, { rel8: 'yes' }, 0x3c, 0x4e, 0x75, { rel8: 'ask' }, RET,
      { label: 'yes' }, ...MOV_TEXT(0xc960), ...CALL(H.ph2), ...CALL(H.erase), RET,
    ]);
    const { bytes, s } = liftEmit(o);
    expect(bytes).toEqual([0x01, 0, 0x09, 0x11, 2, 0x01, 1, 0x14, 0x0f]);   // skips count tokens
    expect(s.texts).toEqual([0xc950, 0xc960]);
  });
  it('a draw tested against a constant keeps the value in a register; loadnext becomes opcode 0C with the square', () => {
    const o = synth('SYNTHC', [
      0xb0, 3, ...CALL(H.random), 0x3c, 2, 0x75, { rel8: 'no' },
      0xc6, 0x06, ...w16(0x3c38), 5, 0xc6, 0x06, ...w16(0x3c39), 6, 0xb0, 0x04, 0xb3, 0x06, 0xbd, ...w16(1), ...CALL(H.loadnext),
      { label: 'no' }, RET,
    ]);
    const { bytes, s } = liftEmit(o);
    // the jump taken (draw != 2) is the tree's `yes`: the draw is still in the condition byte, INSET draws 1 / 3 (R3: no register), skip the end when not;
    // the extension call selects its page first (0D F0)
    expect(bytes).toEqual([0x1c, 3, 0x0d, 0xf0, 0x0d, 0x80, 0x11, 1, 0x0f, 0x0c, 7, 0x65]);
    expect(s.exts).toEqual([[EXT.INSET, 1, 3]]);
  });
  it('a quest byte read-modify-write through the [bp+di] idiom: QGET, STORE, QSET by table', () => {
    const o = synth('SYNTHD', [
      0xbb, ...w16(0), 0x8a, 0xc3, 0xd0, 0xe0, 0x8b, 0xe8, 0x81, 0xe5, ...w16(0xff), 0x8b, 0x86, ...w16(0x3ca8), 0xa3, ...w16(0x3bd6),
      0xbd, ...w16(0x70), 0x8b, 0x3e, ...w16(0x3bd6), 0x8a, 0x03, 0x0c, 0x01, 0x88, 0x03, RET,
    ]);
    const { bytes, s } = liftEmit(o);
    // R3: entries in a row are one MULTI call ([MULTI, n, entry..., n, entry...])
    expect(s.exts.length).toBe(1);
    const parts = unmulti(s.exts[0]);
    expect(parts.map(e => e[0])).toEqual([EXT.QGET, EXT.STORE, EXT.QSET]);
    const q = parts[2];
    expect(q.slice(0, 5)).toEqual([EXT.QSET, 0, 0x70, 1, 0]);
    expect(q[5 + 4]).toBe(5);   // value 4 -> 4 | 1
    expect(bytes[bytes.length - 1]).toBe(0x0f);
  });
  it('R3: fight flags with no group keep the flags (FIGHT) and start the random fight', () => {
    const o = synth('SYNTHE', [0xc6, 0x06, ...w16(0x3c19), 1, ...CALL(H.encountr)]);
    const { bytes, s } = liftEmit(o);
    expect(bytes).toEqual([0x0d, 0xf0, 0x0d, 0x80, 0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.exts).toEqual([[EXT.FIGHT, 1, 0, 0]]);
  });
  it('R3: a fixed fight (the group written before encountr) becomes opcode 12 with the R4 monster ids', () => {
    // given = 1, count 2, levels (2, 3), types (5, 1): MM1 records (2-1)*16+5-1 = 20 and (3-1)*16+1-1 = 32 -> MM2 records 20, 32 (tier = level, record = MM1 index; record 0 -> the mirror 0xE0)
    const mov = (a: number, v: number) => [0xc6, 0x06, ...w16(a), v];
    const o = synth('SYNTHH', [...mov(0x3c21, 1), ...mov(0x3c1d, 2), ...mov(0x3c29, 2), ...mov(0x3c2a, 3), ...mov(0x3c58, 5), ...mov(0x3c59, 1), ...CALL(H.encountr)]);
    const { bytes, s } = liftEmit(o);
    expect(bytes).toEqual([0x0d, 0xf0, 0x0d, 0x80, 0x12, 20, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.exts).toEqual([[EXT.FIGHT, 0, 0, 2, 2, 3, 5, 1]]);
    expect(mm2FightSlots([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11, 11])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 3]); expect(mm2FightSlots([0])[0]).toBe(0xe0);
    expect([mm1MonsterIndex(0, 1), mm1MonsterIndex(13, 1), mm1MonsterIndex(1, 0), mm1MonsterIndex(12, 16)]).toEqual([-1, -1, -1, 191]);
  });
  it('a random fight with a cell erase emits ERASE then opcode 13', () => {
    const o = synth('SYNTHF', [...CALL(H.erase), ...CALL(H.encountr)]);
    const { bytes, s } = liftEmit(o);
    expect(bytes).toEqual([0x0d, 0xf0, 0x0d, 0x80, 0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.exts).toEqual([[EXT.ERASE]]);
  });
  it('a movement command left for inwait is refused; R3: the search key becomes SEARCH (MM2 searches after the event), chest bytes CSET', () => {
    const r = lift(ctx(synth('SYNTHG', [0xb0, 0xd0, RET])));
    expect(r.ok && emit(r.l, scope())).toEqual({ ok: false, why: 'pending-command:d0' });
    // gold word 0x0102 into the chest, then the search key
    const { bytes, s } = liftEmit(synth('SYNTHI', [0xc6, 0x06, ...w16(0x3c7d), 2, 0xc6, 0x06, ...w16(0x3c7e), 1, 0xb0, 0xd3, RET]));
    expect(bytes).toEqual([0x0d, 0xf0, 0x0d, 0x80, 0x0d, 0x81, 0x0f]);
    expect(unmulti(s.exts[0])).toEqual([[EXT.CSET, 5, 0, 2], [EXT.CSET, 6, 0, 1]]);
    expect(s.exts[1]).toEqual([EXT.SEARCH]);
  });
  it('R3: member fields through the bridge; two inputs in one test become an expression (EVAL), a written sum a kind-2 value (FSET)', () => {
    // member 0 (the [bp+di] idiom): AL = food (+0x3E) + gems low (+0x31); gems low = AL; AL < 10 -> text
    const o = synth('SYNTHJ', [
      0x8b, 0x3e, ...w16(0x3ca8), 0x89, 0x3e, ...w16(0x3bd6),
      0xbd, ...w16(0x3e), 0x8b, 0x3e, ...w16(0x3bd6), 0x8a, 0x03, 0xbd, ...w16(0x31), 0x02, 0x03, 0x88, 0x03,
      0x3c, 10, 0x72, { rel8: 'lo' }, RET, { label: 'lo' }, ...MOV_TEXT(0xc950), ...CALL(H.ph2), RET,
    ]);
    const { bytes, s, l } = liftEmit(o);
    expect(l.syms.filter(x => x.kind === 'field').map(x => x.off)).toEqual([0x3e, 0x31]);
    const all = s.exts.flatMap(unmulti);
    expect(all.map(e => e[0])).toEqual([EXT.FGET, EXT.STORE, EXT.FGET, EXT.STORE, EXT.FSET, EXT.EVAL]);
    const fset = all[4];
    expect(fset.slice(0, 4)).toEqual([EXT.FSET, 0, 0x31, 2]);
    // the written value is (r0 + r1) & 0xff in postfix
    expect(xrun(fset.slice(4), r => [200, 100][r])).toBe(44);
    expect(xrun(all[5].slice(1), r => [3, 4][r])).toBe(1);
    expect(xrun(all[5].slice(1), r => [30, 4][r])).toBe(0);
    expect(bytes[bytes.length - 1]).toBe(0x0f);
  });
  it('R3: if-conversion: two arms that write the scratch and meet again become one state with a selected value (no fork)', () => {
    // r = random(4); if r == 2 then [c950] = 7 else [c950] = 9; end
    const o = synth('SYNTHK', [
      0xb0, 4, ...CALL(H.random), 0x3c, 2, 0x75, { rel8: 'nine' }, 0xc6, 0x06, ...w16(0xc950), 7, 0xeb, { rel8: 'join' },
      { label: 'nine' }, 0xc6, 0x06, ...w16(0xc950), 9, { label: 'join' }, RET,
    ], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const r = lift(ctx(o, { writable: new Set([0xc950]) }));
    expect(r.ok).toBe(true);
    const t = (r as { l: { tree: { end: { t: string }; effs: { e: string; addr?: number; v?: unknown }[] } } }).l.tree;
    expect(t.end.t).toBe('end');
    const w = t.effs.filter(e => e.e === 'od');
    expect(w.length).toBe(1);
    expect(w[0].addr).toBe(0xc950);
  });
  it('R3: skips count tokens; the sound map and the ending XP rule (integers)', () => {
    expect(tokens([0x01, 0, 0x0d, 0xf0, 0x0d, 0x80, 0x12, ...new Array(12).fill(0), 0x0f])).toBe(5);
    expect([0, 1, 2, 3, 0x101, 0x102, 0x103, 0x104].map(mm2Sound)).toEqual([8, 1, 0, 0, 2, 9, -1, 7]);
    // made-up MM2 table entry 100,000 for level 10: need(11) = 100,000 + 0x2EE00 = 292,000; award = floor(500,000 * 292,000 / 656,000)
    const mem = { r32: () => 100000 } as never;
    expect(MM1_NEED_L11).toBe(656000);
    expect(endingXp(mem)).toBe(Math.floor((500000 * 292000) / 656000));
  });
  it('gates are refused by address before any decode, and gate data is never read (wrong paths only)', () => {
    for (const [ovr, entries] of Object.entries(GATE_HANDLERS)) for (const e of entries) {
      const o = synth(ovr, [0xf4]);   // no real code: a decode would fail
      expect(lift(ctx(o, { entry: e }))).toEqual({ ok: false, why: 'gate', gate: true });
    }
    // a made-up handler at a non-gate address of a gate overlay that reads inside a word range: refused as `gate` at the guard
    const [ovr, a] = WORD_DS[0];
    const o = synth(ovr, [0xa0, ...w16(a), 0x3c, 1, RET]);
    expect(lift(ctx(o, { entry: OVR_CODE }))).toEqual({ ok: false, why: 'gate', gate: true });
    expect(() => guardCs(WORD_CS[0][0], WORD_CS[0][1])).toThrow();
  });
  it('the gate ranges equal the MM1 scrub test\'s (read from its source; no bytes)', () => {
    const src = readFileSync(resolve('tools/mm1/__tests__/vector-scrub.test.ts'), 'utf8');
    const rows = [...src.matchAll(/\['(\w+)', (0x[0-9a-f]+), (0x[0-9a-f]+|\d+)(?:, 0x[0-9a-f]+)?\]/g)].map(m => [m[1], Number(m[2]), Number(m[3])] as [string, number, number]);
    for (const r of rows) {
      const inDs = WORD_DS.some(([o, s, n]) => o === r[0] && s === r[1] && n === r[2]);
      const inCs = WORD_CS.some(([o, s, n]) => o === r[0] && s === r[1] && n === r[2]);
      if (r[1] >= 0xf000) expect(inCs, `${r}`).toBe(true);
      else if (r[2] <= 7 && (r[0] === 'AREAE3' || r[0] === 'AREAB4') && (r[1] === 0xcaae || r[1] === 0xcabd)) expect(WORD_DS.some(([o, s, n]) => o === r[0] && s === r[1] && n === 2 * r[2])).toBe(true);
      else expect(inDs, `${r}`).toBe(true);
    }
    expect(rows.length).toBeGreaterThanOrEqual(13);
  });
  it('facing masks map to MM2 facing bits, text conversion (synthetic bytes)', () => {
    expect([0xc0, 0x30, 0x0c, 0x03, 0xff, 0x41].map(mm2FacingBits)).toEqual([0x80, 0x40, 0x20, 0x10, 0xf0, 0x90]);
    const b = [0x41, 0x0d, 0xc2, 0x40, 0x01, 0];
    expect(convertText(a => b[a], 0)).toEqual([0x41, 0x40, 0x42, 0x3f, 0x3f]);
    expect(convertText(() => 0x41, 0)).toBeNull();
  });
  it('the decoder agrees with the MM1 interpreter on the synthetic handlers', () => {
    for (const items of [[...MOV_TEXT(0xc950), RET], [0xb0, 3, 0x3c, 2, 0x75, 0, RET], [0x8a, 0x03, 0x0c, 0x01, 0x88, 0x03, 0x81, 0xe5, 0xff, 0x00, RET]] as Item[][]) {
      const o = synth('SYNTHZ', items);
      for (let a = OVR_CODE; a < OVR_CODE + o.csz;) {
        const i = decode(x => o.code[x - OVR_CODE] ?? 0, a);
        expect(singleStep(o.code, a)).toBe(i.len);
        a += i.len;
      }
    }
  });
});

/** the MM1 interpreter's decoded length of the instruction at `a` (one step; its `ibytes`) */
function singleStep(code: Uint8Array | ((a: number) => number), a: number): number {
  const rd = typeof code === 'function' ? code : (x: number) => code[x - OVR_CODE] ?? 0;
  const mem = { ds: new Uint8Array(0x10000), r8(x: number) { return this.ds[x & 0xffff]; }, w8(x: number, v: number) { this.ds[x & 0xffff] = v & 0xff; } };
  const x = new X86({ mem: mem as never, fetch: ip => Array.from({ length: 8 }, (_, k) => rd((ip + k) & 0xffff)), stubs: new Map(), stops: [] });
  try { x.run(a, 1); } catch (e) { if (!String((e as Error).message).includes('step limit')) throw e; }
  return x.ibytes;
}

const have = haveBoth();
let W: M1m2World | null = null;
const world = () => (W ??= builtWorld());

describe.skipIf(!have)('mm1-on-mm2 R2: the translator on the user\'s files', () => {
  it('the decoder agrees with the MM1 interpreter on every statically reachable non-gate handler instruction', () => {
    const w = world();
    let n = 0;
    const seenOv = new Set<string>();
    for (const h of w.ext.events!.handlers) {
      if (h.grade === 'gate' || seenOv.has(h.ovr + h.entry)) continue;
      seenOv.add(h.ovr + h.entry);
      const o = w.mm1.screens[h.screen].ovr;
      const safe = (a: number) => { try { guardCs(h.ovr, a); } catch { return 0; } return a >= OVR_CODE && a < OVR_CODE + o.csz ? o.code[a - OVR_CODE] : 0; };
      const work = [h.entry], seen = new Set<number>();
      while (work.length) {
        let a = work.pop()!;
        while (a >= OVR_CODE && a < OVR_CODE + o.csz && !seen.has(a)) {
          seen.add(a);
          let i;
          try { i = decode(x => { guardCs(h.ovr, x); return safe(x); }, a); } catch (e) { if (e instanceof DecodeError) break; throw e; }
          let len = -1;
          try { len = singleStep(safe, a); } catch { len = -1; }   // an instruction the interpreter does not run (it throws): only the decoder's length is known
          if (len >= 0) { expect(len, `${h.ovr} ${a.toString(16)}`).toBe(i.len); n++; }
          if (i.target !== undefined && i.target >= OVR_CODE) work.push(i.target);
          if (i.op === 'jmp' || i.op === 'ret' || i.op === 'retf' || i.op === 'jmpi' || i.op === 'iret') break;
          a = (a + i.len) & 0xffff;
        }
      }
    }
    expect(n).toBeGreaterThan(8000);
  }, 300_000);

  it('differential: every translated handler is `same` (with the decoder checked on every executed instruction)', () => {
    const w = world(), cov = coverage(w);
    const bad = cov.diffs.filter(d => d.grade !== 'same').map(d => `${d.h.ovr} ${d.h.entry.toString(16)} ${d.grade}`);
    expect(bad).toEqual([]);
    expect(cov.runs).toBeGreaterThan(3000);
    // the same runs with the overlay code as instructions decoded by translate/x86-decode.ts: x86.ts throws on any length that differs from its own
    const code = new Map<number, number[]>();
    for (const h of w.ext.events!.handlers) if (h.grade === 'translated') {
      const o = w.mm1.screens[h.screen].ovr;
      code.clear();
      for (let a = OVR_CODE; a < OVR_CODE + o.csz;) {
        let i; try { i = decode(x => { guardCs(h.ovr, x); return o.code[x - OVR_CODE] ?? 0; }, a); } catch { a++; continue; }
        code.set(a, Array.from(o.code.subarray(a - OVR_CODE, a - OVR_CODE + i.len)));
        a += i.len;
      }
      for (const v of h.variants) {
        const f = MASK.findIndex(m => m & h.cells[0][1]);
        for (const sc of scenarios(v.lifted, h.screen, v.cell ?? h.cells[0][0], v.facing ?? f, 8)) {
          const r = runMm1(w.mm1, sc, new Map([...code].filter(([a]) => !Number.isNaN(a))));
          expect(r.end.startsWith('error'), `${h.ovr} ${h.entry.toString(16)} ${r.end}`).toBe(false);
        }
      }
    }
  }, 300_000);

  it('null controls: a skip off by one and two swapped strings are caught', () => {
    for (const wrong of ['skipOffByOne', 'swapText'] as const) {
      const w = builtWorld({ eventOpts: { wrong } });
      let diff = 0;
      for (const h of w.ext.events!.handlers) if (h.grade === 'translated' && diffHandler(w, h).grade !== 'same') diff++;
      expect(diff, wrong).toBeGreaterThan(wrong === 'swapText' ? 40 : 8);
    }
  }, 300_000);

  it('coverage floor, by overlay', () => {
    const w = world(), cov = coverage(w), hs = w.ext.events!.handlers;
    const same = cov.overlays.reduce((a, o) => a + o.same, 0), total = hs.length;
    expect(total).toBeGreaterThanOrEqual(600);
    expect(same).toBeGreaterThanOrEqual(515);   // R3: 522 of 598 non-gate handlers (R2: 304)
    // every listed gate handler is graded `gate`; handlers that touch the word data (the letter squares) are refused as gates at the guard too
    for (const h of hs) if ((GATE_HANDLERS[h.ovr] ?? []).includes(h.entry)) expect(h.grade, `${h.ovr} ${h.entry.toString(16)}`).toBe('gate');
    expect(cov.overlays.reduce((a, o) => a + o.gate, 0)).toBeGreaterThanOrEqual(8);
    expect(cov.overlays.filter(o => o.full).length).toBeGreaterThanOrEqual(2);
    for (const s of w.ext.events!.screens) expect(s.size).toBeLessThanOrEqual(0x8ac);
  }, 300_000);

  it('R3 gates by reference: wrong paths only (made-up keys), no run reaches a match-path address; every gate cell runs XGATE', () => {
    const w = world();
    // keys that are not letters or digits (Enter, Esc, '#', Space): no stored word, letter or digit can match them
    const keys = [0x0d, 0x1b, 0x23, 0x20];
    let runs = 0;
    for (const [ov, hs] of Object.entries(GATE_HANDLERS)) {
      const s = w.mm1.screens.findIndex(x => x.ovr.name === ov + '.OVR');
      for (const [, cell, mask, h] of entriesOf(w.mm1, s)) {
        if (!hs.includes(h)) continue;
        const o = w.mm1.screens[s].ovr, od = new Uint8Array(o.data.length + o.bss);
        od.set(o.data);
        for (const shift of [0, 1, 2, 3]) {
          let n = 0;
          let r;
          try {
            r = runGate(w.mm1, { screen: s, cell, facing: MASK.findIndex(m => m & mask), nparty: 1, od, record: () => new Uint8Array(0x80),
              key: () => { if (n >= 24) throw new Error('out of keys'); return keys[(n++ + shift) % keys.length]; }, rand: () => 1, forbid: GATE_FORBID[ov] });
          } catch (e) { expect((e as Error).message).toBe('out of keys'); runs++; continue; }
          expect(r.end, `${ov} ${h.toString(16)}`).not.toBe('forbid');
          expect(r.match).toBe(false);
          runs++;
        }
      }
    }
    expect(runs).toBeGreaterThanOrEqual(8 * 4);
    // every gate handler's cells run XGATE (an extension entry with no operand)
    for (const h of w.ext.events!.handlers) if (h.grade === 'gate') {
      const sc = w.ext.events!.screens[h.screen];
      for (const [cell] of h.cells) {
        const seg = sc.segs[sc.triplets.find(t => t[0] === cell)![1]];
        expect(sc.ext[(seg[1] - 0xf0) * 0x70 + seg[3] - 0x80], `${h.ovr} ${h.entry.toString(16)}`).toEqual([EXT.XGATE]);
      }
    }
  }, 300_000);

  it('R3 gate guard: no gate word address or match-path address is in any emitted record or extension table', () => {
    const w = world(), hits: string[] = [];
    for (const sc of w.ext.events!.screens) {
      const ov = w.mm1.screens[sc.screen]?.ovr.name.replace('.OVR', '');
      if (!ov) continue;
      const bad = (a: number) => WORD_DS.some(([o, s0, n]) => o === ov && a >= s0 && a < s0 + n) || WORD_CS.some(([o, s0, n]) => o === ov && a >= s0 && a < s0 + n)
        || (GATE_FORBID[ov] ?? []).includes(a) || (GATE_MATCH[ov] ?? []).includes(a);
      // integers of the extension entries (addresses are whole integers there) and little-endian pairs of the script bytes
      for (const e of sc.ext) for (const v of e) if (bad(v)) hits.push(`${ov} ext ${e.slice(0, 4)}`);
      for (const seg of sc.segs) for (let i = 0; i + 1 < seg.length; i++) if (bad(seg[i] | (seg[i + 1] << 8))) hits.push(`${ov} script`);
    }
    expect(hits).toEqual([]);
  }, 300_000);

  it('the engine runs a translated cell after a step; the extension state is saved and restored', () => {
    const w = world();
    // a translated handler whose script shows text, reached by a step forward from the square behind it
    let found: { s: number; from: number; f: number } | null = null;
    for (const h of w.ext.events!.handlers) {
      if (found || h.grade !== 'translated' || h.screen >= 14 && h.screen <= 33) continue;
      const v = h.variants[0], sc = scenarios(v.lifted, h.screen, v.cell ?? h.cells[0][0], v.facing ?? 0, 4)[0];
      if (!sc || !runMm1(w.mm1, sc).texts.length) continue;
      for (const [cell, mask] of h.cells) for (let f = 0; f < 4 && !found; f++) {
        if (!(mask & MASK[f]) || (v.facing !== undefined && v.facing !== f)) continue;
        const x = (cell & 15) - DX[f], y = (cell >> 4) - DY[f];
        if (x < 0 || x > 15 || y < 0 || y > 15) continue;
        const from = (y << 4) | x;
        if (!mm1Blocked(w.mm1.screens[h.screen], from, f) && !w.ext.events!.cells.has(h.screen * 256 + from)) found = { s: h.screen, from, f };
      }
    }
    expect(found).not.toBeNull();
    const st = newGameState(w, 7, { screen: found!.s, x: found!.from & 15, y: found!.from >> 4, facing: found!.f, equipAll: false });
    expect(st.ext?.length).toBeGreaterThan(0);
    const ev = stepState(st, [{ kind: 'move', dir: 'forward' }]);
    expect(ev.some(e => e.what === 'event-text')).toBe(true);
    const saved = M1m2Engine.save(st as never);
    const back = M1m2Engine.restore(w, saved) as typeof st;
    expect(Array.from(back.ext!)).toEqual(Array.from(st.ext!));
  }, 300_000);
});
