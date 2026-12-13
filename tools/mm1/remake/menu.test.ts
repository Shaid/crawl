/**
 * The main menu and view all as TypeScript (menu.ts) against the image (`mm1Oracle.image`), command by command from a new game at the main menu: events,
 * memory, video, frames, the view, the key wait, the roster file, the clock (offset constant to under one instruction). Needs the user's files.
 * No name is typed from the game: renames use made-up letters and are compared structurally.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { W, have, withImage, digest, clock, K, play as play0 } from './ml-parity';
import { diffRuns } from './image';
import { menuCover, menuDbg, MENU_WAITS } from './menu';

// audit 2026-12-13: each case runs the image and the ports side by side (6-11 s on a shared machine); the 5 s default timed out under the full suite
vi.setConfig({ testTimeout: 120000 });

// a macrotask before each test: the worker answers vitest's RPC between long synchronous tests (else `Timeout calling "onTaskUpdate"` once a
// file's consecutive synchronous tests pass 60 s; port-parity.test reproduced it alone)
beforeEach(() => new Promise<void>(r => setImmediate(r)));

const M = { menu: true } as const;
const N = 0x0e, D = 0x04, E = 0x1b, CR = 0x0d, BS = 0x08;
/** the image path waits inside an event run replayed from its snapshot: a test's change to memory goes into that snapshot too */
const play = (seed: number, o: typeof M, cmds: Mm1Cmd[], prep?: (st: Mm1State) => void) =>
  play0(seed, o, cmds, prep && (st => { prep(st); if (st.event && !st.event.ml) st.event.snap = diffRuns(st.mem, st.world.base); }));
const towns = (st: Mm1State) => { const t: number[] = []; for (let i = 0; i < 0x12; i++) t.push(st.mem.r8(0x45e8 + i)); return t; };

describe.runIf(have)('the main menu and view all as TypeScript equal the image run', () => {
  it('the menu: ignored keys (junk, 0, 6, lower case), view all and back, a town digit goes to the inn (inn.ts)', () => {
    const { a } = play(501, M, [K(0x41, 2), K(0x30, 3), K(0x36, 1), K(0x7a, 4), K(0x56, 2), K(E, 1), K(0x76, 2), K(E), K(0x32, 3)]);
    expect(a.event?.kind).toBe('inn');
    expect(a.event?.ml).toBeDefined();
  });
  it('view all: the list, ignored letters, each record\'s sheet, Esc back, a record with no class word', () => {
    const { a } = play(502, M, [K(0x56, 2), K(0x40), K(0x5a, 2), K(0x41, 3), K(0x51), K(E, 2), K(0x42, 1), K(E), K(0x43), K(E), K(E, 2)], st => {
      // a class byte out of range on the second listed record
      const t = towns(st); let k = 0;
      for (let i = 0; i < 0x12; i++) if (t[i] && ++k === 2) st.mem.w8(0x3cfa + 0x7f * i + 0x14, 9);
    });
    expect(a.event?.waitAt).toBe(MENU_WAITS.menu);
  });
  it('rename: ignored keys, letters, Backspace starting again, Esc, Enter, fifteen letters; the roster file written', () => {
    const letters = [0x51, 0x58, 0x20, 0x5a, 0x4a].map(k => K(k, 1));
    const { a } = play(503, M, [K(0x56, 2), K(0x41, 1), K(N, 2), K(0x7b), K(0x10), ...letters, K(BS), K(0x4b), K(E), K(N), ...letters, K(CR, 2), K(N, 1), ...Array.from({ length: 15 }, (_, i) => K(0x41 + i, i % 3)), K(E), K(E)]);
    expect(a.event?.waitAt).toBe(MENU_WAITS.menu);
  });
  it('delete: N keeps the record, Y clears it and its town byte; deleting every record leaves an empty roster (innoone, inn.ts)', () => {
    const { a } = play(504, M, [K(0x56, 2), K(0x41, 1), K(D, 2), K(0x4e), K(D), K(0x59, 3), K(E)]);
    expect(a.event?.waitAt).toBe(MENU_WAITS.menu);
    // two records only, both deleted: the last view all finds the roster empty
    const r = play(505, M, [K(0x56), K(0x41), K(D), K(0x59), K(0x41), K(D), K(0x59, 2)], st => {
      const t = towns(st); let k = 0; for (let i = 0; i < 0x12; i++) if (t[i] && ++k > 2) st.mem.w8(0x45e8 + i, 0);
    });
    expect(towns(r.a).every(v => v === 0)).toBe(true);
    expect(r.a.event?.ml).toBeDefined();
  });
  it('view all with an empty roster goes to innoone; C goes to creation (both TypeScript: inn.ts, create.ts)', () => {
    play(506, M, [K(0x56, 2)], st => { for (let i = 0; i < 0x12; i++) st.mem.w8(0x45e8 + i, 0); });
    const { a } = play(507, M, [K(0x43, 2)]);
    expect(a.event?.ml).toBeDefined();
  });
  it('a save at each menu wait loads on both paths and plays on equally', () => {
    for (const [seed, keys] of [[510, []], [511, [K(0x56)]], [512, [K(0x56), K(0x41)]], [513, [K(0x56), K(0x41), K(N)]], [514, [K(0x56), K(0x41), K(D)]]] as [number, Mm1Cmd[]][]) {
      const { a, b } = play(seed, M, keys);
      expect(a.event?.ml).toBeDefined();
      const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
      const pairs: [Mm1State, Mm1State][] = [[Mm1Engine.restore(W(), sa), withImage(() => Mm1Engine.restore(W(), sb))], [Mm1Engine.restore(W(), sb), withImage(() => Mm1Engine.restore(W(), sb))]];
      for (const [x, y] of pairs) {
        for (const c of [K(0x58, 2), K(0x41), K(E), K(E)]) {
          const ex = Mm1Engine.step(x, [c]), ey = withImage(() => Mm1Engine.step(y, [c]));
          expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
          expect(digest(x)).toEqual(digest(y));
        }
      }
    }
  });
  it('every branch of menu.ts was taken (run the file whole)', () => {
    for (const k of ['menu', 'create', 'viewall', 'menuIgnored', 'town', 'viewList', 'viewEmpty', 'viewRow', 'viewNoClass', 'viewEsc', 'viewIgnored', 'viewSheet', 'sheetEsc', 'rename', 'delete', 'sheetIgnored', 'nameEsc', 'nameBack', 'nameIgnored', 'nameChar', 'nameFull', 'nameEnter', 'delNo', 'delYes'])
      expect(menuCover[k] ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: one more instruction in the list loop changes the clock against the image path, the memory stays equal', () => {
    const a = Mm1Engine.newGame(W(), 520, M), b = withImage(() => Mm1Engine.newGame(W(), 520, M));
    const d0 = clock(a) - clock(b);
    menuDbg.extra = { at: 0x5d23, n: 1 };
    try { Mm1Engine.step(a, [K(0x56, 2)]); withImage(() => Mm1Engine.step(b, [K(0x56, 2)])); } finally { menuDbg.extra = undefined; }
    expect(digest(a).ds).toBe(digest(b).ds);
    expect(Math.abs(clock(a) - clock(b) - d0)).toBeGreaterThan(1);
  });
});
