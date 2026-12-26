/** The view against the game's composer and wall routines (vectors/view.json.gz, synthetic maps only). */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { composeView, doorAt, newWallSlots, squareAt, wallAt, type Facing, type ViewMap, type ViewScene } from '../../gatewaytothesavagefrontier/view.ts';
import { composeTreasureView, loadWallSetTreasures, wallAtTreasures } from '../view.ts';

interface Case { map: number; density: number; level: number; x: number; y: number; facing: Facing; hour: number; sky: number }
interface Vectors {
  views: (Case & { ops: (string | number)[][] })[];
  queries: (Case & { results: number[][] })[];
  unlit: unknown[];
  loads: { seed: number; parts: number; set: number; slot: number; tiles: number[][]; flags: number[]; sha: string }[];
}
const vectors: Vectors = JSON.parse(gunzipSync(readFileSync(resolve(import.meta.dirname, '../vectors/view.json.gz'))).toString());
const COLOURS = { floor: 5, night: 8 };

// the synthetic maps and wall sets of Gateway's oracle/view.py
function random(seed: number) {
  let s = seed;
  return () => {
    s = Number((BigInt(s) * 1103515245n + 12345n) & 0x7fffffffn);
    return s >>> 16;
  };
}
function mapOf(c: Case): ViewMap {
  const next = random(c.map);
  const nibble = () => (next() % 8 < c.density ? 1 + (next() % 15) : 0);
  const planes = new Uint8Array(1024);
  for (let i = 0; i < 512; i++) { const high = nibble(); planes[i] = (high << 4) | nibble(); }
  for (let i = 512; i < 1024; i++) planes[i] = next() % 256;
  return { planes, level: c.level };
}
function scene(c: Case): ViewScene {
  const next = random(c.map + 77);
  const walls = Uint8Array.from({ length: 3 * 780 }, () => (next() % 3 === 0 ? 0 : 1 + (next() % 255)));
  return { ...newWallSlots(), walls, map: mapOf(c), x: c.x, y: c.y, facing: c.facing, hour: c.hour, sky: c.sky, floor: 8 };
}
const flat = (ops: ReturnType<typeof composeView>) => ops.map((o) =>
  o.kind === 'tile' ? ['tile', o.cellX, o.cellY, o.tile]
    : o.kind === 'sky' ? ['sky', o.cellX, o.cellY, o.index]
      : ['fill', o.x, o.y, o.width, o.height, o.colour]);

const wrong = (compose: (s: ViewScene) => ReturnType<typeof composeView>) =>
  vectors.views.filter((c) => JSON.stringify(flat(compose(scene(c)))) !== JSON.stringify(c.ops)).length;

describe('treasures view', () => {
  it('draws what the game draws', () => {
    expect(vectors.views.length).toBe(1200);
    expect(wrong((s) => composeTreasureView(s, COLOURS))).toBe(0);
  });

  it('answers the wall, door and square questions as the game does', () => {
    for (const q of vectors.queries) {
      const map = mapOf(q);
      for (const r of q.results) {
        if (r.length === 5) {
          const [x, y, f, wall, door] = r;
          expect([wallAtTreasures(map, x, y, f as Facing), doorAt(map, x, y, f as Facing)], `${x},${y},${f} level ${q.level}`).toEqual([wall, door]);
        } else expect(squareAt(map, r[0], r[1])).toBe(r[2]);
      }
    }
  });

  it('loads wall sets as the game does', () => {
    for (const c of vectors.loads) {
      const slots = newWallSlots();
      const next = random(c.seed + 77);
      const data = Uint8Array.from({ length: 3 * 780 }, () => (next() % 3 === 0 ? 0 : 1 + (next() % 255))).slice(0, 780 * c.parts);
      expect(loadWallSetTreasures(slots, c.set, c.slot, () => data)).toEqual(c.tiles);
      expect(slots.large.map(Number)).toEqual(c.flags);
      expect(createHash('sha256').update(slots.walls).digest('hex')).toBe(c.sha);
    }
  });

  it('control: Gateway’s composer and wall rule do not pass', () => {
    expect(wrong((s) => composeView(s))).toBeGreaterThan(1000);
    const level5 = vectors.queries.find((q) => q.level === 5)!;
    const map = mapOf(level5);
    expect(level5.results.some(([x, y, f, wall]) => f !== undefined && wall !== undefined && wallAt(map, x, y, f as Facing) !== wall)).toBe(true);
  });
});
