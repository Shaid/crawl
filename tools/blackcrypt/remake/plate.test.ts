/**
 * The typed-answer plates in the engine (rules-plate.ts, game-rules 38), on the user's own levels: skipped without data. No answer is known here: the lines typed are made up and wrong,
 * and a right answer is played through a made-up matcher.
 */
import { describe, it, expect } from 'vitest';
import { haveLongPlay, loadWorld } from './longplay';
import { BcEngine, type BcCmd, type BcState } from './engine';
import { BcUi, plateChar } from './ui';
import { OBJ } from '../rules-spell9';

const have = haveLongPlay(), world = have ? await loadWorld() : null;
const at = (map: number, x: number, y: number, match?: (n: number, s: string) => boolean): BcState => BcEngine.newGame(match ? { ...world!, rules: { ...world!.rules, plateMatch: match } } : world!, 5, { map, pose: { x, y, facing: 0 } });
const type = (st: BcState, s: string) => { for (const key of s) BcEngine.step(st, [{ kind: 'plateKey', key }]); };
const run = (st: BcState, c: BcCmd) => BcEngine.step(st, [c]).map(e => e.what);
/** is the field on the square off (word +0xA = 1, action 0x22)? */
const off = (st: BcState, x: number, y: number) => BcEngine.entitiesAt(st, x, y).filter(e => !e.monster && e.raw[5] === 0x10).map(e => e.raw[0xb]);
const hp = (st: BcState) => BcEngine.view(st).party.map(p => p.hp).reduce((a, b) => a + b, 0);

describe.skipIf(!have)('typed-answer plates', () => {
  // plate square, and the square of the field its action switches off
  for (const [map, x, y, fx, fy] of [[1, 47, 22, 48, 23], [4, 57, 9, 58, 10], [12, 21, 18, 20, 17]]) it(`level ${map}: the manual is not asked, a click opens the way`, () => {
    const st = at(map, x, y);
    expect(off(st, fx, fy)).toEqual([0]);
    expect(run(st, { kind: 'plate' })).toContain('plate-right');
    expect(BcEngine.view(st).plate).toBeNull();
    expect(off(st, fx, fy)).toEqual([1]);
    expect(run(st, { kind: 'plate' })).not.toContain('plate-right');   // once
  });
  for (const [map, x, y] of [[3, 7, 12], [3, 37, 22], [3, 41, 22], [7, 5, 25]]) it(`level ${map} (${x}, ${y}): the riddle is asked; a wrong line hurts, a right one solves it, Esc and a click leave`, () => {
    const st = at(map, x, y); run(st, { kind: 'plate' });
    expect(BcEngine.view(st).plate).toMatchObject({ leave: true, typed: '' });
    type(st, 'ZZQ'); expect(BcEngine.view(st).plate!.typed).toBe('ZZQ');
    run(st, { kind: 'turn', by: 1 }); expect(BcEngine.view(st).pose.facing).toBe(0);   // the line owns the input
    const back = BcEngine.restore(world!, BcEngine.save(st)); expect(BcEngine.view(back).plate).toMatchObject({ leave: true, typed: '' });   // the line itself is not saved
    const before = hp(st), what = run(st, { kind: 'plateKey', key: '\r' });
    expect(what).toContain('plate-wrong'); expect(hp(st)).toBeLessThan(before); expect(BcEngine.view(st).plate).toBeNull();
    expect(JSON.stringify(st.sim.log)).not.toContain('ZZQ');
    for (const c of [{ kind: 'plateKey', key: '\x1b' }, { kind: 'plateClick' }] as BcCmd[]) { run(st, { kind: 'plate' }); expect(BcEngine.view(st).plate).not.toBeNull(); expect(run(st, c)).toContain('plate-left'); }
    const s2 = at(map, x, y, (_, s) => s === 'MADE UP'), id = BcEngine.entitiesAt(s2, x, y).find(e => !e.monster && e.raw[5] === 0x21)!.id;
    run(s2, { kind: 'plate' }); type(s2, 'MADE UP');
    expect(run(s2, { kind: 'plateKey', key: '\r' })).toContain('plate-right');
    expect(s2.sim.a.b(OBJ(id) + 7)).toBe(0);
  });
  it('without the generated strings a riddle is not asked', () => {
    const st = BcEngine.newGame({ ...world!, rules: { ...world!.rules, plateMatch: undefined } }, 5, { map: 7, pose: { x: 5, y: 25, facing: 0 } });
    expect(run(st, { kind: 'plate' })).toContain('plate-no-text'); expect(BcEngine.view(st).plate).toBeNull();
  });
  it('the keyboard belongs to the line while it is up', () => {
    const st = at(7, 5, 25), ui = new BcUi({ lists: null, tickMs: 160 }); run(st, { kind: 'plate' });
    const v = BcEngine.view(st);
    expect(ui.key('KeyW', v, false, 'w')!.cmds).toEqual([{ kind: 'plateKey', key: 'W' }]);
    expect(ui.key('Escape', v)!.cmds).toEqual([{ kind: 'plateKey', key: '\x1b' }]);
    expect(ui.key('F1', v)!.cmds).toEqual([]);
    expect(ui.pointer(10, 10, 'left', v, []).cmds).toEqual([{ kind: 'plateClick' }]);
  });
});
it('a key gives the character of the player\'s layout, else of its place', () => {
  expect([plateChar('KeyQ', 'a'), plateChar('KeyQ'), plateChar('Digit7'), plateChar('Space', ' '), plateChar('Enter', 'Enter'), plateChar('Minus', '-'), plateChar('ShiftLeft', 'Shift')]).toEqual(['A', 'Q', '7', ' ', '\r', null, null]);
});
