import { describe, it, expect } from 'vitest';
import { mkSim } from './bc-sim-fixtures';
import { OBJ, CELL } from './rules-spell9';
import type { BcSim, Cmd } from './bc-sim';

// The character picker (+0x10852) and the map pick (+0x3B94) as a two-step command in the sim (rules-picker.ts, harness; game-rules 21.8): a command with `ask` stops at the
// picker (BcSim.picker), `pickAnswer` runs it with the answer. Checked here: open + answer in one tick leave the image as the one-step command with the answer, byte for byte.
const CH = (k: number) => 0x1758 + 0xa8 * k;
type L = { what: string; [k: string]: any };
const at = (s: BcSim, what: string) => (s.log as L[]).filter(l => l.what === what);
const mem = (s: BcSim) => [...s.a.m.entries()].filter(([, v]) => v !== 0).sort((p, q) => p[0] - q[0]);
const hurt = (s: BcSim) => { for (let k = 0; k < 4; k++) s.a.setW(CH(k) + 0x4e, 5); };
function thing(s: BcSim, id: number, f: { gfx?: number; b5: number; weight?: number; wC?: number; wE?: number; b7?: number; w10?: number }) {
  s.object(id, { w0: f.gfx ?? 3, b5: f.b5, w8: f.weight ?? 10, wC: f.wC ?? 0, wE: f.wE ?? 0, b7: f.b7, w10: f.w10, next: 0 });
  s.a.setB(OBJ(id) + 4, 0xf);
  return id;
}
/** two copies of one world: `oneStep` gets the command with the answer, `twoStep` the command with `ask` and then the answer, in the same tick */
function pair(build: (s: BcSim) => void, seed = 1) {
  const mk = () => { const s = mkSim({ cfg: { seed: (0x3000a0b0c0d0 + seed * 7919).toString(16).padStart(12, '0') }, monsters: [] }); build(s); return s; };
  return { one: mk(), two: mk() };
}
function same(build: (s: BcSim) => void, cmd: Cmd, answer: { pick?: number; map?: number }, seed = 1) {
  const { one, two } = pair(build, seed);
  one.step1([{ ...cmd, ...answer } as Cmd]);
  two.step1([{ ...cmd, ask: true } as Cmd, { kind: 'pickAnswer', ...answer }]);
  expect(two.picker).toBeNull();
  expect(mem(two)).toEqual(mem(one));
  const three = pair(build, seed).two; three.step1([{ ...cmd, ask: true } as Cmd]);
  expect(three.picker).not.toBeNull();                                     // the ask did stop at the picker
  return { one, two };
}

describe('the character picker as a screen: open, answer, equivalence with the one-step command', () => {
  const healer = (s: BcSim) => { hurt(s); s.a.setB(CH(1) + 0x49, 3); s.a.setB(CH(1) + 0x4a, 0xff); };   // HEALING I memorised by character 1
  it('a spell (HEALING I): cast { ask } opens the picker with the set-up states, the world ticks on; the answer heals the picked position; equal to cast { pick } for every answer', () => {
    for (const pick of [0, 1, 2, 3, 4]) for (const seed of [1, 2]) same(healer, { kind: 'cast', char: 1, slot: 0 }, { pick }, seed);
    const s = mkSim({ monsters: [] }); healer(s);
    s.step1([{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    expect(s.picker).toMatchObject({ kind: 'char', routine: 0x5070, spell: 3 });
    expect([0, 1, 2, 3].map(k => s.a.b(0x1a07 + k))).toEqual([3, 3, 3, 3]);
    expect(s.a.w(0x174a)).toBe(10);
    const t = s.tick; s.play(3); expect(s.tick).toBe(t + 3);
    s.step1([{ kind: 'pickAnswer', pick: 2 }]);
    expect(s.picker).toBeNull(); expect(s.a.w(0x174a)).toBe(1);
    expect(s.a.sw(CH(s.a.w(0x1e74 + 4)) + 0x4e)).toBeGreaterThan(5);
    expect(s.a.b(CH(1) + 0x49)).toBe(0xff);                               // the charge is spent
  });
  it('a cancel keeps the charge (+0x4960) and changes nobody\'s HP; a forced cancel (A4+0x1E9E) does the same', () => {
    const s = mkSim({ monsters: [] }); healer(s);
    s.step1([{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    s.step1([{ kind: 'pickAnswer', pick: 4 }]);
    expect(s.a.b(CH(1) + 0x49)).toBe(3); expect([0, 1, 2, 3].map(k => s.a.w(CH(k) + 0x4e))).toEqual([5, 5, 5, 5]);
    s.step1([{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    s.a.setB(0x1e9e, 1); s.step1([]);
    expect(s.picker).toBeNull(); expect(at(s, 'picker-forced').length).toBe(1); expect(s.a.b(CH(1) + 0x49)).toBe(3);
  });
  it('a scroll line (HEALING II, line 9): the menu, the line with ask opens the picker over the reader, the answer finishes the reader and the click; equal to attack { line, pick }', () => {
    const build = (s: BcSim) => { hurt(s); s.a.setW(CH(1) + 0x1a, thing(s, 40, { b5: 4, weight: 1, wC: 1 << 9, w10: 3 })); };
    for (const pick of [0, 3, 4]) {
      const { one, two } = pair(build);
      one.step1([{ kind: 'attack', char: 1, line: 0, pick }]);
      two.step1([{ kind: 'attack', char: 1, menu: true }, { kind: 'scrollPick', line: 0, ask: true }]);
      expect(two.picker).toMatchObject({ routine: 0x5070, line: 9 });
      two.step1([]);   // (one more tick so the two runs line up: the answer comes a tick later here)
      one.step1([]);
      // not byte-equal across ticks (the cooldown due moves); check the outcome instead
      two.step1([{ kind: 'pickAnswer', pick }]); one.step1([]);
      expect(two.picker).toBeNull(); expect(two.reader).toBeNull();
      expect([0, 1, 2, 3].map(k => two.a.w(CH(k) + 0x4e) > 5)).toEqual([0, 1, 2, 3].map(k => one.a.w(CH(k) + 0x4e) > 5));
    }
    for (const pick of [0, 2, 4]) {
      const { one, two } = pair(build, 5);
      one.step1([{ kind: 'attack', char: 1, line: 0, pick }]);
      two.step1([{ kind: 'attack', char: 1, menu: true }, { kind: 'scrollPick', line: 0, ask: true }, { kind: 'pickAnswer', pick }]);
      expect(mem(two)).toEqual(mem(one));
      if (pick === 0) expect(two.a.sw(CH(two.a.w(0x1e74)) + 0x4e)).toBeGreaterThan(5);   // HEALING II reached the picked position
    }
  });
  it('an item (a HEALING potion, effect 0x84): use { ask } then the answer equals use { pick }', () => {
    for (const pick of [0, 1, 4]) same(s => { hurt(s); s.a.setW(CH(0) + 0x1a, thing(s, 40, { b5: 0x0d, wE: 0x84, b7: 3 })); }, { kind: 'use', char: 0, item: 40 }, { pick });
  });
  it('no picker on an anti-magic square, nor for a command without ask (the old default stays)', () => {
    const s = mkSim({ monsters: [] }); healer(s);
    const c = CELL(11, 11); s.a.setW(c, s.a.w(c) | 0x4000);
    s.step1([{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    expect(s.picker).toBeNull();
    const t = mkSim({ monsters: [] }); healer(t);
    t.step1([{ kind: 'cast', char: 1, slot: 0 }]);
    expect(t.picker).toBeNull(); expect(t.a.b(CH(1) + 0x49)).toBe(0xff);
  });
});

describe('the map pick (TELEPORT): opens with Wizard Sight, stops the world, the answer equals cast { map }', () => {
  const tele = (s: BcSim) => { s.a.setB(CH(1) + 0x49, 18); s.a.setB(CH(1) + 0x4a, 0xff); s.a.setW(0x1e2a, 1); const c = CELL(14, 11); s.a.setW(c, (s.a.w(c) & 0xf00f) | 0x00f0); };
  it('equivalence for a good square, a bad square and a cancel; the tick does not move while it is up', () => {
    for (const map of [(14 << 8) | 11, (3 << 8) | 3, 0]) same(tele, { kind: 'cast', char: 1, slot: 0 }, { map });
    const s = mkSim({ monsters: [] }); tele(s);
    s.step1([{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    expect(s.picker).toMatchObject({ kind: 'map', routine: 0x6af0, spell: 18 });
    const t = s.tick; s.play(5); expect(s.tick).toBe(t);
    s.step1([{ kind: 'pickAnswer', map: (14 << 8) | 11 }]);
    expect(s.picker).toBeNull(); expect([s.a.w(0x1742), s.a.w(0x1740)]).toEqual([14, 11]);
  });
  it('without Wizard Sight TELEPORT fails without a map pick', () => {
    const s = mkSim({ monsters: [] }); tele(s); s.a.setW(0x1e2a, 0);
    s.step1([{ kind: 'cast', char: 1, slot: 0, ask: true }]);
    expect(s.picker).toBeNull();
  });
});
