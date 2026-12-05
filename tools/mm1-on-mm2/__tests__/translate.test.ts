/**
 * MM1 on the MM2 engine, round R2 (docs/mm1-on-mm2/design.md 2, 8): the event translator.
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
import { mm2FacingBits, convertText } from '../translate/events';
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
    ext(e) { let k = exts.findIndex(x => x.join() === e.join()); if (k < 0) { k = exts.length; exts.push(e); } return 0x80 + k; },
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
    // the jump taken (draw != 2) is the tree's `yes`: TEST draws 1 / 3, skip the end when not
    expect(bytes).toEqual([0x1c, 3, 0x0d, 0x80, 0x0d, 0x81, 0x11, 1, 0x0f, 0x0c, 7, 0x65]);
    expect(s.exts).toEqual([[EXT.STORE, 0], [EXT.TEST, 0, 1, 3]]);
  });
  it('a quest byte read-modify-write through the [bp+di] idiom: QGET, STORE, QSET by table', () => {
    const o = synth('SYNTHD', [
      0xbb, ...w16(0), 0x8a, 0xc3, 0xd0, 0xe0, 0x8b, 0xe8, 0x81, 0xe5, ...w16(0xff), 0x8b, 0x86, ...w16(0x3ca8), 0xa3, ...w16(0x3bd6),
      0xbd, ...w16(0x70), 0x8b, 0x3e, ...w16(0x3bd6), 0x8a, 0x03, 0x0c, 0x01, 0x88, 0x03, RET,
    ]);
    const { bytes, s } = liftEmit(o);
    expect(s.exts.map(e => e[0])).toEqual([EXT.QGET, EXT.STORE, EXT.QSET]);
    const q = s.exts[2];
    expect(q.slice(0, 5)).toEqual([EXT.QSET, 0, 0x70, 1, 0]);
    expect(q[5 + 4]).toBe(5);   // value 4 -> 4 | 1
    expect(bytes[bytes.length - 1]).toBe(0x0f);
  });
  it('a fixed fight (monster table written before encountr) is refused for R3', () => {
    const o = synth('SYNTHE', [0xc6, 0x06, ...w16(0x3c19), 1, ...CALL(H.encountr)]);
    const r = lift(ctx(o));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.why).toBe('fixed-fight');
  });
  it('a random fight with a cell erase emits ERASE then opcode 13', () => {
    const o = synth('SYNTHF', [...CALL(H.erase), ...CALL(H.encountr)]);
    const { bytes, s } = liftEmit(o);
    expect(bytes).toEqual([0x0d, 0x80, 0x13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.exts).toEqual([[EXT.ERASE]]);
  });
  it('a handler that leaves a movement command for inwait is refused (pending command)', () => {
    const o = synth('SYNTHG', [0xb0, 0xd0, RET]);
    const r = lift(ctx(o));
    expect(r.ok).toBe(true);
    expect(r.ok && emit(r.l, scope())).toEqual({ ok: false, why: 'pending-command' });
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
    expect(cov.runs).toBeGreaterThan(550);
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
    expect(same).toBeGreaterThanOrEqual(300);
    // every listed gate handler is graded `gate`; handlers that touch the word data (the letter squares) are refused as gates at the guard too
    for (const h of hs) if ((GATE_HANDLERS[h.ovr] ?? []).includes(h.entry)) expect(h.grade, `${h.ovr} ${h.entry.toString(16)}`).toBe('gate');
    expect(cov.overlays.reduce((a, o) => a + o.gate, 0)).toBeGreaterThanOrEqual(8);
    expect(cov.overlays.filter(o => o.full).length).toBeGreaterThanOrEqual(2);
    for (const s of w.ext.events!.screens) expect(s.size).toBeLessThanOrEqual(0x8ac);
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
