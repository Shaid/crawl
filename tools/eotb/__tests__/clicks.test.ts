/**
 * The order of the game's live buttons: the lists it links (DS:506A the play screen, DS:51D2 the inventory page,
 * DS:53C6 the member's numbers) against the remake, and the wall taking a press before the throw and the floor.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbState } from '../remake/engine.ts';
import { levelFiles, graphics, meetingData, readPaks } from '../remake/extract.ts';
import { readDataSegment } from '../remake/exe.ts';
import { parseGfx } from '../remake/levels.ts';
import { wallTakes } from '../remake/play.ts';
import { fileSetFromMap } from '../../remake/engine.ts';
import { A } from '../rules.ts';
import { I } from '../items.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));

describe.skipIf(!have)('EOB1 live buttons and their order', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const gfx = have ? parseGfx({ ...graphics(paks), meetings: meetingData(paks, readFileSync(resolve(dir, 'EOB.EXE'))) }) : null;
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null, gfx);
  const ds = have ? readDataSegment(new Uint8Array(readFileSync(resolve(dir, 'EOB.EXE')))) : new Uint8Array(4);
  /** the record numbers of a list the executable links */
  const list = (at: number, n: number) => Array.from({ length: n }, (_, i) => ((ds[at + 4 * i]! | (ds[at + 4 * i + 1]! << 8)) - 0x3a62) / 0x3c);

  it('the wall ahead heads all three lists, and only the play screen has the hands', () => {
    const play = list(0x506a, 38), inv = list(0x51d2, 47), info = list(0x53c6, 32);
    for (const l of [play, inv, info]) {
      expect(l.every(Number.isInteger)).toBe(true);
      expect(l[0]).toBe(59);
      for (const move of [50, 51, 52, 53, 54, 55]) expect(l).toContain(move);
    }
    expect(play).toContain(14);
    for (const l of [inv, info]) expect(l).not.toContain(14);
    expect(inv).toContain(22);
    expect(info).not.toContain(22);                        // the slots are dead under the member's numbers
    expect(info).toContain(47);
  });

  /** the party before the niche of level 1, where a scroll lies */
  const before = (): EotbState => eng.newGame(eng.load(files, 'dosvga') as EotbState['world'], 5, { party: 'stand-in', block: 812, dir: 0 });
  const size = (st: EotbState) => (n: number) => st.shapes.get(st.g.u32(0xefd4 + 4 * n));
  /** every point of the view's rectangle where the wall takes a press */
  function takes(st: EotbState): [number, number][] {
    const out: [number, number][] = [];
    for (let y = 8; y < 104; y += 2) for (let x = 24; x < 152; x += 2) if (wallTakes(st.g, x, y, size(st))) out.push([x, y]);
    return out;
  }

  it('the niche is found under its picture and nowhere else', () => {
    const st = before(), points = takes(st);
    expect(points.length).toBeGreaterThan(20);
    expect(points.length).toBeLessThan(48 * 64);
  });
  it('a press on the niche empties and fills it; beside it, the thing in hand is thrown', () => {
    const st = before(), [x, y] = takes(st).find(p => p[1] < 56)!;            // the upper half is also the throw's
    const ahead = st.g.step(st.g.u16(A.party), 0), where = (i: number) => st.g.u16(0x8dd0 + 14 * i + 6);
    eng.step(st, [{ kind: 'press', x, y }]);
    const item = st.g.u16(I.hand);
    expect(item).not.toBe(0);
    expect(where(item)).not.toBe(ahead);
    eng.step(st, [{ kind: 'press', x, y }]);
    expect([st.g.u16(I.hand), where(item)]).toEqual([0, ahead]);
    eng.step(st, [{ kind: 'press', x, y }]);
    const miss = takes(st);
    const clear = [[30, 12], [140, 12]].find(p => !miss.some(q => Math.abs(q[0] - p[0]!) < 3 && Math.abs(q[1] - p[1]!) < 3))!;
    eng.step(st, [{ kind: 'press', x: clear[0]!, y: clear[1]! }]);
    expect(st.g.u16(I.hand)).toBe(0);                       // gone, and not into the niche
    expect(where(item)).not.toBe(ahead);
  });
  it('a niche is one of the wall click\'s handlers: the click\'s flags are cleared behind it, as in the program', () => {
    const st = before();
    eng.step(st, [{ kind: 'click' }]);
    expect(st.g.u16(I.hand)).not.toBe(0);
    expect(st.g.u16(0xefd2)).toBe(0);
  });
});
