/**
 * `mm1-remake-delay-clock` (game-rules 12.1): the start-up calibration `mach_set_` CODE+0x61A and the delay loop `machdelay` CODE+0x661 run on the interpreter from
 * the user's MM.EXE, against `delay-clock.ts`. The BIOS clock is a model: the tick word 0:046C advances every `per` instructions, so the calibration counts a
 * known number of iterations; the keyboard poll `mykbhit` and `mygetch` are stubs. Numbers only; skips without MM.EXE.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { imageFetch } from '../ovr';
import { X86, type StubDef } from '../x86';
import { Mm1Mem } from './image';
import { machineByte, pollsFor, calibrate, PC_XT, ARRIVAL, ARRIVAL_MS, SLIDE_UNITS, REF, busClocks, framePolls } from './delay-clock';
import { haveRetail, retailFiles } from './node-files';
import { Mm1Engine, type Mm1World } from './engine';
import { rtRun, RT } from './runtime';
import { X, Y, setFacing } from './image';
import { MS_PER_UNIT } from '../../mm-classic/mm1/presenter';

const DATA = 'data/mm1/dosega';
const have = existsSync(`${DATA}/MM.EXE`);
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const cs = new Uint8Array(0x10000); if (have) cs.set(img.subarray(0, 0x10000));
const fetch = imageFetch(a => cs[a]);

/** mach_set_ with a tick every `per` interpreter steps; returns DS:0xDC (di) and DS:0xDA (machine) */
function machSet(per: number) {
  const m = Mm1Mem.fromImage(img);
  let x: X86 | null = null;
  const tick = () => Math.floor((x?.steps ?? 0) / per) + 0x1234;
  x = new X86({ mem: m, fetch, stubs: new Map(), portIn: () => 0, segs: s => (s === 0 ? { r8: o => (o === 0x46c ? tick() & 255 : o === 0x46d ? (tick() >> 8) & 255 : 0), w8: () => {} } : undefined) });
  x.run(0x61a, 5_000_000);
  return { di: m.r16(0xdc), machine: m.r8(0xda), steps: x.steps };
}
/** machdelay(AX) with the word at DS:0xDA; a key at poll `keyAt` (1-based; 0 = none): the polls made, the calls, AX after */
function machDelay(units: number, word: number, keyAt = 0) {
  const m = Mm1Mem.fromImage(img); m.w16(0xda, word);
  let polls = 0;
  const stubs = new Map<number, StubDef>([
    [0x306, { name: 'mykbhit', fn: x => { polls++; x.ax = (x.ax & 0xff00) | (keyAt && polls >= keyAt ? 0xff : 0); } }],
    [0x349, { name: 'mygetch', fn: x => { x.ax = 0x0d; } }],
  ]);
  const x = new X86({ mem: m, fetch, stubs });
  x.ax = units;
  x.run(0x661, 5_000_000);
  return { polls, ax: x.ax, got: x.calls.filter(c => c[0] === 'mygetch').length };
}

describe.skipIf(!have)('mm1 delay clock: mach_set_ and machdelay on the interpreter', () => {
  it('mach_set_: the machine byte is the port\'s function of the count it stores (clamp, rounding, division) for counts from below the clamp to above 0x7FFF', () => {
    const seen = new Set<string>();
    for (const per of [20, 2000, 10000, 11000, 12000, 30000, 60000, 100000, 120000, 150000]) {   // >= 10: the tick never skips a value within an iteration
      const r = machSet(per);
      expect(r.machine).toBe(machineByte(r.di));
      // three ticks of `per` steps, ten instructions per iteration (the loop CODE+0x634..0x641)
      if (r.di > 0xcbc && r.di < 0x8000) expect(Math.abs(r.di - (3 * per) / 10)).toBeLessThan(3);
      seen.add(r.di <= 0xcbc ? 'clamped' : r.di >= 0x8000 ? 'signed' : 'counted');
    }
    expect([...seen].sort()).toEqual(['clamped', 'counted', 'signed']);
    // null controls: no clamp, no rounding
    const noClamp = (di: number) => Math.floor((di + 0xa3) / 0x146) & 0xff, noRound = (di: number) => Math.floor(Math.max(di, 0xcbc) / 0x146) & 0xff;
    const rs = [20, 2000, 12000, 30000, 120000].map(machSet);
    expect(rs.some(r => r.machine !== noClamp(r.di))).toBe(true);
    expect(rs.some(r => r.machine !== noRound(r.di))).toBe(true);
  }, 120_000);

  it('machdelay: AX x machine x 3/16 + 1 polls without a key; a key ends it at once and is returned in AX (mygetch)', () => {
    for (const [u, w] of [[1, 10], [1, 25], [7, 25], [320, 25], [320, 19], [0x40, 0x1b], [1000, 13]]) {
      const r = machDelay(u, w);
      expect(r.polls).toBe(pollsFor(u, w));
      expect([r.ax, r.got]).toEqual([0, 0]);
    }
    const k = machDelay(320, 25, 5);
    expect(k.polls).toBe(5); expect(k.got).toBe(1); expect(k.ax).toBe(0x0d);
    // null control: one eighth instead of three sixteenths
    expect(machDelay(320, 25).polls).not.toBe((((320 * 25) >> 3) + 1));
  });

  it('the reference machine: machine 25 on a 4.77 MHz 8088, 4.69 polls a unit; the playback default is that profile\'s unit (hyp: the DOS share)', () => {
    const c = calibrate(PC_XT);
    expect(c.machine).toBe(25);
    expect(c.pollsPerUnit).toBeCloseTo(4.69, 2);
    expect(MS_PER_UNIT).toBeCloseTo(c.unitMs, 6);
    expect(calibrate({ ...PC_XT, pollDosClocks: 1000 }).unitMs).toBeLessThan(c.unitMs);
  });

  it('pass 6: the victory pause 0xA1D5 is 0x700 calls of machdelay(1); a key (code above 1) ends it at once; on the PC/XT 8,960 polls', () => {
    const run = (keyAt: number, key: number) => {
      const m = Mm1Mem.fromImage(img);
      let n = 0;
      const stubs = new Map<number, StubDef>([[0x661, { name: 'machdelay', args: x => [x.ax], fn: x => { n++; x.ax = n === keyAt ? key : 0; } }]]);
      const x = new X86({ mem: m, fetch, stubs, stops: [0xa255] });
      x.run(0xa1d5, 1_000_000);
      return { n, stop: x.stop, units: x.calls.reduce((a, c) => a + c[1][0], 0) };
    };
    expect(run(0, 0)).toEqual({ n: 0x700, stop: 0xa255, units: 0x700 });
    expect(run(37, 0x20).n).toBe(37);
    // the compare is `ja 1`: a key read as 1 (Ctrl+A) does not end the pause
    expect(run(37, 1).n).toBe(0x700);
    // each call rounds its own polls: 0x700 x 5 on the reference machine, not polls(0x700)
    expect(0x700 * framePolls(1)).toBe(8960);
    expect(pollsFor(0x700, REF.machine!)).toBe(8401);
  });

  it.skipIf(!haveRetail())('pass 6: a chained arrival is held for the next draw\'s run time on the PC/XT (bus model), measured again on the user\'s files', () => {
    const w = Mm1Engine.load(retailFiles(), 'dosega') as Mm1World;
    const costs: { steps: number; ibytes: number; memBytes: number }[] = [];
    for (const scr of [0, 5, 20, 30, 40]) {
      const st = Mm1Engine.newGame(w, 1, { screen: scr });
      for (let i = 0; i < 4; i++) {
        const m = st.mem.clone(), v = st.video.clone();
        m.w8(X, (i * 5 + 3) & 15); m.w8(Y, (i * 7 + 2) & 15); setFacing(m, i & 3); m.w8(0x3c18, 0);
        m.w8(0x3dfa + 16 * m.r8(Y) + m.r8(X), m.r8(0x3dfa + 16 * m.r8(Y) + m.r8(X)) & 0x7f);    // no special cell: the bare arrival
        let mb = 0;
        const r8 = m.r8.bind(m), w8 = m.w8.bind(m);
        m.r8 = (a: number) => { mb++; return r8(a); }; m.w8 = (a: number, q: number) => { mb++; w8(a, q); };
        const seg = v.seg;
        (v as { seg: typeof seg }).seg = (s: number) => { const o = seg(s); return o && { r8: (q: number) => { mb++; return o.r8(q); }, w8: (q: number, b: number) => { mb++; o.w8(q, b); } }; };
        const r = rtRun(m, RT.DRAW, { keys: [], roster: new Uint8Array(0x900), video: v, enter: true, kbk: 0, pix: { wallpix: w.files.wallpix, monpix: w.files.monpix }, files: w.files });
        if (r.stop !== RT.IDLE) continue;
        costs.push({ steps: r.cost.steps, ibytes: r.cost.ibytes, memBytes: mb });
      }
    }
    expect(costs.length).toBeGreaterThanOrEqual(12);
    const mean = (f: (c: typeof costs[0]) => number) => costs.reduce((a, c) => a + f(c), 0) / costs.length;
    for (const k of ['steps', 'ibytes', 'memBytes'] as const) expect(Math.abs(mean(c => c[k]) / ARRIVAL[k] - 1), k).toBeLessThan(0.25);
    const lo = Math.min(...costs.map(c => busClocks(c))) / (PC_XT.mhz * 1000), hi = Math.max(...costs.map(c => busClocks(c, 8))) / (PC_XT.mhz * 1000);
    expect(SLIDE_UNITS * REF.unitMs).toBeGreaterThan(lo); expect(SLIDE_UNITS * REF.unitMs).toBeLessThan(hi);
    expect(ARRIVAL_MS.low).toBeLessThan(ARRIVAL_MS.high);
  }, 300_000);
});
