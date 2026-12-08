/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * Replay of a set-6 whole run (pass 6 `rtexplore` / `rtname`, pass 7 `rtgate` / `rttrap`) strictly through `x86.ts` + the EGA model with the engine's
 * stub set (`rtStubs` set 6, the file layer of `loadmaze` from the user's MAZEDATA.DTA / overlays). Shared by rtexplore.test.ts and rtgate.test.ts.
 *
 * Pass 7 additions (units_gates.py; every earlier file since `mm1-vector-word-byte`, retail.ts): `ri` / `rih` - init bytes that equal the user's files are not in the vector; they are refilled here from MM.EXE (data
 * segment, code segment), the screen's overlay (data, bss) and its MAZEDATA record, and their SHA-1 must equal `rih`. `cp` - a checkpoint at every key
 * handed over by `mygetch`: [key index, SHA-1 of the four planes, SHA-1 of the state footprint (every DS byte of the vector, init + written, without
 * the file layer's) at that moment].
 */
import { expect } from 'vitest';
import { StrictMem } from '../rules-mem.ts';
import { imageFetch, OVR_CODE, OVR_DATA } from '../ovr.ts';
import { rtStubs, x86Video, NeedKey, type RtText } from '../remake/runtime.ts';
import type { StubDef, X86 } from '../x86.ts';
import { Mm1Video, lcgFill } from '../remake/video.ts';
import { img, maze, sha1, ovr, refillSource, expand } from './retail.ts';

export { DATA, haveData, img, maze, sha1, ovr, retailByte } from './retail.ts';

export function synthPix(seed: number, esc: number): number[] {
  const raw = new Uint8Array(4 * 96); lcgFill(raw, seed);
  const out: number[] = [];
  for (let i = 0; i < 96; i++) {
    const [a, b, c, d] = raw.subarray(4 * i, 4 * i + 4);
    if (a < 40) out.push(b !== esc ? b : b ^ 1); else out.push(esc, c, d);
  }
  return out;
}
export const unpack = (runs: [number, string][]) => {
  const o: Record<string, number> = {};
  for (const [a, h] of runs) for (let i = 0; i < h.length / 2; i++) o[String(a + i)] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return o;
};
export interface ReplayOpts { keys?: number[]; mazeShift?: number; polls?: number[]; rawWait?: boolean; retail?: (a: number) => number; watch?: number[];
  /** called with the finished stub map and the video before the run (screen-port.test.ts substitutes the ports here) */
  extra?: (stubs: Map<number, StubDef>, video: Mm1Video) => void;
  /** called with the interpreter before the run (observers: screen-port.test.ts checks the ports' registers at every call) */
  xhook?: (x: X86, video: Mm1Video) => void }

export function replay(v0: any, o: ReplayOpts = {}) {
  const v = { ...v0, init: unpack(v0.init), wpre: unpack(v0.wpre), fin: unpack(v0.fin) };
  const fl = new Set<number>(expand(v.fl));
  // pass 7: the init bytes taken from the user's files (`rs` or args.ov / args.screen)
  const ri = expand(v.ri);
  let rih: string | undefined;
  if (v.ri) {
    const src = o.retail ?? refillSource(v);
    const vals = ri.map(a => src(a));
    ri.forEach((a, i) => { v.init[String(a)] = vals[i]; });
    rih = sha1(Uint8Array.from(vals));
  }
  // the file layer's pre-load values are 0 (units_explore.py `scrub`); scrubbed vectors leave them out (scrub_vectors.py);
  // after the refill: a file-layer byte the run read first is an init byte (possibly a refilled one)
  for (const a of fl) if (!(String(a) in v.init) && !(String(a) in v.wpre)) v.wpre[String(a)] = 0;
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
  const planesHash = () => { const pl = new Uint8Array(0x8000); for (let p = 0; p < 4; p++) pl.set(video.planes[p].subarray(0, 0x2000), p * 0x2000); return sha1(pl); };
  // pass 7: a checkpoint at every key `mygetch` hands over
  const cp: [number, string, string][] = [];
  if (v.cp) {
    const known = [...new Set([...Object.keys(v.init), ...Object.keys(v.wpre)].map(Number))].filter(a => a < 0xf000 && !fl.has(a)).sort((a, b) => a - b);
    const g = stubs.get(0x349)!;
    stubs.set(0x349, { ...g, args: x => {
      const r = g.args!(x);
      cp.push([cp.length, planesHash(), sha1(Uint8Array.from(known.map(a => m.peek(a)!)))]);
      return r;
    } });
  }
  o.extra?.(stubs, video);
  const log = { ports: [] as [number, number][], ints: [] as [number, number][] };
  const hits: number[] = [];
  const watch = o.watch ? new Map(o.watch.map(a => [a, () => { hits.push(a); }] as [number, () => void])) : undefined;
  const x = x86Video(m, imageFetch(a => cs[a]), stubs, v.args.stops, video, log, watch);
  Object.assign(x, v.regs);
  o.xhook?.(x, video);
  let stop: number;
  try { x.run(v.args.entry, 60_000_000, !!v.args.enter); stop = x.stop; } catch (e) { if (!(e instanceof NeedKey)) throw e; stop = 0x4582; }
  const ch = m.changes(), fin: Record<string, number> = {};
  for (const [k, b] of Object.entries(ch)) if (!fl.has(Number(k))) fin[k] = b;
  const ws = m.writeSet().filter(a => !fl.has(a));
  const flh = fl.size ? sha1(Uint8Array.from([...fl].sort((a, b) => a - b).map(a => m.r8(a)))) : undefined;
  return { v, m, fl, x, stop, log, fin, ws, flh, rih, cp, hits, vh: planesHash(), bh: sha1(video.back.subarray(0, 0x8000)), ph: sha1(JSON.stringify(log.ports)) };
}

export function checkOne(v0: any, unit: string) {
  const r = replay(v0), v = r.v;
  const at = `${unit} ${JSON.stringify({ ...v.args, keys: v.args.keys.length, polls: undefined, stops: undefined })}`;
  if (v.ri) expect(r.rih, `retail bytes ${at}`).toBe(v.rih);
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect(r.x[k], `${k} ${at}`).toBe(v.out[k]);
  expect(r.stop, `stop ${at}`).toBe(v.out.stop);
  expect(r.x.calls, `calls ${at}`).toEqual(v.calls);
  if (v.cp) expect(r.cp, `key-wait checkpoints ${at}`).toEqual(v.cp);
  expect(r.fin, `writes ${at}`).toEqual(v.fin);
  expect(r.ws, `write set ${at}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
  expect(r.flh, `file layer ${at}`).toBe(v.flh);
  expect(r.log.ports.length, `port count ${at}`).toBe(v.video.pn);
  expect(r.ph, `ports ${at}`).toBe(v.video.ph);
  expect(r.log.ints, `ints ${at}`).toEqual(v.video.ints);
  expect(r.vh, `planes ${at}`).toBe(v.video.vh);
  expect(r.bh, `back buffer ${at}`).toBe(v.video.bh);
  return r;
}
