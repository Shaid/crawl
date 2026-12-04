/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * `mm1-remake-battle-screen` (docs/mm1/remake-plan.md round 4), part 1: the encounter and the battle run **from the image**.
 *
 * Round 1 verified the encounter builder (`encgen`), the greeting (`surprise`), the battle set-up (`combatinit`), the round driver (`combatloop`) and
 * the battle won (`victory`) against MM.EXE under Unicorn and ported them (after.ts, world.ts, round.ts). Round 4 lets the engine run the same code
 * from the user's MM.EXE with the interpreter instead of the ports, so the game's own display routines draw the encounter and the battle. This file
 * shows that the interpreter executes that code as the game does: every recorded vector of those five units replays strictly (DS reads, writes,
 * write set, registers, stop, call log) with the instructions fetched from the image and the **same stub set the oracle used** (screen leaves logged,
 * `clropt` / `clragone` with their writes, `wait_` from the key script). The ports are verified on the same vectors, so the image run and the ports
 * agree wherever the vectors reach (1000 + 400 loop / set-up runs in the full set).
 * Null controls: ADC without carry-in; the key script shifted by one.
 * Part 2 (`mm1-loop-display-scratch`): the round driver from the image with the game's display routines running on video memory against the verified
 * `CombatLoop` that stubs them: same stop, same memory outside the display routines' own scratch.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mustMatch, nullBad } from './check.ts';
import { imageFetch } from '../ovr.ts';
import { X86, type StubDef } from '../x86.ts';
import type { Mem } from '../rules-mem.ts';
import { Mm1Mem, image, egaSetup } from '../remake/image.ts';
import { Mm1Video } from '../remake/video.ts';
import { rtStubs, x86Video, NeedKey, type RtText } from '../remake/runtime.ts';
import { CombatLoop } from '../round.ts';
import { load } from './vectors.ts';

vi.setConfig({ testTimeout: 600000 });

const DATA = 'data/mm1/dosega';
const have = existsSync(`${DATA}/MM.EXE`);
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const cs = new Uint8Array(0x10000); if (have) cs.set(img.subarray(0, 0x10000));
const fetch = imageFetch(a => cs[a]);

class Out extends Error {}
const leaf = (name: string, args?: (x: X86) => number[]): StubDef => ({ name, args });
const PTEXT = leaf('ptext', x => [x.mem.r16(0x3bd4), x.mem.r8(0x3bdc), x.mem.r8(0x3bdd)]);
const al = (x: X86) => [x.ax & 255];

/** units_loop.py LOOP_UI (+ `loop_wait`): stops 0x9FC1 / 0xA242 / 0x6555, and 0x4582 when the key script is out (that call is not logged) */
function loopStubs(keys: number[], wrongKeys = false): Map<number, StubDef> {
  const q = wrongKeys ? [0x4e, ...keys] : keys.slice();
  const s = new Map<number, StubDef>([
    [0x4009, PTEXT], [0x3fff, leaf('cout', al)], [0x4030, leaf('pdec')],
    [0xbfd1, { name: 'clropt', fn: x => { for (const a of [0x38b4, 0x38b5, 0x38b6, 0x38b7]) x.mem.w8(a, 0x20); } }],
    [0xbf94, leaf('escl')], [0xbf8e, leaf('escleft')], [0x1ab3, leaf('noises')], [0x1ad6, leaf('dosound', x => [x.ax])], [0xc219, leaf('delay')],
    [0xb958, leaf('pmonst')], [0xba6b, leaf('pmonname', x => [x.bp])], [0xbb02, leaf('pcharn')], [0xb79f, leaf('pnums')], [0xc5ad, leaf('puttoscr')],
    [0xb776, leaf('pround')], [0xb892, leaf('pinit')],
    [0xbfe9, { name: 'clragone', fn: x => { for (let a = 0x3855; a < 0x386a; a++) x.mem.w8(a, 0); } }],
    [0xbd9a, leaf('pcharco')], [0x380, leaf('clearkey')], [0x43e6, leaf('home')], [0xb6ce, leaf('pdatal')],
    [0x4582, { name: 'wait_', args: () => { if (!q.length) throw new Out(); return [q.shift()!]; }, fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; } }],
  ]);
  return s;
}

function run(m: Mem, entry: number, stubs: Map<number, StubDef>, stops: number[], regs: any, wrong?: 'noCarryIn') {
  const x = new X86({ mem: m, fetch, stubs, stops, wrong });
  Object.assign(x, Object.fromEntries(Object.entries(regs ?? {}).filter(([k]) => ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'].includes(k))));
  let stop: number;
  try { x.run(entry, 60_000_000); stop = x.stop; } catch (e) { if (!(e instanceof Out)) throw e; stop = 0x4582; }
  return { ax: x.ax, bx: x.bx, cx: x.cx, dx: x.dx, si: x.si, di: x.di, bp: x.bp, stop, calls: x.calls };
}

const LOOP_STOPS = [0x9fc1, 0xa242, 0x6555];
const ENC = (): Map<number, StubDef> => new Map([[0x40d6, leaf('ph2one', al)], [0x40e1, leaf('ph2', x => [x.mem.r16(0x3bd4)])]]);
const VICT = (): Map<number, StubDef> => new Map([[0x4009, PTEXT], [0x4030, leaf('pdec')], [0xbfd1, leaf('clropt')], [0xc5ad, leaf('puttoscr')]]);
/** units_world.py SUI with `make_wait_tail` (tail N, A): `ph2` advances the cursor DS:3BC3 / 3BC4 as `puts_model` */
function surpriseStubs(keys: number[]): Map<number, StubDef> {
  const q = keys.slice(), tail = [0x4e, 0x41]; let ti = 0;
  const ph2 = (x: X86) => {
    const m = x.mem; let p = m.r16(0x3bd4), cx = m.r8(0x3bc4), cy = m.r8(0x3bc3);
    if (cx >= 0x28) { cx = 0x27; cy = (cy - 1) & 255; }
    for (;;) { const c = m.r8(p & 0xffff); if (c === 0) break; p++; if (c === 0x0d) { cx = 0; cy = (cy + 1) & 255; continue; } cx++; if (cx >= 0x28) { cx = 0; cy = (cy + 1) & 255; } }
    m.w8(0x3bc4, cx); m.w8(0x3bc3, cy);
  };
  return new Map<number, StubDef>([
    [0x40e1, { name: 'ph2', args: x => [x.mem.r16(0x3bd4), x.mem.r8(0x3bc3), x.mem.r8(0x3bc4)], fn: ph2 }], [0x43ba, leaf('clrtext4')],
    [0xdc1c, leaf('monstpix', x => [x.bx & 255])], [0x1ab3, leaf('noises', al)],
    [0x4582, { name: 'wait_', args: () => [q.length ? q.shift()! : tail[ti++ % 2]], fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; } }],
  ]);
}

describe.skipIf(!have)('the encounter and the battle from the image equal the verified units (round 4)', () => {
  it('combatloop: the whole round driver from MM.EXE with the oracle stub set', () => {
    mustMatch('combatloop', (m, v) => run(m, 0x9799, loopStubs(v.args), LOOP_STOPS, v.regs), 40);
  });
  it('combatinit: the battle set-up from MM.EXE', () => {
    mustMatch('combatinit', (m, v) => run(m, 0x9736, loopStubs([]), [0x9799], v.regs), 20);
  });
  it('encgen and victory: the encounter builder and the battle won from MM.EXE', () => {
    mustMatch('encgen', (m, v) => run(m, 0x2f87, ENC(), [0x3206], v.regs), 20);
    mustMatch('victory', (m, v) => run(m, 0x9fc1, VICT(), [0xa1c1], v.regs), 20);
  });
  it('surprise: the greeting menu from MM.EXE', () => {
    mustMatch('surprise', (m, v) => run(m, 0x3206, surpriseStubs(v.args), [0x4fef, 0x45f7], v.regs), 20);
  });
  it('null controls: ADC without carry-in (victory), a shifted key script (combatloop)', () => {
    // ADC / SBB with carry-in matter in the XP sums of the battle won (the loop's own ADCs follow CLC)
    const a = nullBad('victory', (m, v) => run(m, 0x9fc1, VICT(), [0xa1c1], v.regs, 'noCarryIn'));
    const b = nullBad('combatloop', (m, v) => run(m, 0x9799, loopStubs(v.args, true), LOOP_STOPS, v.regs));
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
  });
});


/** `mm1-loop-display-scratch`: the round driver with the game's display routines running (video) against the verified `CombatLoop` that stubs them */
function displayDiff(base: Mm1Mem, v: any): { a: Mm1Mem; b: Mm1Mem; stopA: number; stopB: number } {
  const prep = () => { const m = base.clone(); for (const [k, x] of Object.entries({ ...v.wpre, ...v.init })) m.w8(Number(k), x as number); return m; };
  const a = prep(), b = prep();
  const ra = new CombatLoop(a, v.args).run();
  const video = new Mm1Video(), roster = new Uint8Array(0x900), texts: RtText[] = [], used = { n: 0 };
  const stubs = rtStubs({ keys: v.args, roster, video, kbk: 1, set: 4 }, texts, roster, used);
  const x = x86Video(b, imageFetch(q => b.cs[q]), stubs, LOOP_STOPS, video);
  Object.assign(x, v.regs);
  let stopB: number;
  try { x.run(0x9799, 60_000_000); stopB = x.stop; } catch (e) { if (!(e instanceof NeedKey)) throw e; stopB = 0x4582; }
  return { a, b, stopA: ra.stop, stopB };
}
const IMG = () => { const m = Mm1Mem.fromImage(image(new Uint8Array(readFileSync(`${DATA}/MM.EXE`)))); egaSetup(m); return m; };

/** the display routines' own scratch (code-read names): `xoffset` DS:0xE0; the `puts` cursor and its work words DS:0x10F..0x114, 0x130 / 0x131; the
 *  number printer's digit buffer `savedigit` DS:0x1EB8..0x1EDC and `pround`'s copy at DS:0x33BA; DS:0x38B2 (`pmonst` -> `setmony2`); `pmonname`'s pointer
 *  DS:0x38BA and name buffer DS:0x38C9..0x38D8, `pcharco`'s DS:0x38BC, `puttoscr`'s character DS:0x38D9; the zero page DS:0x3BB8..0x3BBA; the text
 *  pointer `bdw` DS:0x3BD4 and cursor DS:0x3BDC / 0x3BDD; `pdec`'s number DS:0x3C12..0x3C14; `setmony2`'s monster pointer DS:0x3CB4 */
const SCRATCH: [number, number][] = [[0xe0, 0xe0], [0x10f, 0x114], [0x130, 0x131], [0x1eb8, 0x1edc], [0x33ba, 0x33bb], [0x38b2, 0x38b2], [0x38ba, 0x38d9],
  [0x3bb8, 0x3bba], [0x3bd4, 0x3bd5], [0x3bdc, 0x3bdd], [0x3c12, 0x3c14], [0x3cb4, 0x3cb5]];
const scratch = (k: number) => SCRATCH.some(([lo, hi]) => k >= lo && k <= hi);

describe.skipIf(!have)('mm1-loop-display-scratch: the battle with the game\'s display routines running equals the verified loop that stubs them', () => {
  it('combatloop vectors: same stop, same memory outside the display scratch, every scratch byte is one of the listed ones', async () => {
    const base = IMG();
    const V = load('combatloop').slice(0, 250);
    let n = 0;
    const touched = new Set<number>();
    for (const v of V) {
      const r = displayDiff(base, v);
      expect(r.stopB, JSON.stringify(v.args)).toBe(r.stopA);
      for (let k = 0; k < 0xf000; k++) if (r.a.ds[k] !== r.b.ds[k]) { if (!scratch(k)) expect(k.toString(16), JSON.stringify(v.args)).toBe('display scratch'); touched.add(k); }
      n++;
      await new Promise<void>(res => setImmediate(res));   // let the test runner's worker channel breathe
    }
    expect(n).toBeGreaterThanOrEqual(100);
    expect(touched.size).toBeGreaterThan(20);
  });
});
