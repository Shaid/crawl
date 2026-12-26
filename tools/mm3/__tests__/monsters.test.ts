/** Monsters' movement against the program (made-up state; rules_oracle/rules11.py). */
import { describe, expect, it } from 'vitest';
import { StrictMem, A4V } from '../rules-mem';
import { monstersMove } from '../monsters-move';
import { load } from './vectors';

type V = { init: Record<string, number>; wpre: Record<string, number>; fin: Record<string, number>; shots: number[][] };

describe('mm3 monsters move', () => {
  const vectors = load('mmove') as unknown as V[];
  const run = (v: V, init = v.init) => {
    const m = new StrictMem(init, v.wpre);
    const shots = monstersMove(m).map(s => [s.type, s.x, s.y]);
    return { changes: m.changes(), shots };
  };
  const differ = (init: (v: V) => V['init']) => vectors.filter(v => {
    try { const r = run(v, init(v)); return JSON.stringify(r.changes) !== JSON.stringify(v.fin) || JSON.stringify(r.shots) !== JSON.stringify(v.shots); } catch { return true; }
  }).length;
  const at = (d: number) => String(A4V + d);

  it('moves what the program moves and shoots what it shoots', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(150);
    expect(differ(v => v.init)).toBe(0);
  });
  it('notices walls, sizes and facing changed', () => {
    const moved = vectors.filter(v => Object.keys(v.fin).some(a => +a - A4V >= 0xdee && +a - A4V < 0xdee + 64 || +a - A4V >= 0xf42 && +a - A4V < 0xf42 + 64)).length;
    expect(moved).toBeGreaterThan(50);
    // no walls at all
    expect(differ(v => Object.fromEntries(Object.entries(v.init).map(([a, x]) => [a, +a - A4V >= -0xde && +a - A4V < -0xde + 4 * 0x340 && (+a - A4V + 0xde) % 0x340 < 0x200 ? 0 : x])))).toBeGreaterThan(20);
    // every monster too big to move
    expect(differ(v => ({ ...v.init, ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [at(-0x5628 + i), 4])) }))).toBeGreaterThan(moved / 2);
    expect(differ(v => ({ ...v.init, [at(-0x1668)]: ((v.init[at(-0x1668)] ?? 0) + 2) % 4 }))).toBeGreaterThan(30);
  });
});
