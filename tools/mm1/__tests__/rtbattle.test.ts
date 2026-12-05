/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `mm1-remake-battle-screen` / `mm1-remake-rtview` (docs/mm1/remake-plan.md round 4): whole runs of the game's code with video memory mapped and
 * the remake's own video stub set (runtime.ts `rtStubs` with video and pictures), recorded under Unicorn (units_battle.py) and replayed here strictly
 * through `x86.ts` + the EGA model:
 *   rtbattle  `encounter` 0x2F87 -> the greeting with the monster picture -> `combat` -> the round driver with every display routine -> `victory` /
 *             `runcomb` -> `resorlp2` -> `draw`; or the round driver from a mid-battle state; with a key script (the run stops where it runs out)
 *   rtview    the engine's composition after a command: `draw` 0xF45 (view, `stclr`, a special cell's handler, the wandering encounter into a battle,
 *             the main loop's key wait), or `inwait` 0x4CDC with an explore key
 * Strict: DS reads / writes / write set, registers, stop, the call log, the port writes (hash and count), `int`s, plane and back-buffer hashes.
 * `readpix_` gives synthetic picture bytes (`synthPix`, the generator's `synth_pix`); the code is the user's MM.EXE + the overlay the vector names.
 *   rtview5   round 5: rtview with the engine's round-5 stub set (`clear7` and `backview` drawn, no `alldead` terminal), town overlays, the tavern 0x2544 and character
 *             sheets favoured
 *   rtdead    round 5 (`mm1-remake-alldead`): `alldead` 0x6555 from a field state, or the round driver mid-battle with the party at 1 HP until the
 *             monsters finish it; the death screen, its Enter wait (`mykbhit` / `mygetch`, a stub of the same key script), `gostart` -> the main menu
 *             and what its keys lead to
 * Null controls: an EGA model without the map mask; the key script shifted by one; other picture bytes from `readpix_` (the picture is drawn).
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { load } from './vectors.ts';
import { haveData } from './retail.ts';
import { StrictMem } from '../rules-mem.ts';
import { imageFetch, parseOvr, OVR_CODE } from '../ovr.ts';
import { rtStubs, x86Video, NeedKey, type RtText } from '../remake/runtime.ts';
import { Mm1Video, lcgFill } from '../remake/video.ts';

vi.setConfig({ testTimeout: 600000 });

const DATA = 'data/mm1/dosega';
const have = haveData && existsSync('tools/mm1/rules_oracle/vectors/rtbattle.json.gz');
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const csFor = new Map<string, Uint8Array>();
function cs(ov?: string): Uint8Array {
  const k = ov ?? '';
  if (!csFor.has(k)) {
    const c = new Uint8Array(0x10000); c.set(img.subarray(0, 0x10000));
    if (ov) c.set(parseOvr(ov, new Uint8Array(readFileSync(`${DATA}/${ov}.OVR`))).code, OVR_CODE);
    csFor.set(k, c);
  }
  return csFor.get(k)!;
}

/** the generator's `synth_pix`: 96 tokens of `uncomp`'s run form (escape, count, value) or a literal, from the LCG of video.ts */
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
function vec(v: any) { return v.packed ? { ...v, init: unpack(v.init), wpre: unpack(v.wpre), fin: unpack(v.fin) } : v; }

function replay(v0: any, o: { wrongMask?: boolean; keys?: number[]; kbk?: number; pixShift?: number; hits?: Map<number, number> } = {}) {
  const v = vec(v0);
  const m = new StrictMem(v.init, v.wpre);
  const seed = v.args.seed;
  const video = new Mm1Video();
  for (let p = 0; p < 4; p++) lcgFill(video.planes[p], seed + p, 0x2000);
  lcgFill(video.back, seed + 7, 0x8000);
  video.shp.forEach((b, k) => lcgFill(b, seed + 11 + k, 0x5780));
  video.wrongMask = !!o.wrongMask;
  const texts: RtText[] = [], roster = new Uint8Array(0x900), used = { n: 0 };
  const dummy = new Uint8Array(4);
  const stubs = rtStubs({ keys: o.keys ?? v.args.keys, roster, video, kbk: o.kbk ?? v.args.kbk, pix: { wallpix: dummy, monpix: dummy }, set: v.args.set === 5 ? 5 : 4 }, texts, roster, used);
  let pn = 0;
  stubs.set(0x231, { name: 'readpix', args: x => [x.r16(x.sp + 2), x.mem.r16(0x90b8)], fn: x => {
    const b = synthPix(seed + 101 * pn++ + (o.pixShift ?? 0), x.mem.r8(0xd08));
    x.mem.w16(0xd06, b.length); b.forEach((c, i) => x.mem.w8(0x5238 + i, c));
  } });
  stubs.set(0x188, { name: 'readrost' }); stubs.set(0x1ba, { name: 'writrost' });
  const log = { ports: [] as [number, number][], ints: [] as [number, number][] };
  const ov: string | undefined = v.args.ov ?? undefined;
  const watch = o.hits ? new Map([...o.hits.keys()].map(a => [a, () => { o.hits!.set(a, o.hits!.get(a)! + 1); }])) : undefined;
  const x = x86Video(m, imageFetch(a => cs(ov)[a]), stubs, v.args.stops, video, log, watch);
  Object.assign(x, v.regs);
  let stop: number;
  try { x.run(v.args.entry, 60_000_000, !!v.args.enter); stop = x.stop; } catch (e) { if (!(e instanceof NeedKey)) throw e; stop = 0x4582; }
  const planes = new Uint8Array(0x8000); for (let p = 0; p < 4; p++) planes.set(video.planes[p].subarray(0, 0x2000), p * 0x2000);
  return { v, m, x, stop, log, vh: sha1(planes), bh: sha1(video.back.subarray(0, 0x8000)), ph: sha1(JSON.stringify(log.ports)), over: video.vramOver };
}

function checkOne(name: string, v0: any) {
  const r = replay(v0), v = r.v;
  const at = `${name} ${JSON.stringify({ ...v.args, keys: v.args.keys.length })}`;
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect(r.x[k], `${k} ${at}`).toBe(v.out[k]);
  expect(r.stop, `stop ${at}`).toBe(v.out.stop);
  expect(r.x.calls, `calls ${at}`).toEqual(v.calls);
  expect(r.m.changes(), `writes ${at}`).toEqual(v.fin);
  expect(r.m.writeSet().sort((a, b) => a - b), `write set ${at}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
  expect(r.log.ports.length, `port count ${at}`).toBe(v.video.pn);
  expect(r.ph, `ports ${at}`).toBe(v.video.ph);
  expect(r.log.ints, `ints ${at}`).toEqual(v.video.ints);
  expect(r.over, `plane writes past 0x2000 ${at}`).toBe(0);
  expect(r.vh, `planes ${at}`).toBe(v.video.vh);
  expect(r.bh, `back buffer ${at}`).toBe(v.video.bh);
}

/** yield to the event loop between vectors (a long synchronous test starves the test runner's worker channel on a loaded machine) */
const tick = () => new Promise<void>(r => setImmediate(r));
/** the vectors in chunks of 10 (one test each: a long synchronous test starves the test runner's worker channel) */
const CHUNK = 10;
const chunks = (name: string) => { const V = have ? load(name) : []; return Array.from({ length: Math.ceil(V.length / CHUNK) }, (_, i) => V.slice(i * CHUNK, (i + 1) * CHUNK)); };

describe.skipIf(!have)('the encounter, the battle and the engine composition with video (rtbattle / rtview)', () => {
  const B = chunks('rtbattle'), R = chunks('rtview');
  const D = existsSync('tools/mm1/rules_oracle/vectors/rtdead.json.gz') ? chunks('rtdead') : [];
  const V5 = existsSync('tools/mm1/rules_oracle/vectors/rtview5.json.gz') ? chunks('rtview5') : [];
  it('enough vectors of each kind: greeting / battle waits, battles over, monster pictures; several rtview stops', () => {
    const vb = B.flat(), vr = R.flat();
    expect(vb.length).toBeGreaterThanOrEqual(15); expect(vr.length).toBeGreaterThanOrEqual(30);
    expect(vb.some((v: any) => v.out.stop === 0x4582)).toBe(true);   // waiting for a key inside the greeting / battle
    expect(vb.some((v: any) => v.out.stop === 0xf45)).toBe(true);    // the battle over, `draw` next
    expect(vb.some((v: any) => v.calls.some((c: any) => c[0] === 'readpix'))).toBe(true);   // the monster picture through `readpix_` -> `uncomp` -> `monstpix`
    expect(new Set(vr.map((v: any) => v.out.stop)).size).toBeGreaterThan(2);
  });
  B.forEach((c, i) => it(`rtbattle ${i * CHUNK}..: encounter -> greeting (monster picture) -> battle -> draw, or the round driver mid-battle, drawn by the game`, async () => { for (const v of c) { checkOne('rtbattle', v); await tick(); } }));
  D.forEach((c, i) => it(`rtdead ${i * CHUNK}..: alldead (from the field or a lost battle) -> the death screen -> Enter -> the main menu, drawn by the game`, async () => { for (const v of c) { checkOne('rtdead', v); await tick(); } }));
  V5.forEach((c, i) => it(`rtview5 ${i * CHUNK}..: draw / inwait with the round-5 stub set (clear7, backview drawn)`, async () => { for (const v of c) { checkOne('rtview5', v); await tick(); } }));
  it('round 5 vectors reach what they are for: the death screen\'s Enter wait and the main menu (rtdead); clear7 and backview run for real (rtview5)', async () => {
    if (!D.length || !V5.length) return;
    expect(D.flat().some((v: any) => v.calls.some((c: any) => c[0] === 'mygetch'))).toBe(true);
    expect(D.flat().some((v: any) => v.calls.some((c: any) => c[0] === 'wait_'))).toBe(true);
    const hits = new Map([[0x246b, 0], [0x74b6, 0]]);
    for (const v of V5.flat()) { replay(v, { hits }); await tick(); }
    expect(hits.get(0x246b)).toBeGreaterThan(0);
    expect(hits.get(0x74b6)).toBeGreaterThan(0);
  });
  it('null control (rtdead): the key script without its Enter never leaves the death screen', async () => {
    let n = 0;
    for (const v of D.flat()) {
      if (!v.args.keys.includes(0x0d) || !v.calls.some((c: any) => c[0] === 'wait_')) continue;
      const r = replay(v, { keys: v.args.keys.filter((k: number) => k !== 0x0d) });
      if (r.vh !== v.video.vh || JSON.stringify(r.x.calls) !== JSON.stringify(v.calls)) n++;
      await tick();
    }
    expect(n).toBeGreaterThan(0);
  });
  R.forEach((c, i) => it(`rtview ${i * CHUNK}..: draw (special cells, wandering encounters) or inwait with an explore key, as the engine composes them`, async () => { for (const v of c) { checkOne('rtview', v); await tick(); } }));
  // null controls (each must change some vector), one test each on the first 8 vectors of both units
  const sample = () => [...B.flat().slice(0, 8), ...R.flat().slice(0, 8)];
  const count = async (f: (v: any) => boolean) => { let n = 0; for (const v of sample()) { try { if (f(v)) n++; } catch { n++; } await tick(); } return n; };
  it('null control: an EGA model without the map mask', async () => {
    expect(await count(v => replay(v, { wrongMask: true }).vh !== v.video.vh)).toBeGreaterThan(0);
  });
  it('null control: the key script shifted by one', async () => {
    expect(await count(v => { const r = replay(v, { keys: [0x4e, ...v.args.keys] }); return r.vh !== v.video.vh || r.stop !== v.out.stop || JSON.stringify(r.x.calls) !== JSON.stringify(v.calls); })).toBeGreaterThan(0);
  });
  it('null control: other picture bytes from `readpix_` (the picture is drawn)', async () => {
    expect(await count(v => { const r = replay(v, { pixShift: 1 }); return r.vh !== v.video.vh || JSON.stringify(r.m.changes()) !== JSON.stringify(vec(v).fin); })).toBeGreaterThan(0);
  });
});
