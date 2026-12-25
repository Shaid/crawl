/** The view composer against the game's (vectors/view.json.gz, synthetic only). */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { composeView, doorAt, loadWallSet, newWallSlots, squareAt, tileRef, wallAt, type DrawOp, type Facing, type ViewMap, type ViewScene } from '../view.ts';

interface Case {
  map: number;
  density: number;
  level: number;
  x: number;
  y: number;
  facing: Facing;
  hour: number;
  sky: number;
  large: number[];
  ops: (string | number)[][];
  results: number[][];
}
interface Load {
  seed: number;
  parts: number;
  set: number;
  slot: number;
  dungeon: number;
  tiles: [number, number][];
  flags: number[];
  sha: string;
}
const vectors: { views: Case[]; queries: Case[]; tiles: [number, number, number][]; loads: Load[] } = JSON.parse(
  gunzipSync(readFileSync(resolve(import.meta.dirname, '../vectors/view.json.gz'))).toString('utf8'),
);

// the synthetic contents of oracle/view.py
function sequence(seed: number): () => number {
  let s = seed;
  return () => {
    s = Number((BigInt(s) * 1103515245n + 12345n) & 0x7fffffffn);
    return s >>> 16;
  };
}

function planes(seed: number, density: number): Uint8Array {
  const next = sequence(seed);
  const nibble = () => (next() % 8 < density ? 1 + (next() % 15) : 0);
  const out = new Uint8Array(1024);
  for (let i = 0; i < 512; i++) out[i] = (nibble() << 4) | nibble();
  for (let i = 512; i < 1024; i++) out[i] = next() % 256;
  return out;
}

function walls(seed: number): Uint8Array {
  const next = sequence(seed + 77);
  return Uint8Array.from({ length: 3 * 780 }, () => (next() % 3 === 0 ? 0 : 1 + (next() % 255)));
}

const cache = new Map<string, ViewScene['map']>();
function mapOf(c: Case): ViewMap {
  const key = `${c.map}:${c.density}:${c.level}`;
  if (!cache.has(key)) cache.set(key, { planes: planes(c.map, c.density), level: c.level });
  return cache.get(key)!;
}

const scene = (c: Case): ViewScene => ({
  map: mapOf(c), x: c.x, y: c.y, facing: c.facing, walls: walls(c.map),
  large: c.large.map(Boolean), sky: c.sky, floor: 8, hour: c.hour,
});

const flat = (op: DrawOp): (string | number)[] => (op.kind === 'fill'
  ? ['fill', op.x, op.y, op.width, op.height, op.colour]
  : op.kind === 'tile' ? ['tile', op.cellX, op.cellY, op.tile] : ['sky', op.cellX, op.cellY, op.index]);

function firstDifference(c: Case, s: ViewScene): string | null {
  const got = composeView(s).map(flat);
  for (let i = 0; i < Math.max(got.length, c.ops.length); i++) {
    if (JSON.stringify(got[i]) !== JSON.stringify(c.ops[i])) {
      return `op ${i}/${c.ops.length}: game ${JSON.stringify(c.ops[i])}, port ${JSON.stringify(got[i])}`;
    }
  }
  return null;
}

describe('gateway dungeon view', () => {
  it('draws what the game draws, operation by operation', () => {
    const bad: string[] = [];
    vectors.views.forEach((c, n) => {
      const d = firstDifference(c, scene(c));
      if (d && bad.length < 5) bad.push(`#${n} at ${c.x},${c.y} facing ${c.facing}: ${d}`);
    });
    expect(bad).toEqual([]);
  }, 60000);

  it('answers the wall, door and square queries, past the edges too', () => {
    for (const c of vectors.queries) {
      const map = mapOf(c);
      for (const r of c.results) {
        if (r.length === 3) expect(squareAt(map, r[0], r[1])).toBe(r[2]);
        else {
          const [x, y, f, wall, door] = r;
          expect([x, y, f, wallAt(map, x, y, f as Facing)]).toEqual([x, y, f, wall]);
          expect([x, y, f, doorAt(map, x, y, f as Facing)]).toEqual([x, y, f, door]);
        }
      }
    }
  });

  it('loads wall sets into their slots as the game does', () => {
    for (const c of vectors.loads) {
      const slots = newWallSlots();
      const data = walls(c.seed).subarray(0, 780 * c.parts);
      const tiles = loadWallSet(slots, c.set, c.slot, () => data, c.dungeon !== 0);
      expect([c.seed, tiles]).toEqual([c.seed, c.tiles]);
      expect([c.seed, slots.large.map(Number)]).toEqual([c.seed, c.flags]);
      expect([c.seed, createHash('sha256').update(slots.walls).digest('hex')]).toEqual([c.seed, c.sha]);
    }
  });

  it('finds every tile number in the same bank', () => {
    expect(vectors.tiles.length).toBe(0x427);
    for (const [tile, bank, index] of vectors.tiles) expect([tile, tileRef(tile)]).toEqual([tile, { bank, index }]);
  });

  it('control: a turned party or a mirrored map draws something else', () => {
    const turned = vectors.views.filter((c) => firstDifference(c, { ...scene(c), facing: ((c.facing + 2) % 8) as Facing }));
    expect(turned.length).toBeGreaterThan(vectors.views.length * 0.95);
    const moved = vectors.views.filter((c) => firstDifference(c, { ...scene(c), x: 15 - c.x }));
    expect(moved.length).toBeGreaterThan(vectors.views.length * 0.8);
  }, 60000);
});
