/** Casting through the engine on the user's own level 1: the spell book, a missile to a monster, a spell on a member. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbEvent, type EotbState, type EotbCmd } from '../remake/engine.ts';
import { levelFiles, graphics, readPaks, wallSet } from '../remake/extract.ts';
import { drawScreen, parseWallSet } from '../remake/draw.ts';
import { parseGfx } from '../remake/levels.ts';
import { fileSetFromMap } from '../../remake/engine.ts';
import { A } from '../rules.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));

describe.skipIf(!have)('EOB1 spells in play', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null, have ? parseGfx(graphics(paks)) : null);
  const world = () => eng.load(files, 'dosvga') as ReturnType<typeof eng.newGame>['world'];
  const start = () => eng.newGame(world(), 5, { party: 'stand-in' });
  const play = (st: EotbState, cmds: EotbCmd[], idle = 0) => {
    const ev: EotbEvent[] = [];
    for (const c of cmds) ev.push(...eng.step(st, [c]));
    for (let i = 0; i < idle; i++) ev.push(...eng.step(st, []));
    return ev;
  };
  const C = (i: number) => A.chars + 0xf3 * i;

  it('a memorised magic missile flies to the monster ahead and leaves the book', () => {
    const st = start(), g = st.g;
    g.w8(C(0) + 0x37, 4);                                   // magic missile, first level
    g.w8(C(0) + 0x24, 5);
    g.w8(C(0) + 0x20, 3);
    // face an open passage, then put a monster one square ahead
    while (!(g.flagsOf(g.wall(g.step(g.u16(A.party), g.u16(A.dir)), g.u16(A.dir) ^ 2)) & 1)) g.w16(A.dir, (g.u16(A.dir) + 1) & 3);
    const ahead = g.step(g.u16(A.party), g.u16(A.dir));
    const m = A.monsters;
    g.w8(g.block(g.u16(m + 2)) + 4, g.u8(g.block(g.u16(m + 2)) + 4) - 1);
    g.w16(m + 2, ahead);
    g.w8(m + 4, 4);
    g.w16(m + 0xe, 200);
    g.w8(g.block(ahead) + 4, 1);
    st.book = { char: 0, cleric: false, level: 0 };
    expect(eng.view(st).book!.spells.map(s => s.spell)).toEqual([4]);
    const ev = play(st, [{ kind: 'cast', level: 0, index: 0 }], 40);
    expect(ev.filter(e => e.type === 'error' || e.type === 'unported')).toEqual([]);
    expect(st.g.u8(C(0) + 0x37)).toBe(0);
    expect(st.g.s16(m + 0xe)).toBeLessThan(200);
    expect(st.book).toBeNull();
  });

  it('cure light wounds asks for a member and heals the one named', () => {
    const st = start(), g = st.g;
    g.w8(C(1) + 0x55, 2);                                   // cleric number 2 + 25 = cure light wounds
    g.w8(C(1) + 0x20, 2);
    g.w8(C(2) + 0x1b, 1);
    st.book = { char: 1, cleric: true, level: 0 };
    play(st, [{ kind: 'cast', level: 0, index: 0 }]);
    expect(st.pick).toBe(true);
    const saved = eng.save(st);
    expect(eng.restore(world(), saved).pick).toBe(true);
    const ev = play(st, [{ kind: 'target', char: 2 }]);
    expect(ev.filter(e => e.type === 'error' || e.type === 'unported')).toEqual([]);
    expect(st.pick).toBe(false);
    expect(g.s8(C(2) + 0x1b)).toBeGreaterThan(1);
    expect(g.u8(C(1) + 0x55)).toBe(0);
  });
});

describe.skipIf(!have)('EOB1 screen with the spell book open', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const gfx = have ? parseGfx(graphics(paks)) : null;
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));

  it('draws, at the book buttons of the executable', () => {
    const eng = makeEotb1Engine(levelFiles(paks), gfx);
    const st = eng.newGame(eng.load(files, 'dosvga') as ReturnType<typeof eng.newGame>['world'], 5, { party: 'stand-in' });
    st.book = { char: 0, cleric: false, level: 0 };
    const v = eng.view(st), name = v.wallSet.toUpperCase(), set = parseWallSet(wallSet(paks.get(`${name}.VCN`)!, paks.get(`${name}.VMP`)!, paks.get(`${name}.PAL`)!));
    expect(() => drawScreen(v, set, gfx!, i => v.buttons[i]!)).not.toThrow();
  });
});
