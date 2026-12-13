/**
 * The inn and the screen loads as TypeScript (inn.ts, load.ts) against the image (`mm1Oracle.image`), command by command from a new game at the main menu: events,
 * memory, video, frames, the view, the key wait, the roster file, the clock (offset constant to under one instruction). Needs the user's files.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { W, have, withImage, digest, clock, K, play as play0 } from './ml-parity';
import { diffRuns } from './image';
import { innCover, innDbg, INN_WAITS } from './inn';
import { loadCover } from './load';
import { MENU_WAITS } from './menu';

// audit 2026-12-13: each case runs the image and the ports side by side (6-11 s on a shared machine); the 5 s default timed out under the full suite
vi.setConfig({ testTimeout: 120000 });

beforeEach(() => new Promise<void>(r => setImmediate(r)));

const M = { menu: true } as const;
const E = 0x1b, X = 0x58;
const play = (seed: number, o: object, cmds: Mm1Cmd[], prep?: (st: Mm1State) => void) =>
  play0(seed, o as { menu: true }, cmds, prep && (st => { prep(st); if (st.event && !st.event.ml) st.event.snap = diffRuns(st.mem, st.world.base); }));
const townOf = (st: Mm1State, s: number) => st.mem.r8(0x45e8 + s);
/** every roster record to town t (and slot 17 to none) */
const allTo = (t: number) => (st: Mm1State) => { for (let i = 0; i < 0x12; i++) st.mem.w8(0x45e8 + i, i === 17 ? 0 : t); };

describe.runIf(have)('the inn as TypeScript equals the image run', () => {
  it('town 1: ignored keys, a record\'s sheet and back, members added (Ctrl+letter) and dropped, a full party, X with nobody, X out to the town, steps there', () => {
    const add = (n: number, p = 1) => K(n, p);
    const { a } = play(601, M, [K(0x31, 2), K(0x7a), K(0x5b), K(0x30), K(0x41, 3), K(0x51), K(E, 2), K(0x42), K(E), K(X, 1),
      add(1), add(2, 3), add(3), add(2), add(4), add(5), add(6), add(7), add(8), add(9), add(0x10), K(0x00), add(2), add(1), add(1),
      K(X, 4), { kind: 'move', dir: 'forward', polls: 2 }, { kind: 'turn', dir: 'left', polls: 1 }, { kind: 'move', dir: 'forward', polls: 5 }], allTo(1));
    expect(a.mode === 'explore' || a.mode === 'event').toBe(true);
    expect(a.event?.ml === undefined || a.event?.kind !== 'inn').toBe(true);
  });
  it('each town\'s inn exit: the start square, the facing helper, the screen load and the arrival (towns 1..5)', () => {
    for (let t = 1; t <= 5; t++) {
      const { a, events } = play(610 + t, M, [K(0x30 + t, 2), K(1, 1), K(2), K(X, 3), K(0x0d, 1)], allTo(t));
      expect(a.event?.kind).not.toBe('inn');
      expect(events).toContain('screen');
      expect(events).toContain('moved');
    }
  });
  it('a town with nobody: innoone, ignored keys, Esc to the main menu; view all with an empty roster: innoone in the menu\'s run', () => {
    const { a } = play(620, M, [K(0x33, 2), K(0x41), K(0x0d, 2), K(E, 1)], allTo(1));
    expect(a.event?.waitAt).toBe(MENU_WAITS.menu);
    const b = play(621, M, [K(0x56, 2), K(0x20), K(E)], st => { for (let i = 0; i < 0x12; i++) st.mem.w8(0x45e8 + i, 0); });
    expect(b.a.event?.waitAt).toBe(MENU_WAITS.menu);
  });
  it('Esc at the roster goes to the main menu; a second visit lists the party kept; town 2 with two columns', () => {
    const { a } = play(630, M, [K(0x32, 1), K(1), K(3), K(E, 2), K(0x32, 1), K(2), K(X, 2)], st => { allTo(2)(st); });
    expect(townOf(a, 0)).toBe(2);
  });
  it('the inn from a new game ({ inn: true }) and a save at each inn wait loads on both paths and plays on equally', () => {
    const r0 = play(640, { inn: true, town: 2 }, [K(1, 2), K(X, 2)], allTo(2));
    expect(r0.a.mode).not.toBe('over');
    for (const [seed, keys] of [[641, [K(0x31)]], [642, [K(0x31), K(0x41)]], [643, [K(0x33)]]] as [number, Mm1Cmd[]][]) {
      const prep = seed === 643 ? allTo(1) : allTo(1);
      const { a, b } = play(seed, M, keys, prep);
      expect(a.event?.ml).toBeDefined();
      const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
      const pairs: [Mm1State, Mm1State][] = [[Mm1Engine.restore(W(), sa), withImage(() => Mm1Engine.restore(W(), sb))], [Mm1Engine.restore(W(), sb), withImage(() => Mm1Engine.restore(W(), sb))]];
      for (const [x, y] of pairs) {
        for (const c of [K(0x20, 2), K(E), K(0x31), K(1), K(X)]) {
          const ex = Mm1Engine.step(x, [c]), ey = withImage(() => Mm1Engine.step(y, [c]));
          expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
          expect(digest(x)).toEqual(digest(y));
        }
      }
    }
  });
  it('the inn reached from an inn cell (the overlay\'s `retfmaze` stops at `town`): its registers and stack carried, add, X out; Esc to the main menu', () => {
    const goto = { kind: 'goto', x: 8, y: 3, facing: 2 } as Mm1Cmd;
    const { a, events } = play(660, { town: 1 }, [goto, K(0x59, 2), K(1), K(2, 1), K(X, 2), K(0x0d, 1)]);
    expect(events).toContain('screen');
    expect(a.event?.kind).not.toBe('inn');
    const r = play(661, { town: 1 }, [goto, K(0x59, 2), K(E, 1), K(0x31, 2)]);
    expect(r.a.event?.waitAt).toBe(INN_WAITS.roster);
  });
  it('every branch of inn.ts and load.ts was taken (run the file whole)', () => {
    for (const k of ['town', 'innoone', 'nooneEsc', 'nooneIgnored', 'list', 'listRow', 'listIn', 'listWrap', 'listCol2', 'listNobody', 'listFull', 'rosterEsc', 'rosterIgnored', 'rosterSheet',
      'drop', 'add', 'addFull', 'sheetIgnored', 'sheetEsc', 'exitNobody', 'exit'])
      expect(innCover[k] ?? 0, k).toBeGreaterThan(0);
    for (const k of ['loadmaze', 'innLoad']) expect(loadCover[k] ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: one more instruction in the list loop changes the clock against the image path, the memory stays equal', () => {
    const a = Mm1Engine.newGame(W(), 650, M), b = withImage(() => Mm1Engine.newGame(W(), 650, M));
    const d0 = clock(a) - clock(b);
    innDbg.extra = { at: 0x6122, n: 1 };
    try { Mm1Engine.step(a, [K(0x31, 2)]); withImage(() => Mm1Engine.step(b, [K(0x31, 2)])); } finally { innDbg.extra = undefined; }
    expect(digest(a).ds).toBe(digest(b).ds);
    expect(a.event?.waitAt).toBe(INN_WAITS.roster);
    expect(Math.abs(clock(a) - clock(b) - d0)).toBeGreaterThan(1);
  });
});
