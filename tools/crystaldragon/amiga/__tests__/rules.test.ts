/**
 * Crystal Dragon view and move rules against per-level hashes of the game's own routines
 * (../emu/make_vectors.py), plus null controls. Needs the user's files under data/.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderScene, regions, exeTables, lookup, GRID_BASE, LISTS, type CdScene } from '../scene.ts';
import { step } from '../movement.ts';
import { loadScene, readExe, dataDir } from '../load.ts';

type Vectors = Record<string, { n: number; sha256: string }>;
const read = (n: string) => JSON.parse(readFileSync(resolve(__dirname, '../vectors', n), 'utf8')) as Vectors;
const have = existsSync(resolve(dataDir(), 'Crystal_Dragon'));
const VIEW_N = 40, MOVE_N = 120;
const VIEW_PHASES = [null, 0, 8, 12, 16, 20, 30, 36, 48];
const MOVE_PHASES = [null, 0, 8, 10, 12, 30];
const DIRS = [[0, 1], [0, -1], [1, 0], [-1, 0]] as const;
const be16 = (d: Uint8Array, o: number) => (d[o]! << 8) | d[o + 1]!;

/** the oracle's sample order: walkable cells by region, row by row */
function walkable(lv: Uint8Array): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (const r of regions(lv)) for (let cy = 0; cy < r.h; cy++) for (let cx = 0; cx < r.w; cx++) {
    const at = GRID_BASE + r.off + 8 * (cx + r.w * cy);
    let w = be16(lv, at);
    if (w === 5) continue;
    if ((w & 7) === 5) w = be16(lv, GRID_BASE + ((be16(lv, at + 2) << 16) >> 16));
    if ([0, 2, 4, 6].includes(w & 7)) out.push([r.id, r.x0 + cx, r.y0 + cy]);
  }
  return out;
}
const sample = <T>(cells: T[], n: number) => {
  const k = Math.max(1, Math.floor(cells.length / n));
  return cells.filter((_, i) => i % k === 0).slice(0, n);
};
function withPhase(lv: Uint8Array, phase: number | null): Uint8Array {
  const out = lv.slice();
  if (phase !== null) for (let k = 0; k < 32; k++) out[LISTS.doors + 32 * k + 4] = phase;
  return out;
}
function viewHash(scene: CdScene, level: number, turn = 0): { n: number; sha256: string } {
  const h = createHash('sha256');
  const picked = sample(walkable(scene.level), VIEW_N);
  picked.forEach(([a, x, y], i) => {
    const s = { ...scene, level: withPhase(scene.level, VIEW_PHASES[i % 9]!) };
    h.update(renderScene(s, a, x, y, (i + level + turn) % 4));
  });
  return { n: picked.length, sha256: h.digest('hex') };
}

describe.skipIf(!have)('Crystal Dragon against the game code', () => {
  it('view: every level equals the game on its sample', () => {
    const v = read('view.json');
    expect(Object.keys(v).length).toBe(23);
    for (const [L, want] of Object.entries(v)) expect(viewHash(loadScene(+L), +L), `level ${L}`).toEqual(want);
  }, 60_000);
  it('view null control: a quarter turn changes the hash', () => {
    expect(viewHash(loadScene(0), 0, 1).sha256).not.toBe(read('view.json')['0']!.sha256);
  });

  const moveHash = (L: number, dirShift = 0) => {
    const exe = exeTables(readExe());
    const lv = loadScene(L).level;
    const cells = walkable(lv);
    const by = new Set(cells.map((c) => c.join(',')));
    const lines = sample(cells, MOVE_N).map(([a, x, y], i) => {
      const d = ((i >> 2) + dirShift) % 4, facing = i % 4;
      const tx = x + DIRS[d]![0], ty = y + DIRS[d]![1];
      const solid = regions(lv).some((r) => r.id === a && tx >= r.x0 && ty >= r.y0 && tx < r.x0 + r.w && ty < r.y0 + r.h
        && be16(lv, GRID_BASE + r.off + 8 * (tx - r.x0 + r.w * (ty - r.y0))) !== 5);
      if (!by.has([a, tx, ty].join(',')) && !solid) return 'skip';
      const r = step(withPhase(lv, MOVE_PHASES[i % 6]!), { area: a, x, y, facing }, d, exe);
      if (r.kind === 'blocked') return 'blocked';
      if (r.kind === 'level') return `level ${r.delta} ${r.area} ${r.x} ${r.y}`;
      return `moved ${r.area} ${r.x} ${r.y} ${r.facing} ${r.teleport ? 1 : 0}`;
    });
    return { n: lines.length, sha256: createHash('sha256').update(lines.join('\n')).digest('hex') };
  };
  it('move: every level equals the game on its sample', () => {
    const v = read('move.json');
    expect(Object.keys(v).length).toBe(23);
    for (const [L, want] of Object.entries(v)) expect(moveHash(+L), `level ${L}`).toEqual(want);
  }, 60_000);
  it('move null control: stepping the other way changes the hash', () => {
    expect(moveHash(0, 1).sha256).not.toBe(read('move.json')['0']!.sha256);
  });

  it('every level passage lands on a door cell of the target level; a wrong level does not', () => {
    const scenes = Array.from({ length: 23 }, (_, L) => loadScene(L).level);
    let good = 0, total = 0, wrong = 0;
    for (let L = 0; L < 23; L++) {
      const lv = scenes[L]!;
      for (const r of regions(lv)) for (let cy = 0; cy < r.h; cy++) for (let cx = 0; cx < r.w; cx++) {
        const c = lookup(lv, r.id, r.x0 + cx, r.y0 + cy);
        if (!c || (be16(lv, c.eff) & 7) !== 7) continue;
        const w0 = be16(lv, c.eff), b2 = lv[c.eff + 2]!;
        const x = ((be16(lv, c.eff + 4) & 0x3fff) | ((((w0 & 0x40) | (b2 & 0x80)) << 8))) << 16 >> 16;
        const y = (be16(lv, c.eff + 6) << 16) >> 16;
        const delta = !(w0 & 0x30) ? 0 : (w0 & 0x30) === 0x10 ? 1 : -1;
        const at = (level: number) => {
          const t = scenes[level];
          const d = t && lookup(t, b2 & 0x7f, x, y);
          return !!d && (be16(t!, d.eff) & 7) === 6;
        };
        total++;
        if (at(L + delta)) good++;
        if (at((L + delta + 7) % 23)) wrong++;
      }
    }
    expect([total, good]).toEqual([165, 165]);
    expect(wrong).toBeLessThan(5);
  });
});
