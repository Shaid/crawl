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
import { machineByte, pollsFor, calibrate, PC_XT } from './delay-clock';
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
});
