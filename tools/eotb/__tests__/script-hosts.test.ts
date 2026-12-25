/** What a level script asks the engine for beyond the rules: the last scene, moved monsters, a spell out of the maze. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbState } from '../remake/engine.ts';
import { levelFiles, graphics, meetingData, readPaks } from '../remake/extract.ts';
import { parseGfx } from '../remake/levels.ts';
import { fileSetFromMap } from '../../remake/engine.ts';
import { A } from '../rules.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));

describe.skipIf(!have)('EOB1 script calls in play', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const gfx = have ? parseGfx({ ...graphics(paks), meetings: meetingData(paks, readFileSync(resolve(dir, 'EOB.EXE'))) }) : null;
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null, gfx);
  const world = () => eng.load(files, 'dosvga') as EotbState['world'];
  const begin = () => eng.newGame(world(), 5, { party: 'stand-in' });
  /** a script call as the script interpreter makes it, and what it left in the events */
  const call = (st: EotbState, name: string, ...args: number[]) => { st.events = []; st.g.call(name, ...args); return st.events; };
  const turn = (st: EotbState) => eng.step(st, [{ kind: 'turn', dir: 'left' }]);

  it('the last scene ends the game; the two that only show pictures do not', () => {
    const st = begin();
    for (const n of [8, 10]) expect(call(st, 'special', n)).toEqual([]);
    expect(st.won).toBe(false);
    const said = call(st, 'special', 9);
    expect(st.won).toBe(true);
    expect(said.map(e => e.type)).toEqual(['message']);
    expect(call(st, 'game.end')).toEqual([]);                           // only once
    const dir = st.g.u16(A.dir);
    turn(st);
    expect(st.g.u16(A.dir)).toBe(dir);
    const again = eng.restore(st.world, eng.save(st));
    expect(again.won).toBe(true);
  });
  it('null control: before the ending a turn turns', () => {
    const st = begin(), dir = st.g.u16(A.dir);
    turn(st);
    expect(st.g.u16(A.dir)).not.toBe(dir);
  });
  it('a moved monster stands on the new square, turned by its quarter', () => {
    const st = begin(), g = st.g, m = A.monsters + 0x1c;
    const from = g.u16(m + 2), to = (from + 1) & 0x3ff, before = g.u8(g.block(to) + 4) & 7;
    g.w8(m + 4, 2);
    expect(call(st, 'monster.move', m, g.dsSeg, to, 2)).toEqual([]);
    expect([g.u16(m + 2), g.u8(m + 5), g.u8(g.block(to) + 4) & 7]).toEqual([to, 2, before + 1]);
  });
  it('a spell out of the maze is put in flight', () => {
    const st = begin(), g = st.g;
    const flying = () => Array.from({ length: 10 }, (_, i) => g.u8(A.objects + 0x12 * i)).filter(Boolean).length;
    const before = flying();
    expect(call(st, 'object.spell', 0xff, 0, g.u16(A.party), 0, 1)).toEqual([]);
    expect(flying()).toBe(before + 1);
  });
});
