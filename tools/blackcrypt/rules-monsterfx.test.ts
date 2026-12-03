import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractMonsterFxTables, shrinkPlan, shrinkBlits, shrinkRow, blitDigest, shrinkSchedule, blitClocks, busModel, SHRINK_CPU, fillBlits, bossBackdrop, bossFrameTick, bossRoar, bossStageReset, vmTeleport, vmBeside, type MonsterFxTables, type ShrinkPlan, type RelocHooks } from './rules-monsterfx';
import { extractMonsterViewTables, parseMonsterLevel, monsterDraw, type MonsterViewTables } from './rules-monsterview';
import { usedRegs } from './rules-wipe';
import { extractSoundTables } from './rules-sound';
import { extractAiScripts, runBehaviour, hpAtLeastMorale, VM_CALLS, type VmCall, type VmMonster } from './rules-monster';
import { BcRng } from './rules';
import { A4Mem } from './rules-spell';
import { OBJ, CELL } from './rules-spell9';

// Harness: rules_oracle/vectors_monsterfx.json.gz (make_vectors_monsterfx.py, game-rules 35): DISMISS's shrink +0x227DA run whole with its blits recorded (token Q); Estoroth's
// stage-4 backdrop (+0x25B0 with the fill +0x214B4 real); his roar (event 5 step 0, the positional helper real); the tick's vortex counter (+0x8B2 run whole); the behaviour VM
// from its op 0x0A / op 0x09 cells (+0xAAFC with the unlink, the link, the redraw test and the flush real). The cases that need the user's S_1 / S_2 tables skip without them.
const here = dirname(fileURLToPath(import.meta.url));
type Scr = { b46c: number; p7c: number[]; p94: number[]; buf: number; o4b4: number; o4b8: number };
const V = JSON.parse(gunzipSync(readFileSync(resolve(here, 'rules_oracle/vectors_monsterfx.json.gz'))).toString()) as {
  levels: string[];
  shrink: { level: number; gfx: number; depth: number; corner: number; facing: number; d0: number; screen: Scr; wipe: number[]; blits: number; hash: number; rows: number; first: number[] | null; cyc: number[];
    after: { p464: number; p468: number; b46c: number; b46d: number; shown: number[] } }[];
  boss: { level: number; stage: number; depth: number; lat: number; w1a20: number; b0a: number; b0b: number; b0c: number; facing: number; screen: Scr; calls: number[][]; blits: number[][] }[];
  roar: { px: number; py: number; x: number; y: number; facing: number; rest: number; b0a: number; step: number; area: number; area2: number; after: number; calls: number[][] }[];
  tick: { stage: number; f: number; t0: number; rest: number; after: number[] }[];
  vm: { typ: number; pc: number; px: number; py: number; facing: number; x: number; y: number; gfx: number; prim: string; sec: string; first: boolean; pre: boolean; door: number[] | null; dstate: number;
    f1748: number; list: number[]; cells: number[][]; seed: string; calls: number[][]; diff: number[][]; seedAfter: string }[];
  stage: { gfx: number; typ: number; pc: number; stage: number; after: number }[];
};
const cache = [resolve(here, '../../build/cache/blackcrypt'), resolve(here, '../../data/blackcrypt/extracted')];
const file = (n: string) => cache.map(d => resolve(d, n)).find(p => existsSync(p));
const s1Path = file('bcdft_decompressed.bin'), s2Path = [resolve(here, '../../build/cache/blackcrypt/bcdft_s2_data.bin')].find(p => existsSync(p));
const s1 = s1Path ? new Uint8Array(readFileSync(s1Path)) : null, s2 = s2Path ? new Uint8Array(readFileSync(s2Path)) : null;
const T: MonsterViewTables | null = s1 ? extractMonsterViewTables(s1) : null;
const F: MonsterFxTables | null = s1 ? extractMonsterFxTables(s1) : null;
const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map(b => parseInt(b, 16)));
const levels = V.levels.map(h => parseMonsterLevel(hex(h))!);
const A5 = 0x210000, PIX = 0x300000;
const usedOf = (b: number[]) => usedRegs(b[0]).map(i => b[i] >>> 0);

describe('DISMISS\'s shrink +0x227DA, game-rules 35.1', () => {
  it('the vectors are numbers only, every path present', () => {
    expect(V.shrink.length).toBe(48);
    expect(V.shrink.filter(c => c.rows > 0).length).toBeGreaterThan(25);
    expect(V.shrink.filter(c => c.wipe.length).length).toBeGreaterThan(0);
    expect(V.shrink.filter(c => c.blits === 0 && !c.wipe.length).length).toBeGreaterThan(2);
  });
  const port = (c: (typeof V.shrink)[number], plan: ShrinkPlan = shrinkPlan(T!, levels[c.level], c.gfx, c.depth, c.corner, c.facing, c.d0)) =>
    shrinkBlits(F!, levels[c.level], plan, { a5: A5, ...c.screen }, () => PIX);
  it.skipIf(!T || !F)('every case: the plan (wipe / nothing / the steps), the digest of every blit\'s used registers, the counts, the first row blit, the screens after', () => {
    for (const c of V.shrink) {
      const plan = shrinkPlan(T!, levels[c.level], c.gfx, c.depth, c.corner, c.facing, c.d0), r = port(c, plan), why = JSON.stringify({ ...c, screen: undefined });
      expect(plan.kind === 'wipe' ? [plan.d0] : [], why).toEqual(c.wipe);
      expect(r.blits.length, why).toBe(c.blits);
      expect(blitDigest(r.blits), why).toBe(c.hash);
      const rows = r.blits.filter(b => (b[0] & 0xfff) === 0xfca);
      expect(rows.length, why).toBe(c.rows);
      if (c.first) expect(usedOf(rows[0]), why).toEqual(usedOf(c.first));
      if (c.blits) expect(r.after, why).toEqual(c.after);
      else expect([r.after.p464, r.after.p468, r.after.b46c, r.after.b46d], why).toEqual([c.after.p464, c.after.p468, c.after.b46c, 0]);
      if (plan.kind === 'shrink') {
        // (h - 8) / 8 steps of 8 rows fewer, 4 down; each samples the sprite from its top row at the 16.16 step (the bottom rows past the last sample are dropped)
        expect(plan.steps.length).toBe((plan.h - 8) >> 3);
        plan.steps.forEach((s, k) => { expect(s.rows).toBe(plan.h - 8 * (k + 1)); expect(shrinkRow(s, 0)).toBe(0); expect(shrinkRow(s, s.rows - 1)).toBeLessThan(plan.h); });
      }
    }
  });
  it.skipIf(!T || !F)('null controls: the scale rounded, the steps moved 8 rows down instead of 4, the restore from the buffer + A5+0x4B4, the x shift dropped: each fails', () => {
    const ok = (mut: (p: ShrinkPlan) => ShrinkPlan, env?: (s: Scr) => Scr) => V.shrink.every(c => {
      const p = mut(shrinkPlan(T!, levels[c.level], c.gfx, c.depth, c.corner, c.facing, c.d0));
      return blitDigest(shrinkBlits(F!, levels[c.level], p, { a5: A5, ...(env ? env(c.screen) : c.screen) }, () => PIX).blits) === c.hash;
    });
    expect(ok(p => p)).toBe(true);
    expect(ok(p => (p.kind === 'shrink' ? { ...p, steps: p.steps.map(s => ({ ...s, scale: Math.round(s.scale / 0x10000) * 0x10000 })) } : p))).toBe(false);
    expect(ok(p => (p.kind === 'shrink' ? { ...p, steps: p.steps.map((s, k) => ({ ...s, y: s.y + 4 * k })) } : p))).toBe(false);
    expect(ok(p => (p.kind === 'shrink' ? { ...p, x: p.x & ~15 } : p))).toBe(false);
  });
});

describe('the shrink\'s timing, game-rules 35.1 (CPU clocks: harness; the bus: a model)', () => {
  it.skipIf(!T || !F)('the 68000 clocks by phase (token Y: the stamp of each 0x9F0 group and the total) against SHRINK_CPU: set-up 1 %, save, every step 0.5 %, last restore', () => {
    let steps = 0;
    for (const c of V.shrink) {
      const plan = shrinkPlan(T!, levels[c.level], c.gfx, c.depth, c.corner, c.facing, c.d0), why = JSON.stringify({ ...c, screen: undefined });
      if (plan.kind !== 'shrink') { expect(c.cyc, why).toEqual([]); continue; }
      const n = plan.steps.length, d = c.cyc.slice(1).map((v, i) => v - c.cyc[i]);
      expect(c.cyc.length, why).toBe(n + 4);
      expect(Math.abs(c.cyc[0] - SHRINK_CPU.setup(n)) / c.cyc[0], why).toBeLessThan(0.01);
      expect(Math.abs(d[0] - SHRINK_CPU.save), why).toBeLessThanOrEqual(2);
      plan.steps.forEach((st, k) => { expect(Math.abs(d[1 + k] - SHRINK_CPU.step(st.rows)) / d[1 + k], why).toBeLessThan(0.005); steps++; });
      expect(Math.abs(d[n + 1] - SHRINK_CPU.last), why).toBeLessThanOrEqual(2);
    }
    expect(steps).toBeGreaterThan(200);
  });
  it.skipIf(!T || !F)('null controls: the per-row clocks halved, the set-up without its per-step term: each misses', () => {
    const miss = (f: (rows: number) => number, setup: (n: number) => number) => V.shrink.some(c => {
      const plan = shrinkPlan(T!, levels[c.level], c.gfx, c.depth, c.corner, c.facing, c.d0); if (plan.kind !== 'shrink') return false;
      const d = c.cyc.slice(1).map((v, i) => v - c.cyc[i]);
      return Math.abs(c.cyc[0] - setup(plan.steps.length)) / c.cyc[0] >= 0.01 || plan.steps.some((st, k) => Math.abs(d[1 + k] - f(st.rows)) / d[1 + k] >= 0.005);
    });
    expect(miss(SHRINK_CPU.step, SHRINK_CPU.setup)).toBe(false);
    expect(miss(r => 1767 + 527 * r, SHRINK_CPU.setup)).toBe(true);
    expect(miss(SHRINK_CPU.step, () => SHRINK_CPU.setup(8))).toBe(true);
  });
  it.skipIf(!T || !F)('the schedule: steps in order, at least a blank apart, the clean view after the last; the blit clocks of the ported registers; NTSC is slower', () => {
    for (const c of V.shrink) {
      const plan = shrinkPlan(T!, levels[c.level], c.gfx, c.depth, c.corner, c.facing, c.d0); if (plan.kind !== 'shrink') continue;
      const s = shrinkSchedule(F!, levels[c.level], plan), sn = shrinkSchedule(F!, levels[c.level], plan, 'NTSC');
      expect(s.shown.length).toBe(plan.steps.length);
      s.shown.forEach((b, k) => expect(b).toBeGreaterThan(k ? s.shown[k - 1] : 0));
      expect(s.clean).toBeGreaterThanOrEqual(s.shown.at(-1)! + 2);
      expect(sn.clean).toBeGreaterThanOrEqual(s.clean);
    }
    // a whole-view copy (6 planes of 13 x 140 words, A + D) is 21,840 colour clocks, a row blit of a 96-pixel sprite (7 words, A + B + C + D) 28
    expect(blitClocks([0x9f0, 0, 0, 0, 0, 0, 0, 0, (140 << 6) | 13, 0, 0, 0, 0, 0]) * 6).toBe(21840);
    expect(blitClocks([0x0fca, 0, 0, 0, 0, 0, 0, 0, (1 << 6) | 7, 0, 0, 0, 0, 0])).toBe(28);
    const pal = busModel('PAL');
    expect(Math.round(pal.frameCc)).toBe(70824); expect(pal.free).toBeCloseTo(0.542, 3);
  });
});

describe('Estoroth at stage 4 and his roar, game-rules 35.2-35.3', () => {
  it.skipIf(!T || !F)('the backdrop: the fill +0x2139E\'s blits (registers and BLTBDAT) and PlayEffect(0x5D, A4+0x1A20) before the sprite, only at stage 4 on (1, 0)', () => {
    for (const c of V.boss) {
      const a = new A4Mem(); a.setW(OBJ(7), 0x80c5); a.setW(OBJ(7) + 8, 300); a.setW(OBJ(7) + 0x10, 400);
      a.setB(OBJ(400) + 0xa, c.b0a); a.setB(OBJ(400) + 0xb, c.b0b); a.setB(OBJ(400) + 0xc, c.b0c); a.setW(0x1744, c.facing); a.setW(0x1a1e, c.stage); a.setW(0x1a20, c.w1a20);
      const bd = bossBackdrop(F!, a, 0x80c5, c.depth, c.lat), why = JSON.stringify({ ...c, screen: undefined, blits: undefined });
      const back = c.screen.b46c ? c.screen.p7c : c.screen.p94;
      const port = bd ? fillBlits(bd.fill, back).map(f => [...f.blit, f.bdat]) : [];
      expect(port.map(b => [...usedOf(b), b[14]]), why).toEqual(c.blits.map(b => [...usedOf(b), b[14]]));
      const d = monsterDraw(T!, levels[c.level], a, 7, c.depth, c.lat, 0);
      expect(!!bd, why).toBe(d.boss);
      const effect = c.calls.filter(k => k[0] === 0x2558c);
      expect(effect, why).toEqual(bd ? [[0x2558c, bd.effect, bd.group]] : []);
    }
    expect(V.boss.filter(c => c.blits.length).length).toBeGreaterThan(5);
    // null control: the fill read as one pass (no remainder pass)
    expect(V.boss.every(c => c.blits.length === 0 || c.blits.length === 6)).toBe(false);
  });
  it('the tick: at stage 4 the vortex group A4+0x1A20 = (+1) & 3 and the redraw flag; otherwise neither', () => {
    for (const c of V.tick) {
      const a = new A4Mem(); a.setW(0x1a1e, c.stage); a.setW(0x1a20, c.f);
      bossFrameTick(a);
      expect([a.w(0x1a20), a.b(0x1748)], JSON.stringify(c)).toEqual(c.after);
    }
    expect(V.tick.filter(c => c.stage === 4).length).toBeGreaterThan(5);
    expect(V.tick.every(c => c.after[0] === c.f)).toBe(false);
  });
  it.skipIf(!s1 || !s2 || !F)('the roar: event 5 step 0 with S.b0A set requests key 0x0A twice (channel 2 right, 3 left) at the positional volumes, none while the party sleeps', () => {
    const snd = extractSoundTables(s1!, s2!);
    for (const c of V.roar) {
      const cells = new Map<string, number>([[`${c.px},${c.py}`, c.area << 16], [`${c.x},${c.y}`, c.area2 << 16]]);
      const st = { px: c.px, py: c.py, facing: c.facing, rest: c.rest, cell: (x: number, y: number) => cells.get(`${x},${y}`) ?? 0 };
      const want = c.calls.filter(k => k[0] === 0x26e44).map(k => k.slice(1));
      const got = c.step === 0 && c.b0a !== 0 ? bossRoar(F!, st, c.x, c.y, i => snd.distance[i] ?? 0) : [];
      expect(got, JSON.stringify(c)).toEqual(want);
    }
    expect(V.roar.filter(c => c.calls.some(k => k[0] === 0x26e44)).length).toBeGreaterThan(30);
    // null control: the two channels' sides swapped
    expect(V.roar.every(c => { const w = c.calls.filter(k => k[0] === 0x26e44); return w.length === 0 || w[0][2] === w[1][2]; })).toBe(false);
  });
});

describe('Estoroth\'s stage reset at his activation (+0xAAFC entry), game-rules 35.7', () => {
  it('every case: gfx 0x80C5 with a stage >= 3 (unsigned) comes back at 2 before the script, any other gfx or stage is left alone', () => {
    expect(V.stage.length).toBe(60);
    expect(V.stage.filter(c => c.gfx === 0x80c5 && c.stage >= 3).length).toBeGreaterThan(20);
    for (const c of V.stage) { const a = new A4Mem(); a.setW(0x1a1e, c.stage); bossStageReset(a, c.gfx); expect(a.w(0x1a1e), JSON.stringify(c)).toBe(c.after); }
  });
  it('null controls: a signed compare (0x8000 / 0xFFFF kept), the reset only at stage 4, any gfx with 0xC5 in the low byte: each disagrees', () => {
    const all = (f: (stage: number, gfx: number) => number) => V.stage.every(c => f(c.stage, c.gfx) === c.after);
    expect(all((s, g) => (g === 0x80c5 && s >= 3 ? 2 : s))).toBe(true);
    expect(all((s, g) => (g === 0x80c5 && ((s << 16) >> 16) >= 3 ? 2 : s))).toBe(false);
    expect(all((s, g) => (g === 0x80c5 && s === 4 ? 2 : s))).toBe(false);
    expect(all((s, g) => ((g & 0xff) === 0xc5 && s >= 3 ? 2 : s))).toBe(false);
  });
});

describe('the behaviour VM\'s relocations (op 0x0A, op 0x09), game-rules 35.4-35.5', () => {
  const scripts = s2 ? extractAiScripts(s2) : null;
  const image = (c: (typeof V.vm)[number]) => {
    const a = new A4Mem(), P = 7, S = 400;
    hex(c.prim).forEach((v, i) => a.setB(OBJ(P) + i, v)); hex(c.sec).forEach((v, i) => a.setB(OBJ(S) + i, v));
    a.setW(0x1742, c.px); a.setW(0x1740, c.py); a.setW(0x1744, c.facing); a.setW(0x1752, 500); a.setB(0x1748, c.f1748);
    a.setB(0x1e8e, c.list.length); c.list.forEach((d, k) => a.setB(0x1e8a + k, d));
    if (c.first) { a.setW(OBJ(11) + 0x12, P); a.setB(OBJ(11) + 5, 3); }
    if (c.pre) a.setB(OBJ(9) + 5, 4);
    if (c.door) { a.setB(OBJ(13) + 5, 0x11); a.setW(OBJ(13) + 0xe, c.dstate); }
    for (const [x, y, v] of c.cells) { a.setW(CELL(x, y), v >>> 16); a.setW(CELL(x, y) + 2, v & 0xffff); }
    return a;
  };
  const run = (c: (typeof V.vm)[number], beside = vmBeside, teleport = vmTeleport) => {
    const a = image(c), P = 7, o = OBJ(P), s = OBJ(400), rng = new BcRng(c.seed);
    const before = new Map(a.m);
    const calls: number[][] = [];
    const hooks: RelocHooks = { redraw: () => calls.push([0x2d46]), wipe: d0 => calls.push([0x237e0, d0]) };
    const pos = { x: c.x, y: c.y };
    const vm: VmMonster = { gfx: a.w(o), b3: a.b(o + 3), b5: a.b(o + 5), b7: a.b(o + 7), hp: a.sw(o + 8), w0c: a.w(o + 0xc), type: a.w(o + 0xe), pc: a.w(s + 4), maxHp: a.sw(s + 8), s0e: a.b(s + 0xe), vars: [0, 1, 2, 3, 4].map(i => a.b(s + 0xf + i)) };
    const mirror = (m: VmMonster) => { a.setB(s + 0xe, m.s0e); m.vars.slice(0, 5).forEach((v, i) => a.setB(s + 0xf + i, v)); a.setW(o + 8, m.hp); a.setB(o + 7, m.b7); a.setW(s + 4, m.pc); a.setW(s + 8, m.maxHp); a.setW(o, m.gfx); a.setW(o + 0xe, m.type); };
    const onCall = (k: VmCall, m: VmMonster) => {
      mirror(m);
      let res = 0;
      if (k.off === VM_CALLS.step) { calls.push([0x8d7e]); const to = beside(a, P, [pos.x, pos.y], c.list, rng, hooks); if (to) { pos.x = to[0]; pos.y = to[1]; res = 1; } }
      else if (k.off === VM_CALLS.teleport) { teleport(a, P, [pos.x, pos.y], [k.x!, k.y!], hooks); pos.x = k.x!; pos.y = k.y!; }
      else calls.push([k.off]);
      return { res, x: pos.x, y: pos.y, s0e: a.b(s + 0xe), vars: [0, 1, 2, 3, 4].map(i => a.b(s + 0xf + i)), hp: a.sw(o + 8), b7: a.b(o + 7) };
    };
    const r = runBehaviour(vm, { px: c.px, py: c.py, x: c.x, y: c.y, hookRet: 0, tick: 500, a1e8e: 0 }, scripts!, rng, hpAtLeastMorale, P, onCall);
    mirror(r.m);
    if (r.event) calls.push([0x5ea, r.event.type, r.event.due, r.event.a1, r.event.a2, P]);
    const diff: number[][] = [];
    for (const [k, v] of a.m) if ((before.get(k) ?? 0) !== v) diff.push([k, v]);
    return { calls, diff: diff.sort((p, q) => p[0] - q[0]) };
  };
  const want = (c: (typeof V.vm)[number]) => ({
    calls: c.calls.map(k => (k[0] === 0x5ea ? [0x5ea, k[1] >> 8, (k[2] << 16) | k[3], k[4] >> 8, k[5] >> 8, k[8]] : k)),
    diff: c.diff.slice().sort((p, q) => p[0] - q[0]),
  });
  it('the vectors: both ops, wipes, doors opened, nothing-open waits', () => {
    expect(V.vm.length).toBe(300);
    expect(V.vm.filter(c => c.calls.some(k => k[0] === 0x237e0)).length).toBeGreaterThan(20);
    expect(V.vm.filter(c => c.calls.some(k => k[0] === 0x8d7e) && c.list.length === 0).length).toBeGreaterThan(5);
    expect(V.vm.filter(c => c.door && c.diff.some(([k]) => k === OBJ(13) + 0xf)).length).toBeGreaterThan(3);
  });
  it.skipIf(!scripts)('every case: the calls (the flush and relocation redraws, the fast wipes, the scan, the act event: type, due, square, id) and every byte the VM changed', () => {
    for (const c of V.vm) expect(run(c), JSON.stringify({ ...c, calls: undefined, diff: undefined })).toEqual(want(c));
  });
  it.skipIf(!scripts)('null controls: no door opened, no flush of a pending redraw, the monster not turned to the party, the teleport without its wipes: each disagrees', () => {
    const all = (b: typeof vmBeside, t: typeof vmTeleport = vmTeleport) => V.vm.every(c => JSON.stringify(run(c, b, t)) === JSON.stringify(want(c)));
    expect(all(vmBeside)).toBe(true);
    expect(all((a, id, from, list, rng, h) => { const d = OBJ(13) + 0xe, v = a.w(d); const r = vmBeside(a, id, from, list, rng, h); if (r && v === 0) a.setW(d, 0); return r; })).toBe(false);
    expect(all((a, id, from, list, rng, h) => { if (list.length) a.setB(0x1748, 0); return vmBeside(a, id, from, list, rng, h); }, (a, id, f, t, h) => { a.setB(0x1748, 0); vmTeleport(a, id, f, t, h); })).toBe(false);
    expect(all((a, id, from, list, rng, h) => { const r = vmBeside(a, id, from, list, rng, h); if (r) { const S = OBJ(400); a.setB(S + 0xc, (a.b(S + 0xc) + 2) & 3); a.setB(S + 0xd, a.b(S + 0xc)); } return r; })).toBe(false);
    expect(all(vmBeside, (a, id, f, t, h) => vmTeleport(a, id, f, t, { ...h, wipe: () => {} }))).toBe(false);
  });
});
