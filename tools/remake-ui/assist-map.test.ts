/** The walked-squares store: per game, survives a reload, bounded, and harmless when its storage is not. */
import { describe, it, expect } from 'vitest';
import { WalkedMap, WALKED_GAMES } from './assist-map';

const mem = () => { const m = new Map<string, string>(); return { m, get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) }; };

describe('the walked map', () => {
  it('keeps the squares per area, survives a reload, and says when a square is new', () => {
    const s = mem(), a = new WalkedMap(s, 'g1');
    expect(a.visit('x', 16, 16, 3, 4)).toBe(true); expect(a.visit('x', 16, 16, 3, 4)).toBe(false); a.visit('x', 16, 16, 15, 15); a.visit('y', 64, 64, 63, 0);
    const b = new WalkedMap(s, 'g1'); expect(b.squares('x')).toEqual([{ x: 3, y: 4 }, { x: 15, y: 15 }]); expect(b.squares('y')).toEqual([{ x: 63, y: 0 }]); expect(b.squares('z')).toEqual([]);
  });
  it('two games never share squares; a jump adds only where it lands; a position off the map adds nothing', () => {
    const s = mem(), a = new WalkedMap(s, 'g1'), b = new WalkedMap(s, 'g2');
    a.visit('x', 16, 16, 1, 1); a.visit('x', 16, 16, 9, 9); b.visit('x', 16, 16, 5, 5); expect(b.visit('x', 16, 16, 16, 0) || b.visit('x', 16, 16, 0, -1)).toBe(false);
    expect(new WalkedMap(s, 'g1').squares('x')).toEqual([{ x: 1, y: 1 }, { x: 9, y: 9 }]); expect(new WalkedMap(s, 'g2').squares('x')).toEqual([{ x: 5, y: 5 }]);
  });
  it('without a game id or a store the squares last as long as the view (nothing is written, nothing is found)', () => {
    const s = mem(), a = new WalkedMap(s, undefined); a.visit('x', 4, 4, 1, 1); expect(a.squares('x')).toHaveLength(1); expect(s.m.size).toBe(0); expect(new WalkedMap(s, '').squares('x')).toEqual([]);
    const c = new WalkedMap(null, 'g'); c.visit('x', 4, 4, 1, 1); expect(c.squares('x')).toHaveLength(1);
  });
  it('is bounded: the game walked longest ago goes first; a game walked again stays', () => {
    const s = mem(); for (let i = 0; i < WALKED_GAMES; i++) new WalkedMap(s, `g${i}`).visit('x', 4, 4, 0, 0);
    new WalkedMap(s, 'g0').visit('x', 4, 4, 1, 0); new WalkedMap(s, 'new').visit('x', 4, 4, 0, 0);
    expect(new WalkedMap(s, 'g0').squares('x')).toHaveLength(2); expect(new WalkedMap(s, 'g1').squares('x')).toEqual([]); expect(new WalkedMap(s, 'g2').squares('x')).toHaveLength(1); expect(s.m.size).toBe(WALKED_GAMES + 1);
  });
  it('an unreadable record is an empty one, and a full storage does not break the game', () => {
    const s = mem(); for (const bad of ['{', '{"v":2,"areas":{}}', '{"v":1,"areas":{"x":[4,4,"zz"]}}', '{"v":1,"areas":{"x":3}}']) { s.set('walked.g', bad); expect(new WalkedMap(s, 'g').squares('x'), bad).toEqual([]); }
    const full = { ...mem(), set() { throw new Error('full'); } }, w = new WalkedMap(full, 'g'); expect(w.visit('x', 4, 4, 2, 2)).toBe(true); expect(w.squares('x')).toHaveLength(1);
  });
});
