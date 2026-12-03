import { describe, it, expect } from 'vitest';
import { mkSim, mon } from './bc-sim-fixtures';
import { OBJ, CELL } from './rules-spell9';
import type { MonsterFxTables } from './rules-monsterfx';

// game-rules 35 in the unified world: the VM's relocations (op 9 beside the party, op 0x0A to its square) move the records and note the fast wipes; DISMISS notes the shrink;
// Estoroth's vortex counter turns at stage 4 and his event 5 roars. The routines are harness-verified in rules-monsterfx.test.ts; here the wiring (code).
type L = { tick: number; what: string; [k: string]: unknown };
/** synthetic constants (numbers of the code, game-rules 35): only the roar key is read by the sim */
const FX: MonsterFxTables = { save: [0, 0, 208, 140], copy: [0, 0, 208, 140], fill: [40, 9, 127, 94, 0], effect: 0x5d, roarKey: 0x0a };
const near = (s: ReturnType<typeof mkSim>, P: number) => { const xy = s.monsterXY(P)!; return Math.abs(xy[0] - 11) + Math.abs(xy[1] - 11); };

describe('the VM\'s relocations in the world (game-rules 35.4-35.5)', () => {
  it('op 9 (movement type 2): the monster appears on an open square beside the party, facing it, with a fast wipe when that square is in sight', () => {
    let seen = 0, wiped = 0;
    for (let seed = 0; seed < 12; seed++) {
      const s = mkSim({ monsters: [], cfg: { seed: (0x123456789a + seed * 7919).toString(16).padStart(12, '0').slice(0, 12) } });
      const P = s.addMonster(mon({ x: 16, y: 12, gfx: 0x80b2, moveType: 2, awake: true }));
      for (let i = 0; i < 3 && near(s, P) !== 1; i++) s.step1([]);
      expect(near(s, P)).toBe(1);
      const [x, y] = s.monsterXY(P)!, S = OBJ(s.a.w(OBJ(P) + 0x10));
      // S.b0C = S.b0D = the direction back to the party (0 +y, 1 +x, 2 -y, 3 -x)
      const back = x > 11 ? 3 : x < 11 ? 1 : y > 11 ? 2 : 0;
      expect([s.a.b(S + 0xc), s.a.b(S + 0xd)]).toEqual([back, back]);
      const w = (s.log as L[]).filter(l => l.what === 'wipe' && l.cause === 'vm');
      // facing +x: the redraw box is x 12..14, y 10..12; the old square (16, 12) is outside it
      expect(w.length).toBe(x === 12 && y === 11 ? 1 : 0);
      if (w.length) { expect(w[0].d0).toBe(1); wiped++; }
      seen++;
    }
    expect(seen).toBe(12); expect(wiped).toBeGreaterThan(0); expect(wiped).toBeLessThan(12);
  });
  it('null control: a chaser (movement type 0) does not jump beside the party', () => {
    const s = mkSim({ monsters: [] });
    const P = s.addMonster(mon({ x: 16, y: 12, gfx: 0x80b2, moveType: 0, awake: true }));
    s.step1([]); s.step1([]);
    expect(near(s, P)).toBeGreaterThan(1);
  });
  it('op 0x0A (script 5, pc 21): the records move to (38, 18), a fast wipe as it vanishes from the square in sight, the act event on the new square', () => {
    const s = mkSim({ monsters: [] });
    const P = s.addMonster(mon({ x: 12, y: 11, gfx: 0x80b2, moveType: 5, awake: true }));
    s.a.setW(OBJ(s.a.w(OBJ(P) + 0x10)) + 4, 21);
    s.step1([]); s.step1([]);
    expect(s.monsterXY(P)).toEqual([38, 18]);
    const w = (s.log as L[]).filter(l => l.what === 'wipe' && l.cause === 'vm');
    expect(w.map(l => l.d0)).toEqual([1]);
    expect(w.map(l => l.at)).toEqual(['old']);   // the records are unlinked from both squares at this wipe
    // the old square is empty
    expect(s.a.w(CELL(12, 11) + 2) & 0xfff).not.toBe(P);
  });
});

describe('op 0x0A with both squares in sight: two wipes, the first with the monster on neither square (game-rules 35.6, code)', () => {
  it('old then new, each d0 1; the shell hides the monster during the first (view-factory.ts `hide`)', () => {
    const s = mkSim({ monsters: [] });
    const P = s.addMonster(mon({ x: 37, y: 19, gfx: 0x80b2, moveType: 5, awake: true }));
    s.a.setW(OBJ(s.a.w(OBJ(P) + 0x10)) + 4, 21);
    s.a.setW(0x1742, 35); s.a.setW(0x1740, 18); s.a.setW(0x1744, 1);   // facing +x: the box is x 36..38, y 17..19, both (37, 19) and (38, 18) inside
    s.step1([]); s.step1([]);
    expect(s.monsterXY(P)).toEqual([38, 18]);
    const w = (s.log as L[]).filter(l => l.what === 'wipe' && l.cause === 'vm');
    expect(w.map(l => [l.at, l.d0, l.P])).toEqual([['old', 1, P], ['new', 1, P]]);
  });
});

describe('DISMISS and Estoroth in the world (game-rules 35.1-35.3)', () => {
  it('a DISMISS kill notes the shrink (gfx, the distance as depth, the corner, facing 2, d0 = the object offset) and no wipe', () => {
    let done = false;
    for (let tries = 0; tries < 40 && !done; tries++) {
      const s = mkSim({ monsters: [{ x: 12, y: 11, b2: 0, hp: 30, maxHp: 30 }], cfg: { seed: (0x1000 + tries).toString(16).padStart(12, '0') } });
      s.a.setB(0x1758 + 0x49, 34);
      s.castAny(0, 0);
      const log = s.log as L[];
      if (!log.some(l => l.what === 'monster-dead')) continue;
      done = true;
      const sh = log.filter(l => l.what === 'shrink');
      expect(sh.length).toBe(1);
      const P = sh[0].P as number;
      expect(sh[0]).toMatchObject({ x: 12, y: 11, gfx: 0x80b3, depth: 1, corner: 4, facing: 2, d0: P * 20 });
      expect(log.filter(l => l.what === 'wipe').length).toBe(0);
      expect(log.indexOf(sh[0])).toBeLessThan(log.findIndex(l => l.what === 'monster-dead'));
    }
    expect(done).toBe(true);
  });
  it('Estoroth\'s activation drops stage 4 back to 2 (+0xAB54, harness in rules-monsterfx.test.ts: the game\'s rule, not a sim fault); another monster\'s does not', () => {
    const run = (gfx: number) => {
      const s = mkSim({ monsters: [], hp: [300, 300, 300, 300] });
      s.addMonster(mon({ x: 12, y: 11, gfx, hp: 600, maxHp: 600, awake: true }));
      s.a.setW(0x1a1e, 4);
      const seen: number[] = [];
      for (let i = 0; i < 10; i++) { s.step1([]); seen.push(s.a.w(0x1a1e)); }
      return seen;
    };
    const boss = run(0x80c5);
    expect(boss.at(-1)).toBe(2);
    expect(boss.indexOf(2)).toBeGreaterThanOrEqual(0);   // at his first act after the poke, and it stays there
    expect(run(0x80b2).every(v => v === 4)).toBe(true);
  });
  it('the vortex group A4+0x1A20 turns every tick at stage 4 only', () => {
    const s = mkSim({ monsters: [] });
    s.a.setW(0x1a1e, 4); s.a.setW(0x1a20, 2);
    s.step1([]); s.step1([]); s.step1([]);
    expect(s.a.w(0x1a20)).toBe(1);
    s.a.setW(0x1a1e, 3); s.step1([]);
    expect(s.a.w(0x1a20)).toBe(1);
  });
  it('Estoroth\'s attack: event 5 step 0 roars (two attack-table requests with key 0x0A, channels 2 / 3); another gfx or no tables: no roar note', () => {
    const roars = (gfx: number, fx: MonsterFxTables | null) => {
      const s = mkSim({ monsters: [], hp: [300, 300, 300, 300], cfg: { monsterFx: fx } });
      s.addMonster(mon({ x: 12, y: 11, gfx, hp: 600, maxHp: 600, awake: true }));
      s.a.setW(0x1a1e, 1);
      s.play(80);
      return (s.log as L[]).filter(l => l.what === 'msfx' && l.roar);
    };
    const r = roars(0x80c5, FX);
    expect(r.length).toBeGreaterThan(0);
    expect(r[0]).toMatchObject({ kind: 0, site: 0xb5b6 });
    expect(roars(0x80b2, FX).length).toBe(0);
    expect(roars(0x80c5, null).length).toBe(0);
  });
});
