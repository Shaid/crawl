import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractWipeTables, wipeBlits, wipeMode, usedRegs, revealSteps, stepsShown, wipeBlanks, composeWipe, stepWipe, type WipeTables, type WipeEnv, type Blit } from './rules-wipe';

// Harness: rules_oracle/vectors_wipe.json.gz (make_vectors_wipe.py: +0x237E0 / +0x237CE and everything they call run for real on a custom-chip block in RAM, token Q: every
// blit's registers, the swaps' pointer state after; numbers only). The port's constants and tables come from the user's S_1: those cases skip without it. game-rules 33.6.
const here = dirname(fileURLToPath(import.meta.url));
type Case = { entry: number; d0: number; b46c: number; p7c: number[]; p94: number[]; buf: number; o4b4: number; o4b8: number; flags: number[]; blits: Blit[];
  after: { p464: number; p468: number; b46c: number; b46d: number; b4a7: number; b4df: number; b4e0: number; shown: number[] } };
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_wipe.json.gz'))).toString()) as { a5: number; cases: Case[] };
const s1Path = [resolve(here, '../../build/cache/blackcrypt/bcdft_decompressed.bin'), resolve(here, '../../data/blackcrypt/extracted/bcdft_decompressed.bin')].find(p => existsSync(p));
const T: WipeTables | null = s1Path ? extractWipeTables(new Uint8Array(readFileSync(s1Path))) : null;

const env = (c: Case): WipeEnv => ({ a5: V.a5, p7c: c.p7c, p94: c.p94, b46c: c.b46c, buf: c.buf, o4b4: c.o4b4, o4b8: c.o4b8, flags: c.flags });
/** the used registers of every blit, in order (the stale ones the hardware keeps are not compared) */
const canon = (bs: Blit[]) => bs.map(b => usedRegs(b[0]).map(i => b[i] >>> 0));
const run = (Tx: WipeTables, c: Case) => wipeBlits(Tx, c.d0, env(c), c.entry === 0x237ce);

describe('the view wipe +0x237E0 / +0x237CE: the blits (harness)', () => {
  it('the vectors cover both modes, both entries, both buffer states and the d0 word / long split', () => {
    expect(new Set(V.cases.map(c => c.blits.length))).toEqual(new Set([12 + 16 * 12, 12 + 8 * 12]));
    expect(V.cases.some(c => c.entry === 0x237ce && (c.d0 & 0xffff) !== 0)).toBe(true);
    expect(V.cases.some(c => c.d0 === 0x10000)).toBe(true);
    expect(new Set(V.cases.map(c => c.b46c))).toEqual(new Set([0, 1]));
  });
  it.skipIf(!T)('every case: the blits (used registers, in order) and the state after', () => {
    for (const c of V.cases) {
      const r = run(T!, c);
      expect(canon(r.blits)).toEqual(canon(c.blits));
      expect(r.after).toEqual(c.after);
    }
  });
  it.skipIf(!T)('null controls fail: d0 read as a long, the modes swapped, the patterns reversed, one swap per step, the buffer stride taken from +0x4B8', () => {
    const bad = (f: (Tx: WipeTables, c: Case) => ReturnType<typeof run>) => V.cases.filter(c => { const r = f(T!, c); return JSON.stringify(canon(r.blits)) !== JSON.stringify(canon(c.blits)) || JSON.stringify(r.after) !== JSON.stringify(c.after); }).length;
    expect(bad((Tx, c) => wipeBlits(Tx, c.d0 === 0x10000 ? 1 : c.d0, env(c), c.entry === 0x237ce))).toBeGreaterThan(0);
    expect(bad((Tx, c) => wipeBlits({ ...Tx, slow: Tx.fast, fast: Tx.slow }, c.d0, env(c), c.entry === 0x237ce))).toBe(V.cases.length);
    expect(bad((Tx, c) => wipeBlits({ ...Tx, slow: { ...Tx.slow, pat: [...Tx.slow.pat].reverse() }, fast: { ...Tx.fast, pat: [...Tx.fast.pat].reverse() } }, c.d0, env(c), c.entry === 0x237ce))).toBe(V.cases.length);
    expect(bad((Tx, c) => { const r = run(Tx, c); return { ...r, after: { ...r.after, b46c: r.after.b46c ^ 1 } }; })).toBe(V.cases.length);
    expect(bad((Tx, c) => wipeBlits({ ...Tx, srcPlane: 0xe38 + 2 }, c.d0, env(c), c.entry === 0x237ce))).toBe(V.cases.length);
  });
});

/** a planar screen in a byte memory: the blitter's two minterms of the wipe (0xF0: D = A; 0xCA: D = A.B + !A.C), ascending, no shifts */
function blit(mem: Uint8Array, b: Blit) {
  const [con0, , afwm, alwm, cpt, bpt, apt, dpt, size, cmod, bmod, amod, dmod, adat] = b;
  const h = size >> 6, w = size & 63, useA = (con0 & 0x800) !== 0, mt = con0 & 0xff;
  let a = apt, bb = bpt, c = cpt, d = dpt;
  const rd = (p: number) => (mem[p] << 8) | mem[p + 1];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let av = useA ? rd(a) : adat; if (x === 0) av &= afwm; if (x === w - 1) av &= alwm;
      const bv = mt === 0xca ? rd(bb) : 0, cv = mt === 0xca ? rd(c) : 0;
      const v = mt === 0xf0 ? av : (av & bv) | (~av & cv);
      mem[d] = (v >> 8) & 0xff; mem[d + 1] = v & 0xff;
      a += 2; bb += 2; c += 2; d += 2;
    }
    a += amod; bb += bmod; c += cmod; d += dmod;
  }
}

describe('the view wipe: the picture (from the harnessed blits)', () => {
  it.skipIf(!T)('replaying a case\'s own blits on two screens (old = colour 0, new = colour 63 in the buffer\'s source) gives the reveal steps, two blanks per step', () => {
    const replay = V.cases.filter(c => c.o4b4 === 0 && c.o4b8 === 0 && c.p7c[0] === 0x240000);
    expect(replay.length).toBeGreaterThanOrEqual(2);
    expect(new Set(replay.map(c => wipeMode(T!, c.d0, c.entry === 0x237ce).steps))).toEqual(new Set([8, 16]));
    for (const c of replay) {
      const m = wipeMode(T!, c.d0, c.entry === 0x237ce), steps = revealSteps(m);
      const mem = new Uint8Array(0x300000);
      const front = c.b46c ? c.p94 : c.p7c, back = c.b46c ? c.p7c : c.p94;
      // the new picture drawn into the back screen (all planes set in the view), the old one shown (clear)
      for (const p of back) for (let y = 0; y < 140; y++) mem.fill(0xff, p + y * 40, p + y * 40 + 26);
      void front;
      const run0 = run(T!, c);
      let k = 0, shownAfter: number[][] = [];
      for (let i = 0; i < c.blits.length; i++) {
        blit(mem, c.blits[i]);
        if (run0.swaps.includes(i + 1)) {
          // at a swap the back screen becomes the shown one: sample plane 0 of the view there
          const sw = run0.swaps.indexOf(i + 1), tabAt = (sw % 2 === 0) ? back : front;
          if (sw % 2 === 0) { const px: number[] = []; for (let y = 0; y < 140; y++) for (let x = 0; x < 208; x++) px.push((mem[tabAt[0] + y * 40 + (x >> 3)] >> (7 - (x & 7))) & 1); shownAfter.push(px); k++; }
        }
      }
      expect(k).toBe(m.steps);
      for (let s = 0; s < m.steps; s++) expect(shownAfter[s].join('')).toBe(Array.from(steps, v => (v >= 0 && v <= s ? 1 : 0)).join(''));
      shownAfter = [];
    }
  });
  it.skipIf(!T)('every view pixel is revealed exactly once; 16 steps (4 x 4 cell) for d0 = 0, 8 (2 x 4) otherwise; the timing', () => {
    const slow = revealSteps(T!.slow), fast = revealSteps(T!.fast);
    expect(slow.indexOf(-1)).toBe(-1); expect(fast.indexOf(-1)).toBe(-1);
    expect(new Set(slow)).toEqual(new Set(Array.from({ length: 16 }, (_, i) => i)));
    expect(new Set(fast)).toEqual(new Set(Array.from({ length: 8 }, (_, i) => i)));
    for (let y = 0; y < 140; y++) for (let x = 0; x < 208; x++) { expect(slow[y * 208 + x]).toBe(slow[(y % 4) * 208 + (x % 4)]); expect(fast[y * 208 + x]).toBe(fast[(y % 2) * 208 + (x % 4)]); }
    expect(wipeBlanks(T!.slow)).toBe(32); expect(wipeBlanks(T!.fast)).toBe(16);
    expect([0, 1, 2, 3, 4, 31, 32, 99].map(n => stepsShown(T!.slow, n))).toEqual([0, 1, 1, 2, 2, 16, 16, 16]);
    // null control: one blank per step (no copy-back swap) would show two steps at blank 2
    const oneBlank = (n: number) => Math.min(T!.slow.steps, n);
    expect(oneBlank(2)).not.toBe(stepsShown(T!.slow, 2));
  });
  it('compose: the new pixel where its step is below the shown count, else the old', () => {
    const steps = Int16Array.from([0, 1, 2, -1]), o = new Uint8ClampedArray(16).fill(10), n = new Uint8ClampedArray(16).fill(200);
    expect(Array.from(composeWipe(steps, 2, o, n)).filter((_, i) => i % 4 === 0)).toEqual([200, 200, 10, 10]);
  });
});

describe('MoveParty\'s tail: which wipe a step runs (code)', () => {
  const D = 0x20000000;
  it('the darkness test: bit 29 changed and no light -> the plain wipe, d0 = 0; light or no change -> none; verdicts 4 / 9 -> the flagged entry; pits, stairs, map teleports, bounces -> none', () => {
    expect(stepWipe(0, 0, D, 0)).toEqual({ flagged: false, d0: 0 });
    expect(stepWipe(5, D, 0, 0)).toEqual({ flagged: false, d0: 0 });
    expect(stepWipe(0, D, D | 5, 0)).toBeNull();
    expect(stepWipe(0, 0, D, 120)).toBeNull();
    expect(stepWipe(6, 0, D, 0x10000)).toEqual({ flagged: false, d0: 0 });   // the counter is a word
    expect(stepWipe(4, 0, 0, 5)).toEqual({ flagged: true, d0: 0 }); expect(stepWipe(9, 0, D, 0)).toEqual({ flagged: true, d0: 0 });
    for (const v of [1, 2, 3, 7, 8]) expect(stepWipe(v, 0, D, 0)).toBeNull();
    // null control: bit 31 (the ramp bit) is not the darkness bit
    expect(stepWipe(0, 0, 0x80000000, 0)).toBeNull();
  });
});
