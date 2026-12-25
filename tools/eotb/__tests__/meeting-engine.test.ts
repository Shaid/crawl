/** A meeting a script calls up is played through the engine: pages, answers, a new member, and a save in the middle. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbState, type EotbCmd } from '../remake/engine.ts';
import { levelFiles, graphics, meetingData, readPaks, wallSet } from '../remake/extract.ts';
import { drawScreen, parseWallSet } from '../remake/draw.ts';
import { parseGfx } from '../remake/levels.ts';
import { startMeeting } from '../remake/meeting-screen.ts';
import { fileSetFromMap } from '../../remake/engine.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));

describe.skipIf(!have)('EOB1 meetings in play', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const gfx = have ? parseGfx({ ...graphics(paks), meetings: meetingData(paks, readFileSync(resolve(dir, 'EOB.EXE'))) }) : null;
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null, gfx);
  const world = () => eng.load(files, 'dosvga') as EotbState['world'];
  const press = (st: EotbState, c: EotbCmd = { kind: 'click' }) => eng.step(st, [c]);
  /** page on until a question or the end */
  const read = (st: EotbState) => { for (let i = 0; i < 20 && eng.view(st).meeting?.more; i++) press(st); };
  const members = (st: EotbState) => [0, 1, 2, 3, 4, 5].filter(c => st.g.u8(0xf580 + 0xf3 * c + 1) & 1).length;
  const begin = () => eng.newGame(world(), 5, { party: 'stand-in' });

  it('every meeting opens with words and ends, whatever the first answer offered', () => {
    let meetings = 0;
    for (let n = 0; n < 8; n++) for (let answer = 0; answer < 2; answer++) {
      const st = begin();
      startMeeting(st, n);
      let turns = 0;
      for (; st.meeting && turns < 60; turns++) {
        const v = eng.view(st).meeting!;
        expect(v.lines.length + v.choices.length).toBeGreaterThan(0);
        for (const s of [...v.lines, ...v.choices]) expect(s).not.toMatch(/^text \d|^message \d/);
        press(st, v.more ? { kind: 'click' } : { kind: 'camp-line', line: turns < 2 ? Math.min(answer, v.choices.length - 1) : v.choices.length - 1 });
      }
      expect(turns).toBeLessThan(60);
      meetings++;
    }
    expect(meetings).toBe(16);
  });

  it("a script's call opens the meeting once the step is over", () => {
    const st = begin();
    st.g.call('special', 7);
    eng.step(st, []);
    expect(eng.view(st).meeting!.n).toBe(7);
  });

  it('saying yes to the last of them brings a fifth member with their own face', () => {
    const st = begin();
    expect(members(st)).toBe(4);
    startMeeting(st, 7);
    read(st);
    press(st, { kind: 'camp-line', line: 0 });             // hear them
    read(st);
    press(st, { kind: 'camp-line', line: 0 });             // yes
    read(st);
    expect(st.meeting).toBeNull();
    expect(members(st)).toBe(5);
    expect(st.g.s8(0xf580 + 0xf3 * 4 + 0x22)).toBeLessThan(0);
  });

  it('a game saved at a question comes back to it', () => {
    const st = begin();
    startMeeting(st, 7);
    read(st);
    press(st, { kind: 'camp-line', line: 0 });
    read(st);
    const back = eng.restore(world(), eng.save(st));
    expect(eng.view(back).meeting).toEqual(eng.view(st).meeting);
    press(back, { kind: 'camp-line', line: 0 });
    read(back);
    expect(members(back)).toBe(5);
  });

  it('the page is drawn: a figure in the dungeon view, the words below', () => {
    const st = begin();
    const set = parseWallSet(wallSet(paks.get('BRICK.VCN')!, paks.get('BRICK.VMP')!, paks.get('BRICK.PAL')!));
    const draw = () => { const v = eng.view(st); return drawScreen(v, set, gfx!, i => v.buttons[i]!).image.data; };
    const plain = draw();
    startMeeting(st, 0);
    const page = draw();
    let figure = 0;
    for (let y = 0; y < 120; y++) for (let x = 0; x < 176; x++) if (page[(y * 320 + x) * 4] !== plain[(y * 320 + x) * 4]) figure++;
    expect(figure).toBeGreaterThan(800);
    expect(figure).toBeLessThan(176 * 120 / 2);
  });
});
