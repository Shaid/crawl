/* eslint-disable @typescript-eslint/no-explicit-any -- harness JSON and recorded vectors are dynamic */
/**
 * `mm1-x86-runtime` (docs/mm1/remake-plan.md round 2): the 8086 interpreter in image-fetch mode, fed the user's own MM.EXE / `.OVR` bytes.
 *
 * 1. Every recorded vector that carries executed code (`ovdisp`, `ovcell`, the town / chest / inventory / terminal-screen flows) replays
 *    identically when the instructions are fetched from the image instead of the recorded map (strict reads, writes, registers, UI log), and
 *    every recorded instruction is byte-equal to the image: the decoder's lengths and the image layout are the oracle's.
 * 2. `rtcell` / `rtinn` (units_runtime.py): whole runs recorded under Unicorn with the remake's own stub set (runtime.ts: text at the `puts`
 *    level, the file layer, key script) replay through `rtStubs` on strict memory; the `puts` cursor result is taken from the vector (the
 *    string bytes are not in the footprint: no retail text is committed), everything else is the game's.
 * Skips the image-dependent parts cleanly without data/mm1/dosega.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mustMatch, nullBad } from './check.ts';
import { load } from './vectors.ts';
import { TOWN_ENTRY, DISPATCH, parseOvr, OVR_CODE, imageFetch } from '../ovr.ts';
import { runOverlay, runTown } from '../ovr-run.ts';
import { X86 } from '../x86.ts';
import { rtStubs, type RtText } from '../remake/runtime.ts';

vi.setConfig({ testTimeout: 600000 });

const DATA = 'data/mm1/dosega';
const have = existsSync(`${DATA}/MM.EXE`) && existsSync(`${DATA}/SORPIGAL.OVR`);
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const ovrCs = new Map<string, Uint8Array>();
/** the code segment as the engine image holds it: MM.EXE, plus the overlay's code at CS:0xF48F when one is loaded */
function cs(ov?: string): Uint8Array {
  const key = ov ?? '';
  if (!ovrCs.has(key)) {
    const c = new Uint8Array(0x10000); c.set(img.subarray(0, 0x10000));
    if (ov) { const o = parseOvr(ov, new Uint8Array(readFileSync(`${DATA}/${ov}.OVR`))); c.set(o.code, OVR_CODE); }
    ovrCs.set(key, c);
  }
  return ovrCs.get(key)!;
}
const fetchFor = (ov?: string) => { const c = cs(ov); return imageFetch(a => c[a]); };
function sameBytes(name: string, ovOf: (v: any) => string | undefined) {
  let n = 0;
  for (const v of load(name)) {
    const c = cs(ovOf(v));
    for (const [a, h] of Object.entries(v.code as Record<string, string>)) {
      const b = Buffer.from(h, 'hex');
      for (let k = 0; k < b.length; k++) if (c[(Number(a) + k) & 0xffff] !== b[k]) throw new Error(`${name}: recorded instruction at CS:${Number(a).toString(16)} differs from the image`);
      n++;
    }
  }
  return n;
}

describe.skipIf(!have)('image-fetch mode replays every recorded code vector (mm1-x86-runtime)', () => {
  const regsOf = (x: any) => ({ ax: x.ax, bx: x.bx, cx: x.cx, dx: x.dx, si: x.si, di: x.di, bp: x.bp });
  it('ovdisp / ovcell: dispatcher and whole special-cell runs, overlay code fetched from the loaded .OVR', () => {
    expect(sameBytes('ovdisp', v => v.args.ov) + sameBytes('ovcell', v => v.args.ov)).toBeGreaterThan(1000);
    mustMatch('ovdisp', (m, v) => { const r = runOverlay(m, {}, DISPATCH, [], 0, v.args.stops, undefined, fetchFor(v.args.ov)); return { ...regsOf(r.m), cf: r.m.cf, zf: r.m.zf, stop: r.stop, calls: r.m.calls }; }, 30);
    mustMatch('ovcell', (m, v) => { const r = runOverlay(m, {}, DISPATCH, v.args.keys, v.args.kbk, [], undefined, fetchFor(v.args.ov)); return { ...regsOf(r.m), cf: r.m.cf, zf: r.m.zf, stop: r.stop, calls: r.m.calls }; }, 30);
  });
  for (const [name, entry] of Object.entries(TOWN_ENTRY)) {
    it(`${name}: MM.EXE code fetched from the image`, () => {
      expect(sameBytes(name, () => undefined)).toBeGreaterThan(5);
      mustMatch(name, (m, v) => { const x = runTown(m, {}, entry, v.args.keys, undefined, v.regs, fetchFor()); return { ...regsOf(x), calls: x.calls }; }, 30);
    });
  }
  it('null controls: a wrong image (the overlay of another screen) or a one-byte decoder shift fails', () => {
    const n1 = nullBad('ovcell', (m, v) => { const r = runOverlay(m, {}, DISPATCH, v.args.keys, v.args.kbk, [], undefined, fetchFor(v.args.ov === 'SORPIGAL' ? 'ALGARY' : 'SORPIGAL')); return { calls: r.m.calls }; });
    const f = fetchFor();
    const n2 = nullBad('food', (m, v) => { const x = runTown(m, {}, TOWN_ENTRY.food, v.args.keys, undefined, v.regs, ip => (ip === TOWN_ENTRY.food ? f(ip + 1) : f(ip))); return { calls: x.calls }; });
    expect(n1).toBeGreaterThan(0); expect(n2).toBeGreaterThan(0);
  });
});

/** replay of a runtime vector: the remake's stub set on strict memory; `puts` takes the cursor the game's text routine left (recorded) */
function rtReplay(m: any, v: any, ov: string | undefined, wrong?: 'noCarryIn', keys?: number[]) {
  const texts: RtText[] = [];
  const roster = new Uint8Array(0x900);
  const used = { n: 0 };
  const stubs = rtStubs({ keys: keys ?? v.args.keys, roster, kbk: v.args.kbk }, texts, roster, used);
  const putsAt = (v.calls as any[]).filter(c => c[0] === 'puts').map(c => c[1]);
  let pi = 0;
  stubs.set(0xbcc, { name: 'puts', args: x => [x.mem.r16(0x3bd4), x.mem.r16(0x10f), x.mem.r16(0x111)],
    fn: x => { const c = putsAt[pi++]; if (c) { x.mem.w16(0x10f, c[3]); x.mem.w16(0x111, c[4]); } } });
  // the recorded file layer: readrost copies vector bytes (synthetic roster), writrost is a leaf here
  stubs.set(0x188, { name: 'readrost' }); stubs.set(0x1ba, { name: 'writrost' });
  const x = new X86({ mem: m, fetch: fetchFor(ov), stubs, stops: v.args.stops, wrong });
  Object.assign(x, v.regs);
  try { x.run(v.args.entry, 5_000_000); } catch (e: any) { if (e.message !== 'needs a key') throw e; return { stop: -2, calls: x.calls.map(c => (c[0] === 'puts' ? ['puts', c[1].slice(0, 3)] : c)) }; }
  return { ax: x.ax, bx: x.bx, bp: x.bp, stop: x.stop, calls: x.calls.map(c => (c[0] === 'puts' ? ['puts', c[1].slice(0, 3)] : c)) };
}
/** the call log as the replay sees it: `puts` [pointer, column, row] (its recorded result columns feed the replay, they are not compared) */
const strip = (name: string) => load(name).map((v: any) => ({ ...v, want: v.calls.map((c: any) => (c[0] === 'puts' ? ['puts', c[1].slice(0, 3)] : c)) }));
const haveRt = existsSync('tools/mm1/rules_oracle/vectors/rtcell.json.gz');

describe.skipIf(!have || !haveRt)('the remake stub set against Unicorn (rtcell / rtinn)', () => {
  for (const name of ['rtcell', 'rtinn']) {
    it(`${name}: strict reads, writes, registers, stop, call log`, () => {
      const V = strip(name);
      expect(V.length).toBeGreaterThanOrEqual(30);
      mustMatchV(V, (m, v) => rtReplay(m, v, v.args.ov));
    });
    it(`${name}: null controls (ADC without carry-in / key script shifted by one) fail`, () => {
      const V = strip(name);
      const a = nullBadV(V, (m, v) => rtReplay(m, v, v.args.ov, 'noCarryIn'));
      const b = nullBadV(V, (m, v) => rtReplay(m, v, v.args.ov, undefined, [0x4e, ...v.args.keys]));
      expect(a + b).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
    });
  }
});

import { StrictMem } from '../rules-mem.ts';
function mustMatchV(V: any[], fn: (m: StrictMem, v: any) => any) {
  for (const v of V) {
    const m = new StrictMem(v.init, v.wpre);
    const r = fn(m, v);
    for (const k of ['ax', 'bx', 'bp', 'stop']) if (r[k] !== undefined && r[k] !== v.out[k]) expect(r[k], `reg ${k} ${JSON.stringify(v.args)}`).toBe(v.out[k]);
    if (JSON.stringify(r.calls) !== JSON.stringify(v.want)) expect(r.calls, `calls ${JSON.stringify(v.args)}`).toEqual(v.want);
    expect(m.changes(), `writes ${JSON.stringify(v.args)}`).toEqual(v.fin);
    expect(m.writeSet(), `write set ${JSON.stringify(v.args)}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
  }
}
function nullBadV(V: any[], fn: (m: StrictMem, v: any) => any) {
  let n = 0;
  for (const v of V) {
    const m = new StrictMem(v.init, v.wpre);
    try {
      const r = fn(m, v);
      if (JSON.stringify(r.calls) !== JSON.stringify(v.want) || JSON.stringify(m.changes()) !== JSON.stringify(v.fin) || (r.stop !== undefined && r.stop !== v.out.stop)) n++;
    } catch { n++; }
  }
  return n;
}
