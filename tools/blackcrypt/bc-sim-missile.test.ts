import { describe, it, expect } from 'vitest';
import { mkSim } from './bc-sim-fixtures';
import { OBJ, CELL } from './rules-spell9';
import type { BcSim } from './bc-sim';

// The weapon-box click's remaining paths in the unified world (rules-missile.ts, harnessed in rules-missile.test.ts; game-rules section 21): bow, throw, zap, scroll.
const CH = (k: number) => 0x1758 + 0xa8 * k;
type L = { what: string; [k: string]: any };
const at = (s: BcSim, what: string) => (s.log as L[]).filter(l => l.what === what);
const sfx = (s: BcSim) => at(s, 'sfx').map(l => l.id);
/** an item object usable by every class (byte +4 = 0xF) */
function thing(s: BcSim, id: number, f: { gfx?: number; b5: number; weight?: number; wC?: number; wE?: number; b7?: number; w10?: number }) {
  s.object(id, { w0: f.gfx ?? 3, b5: f.b5, w8: f.weight ?? 10, wC: f.wC ?? 0, wE: f.wE ?? 0, b7: f.b7, w10: f.w10, next: 0 });
  s.a.setB(OBJ(id) + 4, 0xf);
  return id;
}
const chainAt = (s: BcSim, x: number, y: number) => { const out: number[] = []; for (let id = ((s.a.w(CELL(x, y)) << 16 | s.a.w(CELL(x, y) + 2)) & 0xfff); id; id = s.a.w(OBJ(id) + 0x12)) out.push(id); return out; };
const queued = (s: BcSim, type: number) => { const out: number[] = []; for (let n = s.a.b(0x173f), g = 0; n !== 0x96 && g < 200; g++) { const q = 0x1036 + 12 * n; if (s.a.b(q + 4) === type) out.push(((s.a.w(q) << 16) | s.a.w(q + 2)) >>> 0); n = s.a.b(q + 9); } return out; };

describe('the weapon-box click in the sim: bow, throw, zap, scroll (no attack-unported)', () => {
  it('a bow shot: the arrow from +0x1C flies, sfx 11, sticks in the monster it hits (or lands), the quiver refills the hand, cooldown 3 + the tail', () => {
    let stuck = 0, landed = 0, hits = 0;
    for (let i = 0; i < 30; i++) {
      const s = mkSim({ cfg: { seed: (0x10a0b0c0d0e0 + i * 7919).toString(16).padStart(12, '0') }, monsters: [{ x: 14, y: 11, hp: 200, maxHp: 200, b2: 0 }] });
      s.setChar(0, { cls: 0, level: 8, xp: 0, hp: 40, maxHp: 40, str: 18, dex: 14, con: 12, int: 10, wis: 10, ac: 6, resist: 0, food: 3000, water: 3000, energy: 5000, b6c: 0 });
      const bow = thing(s, 40, { b5: 0x24, weight: 30, wC: 1 }), arrow = thing(s, 41, { b5: 0x25, weight: 2 }), quiver = thing(s, 42, { gfx: 5, b5: 0x13, weight: 5 }), spare = thing(s, 43, { b5: 0x25, weight: 2 });
      s.a.setW(OBJ(quiver) + 0xc, spare);
      s.a.setW(CH(0) + 0x1a, bow); s.a.setW(CH(0) + 0x1c, arrow); s.a.setW(CH(0) + 0x3e, quiver);
      const P = s.monsterIds[0], t0 = s.tick;
      s.step1([{ kind: 'attack', char: 0 }]);
      expect(at(s, 'attack-unported')).toEqual([]);
      const shot = at(s, 'shot')[0];
      expect(shot).toBeTruthy();
      expect(sfx(s)).toContain(0xb);
      expect(s.a.w(CH(0) + 0x1c)).toBe(spare);                        // refilled from the quiver
      expect(s.a.w(OBJ(quiver) + 0xc)).toBe(0);
      expect(queued(s, 0x14)).toContain(t0 + 3);                      // the bow's cooldown is 3
      if (shot.stuck) { stuck++; expect(s.a.w(OBJ(P) + 0xa)).toBe(arrow); }
      else { landed++; expect(chainAt(s, shot.x, shot.y)).toContain(arrow); }
      if (shot.hit) { hits++; expect(s.a.w(CH(0) + 0x5a)).toBe(shot.dmg & 0xff); expect(s.monsterHp(P)).toBe(200 - shot.dmg); }
    }
    expect(stuck).toBeGreaterThan(0); expect(landed).toBe(0); expect(hits).toBeGreaterThan(0);   // the monster stands in the line: every arrow stops at it
  });
  it('a throw: the dagger leaves the hand (the belt refills it), lands at the end of its flight and can be picked up; a hit hurts and can kill (loot dropped, XP)', () => {
    const s = mkSim({ monsters: [] });
    const dagger = thing(s, 40, { b5: 0x28, weight: 20, wE: 1 }), belt = thing(s, 41, { gfx: 0x1c, b5: 0x13, weight: 5 }), d2 = thing(s, 42, { b5: 0x28, weight: 20 });
    s.a.setW(OBJ(belt) + 0xc, d2);
    s.a.setW(CH(0) + 0x1a, dagger); s.a.setW(CH(0) + 0x40, belt);
    const w0 = (s.a.w(CH(0) + 0xa4) << 16) | s.a.w(CH(0) + 0xa6);
    s.step1([{ kind: 'attack', char: 0 }]);
    const th = at(s, 'throw')[0];
    expect(th).toMatchObject({ item: dagger, y: 11 });
    expect(th.x).toBe(11 + th.range < 17 ? 11 + th.range : 17);            // range = 7 - clamp(weight * 7 / STR >> 4, 1, 6) squares, or the room's east wall at x = 17
    expect(sfx(s)).toContain(0xb);                                          // a type-0x28 item with word +0xE == 1 sounds
    expect(chainAt(s, th.x, 11)).toContain(dagger);
    expect(s.a.w(CH(0) + 0x1a)).toBe(d2);
    expect(((s.a.w(CH(0) + 0xa4) << 16) | s.a.w(CH(0) + 0xa6)) - w0).toBe(-20);
    s.play(30);
    s.step1([{ kind: 'pickup', char: 0, item: dagger }]);
    expect(chainAt(s, th.x, 11)).not.toContain(dagger);
    // a kill
    let killed = 0;
    for (let i = 0; i < 20 && !killed; i++) {
      const k = mkSim({ cfg: { seed: (0x20a0b0c0d0e0 + i * 104729).toString(16).padStart(12, '0') }, monsters: [{ x: 13, y: 11, hp: 2, maxHp: 2, b2: 0, xpBase: 30 }] });
      const dg = thing(k, 40, { b5: 0x28, weight: 20 });
      k.a.setW(CH(0) + 0x1a, dg);
      k.step1([{ kind: 'attack', char: 0 }]);
      if (at(k, 'monster-dead').length) { killed++; expect(chainAt(k, 13, 11)).toContain(dg); }
    }
    expect(killed).toBe(1);
  });
  it('a zap (type 0x29 with charges, word +0xE >= 0x80) runs the item use, then the click\'s tail', () => {
    const s = mkSim({ monsters: [] });
    const wand = thing(s, 40, { b5: 0x29, weight: 10, wE: 0x80, b7: 3 });   // effect 0x80: LIGHT
    s.a.setW(CH(0) + 0x1a, wand);
    const l0 = s.a.w(0x1754), t0 = s.tick;
    s.step1([{ kind: 'attack', char: 0 }]);
    expect(at(s, 'use-item')).toHaveLength(1);
    expect(s.a.w(0x1754)).toBeGreaterThan(l0);
    expect(queued(s, 0x14).length).toBe(1);
    expect(queued(s, 0x14)[0]).toBeGreaterThanOrEqual(t0 + 5);
    expect(at(s, 'attack-unported')).toEqual([]);
  });
  it('a scroll: the menu line runs its routine (DISPEL MAGIC on the field ahead), the line\'s bit is cleared, an emptied scroll is freed and leaves the hand; leaving the menu does nothing', () => {
    const s = mkSim({ monsters: [] });
    const scroll = thing(s, 40, { b5: 4, weight: 1, wC: 1, w10: 9 });
    s.a.setW(CH(1) + 0x1a, scroll);
    const field = s.structure(12, 11, { b5: 0x10, wC: 2, wE: 3 });
    s.step1([{ kind: 'attack', char: 1, line: 4 }]);
    expect(at(s, 'scroll')[0]).toMatchObject({ ret: 0, line: null });
    expect(s.a.w(OBJ(scroll) + 0xc)).toBe(1);
    expect(queued(s, 0x14)).toEqual([]);                                   // leaving: the flag is cleared, no cooldown
    s.step1([{ kind: 'attack', char: 1, line: 0 }]);
    expect(at(s, 'scroll')[1]).toMatchObject({ ret: 1, line: 0, result: 1, cleared: true });
    expect(chainAt(s, 12, 11)).not.toContain(field);
    expect(s.a.w(CH(1) + 0x1a)).toBe(0);
    expect(sfx(s)).toContain(0);
    expect(queued(s, 0x14).length).toBe(1);                                // cooldown 12
  });
  it('a blow into a wall costs the swing (event 0x14, busy byte, vitals) as in the game (+0x13E8C after +0x13E7A)', () => {
    const s = mkSim({ monsters: [] });
    s.party(17, 11, 1);
    const e0 = s.a.w(CH(0) + 0x56);
    s.step1([{ kind: 'attack', char: 0 }]);
    expect(sfx(s)).toEqual([9]);
    expect(queued(s, 0x14).length).toBe(1);
    expect(s.a.b(CH(0) + 0x5f)).toBe(1);
    expect(s.a.w(CH(0) + 0x56)).toBe(e0 - 4);
  });
});

// The remake's scroll menu (game-rules 21.7): the click split at the reader (clickPreview, the reader's pre-loop writes, then scrollRead + scrollReturn after the pick).
describe('the scroll menu as a screen: attack { menu } opens the reader, scrollPick answers it', () => {
  const setup = (seed = 0) => {
    const s = mkSim({ cfg: seed ? { seed: (0x2000a0b0c0d0 + seed * 7919).toString(16).padStart(12, '0') } : undefined, monsters: [] });
    const scroll = thing(s, 40, { b5: 4, weight: 1, wC: 1 | 4, w10: 9 });
    s.a.setW(CH(1) + 0x1a, scroll);
    s.structure(12, 11, { b5: 0x10, wC: 2, wE: 3 });
    return { s, scroll };
  };
  const mem = (s: BcSim) => [...s.a.m.entries()].sort((p, q) => p[0] - q[0]);
  it('open + pick in the same tick leaves the image exactly as the one-step click (the harnessed path), for a pick and for leaving', () => {
    for (const line of [0, 1, 4]) for (const seed of [1, 2, 3]) {
      const one = setup(seed), two = setup(seed);
      one.s.step1([{ kind: 'attack', char: 1, line }]);
      two.s.step1([{ kind: 'attack', char: 1, menu: true }, { kind: 'scrollPick', line }]);
      expect(mem(two.s)).toEqual(mem(one.s));
      expect(two.s.reader).toBeNull();
    }
  });
  it('the menu stays up across ticks (mode word 10, lines and level from the scroll), then the pick casts and the tail reads the tick at the pick', () => {
    const { s, scroll } = setup();
    s.step1([{ kind: 'attack', char: 1, menu: true }]);
    expect(s.reader).toMatchObject({ ch: 1, item: scroll, lines: [0, 2], level: 9 });
    expect(s.a.w(0x174a)).toBe(10); expect(s.a.w(0x1eba)).toBe(1);
    expect(queued(s, 0x14)).toEqual([]);
    s.play(5);
    const t = s.tick;
    s.step1([{ kind: 'scrollPick', line: 0 }]);
    expect(s.reader).toBeNull(); expect(s.a.w(0x174a)).toBe(1);
    expect(at(s, 'scroll')[0]).toMatchObject({ ret: 1, line: 0, cleared: true });
    expect(queued(s, 0x14)).toEqual([t + 12]);                             // the command runs before the tick counter moves: due = the tick at the pick + 12
  });
  it('A4+0x1E9E shuts the menu as a leave (no line, no tail); the pick is read while the party is held', () => {
    const { s, scroll } = setup();
    s.step1([{ kind: 'attack', char: 1, menu: true }]);
    s.a.setB(0x1e9e, 1);
    s.step1([]);
    expect(s.reader).toBeNull(); expect(at(s, 'scroll-close')[0]).toMatchObject({ line: 4, forced: true, tail: false });
    expect(s.a.w(OBJ(scroll) + 0xc)).toBe(5); expect(s.a.b(0x1e9e)).toBe(0); expect(s.a.w(0x174a)).toBe(1);
    s.step1([{ kind: 'attack', char: 1, menu: true }]);
    s.a.setW(0x1756, 30);
    s.step1([{ kind: 'scrollPick', line: 4 }]);
    expect(s.reader).toBeNull();
  });
  it('a click that is not a scroll runs whole (menu is ignored)', () => {
    const s = mkSim({ monsters: [] });
    s.step1([{ kind: 'attack', char: 0, menu: true }]);
    expect(s.reader).toBeNull(); expect(queued(s, 0x14).length).toBe(1);
  });
});
