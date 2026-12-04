/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `mm1-remake-sound` (game-rules section 14): the game's PC-speaker player - `dosound` 0x1AD6 / `noises` 0x1AB3 / `Sound_` 0x187A and the timer interrupt
 * 0x18ED - run on the interpreter with its timer (x86.ts `X86Timer`) against the Unicorn vectors of units_sound.py:
 *  - `sound`: synthetic sound tables (committed whole): strict footprint (reads only recorded bytes, the write set and values), registers, stops, stub
 *    calls, and the port stream (port, value, tick, instruction count), port reads, `int`s, ticks delivered;
 *  - `sndretail`: the game's own ten tables, every sound and noise from idle and random states; committed as SHA-1 hashes of the run (no retail byte in
 *    the repo), replayed on the user's MM.EXE.
 * Null controls: a timer that ignores the in-service state (the 8259's hold of IRQ 0 until EOI), a period one longer, a port 0x61 that reads 0.
 * All skip without the user's MM.EXE (the code is fetched from it).
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { load } from './vectors.ts';
import { mem as strictMem } from './check.ts';
import { imageFetch } from '../ovr.ts';
import { X86, type StubDef, type X86Timer } from '../x86.ts';
import type { Mem } from '../rules-mem.ts';
import { Mm1Mem } from '../remake/image.ts';
import { SOUND } from '../remake/sound.ts';

vi.setConfig({ testTimeout: 600000 });

const DATA = 'data/mm1/dosega';
const have = existsSync(`${DATA}/MM.EXE`);
const exe = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)) : new Uint8Array(0);
const img = exe.subarray(0x200);
const cs = new Uint8Array(0x10000); if (have) cs.set(img.subarray(0, 0x10000));
const fetch = imageFetch(a => cs[a]);
const BIOS8: [number, number] = [0x1000, 0xffe0];

type Wrong = 'noInService' | 'period' | 'port0';
interface Run { out: any; calls: any[]; ports: number[][]; reads: number[]; ints: number[]; ticks: number; steps: number; p61: number; insvc: boolean }

/** units_sound.py `record` on the interpreter: the entry with AX, then the wait loop 0xA1C1 until 0xA1C9 or the tick limit */
function play(m: Mem, a: any, wrong?: Wrong): Run {
  const t: X86Timer = { clock: 0, next: a.phase, period: a.period + (wrong === 'period' ? 1 : 0), insn: a.ci, k: 0, limit: a.limit, insvc: false, cur: -1, steps: 0, vector: SOUND.HANDLER, bios: BIOS8 };
  let p61 = a.p61;
  const ports: number[][] = [], reads: number[] = [], ints: number[] = [];
  const kb = [...a.kb];
  const stubs = new Map<number, StubDef>([[0x306, { name: 'mykbhit', fn: x => { t.clock += a.cp; x.ax = (x.ax & 0xff00) | (kb.length ? kb.shift() : 0); } }]]);
  const mk = () => {
    const x = new X86({ mem: m, fetch, stubs, stops: [], timer: t, int: (_x, n) => { ints.push(n); },
      port: (p, v) => { if (p === 0x61) p61 = v; ports.push([p, v, t.cur, t.steps]); },
      portIn: p => { reads.push(p); return wrong === 'port0' ? 0 : p === 0x61 ? p61 : 0xff; } });
    if (wrong === 'noInService') Object.defineProperty(t, 'insvc', { get: () => false, set: () => {}, configurable: true });
    return x;
  };
  const x1 = mk(); x1.ax = a.ax & 0xffff;
  x1.run(a.entry, 20_000_000);
  const stop1 = x1.stop;
  const out = { ax: x1.ax, bx: x1.bx, cx: x1.cx, dx: x1.dx, si: x1.si, di: x1.di, bp: x1.bp, stop1, stop: stop1 };
  let calls = [...x1.calls];
  if (stop1 === -1) {
    const x2 = mk(); (x2 as any).stops = new Set([0xa1c9]);
    x2.run(0xa1c1, 20_000_000);
    out.stop = x2.stop; calls = [...calls, ...x2.calls];
  }
  return { out, calls, ports, reads, ints, ticks: t.k, steps: t.steps, p61, insvc: t.insvc };
}

/** units_sound.py `setup_for` on a full memory (the retail runs: the image's own tables) */
function setupFull(m: Mm1Mem, a: any) {
  const w16 = (o: number, v: number) => { m.cs[o] = v & 255; m.cs[o + 1] = (v >> 8) & 255; };
  w16(0x154a, BIOS8[0]); w16(0x154c, BIOS8[1]);
  m.cs[0x1878] = a.flag; m.cs[0x1879] = a.mute & 255;
  w16(0x1874, a.counter);
  if (a.flag) w16(0x1876, m.cs[0x154e + 2 * a.sel] | (m.cs[0x154f + 2 * a.sel] << 8));
}
/** a memory that records what the run wrote (units_sound.py `fin` / `wset`) */
function tracking(m: Mm1Mem) {
  const pre = new Map<number, number>();
  const mm: Mem = {
    r8: a => m.r8(a), r16: a => m.r8(a) | (m.r8(a + 1) << 8),
    w8: (a, v) => { if (!pre.has(a)) pre.set(a, m.r8(a)); m.w8(a, v); },
    w16: (a, v) => { mm.w8(a, v & 255); mm.w8(a + 1, (v >> 8) & 255); },
  };
  const result = () => {
    const keys = [...pre.keys()].sort((p, q) => p - q);
    const fin: Record<string, number> = {}; const wset: number[] = [];
    for (const k of keys) { const v = m.r8(k); if (v !== pre.get(k)) fin[String(k)] = v; else wset.push(k); }
    return { fin, wset };
  };
  return { mm, result };
}
const canon = (r: Run, fin: any, wset: number[]) => JSON.stringify([r.ports, r.reads, r.ints, r.calls, fin, wset, r.out, r.ticks, r.steps, r.p61]);
function retailHash(a: any, wrong?: Wrong): string {
  const m = new Mm1Mem(new Uint8Array(0x10000), cs.slice());
  setupFull(m, a);
  const tr = tracking(m);
  const r = play(tr.mm, a, wrong);
  const { fin, wset } = tr.result();
  return createHash('sha1').update(canon(r, fin, wset)).digest('hex');
}

function check(v: any, wrong?: Wrong): string | null {
  const m = strictMem(v);
  let r: Run;
  try { r = play(m, v.args, wrong); } catch (e) { return String(e); }
  const same = (p: unknown, q: unknown) => JSON.stringify(p) === JSON.stringify(q);
  if (!same(r.out, v.out)) return `out ${JSON.stringify(r.out)} != ${JSON.stringify(v.out)}`;
  if (!same(r.calls, v.calls)) return 'calls';
  if (!same(r.ports, v.ports)) return `ports ${JSON.stringify(r.ports.slice(0, 6))} != ${JSON.stringify(v.ports.slice(0, 6))}`;
  if (!same(r.reads, v.reads) || !same(r.ints, v.ints)) return 'reads / ints';
  if (r.ticks !== v.ticks || r.steps !== v.steps || r.p61 !== v.p61 || r.insvc !== v.insvc) return `ticks ${r.ticks}/${v.ticks} steps ${r.steps}/${v.steps}`;
  if (!same(m.changes(), v.fin)) return 'writes';
  const want = [...Object.keys(v.fin).map(Number), ...v.wset].sort((p, q) => p - q);
  if (!same(m.writeSet(), want)) return 'write set';
  return null;
}

describe.skipIf(!have)('the PC-speaker player from MM.EXE equals the Unicorn runs (mm1-remake-sound)', () => {
  it('synthetic tables: footprint, registers, calls and the port stream tick by tick', () => {
    const V = load('sound');
    expect(V.length).toBeGreaterThanOrEqual(60);
    let ports = 0, loops = 0;
    for (const v of V) {
      const bad = check(v);
      if (bad) expect(bad, JSON.stringify(v.args).slice(0, 200)).toBeNull();
      ports += v.ports.length;
      if (v.out.stop === -2) loops++;
    }
    expect(ports).toBeGreaterThan(500);
    expect(loops).toBeGreaterThan(0);
  });
  it('the game\'s own tables: every sound and noise, as hashes of the run', () => {
    const V = load('sndretail');
    expect(V.length).toBeGreaterThanOrEqual(22);
    for (const v of V) expect(retailHash(v.args), JSON.stringify(v.args)).toBe(v.hash);
  });
  it('null controls: no in-service hold, a period one longer, port 0x61 reading 0', () => {
    const V = load('sound');
    const bad = (w: Wrong) => V.filter(v => check(v, w) !== null).length;
    expect(bad('noInService')).toBeGreaterThan(0);
    expect(bad('period')).toBeGreaterThan(V.length / 4);
    expect(bad('port0')).toBeGreaterThan(0);
    const R = load('sndretail').slice(0, 22);
    expect(R.filter(v => retailHash(v.args, 'period') !== v.hash).length).toBeGreaterThan(5);
  });
});
