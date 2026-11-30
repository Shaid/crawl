import { describe, it, expect } from 'vitest';
import { mkSim } from './bc-sim-fixtures';
import { CELL, OBJ } from './rules-spell9';
import type { BcSim } from './bc-sim';

// The auto-map reveal (rules-automap.ts, harness) at the game's call points in the sim (game-rules 22): the end of a step (+0x1700C), the door click's tail (+0x114F6),
// the Wizard Sight item (+0x18556). Tiles are cell bits 20-27.
const tile = (s: BcSim, x: number, y: number) => (((s.a.w(CELL(x, y)) << 16) | s.a.w(CELL(x, y) + 2)) >>> 20) & 0xff;
const unseen = (s: BcSim) => { for (let x = 8; x < 20; x++) for (let y = 8; y < 15; y++) { const o = CELL(x, y); s.a.setW(o, (s.a.w(o) & 0xf00f) | 0x0ff0); } };

describe('the auto-map reveal in the sim', () => {
  it('a step with Wizard Sight marks the new square and its four neighbours (0x0F floor, 0 through a wall); without it nothing changes', () => {
    const s = mkSim({ monsters: [] }); unseen(s); s.a.setW(0x1e2a, 1);
    s.a.setW(0x1742, 16); s.a.setW(0x1740, 11); s.a.setW(0x1744, 1);
    s.step1([{ kind: 'move', dir: 'forward' }]);
    expect([s.a.w(0x1742), s.a.w(0x1740)]).toEqual([17, 11]);
    expect([tile(s, 17, 11), tile(s, 17, 12), tile(s, 16, 11), tile(s, 17, 10)]).toEqual([0x0f, 0x0f, 0x0f, 0x0f]);
    expect(tile(s, 18, 11)).toBe(0);                                         // through the room's east wall
    expect(tile(s, 15, 11)).toBe(0xff);                                      // two squares back: not touched by this step
    const t = mkSim({ monsters: [] }); unseen(t);
    t.step1([{ kind: 'move', dir: 'forward' }]);
    for (let x = 10; x <= 17; x++) expect(tile(t, x, 11)).toBe(0xff);
  });
  it('turning reveals nothing (only the step, the relocations, the door click and the Wizard Sight item call it)', () => {
    const s = mkSim({ monsters: [] }); unseen(s); s.a.setW(0x1e2a, 1);
    s.step1([{ kind: 'turn', by: 1 }]);
    expect(tile(s, 11, 11)).toBe(0xff);
  });
  it('a door square shows the door tile (closed / open, by its orientation bit) after a step next to it', () => {
    const s = mkSim({ monsters: [] }); unseen(s); s.a.setW(0x1e2a, 1);
    const id = 45; s.object(id, { w0: 3, b5: 0x11, w8: 0, wC: 0, wE: 0, next: 0 }); s.a.setB(OBJ(id) + 4, 0x10);
    const c = CELL(13, 11); s.a.setW(c + 2, (s.a.w(c + 2) & 0xf000) | id);
    s.step1([{ kind: 'move', dir: 'forward' }]);                              // to (12, 11): the door square ahead is a neighbour
    expect(tile(s, 13, 11)).toBe(6);                                         // byte +4 bit 4 set, +0xF bit 0 clear: closed (vertical)
  });
  it('the overview as a screen (F5 / the Wizard Sight status icon): opens only with Wizard Sight (or that character\'s counter +0x85), stops the world, a click closes it', () => {
    const s = mkSim({ monsters: [] });
    s.step1([{ kind: 'automap' }]); expect(s.picker).toBeNull();
    s.step1([{ kind: 'automap', char: 2 }]); expect(s.picker).toBeNull();
    s.a.setB(0x1758 + 0xa8 * 2 + 0x85, 1);
    s.step1([{ kind: 'automap', char: 2 }]); expect(s.picker).toMatchObject({ kind: 'map', routine: 0x3b94, viewOnly: true });
    const t = s.tick; s.play(4); expect(s.tick).toBe(t);
    s.step1([{ kind: 'pickAnswer', map: (12 << 8) | 11 }]);
    expect(s.picker).toBeNull(); expect([s.a.w(0x1742), s.a.w(0x1740)]).toEqual([11, 11]); expect(s.a.w(0x174a)).toBe(1);
    s.a.setW(0x1e2a, 1); s.step1([{ kind: 'automap' }]); expect(s.picker?.kind).toBe('map');
  });
});
