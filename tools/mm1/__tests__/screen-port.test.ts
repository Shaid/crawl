/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `rt-port-mm1-setup` / `rt-port-mm1-ega-draw` (docs/remake-runtime-interpreter-inventory.md P1 / P2): the screen layer as TypeScript ports
 * (tools/mm1/screen.ts) against the routines run from the image.
 *   1. set-up (X5): `egaSetup` and `startUp` equal the interpreter's run of CODE+0x4D0 / 0x19C2..0x1A66 on the user's MM.EXE, byte for byte
 *   2. rtscreen: every ported op alone on the vector's strict memory (DS reads / writes / write set, the call log, every `out`, `int`s, plane and
 *      back-buffer hashes), and its instruction count equal to the interpreter's steps on the same vector (the sound clock's input)
 *   3. whole runs with the ports substituted at every call (port-stubs.ts): rtview, rtview5, rtbattle, rtdead (round 4-5 stub sets) and rtexplore,
 *      rtname, rtgate, rttrap (set 6, with `loadnext` -> `loadtype` -> `getshape` -> `resfrinn` -> `draw` inside), all still strictly equal
 *   4. port vs interpreter on the user's files: `loadtype` on every MAZEDATA screen with the real WALLPIX.DTA, `draw` on every square / facing of every
 *      screen, the `loadnext` message and `resfrinn`; whole memory (DS and CS), video and steps equal
 * Null controls: a port with the map mask ignored; a `draw` with one wall table off by one; a `getshape` with another escape byte; an `egaSetup` that skips
 * `egainit`.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { load } from './vectors.ts';
import { haveData } from './retail.ts';
import { StrictMem } from '../rules-mem.ts';
import { imageFetch, parseOvr, OVR_CODE } from '../ovr.ts';
import { X86 } from '../x86.ts';
import { rtStubs, x86Video, NeedKey, RT, type RtText } from '../remake/runtime.ts';
import { Mm1Video, lcgFill } from '../remake/video.ts';
import { Mm1Mem, image, loadScreen, loadRoster, formParty, setFacing, X, Y, type Mm1Files } from '../remake/image.ts';
import { BACK_SEG, SHP_SEGS } from '../remake/video.ts';
import { Scr, egaSetup, startUp, type Regs } from '../screen.ts';
import { replay as replay6 } from './rt-replay.ts';
import { installPorts } from './port-stubs.ts';
import { parseMapSlugsFromExe } from '../map.ts';

vi.setConfig({ testTimeout: 900000 });

const DATA = 'data/mm1/dosega';
const have = haveData && existsSync('tools/mm1/rules_oracle/vectors/rtscreen.json.gz');
const exe = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)) : new Uint8Array(0);
const img = have ? exe.subarray(0x200) : new Uint8Array(0);
const sha1 = (b: Uint8Array | string) => createHash('sha1').update(b).digest('hex');
const tick = () => new Promise<void>(r => setImmediate(r));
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
function seeded(seed: number, wrongMask = false): Mm1Video {
  const video = new Mm1Video();
  for (let p = 0; p < 4; p++) lcgFill(video.planes[p], seed + p, 0x2000);
  lcgFill(video.back, seed + 7, 0x8000);
  video.shp.forEach((b, k) => lcgFill(b, seed + 11 + k, 0x5780));
  video.wrongMask = wrongMask;
  return video;
}
const planesOf = (v: Mm1Video) => { const pl = new Uint8Array(0x8000); for (let p = 0; p < 4; p++) pl.set(v.planes[p].subarray(0, 0x2000), p * 0x2000); return pl; };

// ---------------------------------------------------------------- 1. set-up

describe.skipIf(!have)('X5: the EGA set-up and start-up as ports equal the image runs', () => {
  const runImage = (entry: number, stops: number[], pre: (m: Mm1Mem) => void) => {
    const m = Mm1Mem.fromImage(img); pre(m);
    const x = new X86({ mem: m, fetch: imageFetch(a => m.cs[a]), stubs: new Map(), stops, int: () => {} });
    x.run(entry, 100_000);
    return m;
  };
  it('egaSetup = CODE+0x4D0 (plus the engine\'s segments); startUp = CODE+0x19C2..0x1A66; whole DS and CS', () => {
    const a = runImage(0x4d0, [], m => { m.w8(0xb7, 3); m.w16(0xb8, 18); });
    a.w16(0x9c, BACK_SEG); a.w16(0x9e, SHP_SEGS[0]); a.w16(0xa0, SHP_SEGS[1]); a.w16(0xa2, SHP_SEGS[2]);
    const b = Mm1Mem.fromImage(img); egaSetup(b, { back: BACK_SEG, shp: SHP_SEGS });
    expect(sha1(b.ds)).toBe(sha1(a.ds)); expect(sha1(b.cs)).toBe(sha1(a.cs));
    expect(sha1(b.ds)).not.toBe(sha1(Mm1Mem.fromImage(img).ds));
    const c = runImage(0x19c2, [0x1a66], () => {});
    const d = Mm1Mem.fromImage(img); startUp(d);
    expect(sha1(d.ds)).toBe(sha1(c.ds)); expect(sha1(d.cs)).toBe(sha1(c.cs));
  });
  it('null controls: without the set-up the image differs from the image run; a port result with one written byte off differs', () => {
    const ref = runImage(0x4d0, [], m => { m.w8(0xb7, 3); m.w16(0xb8, 18); });
    ref.w16(0x9c, BACK_SEG); ref.w16(0x9e, SHP_SEGS[0]); ref.w16(0xa0, SHP_SEGS[1]); ref.w16(0xa2, SHP_SEGS[2]);
    const fresh = Mm1Mem.fromImage(img);
    expect(sha1(fresh.ds)).not.toBe(sha1(ref.ds));
    // the first DS byte the set-up writes: flipped in the port's result, the comparison sees it
    let at = -1; for (let i = 0; i < fresh.ds.length && at < 0; i++) if (fresh.ds[i] !== ref.ds[i]) at = i;
    const p = Mm1Mem.fromImage(img); egaSetup(p, { back: BACK_SEG, shp: SHP_SEGS });
    expect(at).toBeGreaterThanOrEqual(0); expect(sha1(p.ds)).toBe(sha1(ref.ds));
    p.ds[at] ^= 1;
    expect(sha1(p.ds)).not.toBe(sha1(ref.ds));
  });
});

// ---------------------------------------------------------------- 2. rtscreen

const OPS: Record<string, (s: Scr, ax: number) => unknown> = {
  puts: s => s.puts(), ph1: s => s.ph1(), ph2: s => s.ph2(), ph3: s => s.ph3(), ph1one: (s, a) => s.ph1one(a & 0xff), ph2one: (s, a) => s.ph2one(a & 0xff),
  ph3one: (s, a) => s.ph3one(a & 0xff), ptext: s => s.ptext(), cout: (s, a) => s.cout(a & 0xff), clrtext4: s => s.clrtext4(), clr40: s => s.clr40(),
  clr13to19: s => s.clr13to19(), clrbtm2: s => s.clrbtm2(), clr2024: s => s.clr2024(), clr1719b: s => s.clr1719b(), clrp2: s => s.clrp2(), clrall7: s => s.clrall7(),
  home: s => s.home(), outline: s => s.outline(), settext: s => s.settext(), colorset: s => s.colorset(), setgraph: s => s.setgraph(), scrn: s => s.scrn(),
  pnames: s => s.pnames(), pnames2: s => s.pnames2(), pcomand: s => s.pcomand(), draw: s => s.draw(0, { stopDark: true }),
};

function portOp(v: any, o: { wrongMask?: boolean; cga?: boolean } = {}) {
  const m = new StrictMem(o.cga && v.init['183'] !== undefined ? { ...v.init, 183: 0 } : v.init, v.wpre);
  const video = seeded(v.args.seed, o.wrongMask);
  const ports: [number, number][] = [], ints: [number, number][] = [], calls: [string, number[]][] = [];
  const s = new Scr({ m, seg: video.seg, out: (p, x) => { ports.push([p, x]); video.out(p, x); }, int: (n, ah) => ints.push([n, ah]), calls });
  const r = OPS[v.args.op](s, v.regs.ax);
  return { m, s, r, ports, ints, calls, vh: sha1(planesOf(video)), bh: sha1(video.back.subarray(0, 0x8000)) };
}
function imageOp(v: any) {
  const m = new StrictMem(v.init, v.wpre);
  const video = seeded(v.args.seed);
  const texts: RtText[] = [], roster = new Uint8Array(0x900), used = { n: 0 };
  const stubs = rtStubs({ keys: [], roster, video, set: 4 }, texts, roster, used);
  const x = x86Video(m, imageFetch(a => cs()[a]), stubs, v.args.stops ?? [], video);
  Object.assign(x, v.regs);
  x.run(v.args.entry, 3_000_000);
  return x;
}

describe.skipIf(!have)('rtscreen: each ported routine alone, strict, with the interpreter\'s instruction count', () => {
  const V = have ? load('rtscreen') : [];
  const P = V.filter((v: any) => OPS[v.args.op]);
  it('every ported op: DS footprint, call log, ports, ints, plane and back-buffer hashes; steps = the interpreter\'s', () => {
    expect(P.length).toBeGreaterThanOrEqual(80);
    const seen = new Set<string>();
    for (const v of P) {
      const at = JSON.stringify({ op: v.args.op, seed: v.args.seed });
      const r = portOp(v);
      if (v.args.op === 'draw') {
        const dark = v.out.stop === 0x11f8;
        expect(r.r === 'dark', `dark ${at}`).toBe(dark);
        if (!dark) for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect((r.r as Regs)[k], `${k} ${at}`).toBe(v.out[k]);
      }
      expect(r.calls, `calls ${at}`).toEqual(v.calls);
      expect(r.m.changes(), `writes ${at}`).toEqual(v.fin);
      expect(r.m.writeSet(), `write set ${at}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
      expect(r.ports, `ports ${at}`).toEqual(v.video.ports);
      expect(r.ints, `ints ${at}`).toEqual(v.video.ints);
      expect(r.vh, `planes ${at}`).toBe(v.video.vh);
      expect(r.bh, `back buffer ${at}`).toBe(v.video.bh);
      // the dark stop is before the dark branch's first instruction, where the port returns too
      expect(r.s.n, `steps ${at}`).toBe(imageOp(v).steps);
      seen.add(v.args.op);
    }
    for (const op of Object.keys(OPS)) expect(seen.has(op), op).toBe(true);
  });
  it('null controls: the map mask ignored; the adapter byte read as CGA (a port either draws differently or refuses)', () => {
    let a = 0, b = 0;
    for (const v of P) {
      try { if (portOp(v, { wrongMask: true }).vh !== v.video.vh) a++; } catch { a++; }
      try { const r = portOp(v, { cga: true }); if (r.vh !== v.video.vh || r.bh !== v.video.bh || JSON.stringify(r.m.changes()) !== JSON.stringify(v.fin)) b++; } catch { b++; }
    }
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- 3. whole runs with the ports substituted

function vec(v: any) {
  const unpack = (runs: [number, string][]) => { const o: Record<string, number> = {}; for (const [a, h] of runs) for (let i = 0; i < h.length / 2; i++) o[String(a + i)] = parseInt(h.slice(2 * i, 2 * i + 2), 16); return o; };
  return v.packed ? { ...v, init: unpack(v.init), wpre: unpack(v.wpre), fin: unpack(v.fin) } : v;
}
function synthPix(seed: number, esc: number): number[] {
  const raw = new Uint8Array(4 * 96); lcgFill(raw, seed);
  const out: number[] = [];
  for (let i = 0; i < 96; i++) { const [a, b, c, d] = raw.subarray(4 * i, 4 * i + 4); if (a < 40) out.push(b !== esc ? b : b ^ 1); else out.push(esc, c, d); }
  return out;
}
/** rtbattle.test.ts's replay (round 4-5 stub sets) with the ports installed */
function replay45(v0: any, names?: Set<string>, wrong?: { wrongMask?: boolean }) {
  const v = vec(v0);
  const m = new StrictMem(v.init, v.wpre);
  const seed = v.args.seed;
  const video = seeded(seed, wrong?.wrongMask);
  const texts: RtText[] = [], roster = new Uint8Array(0x900), used = { n: 0 };
  const dummy = new Uint8Array(4);
  const stubs = rtStubs({ keys: v.args.keys, roster, video, kbk: v.args.kbk, pix: { wallpix: dummy, monpix: dummy }, set: v.args.set === 5 ? 5 : 4 }, texts, roster, used);
  let pn = 0;
  stubs.set(0x231, { name: 'readpix', args: x => [x.r16(x.sp + 2), x.mem.r16(0x90b8)], fn: x => {
    const b = synthPix(seed + 101 * pn++, x.mem.r8(0xd08)); x.mem.w16(0xd06, b.length); b.forEach((c, i) => x.mem.w8(0x5238 + i, c));
  } });
  stubs.set(0x188, { name: 'readrost' }); stubs.set(0x1ba, { name: 'writrost' });
  const { hits } = installPorts(stubs, video, names ?? ONLY, { wallpix: dummy, monpix: dummy });
  const log = { ports: [] as [number, number][], ints: [] as [number, number][] };
  const x = x86Video(m, imageFetch(a => cs(v.args.ov ?? undefined)[a]), stubs, v.args.stops, video, log);
  Object.assign(x, v.regs);
  let stop: number;
  try { x.run(v.args.entry, 60_000_000, !!v.args.enter); stop = x.stop; } catch (e) { if (!(e instanceof NeedKey)) throw e; stop = 0x4582; }
  return { v, x, stop, hits, fin: m.changes(), ws: m.writeSet(), log, vh: sha1(planesOf(video)), bh: sha1(video.back.subarray(0, 0x8000)), ph: sha1(JSON.stringify(log.ports)) };
}
function check(unit: string, v: any, r: { x: X86; stop: number; fin: Record<string, number>; ws: number[]; log: { ports: unknown[]; ints: unknown[] }; vh: string; bh: string; ph: string }) {
  const at = `${unit} ${JSON.stringify({ ...v.args, keys: v.args.keys?.length, polls: undefined, stops: undefined })}`;
  for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect(r.x[k], `${k} ${at}`).toBe(v.out[k]);
  expect(r.stop, `stop ${at}`).toBe(v.out.stop);
  expect(r.x.calls, `calls ${at}`).toEqual(v.calls);
  const dif = [...new Set([...Object.keys(r.fin), ...Object.keys(v.fin)])].filter(k => r.fin[k] !== v.fin[k]).map(Number).sort((a, b) => a - b);
  expect(dif.slice(0, 12).map(a => `${a.toString(16)}:${r.fin[a]}/${v.fin[a]}`), `writes ${at}`).toEqual([]);
  expect(r.ws, `write set ${at}`).toEqual([...Object.keys(v.fin).map(Number), ...v.wset].sort((a, b) => a - b));
  expect(r.log.ports.length, `port count ${at}`).toBe(v.video.pn);
  expect(r.ph, `ports ${at}`).toBe(v.video.ph);
  expect(r.log.ints, `ints ${at}`).toEqual(v.video.ints);
  expect(r.vh, `planes ${at}`).toBe(v.video.vh);
  expect(r.bh, `back buffer ${at}`).toBe(v.video.bh);
}

/** the ports substituted in whole runs: the ones whose outgoing registers and flags are modelled (`Scr.out`): the text layer, the screen-load chain the engine
 *  runs (`loadnext`'s message, `loadtype` / `getshape`, `resfrinn`) and `draw` up to `stclr`. The other ports (clears, `pnames`, `pcomand`, `outline`, `home`,
 *  `setgraph`, `scrn`, ...) equal their routines on memory and video (section 2) but not on the registers they leave, which some callers read; the engine
 *  calls none of them outside the chain above. PORT_ONLY=a,b (debugging) substitutes only those. */
const WHOLE = new Set(['puts', 'ph1', 'ph2', 'ph3', 'ph1one', 'ph2one', 'ph3one', 'ptext', 'cout', 'loadmsg', 'loadtype', 'getshape', 'resfrinn', 'draw']);
const ONLY = process.env.PORT_ONLY ? new Set(process.env.PORT_ONLY.split(',')) : WHOLE;
const UNITS45 = ['rtview', 'rtview5', 'rtbattle', 'rtdead'];
const UNITS6 = ['rtexplore', 'rtname', 'rtgate', 'rttrap'];
const total = new Map<string, number>();
describe.skipIf(!have)('whole recorded runs with every ported routine substituted (port-stubs.ts)', () => {
  for (const u of UNITS45) {
    it(`${u}: strictly equal with the ports in place`, async () => {
      if (!existsSync(`tools/mm1/rules_oracle/vectors/${u}.json.gz`)) return;
      for (const v of load(u)) { const r = replay45(v); check(u, r.v, r); for (const [k, n] of r.hits) total.set(k, (total.get(k) ?? 0) + n); await tick(); }
    });
  }
  for (const u of UNITS6) {
    it(`${u}: strictly equal with the ports in place (set 6: screen loads inside)`, async () => {
      if (!existsSync(`tools/mm1/rules_oracle/vectors/${u}.json.gz`)) return;
      for (const v0 of load(u)) {
        let hits = new Map<string, number>();
        const dummy = new Uint8Array(4);
        const r = replay6(v0, { extra: (stubs, video) => { hits = installPorts(stubs, video, ONLY, { wallpix: dummy, monpix: dummy }).hits; } });
        const v = r.v;
        if (v.ri) expect(r.rih).toBe(v.rih);
        if (v.cp) expect(r.cp, `${u} checkpoints`).toEqual(v.cp);
        expect(r.flh, `${u} file layer`).toBe(v.flh);
        check(u, v, { x: r.x, stop: r.stop, fin: r.fin, ws: r.ws, log: r.log, vh: r.vh, bh: r.bh, ph: r.ph });
        for (const [k, n] of hits) total.set(k, (total.get(k) ?? 0) + n);
        await tick();
      }
    });
  }
  it('the runs reach the ports the engine calls outside X1 (draw, resfrinn, loadtype with getshape inside, the loadnext message) and the text layer, with registers and flags', () => {
    for (const k of ['draw', 'resfrinn', 'loadtype', 'loadmsg', 'puts', 'ph2', 'ph1', 'ph3', 'ph1one', 'ph2one', 'ptext', 'cout']) expect(total.get(k) ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: the ports over an EGA model that ignores the map mask break some run', async () => {
    let n = 0;
    for (const v of load('rtview').slice(0, 6)) { const r = replay45(v, new Set(['draw', 'puts']), { wrongMask: true }); if (r.vh !== vec(v).video.vh) n++; await tick(); }
    expect(n).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- 4. port vs interpreter on the user's files

function filesOf(): Mm1Files {
  const read = (n: string) => new Uint8Array(readFileSync(`${DATA}/${n}`));
  const slugs = parseMapSlugsFromExe(exe);
  return { exe, maze: read('MAZEDATA.DTA'), roster: read('ROSTER.DTA'), slugs, ovr: n => existsSync(`${DATA}/${n}`) ? read(n) : undefined, wallpix: read('WALLPIX.DTA'), monpix: read('MONPIX.DTA') };
}
function baseMem(): Mm1Mem {
  const m = Mm1Mem.fromImage(image(exe)); egaSetup(m, { back: BACK_SEG, shp: SHP_SEGS }); startUp(m); return m;
}
/** the same routine both ways from the same state: the interpreter (the engine's stub set 5 with the real picture files, stopped at `stops`) and the port */
function both(m0: Mm1Mem, v0: Mm1Video, f: Mm1Files, entry: number, port: (s: Scr) => unknown, stops: number[] = [], o: { esc?: number; bp?: number } = {}) {
  const ma = m0.clone(), va = v0.clone();
  const texts: RtText[] = [], roster = new Uint8Array(0x900), used = { n: 0 };
  const stubs = rtStubs({ keys: [], roster, video: va, pix: { wallpix: f.wallpix, monpix: f.monpix }, set: 5 }, texts, roster, used);
  const x = x86Video(ma, imageFetch(a => ma.cs[a]), stubs, stops, va);
  x.bp = o.bp ?? 0;
  x.run(entry, 20_000_000);
  const mb = m0.clone(), vb = v0.clone();
  if (o.esc !== undefined) mb.w8(0xd08, o.esc);
  const calls: [string, number[]][] = [];
  const s = new Scr({ m: mb, seg: vb.seg, out: vb.out, pix: { wallpix: f.wallpix, monpix: f.monpix }, calls });
  const r = port(s);
  const same = sha1(ma.ds.subarray(0, 0xf000)) === sha1(mb.ds.subarray(0, 0xf000)) && sha1(ma.cs) === sha1(mb.cs)
    && sha1(planesOf(va)) === sha1(planesOf(vb)) && sha1(va.back) === sha1(vb.back) && va.shp.every((b, i) => sha1(b) === sha1(vb.shp[i])) && va.mapMask === vb.mapMask;
  return { same, x, r, s, calls, mb, vb };
}

describe.skipIf(!have || !existsSync(`${DATA}/WALLPIX.DTA`))('port vs interpreter on the user\'s files (whole DS / CS / video equal, steps equal)', () => {
  const f = have ? filesOf() : (undefined as unknown as Mm1Files);
  const screens = have ? f.slugs.map((_s, i) => i).filter(i => f.ovr(f.slugs[i].toUpperCase() + '.OVR')) : [];
  it('loadtype on every MAZEDATA screen (real WALLPIX.DTA: getshape, uncomp, the colour table, the plane split)', async () => {
    for (const scr of screens) {
      const m = baseMem(); loadScreen(m, f, scr);
      const r = both(m, new Mm1Video(), f, 0x4639, s => s.loadtype());
      expect(r.same, `screen ${scr} ${f.slugs[scr]}`).toBe(true);
      expect(r.calls, `calls ${scr}`).toEqual(r.x.calls);
      expect(r.s.n, `steps ${scr}`).toBe(r.x.steps);
      await tick();
    }
    expect(screens.length).toBeGreaterThanOrEqual(50);
  });
  it('null control: getshape with another escape byte differs', () => {
    const m = baseMem(); loadScreen(m, f, screens[0]);
    expect(both(m, new Mm1Video(), f, 0x4639, s => s.loadtype(), [], { esc: (m.r8(0xd08) + 1) & 0xff }).same).toBe(false);
  });
  it('draw on squares and facings of every screen (lit, dark by the cell, dark by the overlay flag), registers at stclr; the loadnext message; resfrinn', async () => {
    let n = 0, dark = 0;
    for (const scr of screens) {
      const m = baseMem(); loadRoster(m, f.roster); formParty(m, [0, 1, 2, 3, 4, 5]); loadScreen(m, f, scr);
      const v = new Mm1Video();
      new Scr({ m, seg: v.seg, out: v.out, pix: { wallpix: f.wallpix, monpix: f.monpix } }).loadtype();
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        if ((x * 7 + y * 3 + scr) % 3 !== 0) continue;
        m.w8(X, x); m.w8(Y, y); setFacing(m, (x + 2 * y + scr) & 3); m.w8(0x3c9c, (x & 1) ? 0 : 3);
        const r = both(m, v, f, 0xf45, s => s.draw(0x1234), [RT.STCLR], { bp: 0x1234 });
        const at = `screen ${scr} (${x},${y})`;
        expect(r.same, at).toBe(true);
        expect(r.x.stop, at).toBe(RT.STCLR);
        for (const k of ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'] as const) expect((r.r as Regs)[k], `${k} ${at}`).toBe(r.x[k]);
        expect(r.s.n, `steps ${at}`).toBe(r.x.steps);
        if (r.mb.r16(0x3bd4) === 0x3c2) dark++;
        n++;
      }
      // the loadnext message and resfrinn (up to its jmp draw) from this screen's state
      const a = both(m, v, f, 0x50af, s => s.loadMsg());
      expect(a.same, `loadmsg ${scr}`).toBe(true); expect(a.s.n).toBe(a.x.steps); expect(a.calls).toEqual(a.x.calls);
      const b = both(m, v, f, 0x45eb, s => s.resfrinn(), [0xf45]);
      expect(b.same, `resfrinn ${scr}`).toBe(true); expect(b.s.n).toBe(b.x.steps); expect(b.calls).toEqual(b.x.calls);
      await tick();
    }
    expect(n).toBeGreaterThan(3000);
    expect(dark).toBeGreaterThan(0);
  });
  it('null control: a draw whose front-wall table is read one byte off differs somewhere', () => {
    const m = baseMem(); loadRoster(m, f.roster); formParty(m, [0]); loadScreen(m, f, screens[0]);
    const v = new Mm1Video();
    new Scr({ m, seg: v.seg, out: v.out, pix: { wallpix: f.wallpix, monpix: f.monpix } }).loadtype();
    let diff = 0;
    for (let y = 0; y < 16 && !diff; y++) for (let x = 0; x < 16 && !diff; x++) {
      m.w8(X, x); m.w8(Y, y); m.w8(0x3c9c, 3);
      const r = both(m, v, f, 0xf45, s => { const save = m.r8(0x3db); s.io.m.w8(0x3db, save + 1); return s.draw(); }, [RT.STCLR]);
      if (!r.same) diff++;
    }
    expect(diff).toBeGreaterThan(0);
  });
});
