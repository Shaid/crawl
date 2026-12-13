/**
 * Character creation as TypeScript (create.ts) against the image (`mm1Oracle.image`), command by command from a new game at the main menu: events, memory, video,
 * frames, the view, the key wait, the roster file, the clock (offset constant to under one instruction). Needs the user's files.
 * Names are made up by the test (letters and punctuation), never read from the game; the stats are set in memory by each case (test data).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State } from './engine';
import { W, have, withImage, digest, clock, K } from './ml-parity';
import { diffRuns } from './image';
import { createCover, createDbg, CREATE_WAITS } from './create';
import { MENU_WAITS } from './menu';

// audit 2026-12-13: each case runs the image and the ports side by side (6-11 s on a shared machine); the 5 s default timed out under the full suite
vi.setConfig({ testTimeout: 120000 });

beforeEach(() => new Promise<void>(r => setImmediate(r)));

const M = { menu: true } as const;
const E = 0x1b, CR = 0x0d, BS = 0x08, C = 0x43, Y = 0x59, N = 0x4e;
type Item = Mm1Cmd | ((st: Mm1State) => void);
/** both paths from the main menu; a function item changes both memories (and the image path's snapshot) at that point */
function go(seed: number, items: Item[]) {
  const a = Mm1Engine.newGame(W(), seed, M), b = withImage(() => Mm1Engine.newGame(W(), seed, M));
  const d0 = clock(a) - clock(b);
  for (const [i, c] of items.entries()) {
    if (typeof c === 'function') {
      for (const st of [a, b]) { c(st); if (st.event && !st.event.ml) st.event.snap = diffRuns(st.mem, st.world.base); }
      continue;
    }
    const ea = Mm1Engine.step(a, [c]), eb = withImage(() => Mm1Engine.step(b, [c]));
    expect(JSON.stringify(ea), `seed ${seed} events at ${i}`).toBe(JSON.stringify(eb));
    expect(digest(a), `seed ${seed} state at ${i}`).toEqual(digest(b));
    expect(Math.abs(clock(a) - clock(b) - d0), `seed ${seed} clock offset at ${i}`).toBeLessThan(1);
    expect(JSON.stringify(a.clips?.plays ?? []), `seed ${seed} sounds at ${i}`).toBe(JSON.stringify(b.clips?.plays ?? []));
  }
  return { a, b };
}
/** the rolled stats (intellect, might, personality, endurance, speed, accuracy, luck) and every class allowed */
const stats = (s: number[]) => (st: Mm1State) => { s.forEach((v, i) => { st.mem.w8(0x239b + i, v); st.mem.w8(0x23a2 + i, v); }); for (let i = 0; i < 6; i++) st.mem.w8(0x23bd + i, 0x17); };
const townBytes = (v: (i: number) => number) => (st: Mm1State) => { for (let i = 0; i < 0x12; i++) st.mem.w8(0x45e8 + i, v(i)); };
const name = (s: string) => [...s].map((c, i) => K(c.charCodeAt(0), i % 3));
/** class k, race, alignment, sex, a made-up name, Y */
const whole = (cls: number, race: number, align: number, sex: number, nm: string): Item[] => [K(0x30 + cls, 1), K(0x30 + race, 2), K(0x30 + align), K(0x30 + sex, 1), ...name(nm), K(CR), K(Y, 2)];

describe.runIf(have)('character creation as TypeScript equals the image run', () => {
  it('the class wait: ignored keys, Enter rolls again, a class the stats do not allow, Esc to the main menu', () => {
    const { a } = go(701, [K(C, 2), K(0x30), K(0x37), K(0x41, 3), K(CR, 1), K(CR, 4), K(CR), (st: Mm1State) => { for (let i = 0; i < 5; i++) st.mem.w8(0x23bd + i, 0); }, K(0x31), K(0x35), K(E, 2)]);
    expect(a.event?.waitAt).toBe(MENU_WAITS.menu);
  });
  it('a full roster: cp1\'s line, no class taken; a roster that fills before Y goes back to the main menu', () => {
    go(702, [townBytes(() => 1), K(C, 2), K(0x36), K(E)]);
    const { a } = go(703, [townBytes(i => (i < 17 ? 1 : 0)), K(C, 2), stats([10, 10, 10, 10, 10, 10, 10]), K(0x36, 1), K(0x31), K(0x31), K(0x31), ...name('QZ'), K(CR), townBytes(() => 1), K(Y)]);
    expect(a.event?.waitAt).toBe(MENU_WAITS.menu);
  });
  it('every class, race, alignment and sex saved; hit points and armour class by endurance and speed, spell points by the stat', () => {
    // [stats, class, race, align, sex]: endurance 19 / 17 / 15 / 13 / 4 / 6 / 10 and speed 19 / 17 / 15 / 13 / 10 across the cases (after the race's changes)
    const cases: [number[], number, number, number, number][] = [
      [[20, 20, 20, 20, 20, 20, 20], 1, 1, 1, 1], [[18, 18, 18, 18, 18, 18, 18], 2, 2, 2, 2], [[16, 16, 16, 16, 16, 16, 16], 3, 3, 3, 1],
      [[14, 14, 14, 14, 14, 14, 14], 4, 4, 1, 2], [[12, 12, 12, 5, 12, 12, 12], 5, 5, 2, 1], [[13, 13, 13, 7, 13, 13, 13], 6, 1, 3, 2],
      [[19, 12, 17, 11, 9, 12, 12], 4, 1, 1, 1], [[15, 12, 12, 3, 12, 12, 12], 5, 1, 2, 2], [[11, 11, 13, 13, 11, 11, 11], 4, 2, 3, 1],
    ];
    cases.forEach(([s, cls, race, align, sex], i) => {
      const nm = 'QX' + String.fromCharCode(0x41 + i);
      const { a } = go(710 + i, [K(C, 2), stats(s), ...whole(cls, race, align, sex, nm)]);
      expect(a.event?.waitAt).toBe(CREATE_WAITS.cls);
      // the record written (the roster file the engine keeps): the made-up name, class, race, alignment, sex in their fields
      const ros = Uint8Array.from(atob(a.roster), c => c.charCodeAt(0));
      const slot = [...Array(0x12).keys()].find(k => String.fromCharCode(...ros.subarray(0x7f * k, 0x7f * k + nm.length)) === nm);
      expect(slot, nm).toBeDefined();
      const rec = ros.subarray(0x7f * slot!);
      expect([rec[0x14], rec[0x13], rec[0x11], rec[0x10], rec[0x24], rec[0x25]]).toEqual([cls, race, align, sex, 1, 0x12]);
    });
  });
  it('race, alignment, sex: ignored keys and Esc (restart: the rolled stats back, the class wait); the name line: Backspace, ignored keys, lower case, punctuation, empty Enter, fifteen characters', () => {
    go(720, [K(C, 2), stats([12, 12, 12, 12, 12, 12, 12]), K(0x36), K(0x30), K(0x36), K(E, 1), K(0x36), K(0x32), K(0x30), K(0x34), K(E), K(0x36), K(0x31), K(0x31), K(0x30), K(0x33), K(E), K(E)]);
    go(721, [K(C, 2), stats([12, 12, 12, 12, 12, 12, 12]), K(0x36), K(0x31), K(0x31), K(0x31), K(CR), ...name('QZ'), K(BS), K(0x10), K(0x7b), K(0x61), K(0x5b), K(0x20), K(BS), K(E), K(0x36), K(0x31), K(0x31), K(0x32),
      ...name('ZYXWVUTSRQPONML'), K(0x20), K(N), K(0x36), K(0x31), K(0x31), K(0x31), ...name('Q'), K(CR), K(0x41), K(Y), K(E)]);
  });
  it('a save at each creation wait loads on both paths and plays on equally', () => {
    const pre = [K(C, 2), stats([12, 12, 12, 12, 12, 12, 12])] as Item[];
    const seqs: Item[][] = [[], [K(0x36)], [K(0x36), K(0x31)], [K(0x36), K(0x31), K(0x31)], [K(0x36), K(0x31), K(0x31), K(0x32)], [K(0x36), K(0x31), K(0x31), K(0x32), K(0x51), K(CR)]];
    seqs.forEach((seq, i) => {
      const { a, b } = go(730 + i, [...pre, ...seq]);
      expect(a.event?.ml).toBeDefined();
      const sa = Mm1Engine.save(a), sb = Mm1Engine.save(b);
      const pairs: [Mm1State, Mm1State][] = [[Mm1Engine.restore(W(), sa), withImage(() => Mm1Engine.restore(W(), sb))], [Mm1Engine.restore(W(), sb), withImage(() => Mm1Engine.restore(W(), sb))]];
      for (const [x, y] of pairs) {
        for (const c of [K(0x20, 2), K(0x31), K(0x51), K(CR), K(Y), K(E)]) {
          const ex = Mm1Engine.step(x, [c]), ey = withImage(() => Mm1Engine.step(y, [c]));
          expect(JSON.stringify(ex)).toBe(JSON.stringify(ey));
          expect(digest(x)).toEqual(digest(y));
        }
      }
    });
  });
  it('every branch of create.ts was taken (run the file whole)', () => {
    for (const k of ['create', 'reroll', 'cp1Full', 'restart', 'clsEsc', 'clsRoll', 'clsIgnored', 'clsFull', 'clsNotAllowed', 'cls', 'classYes', 'classNo', 'pstat2',
      'raceEsc', 'raceIgnored', 'race1', 'race2', 'race3', 'race4', 'race5', 'alignEsc', 'alignIgnored', 'align1', 'align2', 'align3', 'sexEsc', 'sexIgnored', 'sex1', 'sex2',
      'nameBack', 'nameEsc', 'nameIgnored', 'nameChar', 'nameFull', 'nameEnter', 'nameEmpty', 'askIgnored', 'askNo', 'save', 'saveFull', 'setspell', 'hpPlain', 'hpBonus',
      'acPlain', 'acBonus'])
      expect(createCover[k] ?? 0, k).toBeGreaterThan(0);
  });
  it('null control: one more instruction in pstat changes the clock against the image path, the memory stays equal', () => {
    const a = Mm1Engine.newGame(W(), 740, M), b = withImage(() => Mm1Engine.newGame(W(), 740, M));
    const d0 = clock(a) - clock(b);
    createDbg.extra = { at: 0x5abd, n: 1 };
    try { Mm1Engine.step(a, [K(C, 2)]); withImage(() => Mm1Engine.step(b, [K(C, 2)])); } finally { createDbg.extra = undefined; }
    expect(digest(a).ds).toBe(digest(b).ds);
    expect(Math.abs(clock(a) - clock(b) - d0)).toBeGreaterThan(1);
  });
});
