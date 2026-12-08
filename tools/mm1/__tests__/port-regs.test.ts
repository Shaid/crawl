/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `rt-port-mm1-ega-draw` / `rt-port-mm1-battle`: the screen ports' outgoing registers, flags and instruction counts at **every call** the recorded whole runs make,
 * against the routines run from the image (port-regs.ts: the run executes the routines; at each entry the port runs on a copy, and at the routine's return
 * the interpreter's registers, flags and steps are compared with the port's). Steps are the sound clock's input in the engine's runs (each port's count goes
 * on the timer), so they must be the routine's exactly.
 * The pictures (`getshape`, `monstpix`) read the runs' synthetic `readpix_` bytes; in the set-6 runs (whose stub counts them) they are left out here and checked
 * by the strict whole-run substitution (screen-port.test.ts) and on the user's files.
 * Null control: a port whose instruction count is one off is caught.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { load } from './vectors.ts';
import { haveData } from './retail.ts';
import { replay as replay6 } from './rt-replay.ts';
import { watchPortRegs, type RegDiff } from './port-regs.ts';
import { StrictMem } from '../rules-mem.ts';
import { imageFetch, parseOvr, OVR_CODE } from '../ovr.ts';
import { rtStubs, x86Video, NeedKey } from '../remake/runtime.ts';
import { Mm1Video, lcgFill } from '../remake/video.ts';
import { PORTS } from '../screen-ports.ts';
import { Scr } from '../screen.ts';

vi.setConfig({ testTimeout: 1_200_000 });

const DATA = 'data/mm1/dosega';
const have = haveData && existsSync('tools/mm1/rules_oracle/vectors/rtbattle.json.gz');
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const csFor = new Map<string, Uint8Array>();
function cs(ov?: string) {
  const k = ov ?? '';
  if (!csFor.has(k)) { const c = new Uint8Array(0x10000); c.set(img.subarray(0, 0x10000)); if (ov) c.set(parseOvr(ov, new Uint8Array(readFileSync(`${DATA}/${ov}.OVR`))).code, OVR_CODE); csFor.set(k, c); }
  return csFor.get(k)!;
}
function seeded(seed: number) {
  const video = new Mm1Video();
  for (let p = 0; p < 4; p++) lcgFill(video.planes[p], seed + p, 0x2000);
  lcgFill(video.back, seed + 7, 0x8000);
  video.shp.forEach((b, k) => lcgFill(b, seed + 11 + k, 0x5780));
  return video;
}
function synthPix(seed: number, esc: number): number[] {
  const raw = new Uint8Array(4 * 96); lcgFill(raw, seed);
  const out: number[] = [];
  for (let i = 0; i < 96; i++) { const [a, b, c, d] = raw.subarray(4 * i, 4 * i + 4); if (a < 40) out.push(b !== esc ? b : b ^ 1); else out.push(esc, c, d); }
  return out;
}
const unpack = (runs: [number, string][]) => { const o: Record<string, number> = {}; for (const [a, h] of runs) for (let i = 0; i < h.length / 2; i++) o[String(a + i)] = parseInt(h.slice(2 * i, 2 * i + 2), 16); return o; };
const tick = () => new Promise<void>(r => setImmediate(r));
const ALL = new Set(Object.values(PORTS).map(([n]) => n));
const PICS = new Set(['getshape', 'loadtype', 'monstpix', 'treaspix', 'loadcas']);
const dummy = new Uint8Array(4);

/** a round 4-5 run (rtbattle.test.ts's replay) from the image with the observers */
function run45(v0: any, names: Set<string>, wrongSteps?: string) {
  const v = v0.packed ? { ...v0, init: unpack(v0.init), wpre: unpack(v0.wpre), fin: unpack(v0.fin) } : v0;
  const m = new StrictMem(v.init, v.wpre), seed = v.args.seed, video = seeded(seed), roster = new Uint8Array(0x900);
  const stubs = rtStubs({ keys: v.args.keys, roster, video, kbk: v.args.kbk, pix: { wallpix: dummy, monpix: dummy }, set: v.args.set === 5 ? 5 : 4 }, [], roster, { n: 0 });
  let pn = 0;
  stubs.set(0x231, { name: 'readpix', args: x => [x.r16(x.sp + 2), x.mem.r16(0x90b8)], fn: x => {
    const b = synthPix(seed + 101 * pn++, x.mem.r8(0xd08)); x.mem.w16(0xd06, b.length); b.forEach((c, i) => x.mem.w8(0x5238 + i, c));
  } });
  stubs.set(0x188, { name: 'readrost' }); stubs.set(0x1ba, { name: 'writrost' });
  const x = x86Video(m, imageFetch(a => cs(v.args.ov ?? undefined)[a]), stubs, v.args.stops, video);
  Object.assign(x, v.regs);
  // the port's own picture read (on its copy) takes the bytes the run's next read will take
  const res = watchPortRegs(x, video, names, { wallpix: dummy, monpix: dummy }, (mx: any) => {
    const b = synthPix(seed + 101 * pn, mx.mem.r8(0xd08)); mx.mem.w16(0xd06, b.length); b.forEach((c, i) => mx.mem.w8(0x5238 + i, c));
  });
  if (wrongSteps) {
    const orig = Scr.prototype[wrongSteps as 'pround'];
    (Scr.prototype as any)[wrongSteps] = function (this: Scr, ...a: unknown[]) { (orig as (...a: unknown[]) => void).apply(this, a); this.n++; };
    try { x.run(v.args.entry, 60_000_000, !!v.args.enter); } catch (e) { if (!(e instanceof NeedKey)) throw e; } finally { (Scr.prototype as any)[wrongSteps] = orig; }
  } else {
    try { x.run(v.args.entry, 60_000_000, !!v.args.enter); } catch (e) { if (!(e instanceof NeedKey)) throw e; }
  }
  return res;
}

const LIMIT = Number(process.env.MM1_PORT_REGS_LIMIT ?? 150);
describe.skipIf(!have)('screen ports: registers, flags and instruction counts at every call of the recorded runs', () => {
  const total = new Map<string, number>();
  for (const u of ['rtbattle', 'rtview', 'rtview5', 'rtdead']) {
    it(`${u}: every call of every port equal (first ${LIMIT} vectors)`, async () => {
      const bad: RegDiff[] = [];
      for (const v of load(u).slice(0, LIMIT)) { const r = run45(v, ALL); bad.push(...r.diffs); for (const [k, n] of r.hits) total.set(k, (total.get(k) ?? 0) + n); await tick(); }
      expect(bad.slice(0, 5)).toEqual([]);
    });
  }
  for (const u of ['rtexplore', 'rtname', 'rtgate', 'rttrap']) {
    it(`${u}: every call of every port but the pictures equal (set 6)`, async () => {
      if (!existsSync(`tools/mm1/rules_oracle/vectors/${u}.json.gz`)) return;
      const names = new Set([...ALL].filter(n => !PICS.has(n)));
      const bad: RegDiff[] = [];
      for (const v0 of load(u).slice(0, LIMIT)) {
        let res: ReturnType<typeof watchPortRegs> | undefined;
        replay6(v0, { xhook: (x, video) => { res = watchPortRegs(x, video, names); } });
        bad.push(...res!.diffs); for (const [k, n] of res!.hits) total.set(k, (total.get(k) ?? 0) + n);
        await tick();
      }
      expect(bad.slice(0, 5)).toEqual([]);
    });
  }
  it('the checks reached the battle screen, the clears, the text layer, the pictures', () => {
    for (const k of ['pdatal', 'pround', 'pnums', 'pinit', 'pmonst', 'pmonname', 'pcharn', 'pcharco', 'clropt', 'clragone', 'delay', 'escl', 'escleft', 'puttoscr',
      'monstpix', 'clear7', 'pdec', 'home', 'outline', 'pnames', 'pnames2', 'pcomand', 'scrn', 'setgraph', 'to_ega', 'buildega', 'puts', 'ptext', 'cout', 'ph2', 'draw'])
      expect(total.get(k) ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: a port whose instruction count is one off is caught', () => {
    const v = load('rtbattle').find((w: any) => w.args.keys?.length > 2);
    const r = run45(v, ALL, 'pround');
    expect(r.diffs.some(d => d.name === 'pround' && d.reg === 'steps')).toBe(true);
  });
});
