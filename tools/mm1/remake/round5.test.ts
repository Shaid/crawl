/**
 * MM1 remake round 5 (docs/mm1/remake-plan.md) on the user's own files (skips cleanly without data/mm1/dosega):
 *   `mm1-remake-alldead`  the party's death runs the game's own `alldead` 0x6555 from the image: its screen, the Enter wait, `gostart` -> the main menu,
 *                         a town digit -> that town's inn (the game's own screens; the party since the last inn is lost, as in the game)
 *   `mm1-remake-delays`   the engine keeps the screen at each of the game's timed delays (frames); the presenter plays them on real time, a key skips
 *   `mm1-start-nontown`   `newGame({ screen })` starts on a non-town screen at its teleport / stairs arrival
 * Structural checks only (modes, which keys lead where, frame counts and lengths); no retail pixel or text is in this file.
 */
import { describe, expect, it, vi } from 'vitest';
import { Mm1Engine, type Mm1State, type Mm1World, type Mm1Event } from './engine';
import { haveRetail, retailFiles } from './node-files';
import { member, NPARTY } from './image';
import { Mm1Presenter } from '../../mm-classic/mm1/presenter';
import { MM1_STARTS } from '../starts';

vi.setConfig({ testTimeout: 600000 });
const have = haveRetail();
let world: Mm1World;
const W = () => (world ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const key = (st: Mm1State, k: number): Mm1Event[] => Mm1Engine.step(st, [{ kind: 'key', key: k }]);
const bad = (ev: Mm1Event[]) => ev.filter(e => e.what === 'unmodelled' || e.what === 'refused');

/** a party at 1 HP meets monsters, attacks and then only blocks: the monsters finish it */
function dieInBattle(seed: number): { st: Mm1State; ev: Mm1Event[] } {
  const st = Mm1Engine.newGame(W(), seed);
  for (let i = 0; i < st.mem.r8(NPARTY); i++) st.mem.w16(member(st.mem, i) + 0x33, 1);
  const ev: Mm1Event[] = [...Mm1Engine.step(st, [{ kind: 'encounter' }])];
  ev.push(...key(st, 0x41));
  for (let i = 0; i < 300 && ['battle', 'greeting'].includes(Mm1Engine.view(st).mode); i++) ev.push(...key(st, Mm1Engine.view(st).mode === 'greeting' ? 0x41 : 0x42));
  return { st, ev };
}

describe.skipIf(!have)('MM1 remake round 5 (retail data)', () => {
  it('alldead: a lost battle reaches the game\'s death screen, only Enter leaves it, then the main menu and a town\'s inn', () => {
    const { st, ev } = dieInBattle(99);
    expect(bad(ev)).toEqual([]);
    expect(ev.some(e => e.what === 'battle' && e.result === 'dead')).toBe(true);
    expect(ev.some(e => e.what === 'alldead')).toBe(true);
    expect(Mm1Engine.view(st)).toMatchObject({ mode: 'event', kind: 'dead' });
    for (const k of [0x20, 0x41, 0x1b]) { expect(bad(key(st, k))).toEqual([]); expect(Mm1Engine.view(st).kind).toBe('dead'); }
    expect(bad(key(st, 0x0d))).toEqual([]);
    expect(Mm1Engine.view(st)).toMatchObject({ mode: 'event', kind: 'menu' });
    expect(bad(key(st, 0x31))).toEqual([]);
    expect(Mm1Engine.view(st)).toMatchObject({ mode: 'event', kind: 'inn' });
    // the save holds the death screen's run and plays on the same
    const { st: a } = dieInBattle(99);
    const b = Mm1Engine.restore(W(), Mm1Engine.save(a));
    expect(JSON.stringify(key(b, 0x0d))).toBe(JSON.stringify(key(a, 0x0d)));
  });

  it('delays: a battle round leaves frames (the battle message delay at the start-up setting: 5 x 64 units); the victory pause is one long frame', () => {
    const st = Mm1Engine.newGame(W(), 5);
    Mm1Engine.step(st, [{ kind: 'encounter' }]);
    let seen = 0, units = new Set<number>(), won = false;
    for (let i = 0; i < 400 && ['battle', 'greeting'].includes(Mm1Engine.view(st).mode); i++) {
      const ev = key(st, Mm1Engine.view(st).mode === 'greeting' ? 0x41 : 0x41);
      expect(bad(ev).filter(e => e.what === 'unmodelled')).toEqual([]);
      for (const f of st.frames ?? []) { seen++; units.add(f.units); expect(f.planes.length).toBe(32000); }
      if (ev.some(e => e.what === 'battle' && e.result === 'won')) { won = true; break; }
    }
    expect(seen).toBeGreaterThan(0);
    expect(units.has(320)).toBe(true);
    expect(won).toBe(true);
    expect(st.frames!.some(f => f.units === 0x700 && f.via === 'machdelay')).toBe(true);
    // the engine stays turn based: nothing waits at the pause, the run went on to `draw`
    expect(Mm1Engine.view(st).kind).not.toBe('pause');
  });

  it('the presenter plays the frames on real time, then the picture as it stands; a skip ends the playback', () => {
    const st = Mm1Engine.newGame(W(), 31);
    const p = new Mm1Presenter();
    p.advance(st, 16);
    Mm1Engine.step(st, [{ kind: 'encounter' }]); key(st, 0x41);
    let n = 0;
    while (!(st.frames?.length) && n++ < 50) key(st, 0x41);
    if (!st.frames?.length) return;
    expect(p.advance(st, 0)).toBe(true);
    expect(p.playing).toBe(true);
    const total = st.frames.reduce((a, f) => a + f.units, 0) * p.msPerUnit;
    p.advance(st, total / 2);
    p.advance(st, total);
    expect(p.playing).toBe(false);
    key(st, 0x41);
    if (st.frames?.length) { p.advance(st, 0); expect(p.skip()).toBe(true); expect(p.playing).toBe(false); }
    p.msPerUnit = 0; key(st, 0x42); p.advance(st, 0); expect(p.playing).toBe(false);
  });

  it('non-town start: a screen with a recorded arrival starts there; a town screen keeps the inn exit\'s square', () => {
    for (const scr of [7, 12, 34]) {
      const st = Mm1Engine.newGame(W(), 3, { screen: scr });
      const v = Mm1Engine.view(st);
      expect(v.pose.screen).toBe(scr);
      if (v.mode === 'explore') expect([v.pose.x, v.pose.y]).toEqual([MM1_STARTS[scr].x, MM1_STARTS[scr].y]);
    }
    const t = Mm1Engine.view(Mm1Engine.newGame(W(), 3, { screen: 0 }));
    expect([t.pose.screen, t.pose.x, t.pose.y]).toEqual([0, 8, 3]);
  });
});
