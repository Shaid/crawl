/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
/**
 * Pass 6 (`mm1-remake-image-explore`, game-rules section 13): the explore commands the remake still ran through its own ports - movement and turns
 * (`Step`), rest (`Rest` / `okrest`), search / pick lock / bash (`Door`), gather / share (`Pool`) - now run **from the image**, through the game's
 * own `inwait` 0x4CDC dispatch. This file shows the interpreter executes that code as the game does: every recorded vector of those units replays
 * strictly (DS reads, writes, write set, registers, stop, call log) with the instructions fetched from the user's MM.EXE and the **same stub set the
 * oracle used** (units_world.py `STUI`, `RUI`, `DUI`, `PUI`, `make_wait` / `make_wait_tail`). The ports are verified on the same vectors, so on
 * everything the vectors reach the image run and the ports agree.
 * Null controls: ADC / SBB without carry-in (rest's ageing and recovery use the carry chains); the door key script shifted by one.
 */
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mustMatch, nullBad } from './check.ts';
import { imageFetch } from '../ovr.ts';
import { X86, type StubDef } from '../x86.ts';
import type { Mem } from '../rules-mem.ts';

vi.setConfig({ testTimeout: 600000 });

const DATA = 'data/mm1/dosega';
const have = existsSync(`${DATA}/MM.EXE`);
const img = have ? new Uint8Array(readFileSync(`${DATA}/MM.EXE`)).subarray(0x200) : new Uint8Array(0);
const cs = new Uint8Array(0x10000); if (have) cs.set(img.subarray(0, 0x10000));
const fetch = imageFetch(a => cs[a]);

const leaf = (name: string, args?: (x: X86) => number[]): StubDef => ({ name, args });
const al = (x: X86) => [x.ax & 255];
/** units_world.py `puts_model`: the `ph2` cursor (row DS:3BC3, column DS:3BC4) after the string at DS:3BD4 */
const ph2: StubDef = {
  name: 'ph2', args: x => [x.mem.r16(0x3bd4), x.mem.r8(0x3bc3), x.mem.r8(0x3bc4)],
  fn: x => {
    const m = x.mem; let p = m.r16(0x3bd4), cx = m.r8(0x3bc4), cy = m.r8(0x3bc3);
    if (cx >= 0x28) { cx = 0x27; cy = (cy - 1) & 255; }
    for (;;) { const c = m.r8(p & 0xffff); if (c === 0) break; p++; if (c === 0x0d) { cx = 0; cy = (cy + 1) & 255; continue; } cx++; if (cx >= 0x28) { cx = 0; cy = (cy + 1) & 255; } }
    m.w8(0x3bc4, cx); m.w8(0x3bc3, cy);
  },
};
/** `make_wait` (Esc when the script is out) or `make_wait_tail` (cycles the tail) */
const wait = (keys: number[], tail?: number[]): StubDef => {
  const q = keys.slice(); let ti = 0;
  return { name: 'wait_', args: () => [q.length ? q.shift()! : tail ? tail[ti++ % tail.length] : 0x1b], fn: x => { x.ax = (x.ax & 0xff00) | x.calls[x.calls.length - 1][1][0]; } };
};
const STUI = () => new Map<number, StubDef>([[0x1ab3, leaf('noises', al)]]);
const RUI = (keys: number[], tail?: number[]) => new Map<number, StubDef>([[0x40e1, ph2], [0x43a8, leaf('clrbtm2')], [0x4118, leaf('pnames')], [0x1ab3, leaf('noises', al)], [0x4582, wait(keys, tail)]]);
const DUI = (keys: number[]) => new Map<number, StubDef>([[0x40e1, ph2], [0x43a8, leaf('clrbtm2')], [0x1ab3, leaf('noises', al)], [0x4582, wait(keys)]]);
const PUI = (keys: number[]) => new Map<number, StubDef>([
  [0x4009, leaf('ptext', x => [x.mem.r16(0x3bd4), x.mem.r8(0x3bdc), x.mem.r8(0x3bdd)])], [0x43ba, leaf('clrtext4')], [0x1ab3, leaf('noises', al)], [0x8377, leaf('delayt')], [0x4582, wait(keys)]]);

function run(m: Mem, entry: number, stubs: Map<number, StubDef>, stops: number[], regs: any, wrong?: 'noCarryIn') {
  const x = new X86({ mem: m, fetch, stubs, stops, wrong });
  Object.assign(x, Object.fromEntries(Object.entries(regs ?? {}).filter(([k]) => ['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp'].includes(k))));
  x.run(entry, 5_000_000);
  return { ax: x.ax, bx: x.bx, cx: x.cx, dx: x.dx, si: x.si, di: x.di, bp: x.bp, stop: x.stop, calls: x.calls };
}

const STEPSTOPS = [0xf45, 0x4734, 0x4fbf, 0x4ff8, 0x5022, 0x504c, 0x5076, 0x4cd6];
const RSTOPS = [0x7100, 0x4cdc, 0x4cd6, 0x45fd];
const DSTOPS = [0x4cd6, 0x4cdc, 0x4a19, 0x3749, 0x3740];
const keysOf = (v: any) => v.args.slice(0, -1);
const ipOf = (v: any) => v.args[v.args.length - 1];

describe.skipIf(!have)('explore commands from the image equal the verified units (pass 6)', () => {
  it('step: forward, back and the turns from MM.EXE (walls, doors, edges, the wandering-encounter roll)', () => {
    mustMatch('step', (m, v) => run(m, v.args[0], STUI(), STEPSTOPS, v.regs), 20);
  });
  it('rest and okrest from MM.EXE (the Y/N prompt, the ambush roll, recovery, ageing, food)', () => {
    mustMatch('rest', (m, v) => run(m, 0x6ee5, RUI(v.args, [0x59]), RSTOPS, v.regs), 20);
    mustMatch('okrest', (m, v) => run(m, 0x6f98, RUI(v.args), RSTOPS, v.regs), 20);
  });
  it('search, pick lock and bash from MM.EXE', () => {
    mustMatch('door', (m, v) => run(m, ipOf(v), DUI(keysOf(v)), DSTOPS, v.regs), 20);
  });
  it('gather and share from MM.EXE', () => {
    mustMatch('pool', (m, v) => run(m, ipOf(v), PUI(keysOf(v)), [0x74b6], v.regs), 20);
  });
  it('null controls: ADC / SBB without carry-in (rest), a shifted key script (door)', () => {
    const a = nullBad('okrest', (m, v) => run(m, 0x6f98, RUI(v.args), RSTOPS, v.regs, 'noCarryIn'));
    const b = nullBad('door', (m, v) => run(m, ipOf(v), DUI([0x31, ...keysOf(v)]), DSTOPS, v.regs));
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(0);
  });
});
