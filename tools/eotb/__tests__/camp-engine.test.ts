/** A rest in play passes hour by hour, is broken off by a key, and asks its questions on the way. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbState, type EotbCmd } from '../remake/engine.ts';
import { levelFiles, graphics, readPaks } from '../remake/extract.ts';
import { parseGfx } from '../remake/levels.ts';
import { readCampButtons } from '../remake/exe.ts';
import { gameText } from '../remake/extract.ts';
import { fileSetFromMap } from '../../remake/engine.ts';
import { A } from '../rules.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));

describe.skipIf(!have)('EOB1 resting in play', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null, have ? parseGfx(graphics(paks)) : null);
  const C = (i: number) => A.chars + 0xf3 * i;
  /** a cleric with many spells still to pray for */
  const start = (): EotbState => {
    const st = eng.newGame(eng.load(files, 'dosvga') as EotbState['world'], 5, { party: 'stand-in' }), g = st.g;
    for (let i = 0; i < 30; i++) g.w16(A.monsters + 0x1c * i + 2, 0);
    g.w8(C(1) + 0x20, 4);
    g.w8(C(1) + 0x24, 9);
    for (let i = 0; i < 12; i++) g.w8(C(1) + 0x55 + i, 0x100 - 4);
    return st;
  };
  const step = (st: EotbState, cmds: EotbCmd[] = []) => eng.step(st, cmds);
  const rest = (st: EotbState) => { step(st, [{ kind: 'camp' }]); step(st, [{ kind: 'camp-line', line: 0 }]); };
  const spent = (st: EotbState) => Array.from({ length: 12 }, (_, i) => st.g.s8(C(1) + 0x55 + i)).filter(v => v < 0).length;

  it('passes an hour every few ticks and ends at the camp menu', () => {
    const st = start();
    const clock = st.g.u32(A.clock);
    rest(st);
    expect(eng.view(st).camp!.title[0]).toMatch(/rested: 0/i);
    for (let i = 0; i < 3; i++) step(st);
    expect(eng.view(st).camp!.title[0]).toMatch(/rested: 1\b/i);
    for (let i = 0; i < 400 && st.camp?.at === 'rest'; i++) step(st);
    expect(st.camp?.at).toBe('menu');
    expect(spent(st)).toBe(0);
    expect(st.g.u32(A.clock)).toBeGreaterThan(clock);
  });

  it('a key breaks it off with spells still to come', () => {
    const st = start();
    rest(st);
    for (let i = 0; i < 9; i++) step(st);
    step(st, [{ kind: 'click' }]);
    for (let i = 0; i < 6; i++) step(st);
    expect(st.camp?.at).toBe('menu');
    expect(spent(st)).toBeGreaterThan(0);
  });

  it('a monster beside the party stops it before it starts', () => {
    const st = start();
    st.g.w16(A.monsters + 2, st.g.step(st.g.u16(A.party), 0));
    rest(st);
    expect(st.camp).toBeNull();
    expect(spent(st)).toBe(12);
  });

  it('the buttons of the game\'s own window are what a click takes', () => {
    const exe = readFileSync(resolve(dir, 'EOB.EXE'));
    const gfx = { ...parseGfx(graphics(paks)), text: gameText(exe), camp: readCampButtons(exe), font8: new Uint8Array(readFileSync(resolve(dir, 'FONT8.FNT'))) };
    const st = start();
    st.world.gfx = gfx;
    step(st, [{ kind: 'camp' }]);
    const hits = () => eng.view(st).camp!.window!.hits;
    const press = (h: { x: number; y: number }) => step(st, [{ kind: 'press', x: h.x + 2, y: h.y + 2 }]);
    expect(hits().map(h => h.line)).toEqual([0, 1, 2, 3, 4]);
    step(st, [{ kind: 'press', x: 300, y: 190 }]);          // beside every button
    expect(st.camp?.at).toBe('menu');
    press(hits()[2]!);                                      // pray
    if (st.camp?.at === 'who') press(hits()[st.camp.members.indexOf(1)]!);
    expect(st.camp?.at).toBe('memorise');
    const levels = hits().filter(h => h.level !== undefined);
    expect(levels.map(h => h.level)).toEqual([0, 1, 2, 3, 4]);
    press(levels[1]!);
    expect(st.camp?.at === 'memorise' && st.camp.w.level).toBe(1);
    press(hits().at(-1)!);                                  // exit
    expect(st.camp?.at).toBe('menu');
    press(hits()[4]!);
    expect(st.camp).toBeNull();
  });

  it('a game saved during a rest comes back at the camp menu', () => {
    const st = start();
    rest(st);
    const back = eng.newGame(eng.load(files, 'dosvga') as EotbState['world'], 1, { party: 'stand-in' });
    const loaded = eng.restore(back.world, eng.save(st));
    expect(loaded.camp).toEqual({ at: 'menu' });
  });
});
