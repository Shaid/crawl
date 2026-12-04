/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * Pass 6 (`mm1-remake-image-explore`, game-rules section 13): whole runs as the remake now composes the explore commands, recorded under Unicorn with
 * video, the engine's stub set and `loadmaze`'s file layer (units_explore.py `rtexplore`), replayed here strictly through `x86.ts` + the EGA model:
 * the main loop's key wait `wait1` 0x4CD9 (set 6: `wait_` CODE+0x4582 from the image, only `mykbhit` / `mygetch` stubbed, with the poll counts of
 * the script) reading an explore key into `inwait` (steps, refused steps, edge exits through `loadnext` -> `loadmaze` -> `loadtype` -> `resfrinn`, rest with its
 * question, search and the chest, bash, unlock), `draw` on a special cell (a handler's key going on into `inwait`), and the inn exit 0x64A0.
 * Strict as rtbattle.test.ts: DS reads / writes / write set, registers, stop, the call log, ports, `int`s, plane and back-buffer hashes. The bytes the
 * file layer writes (MAZEDATA record, overlay data) are compared as one SHA-1 (the vector holds no retail byte); the code segment follows the loads.
 * Null controls: the key script shifted by one; the poll counts shifted (the RNG reseed); a file layer that loads the maze record one screen off.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { load } from './vectors.ts';
import { StrictMem } from '../rules-mem.ts';
import { imageFetch, parseOvr, OVR_CODE, OVR_DATA } from '../ovr.ts';
import { rtStubs, x86Video, NeedKey, type RtText } from '../remake/runtime.ts';
import { Mm1Video, lcgFill } from '../remake/video.ts';

vi.setConfig({ testTimeout: 600000 });

const DATA = 'data/mm1/dosega';
const have = existsSync(`${DATA}/MM.EXE`) && existsSync(`${DATA}/MAZEDATA.DTA`) && existsSync('tools/mm1/rules_oracle/vectors/rtexplore.json.gz');
const haveName = have && existsSync('tools/mm1/rules_oracle/vectors/rtname.json.gz');
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const maze = have ? new Uint8Array(readFileSync(`${DATA}/MAZEDATA.DTA`)) : new Uint8Array(0);
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const ovr = (n: string) => parseOvr(n, new Uint8Array(readFileSync(`${DATA}/${n}.OVR`)));

function synthPix(seed: number, esc: number): number[] {
  const raw = new Uint8Array(4 * 96); lcgFill(raw, seed);
  const out: number[] = [];
  for (let i = 0; i < 96; i++) {
    const [a, b, c, d] = raw.subarray(4 * i, 4 * i + 4);
    if (a < 40) out.push(b !== esc ? b : b ^ 1); else out.push(esc, c, d);
  }
  return out;
}
const unpack = (runs: [number, string][]) => {
  const o: Record<string, number> = {};
  for (const [a, h] of runs) for (let i = 0; i < h.length / 2; i++) o[String(a + i)] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return o;
};

function replay(v0: any, o: { keys?: number[]; mazeShift?: number; polls?: number[]; rawWait?: boolean } = {}) {
  const v = { ...v0, init: unpack(v0.init), wpre: unpack(v0.wpre), fin: unpack(v0.fin) };
  const fl = new Set<number>();
  for (const [a, n] of (v.fl ?? []) as [number, number][]) for (let i = 0; i < n; i++) fl.add(a + i);
  const m = new StrictMem(v.init, v.wpre);
  const seed = v.args.seed;
  const video = new Mm1Video();
  for (let p = 0; p < 4; p++) lcgFill(video.planes[p], seed + p, 0x2000);
  lcgFill(video.back, seed + 7, 0x8000);
  video.shp.forEach((b, k) => lcgFill(b, seed + 11 + k, 0x5780));
  const texts: RtText[] = [], roster = new Uint8Array(0x900), used = { n: 0 };
  const dummy = new Uint8Array(4);
  const stubs = rtStubs({ keys: o.keys ?? v.args.keys, polls: o.polls ?? v.args.polls, roster, video, kbk: v.args.kbk, pix: { wallpix: dummy, monpix: dummy }, set: 6 }, texts, roster, used);
  let pn = 0;
  stubs.set(0x231, { name: 'readpix', args: x => [x.r16(x.sp + 2), x.mem.r16(0x90b8)], fn: x => {
    const b = synthPix(seed + 101 * pn++, x.mem.r8(0xd08));
    x.mem.w16(0xd06, b.length); b.forEach((c, i) => x.mem.w8(0x5238 + i, c));
  } });
  if (o.rawWait) {
    // rounds 1-5's `wait_` stub: the next key in AL as given, no polls, no upper-casing, no reseed
    const q = (o.keys ?? v.args.keys).slice();
    stubs.set(0x4582, { name: 'wait_', args: () => { if (!q.length) throw new NeedKey(); return [q.shift()]; }, fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; } });
  }
  stubs.set(0x188, { name: 'readrost' }); stubs.set(0x1ba, { name: 'writrost' });
  // the code segment: MM.EXE + the overlay the run began on, replaced by each load
  const cs = new Uint8Array(0x10000); cs.set(img.subarray(0, 0x10000));
  if (v.args.ov) cs.set(ovr(v.args.ov).code, OVR_CODE);
  const loads: string[] = [...v.args.loads];
  stubs.set(0x142, { name: 'readmaze', args: x => [x.mem.r16(0x138), x.mem.r16(0x13a)], fn: x => {
    const off = ((x.mem.r16(0x13a) << 16) | x.mem.r16(0x138)) + (o.mazeShift ?? 0);
    for (let i = 0; i < 0x200; i++) x.mem.w8(0x3cfa + i, maze[off + i] ?? 0);
  } });
  stubs.set(0x1c, { name: 'ovloader', args: x => [x.r16(x.sp + 2)], fn: x => {
    const ov = ovr(loads.shift()!);
    cs.set(ov.code, OVR_CODE);
    for (let i = 0; i < ov.data.length; i++) x.mem.w8(OVR_DATA + i, ov.data[i]);
    for (let i = 0; i < ov.bss; i++) x.mem.w8(OVR_DATA + ov.data.length + i, 0);
    x.push(ov.entry);
  } });
  const log = { ports: [] as [number, number][], ints: [] as [number, number][] };
  const x = x86Video(m, imageFetch(a => cs[a]), stubs, v.args.stops, video, log);
  Object.assign(x, v.regs);
  let stop: number;
  try { x.run(v.args.entry, 60_000_000, !!v.args.enter); stop = x.stop; } catch (e) { if (!(e instanceof NeedKey)) throw e; stop = 0x4582; }
  const planes = new Uint8Array(0x8000); for (let p = 0; p < 4; p++) planes.set(video.planes[p].subarray(0, 0x2000), p * 0x2000);
  const ch = m.changes(), fin: Record<string, number> = {};
  for (const [k, b] of Object.entries(ch)) if (!fl.has(Number(k))) fin[k] = b;
  const ws = m.writeSet().filter(a => !fl.has(a));
  const flh = fl.size ? sha1(Uint8Array.from([...fl].sort((a, b) => a - b).map(a => m.r8(a)))) : undefined;
  return { v, x, stop, log, fin, ws, flh, vh: sha1(planes), bh: sha1(video.back.subarray(0, 0x8000)), ph: sha1(JSON.stringify(log.ports)) };
}

function checkOne(v0: any, unit = 'rtexplore') {
  const r = replay(v0), v = r.v;
  const at = `${unit} ${JSON.stringify({ ...v.args, keys: v.args.keys.length })}`;
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect(r.x[k], `${k} ${at}`).toBe(v.out[k]);
  expect(r.stop, `stop ${at}`).toBe(v.out.stop);
  expect(r.x.calls, `calls ${at}`).toEqual(v.calls);
  expect(r.fin, `writes ${at}`).toEqual(v.fin);
  expect(r.ws, `write set ${at}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
  expect(r.flh, `file layer ${at}`).toBe(v.flh);
  expect(r.log.ports.length, `port count ${at}`).toBe(v.video.pn);
  expect(r.ph, `ports ${at}`).toBe(v.video.ph);
  expect(r.log.ints, `ints ${at}`).toEqual(v.video.ints);
  expect(r.vh, `planes ${at}`).toBe(v.video.vh);
  expect(r.bh, `back buffer ${at}`).toBe(v.video.bh);
}

const tick = () => new Promise<void>(r => setImmediate(r));
const CHUNK = 10;

describe.skipIf(!have)('rtexplore: explore commands and screen loads from the image as the engine composes them (pass 6)', () => {
  const V = have ? load('rtexplore') : [];
  const C = Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK));
  it('the vectors reach what they are for: a screen load, a refused step, the main loop\'s key wait, rest\'s question, the inn exit', () => {
    expect(V.length).toBeGreaterThanOrEqual(20);
    expect(V.some((v: any) => v.args.loads.length > 0 && v.args.kind === 'inwait')).toBe(true);    // an edge step through `loadnext`
    expect(V.some((v: any) => v.args.kind === 'innexit')).toBe(true);
    expect(V.some((v: any) => v.out.stop === 0x4cd9)).toBe(true);
    expect(V.some((v: any) => v.out.stop === 0xf45)).toBe(true);
    expect(V.some((v: any) => v.args.kind === 'inwait' && v.args.k0 === 0x52)).toBe(true);
    expect(V.some((v: any) => v.args.polls.some((p: number) => p > 1) && v.calls.some((c: any) => c[0] === 'mykbhit'))).toBe(true);
  });
  C.forEach((c, i) => it(`rtexplore ${i * CHUNK}..`, async () => { for (const v of c) { checkOne(v); await tick(); } }));
  it('null controls: the key script shifted by one; the poll counts off by 7; the maze record of the next screen', async () => {
    let a = 0, b = 0, c = 0;
    for (const v of V.slice(0, 40)) {
      try { const r = replay(v, { keys: [0x4e, ...v.args.keys] }); if (r.vh !== v.video.vh || r.stop !== v.out.stop || JSON.stringify(r.x.calls) !== JSON.stringify(v.calls)) a++; } catch { a++; }
      try { const r = replay(v, { polls: v.args.polls.map((p: number) => p + 7) }); if (JSON.stringify(r.fin) !== JSON.stringify(v.fin)) c++; } catch { c++; }
      if (v.args.loads.length) { try { const r = replay(v, { mazeShift: 0x200 }); if (r.flh !== v.flh || r.vh !== v.video.vh) b++; } catch { b++; } }
      await tick();
    }
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0); expect(c).toBeGreaterThan(0);
  });
});

/** the name line of `create` 0x5717 (pass 6, game-rules 13.5): the typed keys as `wait_` hands them over (a..z upper-cased), 0x20..0x7A stored, other
 *  keys ignored, Backspace clears the whole name and asks again, Enter ends a non-empty name, the 15th character ends it; Y commits through `writrost_` */
describe.skipIf(!haveName)('rtname: character creation with a typed name, from the image as the engine runs it (pass 6)', () => {
  const V = haveName ? load('rtname') : [];
  const C = Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK));
  it('the vectors reach the name line\'s cases: lower case, Backspace, the length limit, a commit', () => {
    expect(V.length).toBeGreaterThanOrEqual(20);
    expect(V.some((v: any) => v.args.keys.includes(0x08))).toBe(true);
    expect(V.some((v: any) => v.args.keys.some((k: number) => k >= 0x61 && k <= 0x7a))).toBe(true);
    expect(V.some((v: any) => v.calls.some((c: any) => c[0] === 'writrost'))).toBe(true);
  });
  C.forEach((c, i) => it(`rtname ${i * CHUNK}..`, async () => { for (const v of c) { checkOne(v, 'rtname'); await tick(); } }));
  it('null control: `wait_` stubbed as in rounds 1-5 (the key handed over as typed, no upper-casing): a typed lower-case letter lands in the name as is', async () => {
    let a = 0, same = 0;
    for (const v of V) {
      if (!v.args.keys.some((k: number) => k >= 0x61 && k <= 0x7a)) continue;
      // the image's `wait_`: the same script with a..z typed in upper case gives the same name bytes; the old stub with lower case does not
      const up = replay(v, { keys: v.args.keys.map((k: number) => (k >= 0x61 && k <= 0x7a ? k - 0x20 : k)) });
      const name = (f: Record<string, number>) => JSON.stringify(Array.from({ length: 15 }, (_, i) => f[String(0x23ad + i)] ?? -1));
      if (name(up.fin) === name(v.fin)) same++;
      try { const r = replay(v, { rawWait: true }); if (name(r.fin) !== name(v.fin)) a++; } catch { a++; }   // a strict-memory stop = the run went elsewhere
      await tick();
    }
    expect(same).toBeGreaterThan(0);
    expect(a).toBeGreaterThan(0);
  });
});
