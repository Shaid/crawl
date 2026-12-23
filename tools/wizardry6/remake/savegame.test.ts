/**
 * The game's saved game in the engine (game-rules section 38): the options menu's DISK items write it, quitting returns to the party menu, resume
 * reads it back. On the user's own files (skipped without them). The two routines are compared with the game in `__tests__/savegame.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { A4, L2_BASE, L2_STRIDE } from './image';
import { levelCache, makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { saveSize } from '../savegame';

const have = haveRetail() && haveLevels();
const P = (i: number) => A4 - 17922 + i * 0x1b0;

describe.skipIf(!have)('save and resume in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const whats = (ev: W6Event[]) => ev.map(e => e.what);
  const centre = (r: number[]) => ({ x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 });
  const opt = (st: W6State, k: number) => run(st, { kind: 'menuClick', ...centre(E.view(st).options!.wait!.regions[k]!) });
  const menu = (st: W6State, k: number) => run(st, { kind: 'menuClick', ...centre(E.view(st).create!.wait!.regions[k]!) });
  /** DISK item k of the shown ones: 0 save, 1 save and leave, 2 leave */
  const disk = (st: W6State, k: number): W6Event[] => { run(st, { kind: 'options' }); opt(st, 7); return opt(st, k); };
  /** the party menu's resume item: with an empty party the shown items end with resume, training and the two quit items */
  const resume = (st: W6State) => menu(st, E.view(st).create!.wait!.regions.length - 4);
  const party = (st: W6State) => E.view(st).party.map(p => [p.name, p.hp, p.gold, p.xp]);
  const played = (): W6State => {
    const st = E.newGame(world, 5, { start: 'stub' });
    st.m.w16(P(0) + 24, 3);
    st.m.w8(levelCache.sec2(st.pose.level) + 7, st.m.u8(levelCache.sec2(st.pose.level) + 7) ^ 1);   // a changed maze byte
    st.m.w16(A4 - 29902, 0x0107);                                                                      // sound setting 1, delay 7
    for (const by of [1, 1] as const) run(st, { kind: 'turn', by });
    return st;
  };

  it('DISK save keeps the file in the state and reports it; the game goes on', () => {
    const st = played();
    const ev = disk(st, 0);
    expect(whats(ev)).toContain('saved');
    expect(whats(ev)).not.toContain('not-ported');
    expect(st.mode).toBe('explore');
    expect(Buffer.from(st.disk!, 'base64').length).toBe(saveSize(E.view(st).party.length));
    expect(E.restore(world, E.save(st)).disk).toBe(st.disk);
  });

  it('save and leave goes back to the party menu; resume restores the party, the place, the level and its changes', () => {
    const st = played();
    const before = { party: party(st), pose: { ...st.pose }, byte: st.m.u8(L2_BASE + st.pose.level * L2_STRIDE + 7), clock: E.view(st).clock };
    const ev = disk(st, 1);
    expect(whats(ev)).toEqual(expect.arrayContaining(['saved', 'quit']));
    expect(st.mode).toBe('create');
    expect(E.view(st).party.length).toBe(0);
    st.m.w8(L2_BASE + before.pose.level * L2_STRIDE + 7, 0);
    st.m.w16(A4 - 29902, 0x0203);                      // the configuration in memory is kept over the file's
    const back = resume(st);
    expect(whats(back)).toContain('resumed');
    expect(st.mode).toBe('explore');
    expect(party(st)).toEqual(before.party);
    expect(st.pose).toEqual(before.pose);
    expect(E.view(st).clock).toBe(before.clock + 1);   // the first pass of the exploration loop
    expect(st.m.u8(L2_BASE + before.pose.level * L2_STRIDE + 7)).toBe(before.byte);
    expect(st.m.u16(A4 - 29902)).toBe(0x0203);
  });

  it('the file alone (the shell’s title store) resumes in a new game', () => {
    const a = played();
    disk(a, 0);
    const b = E.newGame(world, 9);
    expect(whats(run(b, { kind: 'disk', data: a.disk! }))).toEqual([]);
    expect(whats(resume(b))).toContain('resumed');
    expect(party(b)).toEqual(party(a));
    expect(b.pose).toEqual(a.pose);
  });

  it('leaving without saving keeps the old file; resume without one says so and stays', () => {
    const st = played();
    disk(st, 2);
    expect(st.disk ?? null).toBeNull();
    const ev = resume(st);
    expect(ev.find(e => e.what === 'message')?.id).toBe(0x8d2);
    expect(st.mode).toBe('create');
    expect(whats(run(st, { kind: 'disk', data: Buffer.alloc(100).toString('base64') }))).toContain('refused');
  });
});

describe.skipIf(!have)('rest in the engine', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(), 'amiga') as W6World) : (undefined as never);
  /** the options menu's REST item */
  const open = (paced: boolean) => {
    const st = E.newGame(world, 5, { start: 'stub' });
    E.step(st, [{ kind: 'options', paced }]);
    const at = (k: number) => { const r = E.view(st).options!.wait!.regions[k]!; return E.step(st, [{ kind: 'menuClick', x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 }]); };
    return { st, at };
  };
  const restItem = () => {
    for (let k = 0; k < 9; k++) {
      const { st, at } = open(false);
      if (k < E.view(st).options!.wait!.regions.length && at(k).some(e => e.what === 'camp')) return k;
    }
    throw new Error('no rest item');
  };

  it('runs through at once unless paced', () => {
    const k = restItem(), { st, at } = open(false), t = E.view(st).clock;
    at(k);
    expect(st.mode).not.toBe('options');
    expect(E.view(st).clock).toBeGreaterThan(t);
  });
  it('paced: waits, loses other input, and ends where the player ended it; the wait survives a save', () => {
    const k = restItem(), { st, at } = open(true), t = E.view(st).clock;
    at(k);
    expect(E.view(st).options!.wait!.kind).toBe('rest');
    E.step(st, [{ kind: 'menuKey', key: 0x41 }]);
    expect(E.view(st).options!.wait!.kind).toBe('rest');
    const again = E.restore(world, E.save(st));
    E.step(again, [{ kind: 'restEnd', at: 60 }]);
    expect(again.mode).not.toBe('options');
    expect(E.view(again).clock - t).toBeGreaterThan(0);
    E.step(st, [{ kind: 'restEnd', at: -1 }]);
    expect(E.view(st).clock - t).toBeGreaterThan(E.view(again).clock - t);
  });
});
