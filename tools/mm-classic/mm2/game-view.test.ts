/** MM2's map section (docs/remake-game-view-plan.md phase 1d): the squares are the game's own marks, bit for bit, and appear only by the game's own rule. Needs the user's files. */
import { describe, it, expect } from 'vitest';
import { Mm2Engine, type Mm2State } from '../../mm2/remake/engine';
import { retailFiles, haveRetail } from '../../mm2/remake/node-files';
import { charPtr } from '../../mm2/rules';
import { isSeen, mm2Map, mm2Recording } from './game-view';

/** walk until `n` squares were visited: a turn at a wall and now and then, Esc / N / Space to a town service or an event that asks; a fight ends the walk */
function walk(st: Mm2State, n: number): Set<string> {
  const seen = new Set<string>(), at = () => { const p = Mm2Engine.view(st).pose; return `${p.screen}:${p.x},${p.y}`; }; seen.add(at());
  let r = 7; const rnd = () => (r = (r * 1103515245 + 12345) & 0x7fffffff) >> 16;
  for (let i = 0; i < 900 && seen.size < n; i++) {
    const mode = Mm2Engine.view(st).mode, key = [0x1b, 0x4e, 0x20][i % 3];
    if (mode === 'event') { Mm2Engine.step(st, [{ kind: 'answer', key }]); seen.add(at()); continue; }
    if (mode === 'service') { Mm2Engine.step(st, [{ kind: 'svcKey', key }]); continue; }
    if (mode !== 'explore') break;
    const was = at(); Mm2Engine.step(st, [{ kind: 'move', dir: 'forward' }]); seen.add(at());
    if (at() === was || rnd() % 4 === 0) Mm2Engine.step(st, [{ kind: 'turn', by: rnd() & 1 ? 1 : -1 }]);
  }
  return seen;
}
const setSkill = (st: Mm2State, k: number, skill: number, cond = 0) => { const p = charPtr(st.mem, k); st.mem.w8(p + 80, skill); st.mem.w8(p + 38, cond); };
const clear = (st: Mm2State) => { for (let i = 0; i < Mm2Engine.view(st).party.length; i++) setSkill(st, i, 0); };

describe.skipIf(!haveRetail())('MM2 map section (retail files)', () => {
  const w = haveRetail() ? Mm2Engine.load(retailFiles(), 'amiga') : null, start = (seed = 5) => { const st = Mm2Engine.newGame(w as never, seed, { events: false } as never) as Mm2State; clear(st); return st; };
  it('without the skill a walk marks nothing: no cells, the reason is given, and the map may still be opened', () => {
    const st = start(), n = walk(st, 20).size; expect(n).toBe(20);
    const m = mm2Map(Mm2Engine.view(st), false, mm2Recording(st)); expect(m.cells).toEqual([]); expect(m.knowledge).toMatchObject({ recording: false, viewable: true, open: 'cmd.automap' }); expect(m.knowledge.empty).toBeTruthy();
  });
  it('with it the cells are the squares walked and the game\'s bits, no more; those walked before are not filled in', () => {
    const st = start(), before = walk(st, 6); setSkill(st, 1, 3); expect(mm2Recording(st)).toBe(true); const after = walk(st, 20), v = Mm2Engine.view(st), m = mm2Map(v, false, true);
    const bits = new Set<string>(); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (isSeen(v, x, y)) bits.add(`${v.pose.screen}:${x},${y}`);
    expect(new Set(m.cells.map(c => `${v.pose.screen}:${c.x},${c.y}`))).toEqual(bits); expect(m.cells.length).toBeGreaterThan(5); expect(m.knowledge.empty).toBeUndefined();
    for (const b of bits) expect(after.has(b), b).toBe(true); expect([...before].filter(b => !after.has(b) && bits.has(b))).toEqual([]);
    expect(m.cells.every(c => c.edges!.every(e => e !== 'torch'))).toBe(true);
  });
  it('NULL CONTROL: a member with the skill whose condition is 0x81 marks nothing; 0x80 still counts', () => {
    const a = start(); setSkill(a, 1, 3, 0x81); expect(mm2Recording(a)).toBe(false); walk(a, 8); expect(mm2Map(Mm2Engine.view(a), false).cells).toEqual([]);
    const b = start(); setSkill(b, 1, 3, 0x80); expect(mm2Recording(b)).toBe(true); walk(b, 8); expect(mm2Map(Mm2Engine.view(b), false).cells.length).toBeGreaterThan(0);
  });
  it('the screen number and torches are assist', () => {
    const st = start(), v = Mm2Engine.view(st); expect(mm2Map(v, false).area.label).toBeNull(); expect(mm2Map(v, true).area.label).toMatch(/screen/);
  });
});
