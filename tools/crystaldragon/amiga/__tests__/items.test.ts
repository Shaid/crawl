/**
 * Views with floor items against per-level hashes of the game's own renderer
 * (../emu/items_oracle.py). The poses are enumerated from the user's files.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { dataDir, loadItems, loadScene, readLevel } from '../load.ts';
import { renderScene, regions, GRID_BASE } from '../scene.ts';

type Row = [level: number, poses: number, sha256: string];
const PER_LEVEL = 25;
const FWD = [[0, 1], [0, -1], [1, 0], [-1, 0]] as const;
const be16 = (d: Uint8Array, o: number) => (d[o]! << 8) | d[o + 1]!;

/** the oracle's poses: facings from which the own, next or second-next cell holds items */
function poses(lv: Uint8Array, level: number): Array<[number, number, number, number]> {
  const walk: Array<[number, number, number]> = [], have = new Set<string>();
  for (const r of regions(lv)) for (let cy = 0; cy < r.h; cy++) for (let cx = 0; cx < r.w; cx++) {
    const at = GRID_BASE + r.off + 8 * (cx + r.w * cy);
    let w = be16(lv, at);
    if (w === 5) continue;
    const heads = [be16(lv, at + 2), be16(lv, at + 4), be16(lv, at + 6)] as const;
    const any = ((heads[0] << 6 | (heads[1] << 6 | heads[1] >> 10) & 0x30) & 0x3ff0)
      | (heads[1] & 0x3ff0) | ((((heads[1] >> 6 | heads[1] << 10) & 0x3c00) | heads[2] >> 6) & 0x3ff0) | ((heads[2] << 4) & 0x3ff0);
    if ([0, 2, 4, 6].includes(w & 7) && any) have.add(`${r.id},${r.x0 + cx},${r.y0 + cy}`);
    if ((w & 7) === 5) w = be16(lv, GRID_BASE + ((be16(lv, at + 2) << 16) >> 16));
    if ([0, 2, 4, 6].includes(w & 7)) walk.push([r.id, r.x0 + cx, r.y0 + cy]);
  }
  const all: Array<[number, number, number, number]> = [];
  for (const [a, x, y] of walk) for (let f = 0; f < 4; f++) {
    if ([0, 1, 2].some((d) => have.has(`${a},${x + FWD[f]![0] * d},${y + FWD[f]![1] * d}`))) all.push([a, x, y, f]);
  }
  const step = Math.max(1, Math.floor(all.length / PER_LEVEL));
  return all.filter((_, i) => i % step === level % step).slice(0, PER_LEVEL);
}

describe.skipIf(!existsSync(resolve(dataDir(), 'Crystal_Dragon')))('crystal dragon floor items', () => {
  it('draws the views as the game does; without the items many differ', () => {
    const rows = JSON.parse(readFileSync(resolve(__dirname, '../vectors/items.json'), 'utf8')) as Row[];
    const items = loadItems();
    let views = 0, without = 0;
    for (const [level, n, want] of rows) {
      const scene = loadScene(level);
      const h = createHash('sha256');
      const picked = poses(readLevel(level), level);
      expect(picked.length, `level ${level}`).toBe(n);
      for (const [area, x, y, facing] of picked) {
        const with_ = renderScene({ ...scene, level: scene.level.slice(), items }, area, x, y, facing);
        h.update(with_);
        if (Buffer.compare(with_, renderScene({ ...scene, level: scene.level.slice() }, area, x, y, facing))) without++;
      }
      expect(h.digest('hex'), `level ${level}`).toBe(want);
      views += n;
    }
    expect(rows.length).toBe(23);
    expect(views).toBeGreaterThan(500);
    expect(without).toBeGreaterThan(100);
  }, 60_000);
  it('a view without light is blank', () => {
    const s = loadScene(0);
    const [area, x, y, facing] = poses(readLevel(0), 0)[0]!;
    expect(new Set(renderScene({ ...s, level: s.level.slice() }, area, x, y, facing, { light: -1 })).size).toBeLessThanOrEqual(2);
  });
});
