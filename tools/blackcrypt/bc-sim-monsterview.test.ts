import { describe, it, expect } from 'vitest';
import { mkSim, mon } from './bc-sim-fixtures';
import { OBJ } from './rules-spell9';
import { executeAction } from './rules-action';

// game-rules 34: the attack pose S.b0A in the unified world (+0xA586 sets it, event 5 +0xB486 steps it, harness in rules-monsterview.test.ts) and the wipe notes of the
// other callers of +0x237E0 (code: the death routine, TELEPORT, the action executor's ops 0x15 / 0x1E, a monster opening a door in sight, the door click without a slide).
type L = { tick: number; what: string; [k: string]: unknown };
const wipes = (log: L[]) => log.filter(l => l.what === 'wipe');

/** the S.b0A trace of monster P over n ticks */
function poseTrace(gfx: number, n = 120) {
  const s = mkSim({ monsters: [], hp: [200, 200, 200, 200] });
  const P = s.addMonster(mon({ x: 12, y: 11, gfx, hp: 400, maxHp: 400, awake: true }));
  const S = OBJ(s.a.w(OBJ(P) + 0x10)), trace: number[] = [];
  for (let i = 0; i < n; i++) { s.step1([]); trace.push(s.a.b(S + 0xa)); }
  return { s, trace, hits: (s.log as L[]).filter(l => l.what === 'monster-hit' || (l.what === 'msfx' && l.kind === 0)).map(l => l.tick) };
}

describe('the attack pose in the world (game-rules 34.3)', () => {
  it('a melee attack sets S.b0A = 1; event 5 two ticks later ends it (a plain gfx)', () => {
    const { trace } = poseTrace(0x80b2);
    const i = trace.indexOf(1);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(trace.slice(i, i + 3)).toEqual([1, 1, 0]);
    expect(trace.some(v => v > 1)).toBe(false);
  });
  it('gfx 0x80B3 steps 1 -> 2 -> 1 -> 0, two ticks each', () => {
    const { trace } = poseTrace(0x80b3);
    const i = trace.indexOf(1);
    expect(trace.slice(i, i + 7)).toEqual([1, 1, 2, 2, 1, 1, 0]);
  });
  it('null control: a monster that never reaches the party never takes the pose', () => {
    const s = mkSim({ monsters: [] });
    const P = s.addMonster(mon({ x: 17, y: 12, gfx: 0x80b3, awake: false }));
    s.play(60);
    expect(s.a.b(OBJ(s.a.w(OBJ(P) + 0x10)) + 0xa)).toBe(0);
  });
});

describe('the other callers of the view wipe (game-rules 34.6)', () => {
  it('a kill: two fast wipes (the grey copy, then the square without the monster), the first carrying the monster', () => {
    const s = mkSim({ monsters: [{ x: 12, y: 11, hp: 1, maxHp: 40 }], weapon: { gfx: 0x2c } });
    for (let i = 0; i < 40 && !(s.log as L[]).some(l => l.what === 'monster-dead'); i++) s.step1([{ kind: 'attack', char: 0 }]);
    const w = wipes(s.log as L[]);
    expect(w.map(l => [l.d0, l.cause])).toEqual([[1, 'dying'], [1, 'death']]);
    expect(w[0].ghost).toMatchObject({ x: 12, y: 11, gfx: 0x80b3, b0b: 4 });
  });
  it('the action executor: op 0x15 on the same map one slow wipe, with a map none; op 0x1E a wipe to black, then one to the new square', () => {
    const run = (op: number, v: number) => {
      const s = mkSim({ monsters: [] }); const r = 0x836 + 8 * 3;
      s.a.setB(r, op); s.a.setB(r + 2, 14); s.a.setB(r + 3, 11); s.a.setB(r + 6, v);
      const notes: [number, boolean | undefined][] = [];
      executeAction(s.a, s.rng, s.t.statBonusT1, 3, { scan: () => {}, stairs: () => {}, wipe: (d0, black) => notes.push([d0, black]) });
      return notes;
    };
    expect(run(0x15, 0)).toEqual([[0, undefined]]);
    expect(run(0x15, 2)).toEqual([]);
    expect(run(0x1e, 3)).toEqual([[0, true], [0, undefined]]);
    expect(run(0x1f, 3)).toEqual([]);   // null control: the ramp alone
  });
  it('the door click: the slide on a plain map, the slow wipe where the game skips it (A4+0x1E5C = 5), none on a dark square', () => {
    const click = (map: number, dark: boolean) => {
      const s = mkSim({ monsters: [] });
      s.structure(12, 11, { b5: 0x11, wE: 0 });
      s.a.setW(0x1e5c, map);
      if (dark) s.mw.setCell(11, 11, (s.mw.cell(11, 11) | 0x20000000) >>> 0);
      s.command({ kind: 'openDoor' });
      return wipes(s.log as L[]).map(l => l.cause);
    };
    expect(click(1, false)).toEqual([]);
    expect(click(5, false)).toEqual(['door']);
    expect(click(5, true)).toEqual([]);
  });
});
