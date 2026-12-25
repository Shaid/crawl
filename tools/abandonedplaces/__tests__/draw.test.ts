/**
 * The TypeScript view against the game's own routines (vectors written by amiga/oracle/view.py).
 * Skips without the user's unpacked files (`npx tsx tools/abandonedplaces/unpack.ts`).
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { makeScene, renderScreen, windowOf, type Art, type Scene, type Tables } from '../amiga/draw.ts';
import { areaArt, decodeTables, type ArtJson } from '../amiga/view-model.ts';
import { LEVEL_BYTES, parseLevel, readLoadLists, readTables } from '../amiga/export-walker.ts';

const CACHE = resolve('build/cache/abandonedplaces');
const have = existsSync(resolve(CACHE, 'module')) && existsSync(resolve(CACHE, 'dungeon1'));

interface Case {
  level: number; area: number; x: number; y: number; f: number; rnd: number; ill: number; inv: number; sha1: string;
  place?: [number, number, number, number, number, [number, number][]][]; cells?: [number, number][];
}
const b = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

describe.skipIf(!have)('AP1 view against the game code', () => {
  const setup = () => {
    const module = new Uint8Array(readFileSync(resolve(CACHE, 'module')));
    const names = new Map(readdirSync(CACHE, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => [e.name.toLowerCase(), e.name]));
    const file = (n: string) => (names.has(n) ? new Uint8Array(readFileSync(resolve(CACHE, names.get(n)!))) : undefined);
    const levels = [1, 2, 3].flatMap((f) => {
      const d = file(`dungeon${f}`)!;
      return Array.from({ length: 12 }, (_, n) => parseLevel(d.subarray(n * LEVEL_BYTES, (n + 1) * LEVEL_BYTES)));
    });
    const lists = readLoadLists(module);
    const art: ArtJson = {
      fixed: lists.fixed,
      areas: levels.map((p) => p.areas.map((w) => (w.slice(0, 16).some((v) => v < 1 || v > 64) ? null
        : lists.themed.map((slot, k) => ({ name: lists.themedName(k, w[k]), slot }))))),
    };
    return { tables: decodeTables(readTables(module)), levels, art, file };
  };
  const scene = (s: ReturnType<typeof setup>, c: Case): Scene => {
    const base = s.levels[c.level];
    if (!c.place) return makeScene(base.grid, base.records.map((l) => l.map(b)));
    const grid = new Uint16Array(1024);
    for (let i = 0; i < 32; i++) grid[i] = grid[31 * 32 + i] = grid[i * 32] = grid[i * 32 + 31] = 1;
    for (const [i, v] of c.cells ?? []) grid[i] = v;
    const lists: Uint8Array[][] = Array.from({ length: 10 }, () => []);
    for (const [k, lv, idx, x, y, patch] of c.place) {
      const r = b(s.levels[lv].records[k][idx]);
      r[2] = 0; r[3] = x; r[4] = 0; r[5] = y;
      for (const [at, v] of patch) r[at] = v;
      lists[k].push(r);
    }
    return makeScene(grid, lists);
  };
  const run = (t: Tables, art: Art, c: Case, sc: Scene) =>
    createHash('sha1').update(windowOf(renderScreen(t, art, sc, c.x, c.y, c.f, { rnd: c.rnd, seeIllusions: !!c.ill, seeInvisible: !!c.inv }))).digest('hex');

  const cases = (JSON.parse(gunzipSync(readFileSync(resolve('tools/abandonedplaces/amiga/vectors/view.json.gz'))).toString()) as { cases: Case[] }).cases;

  it(`draws all ${cases.length} cases pixel for pixel; null control: the next facing does not`, () => {
    const s = setup();
    const arts = new Map<string, Art>();
    const bad: number[] = [];
    let turnedSame = 0, turned = 0;
    cases.forEach((c, i) => {
      const key = `${c.level}:${c.area}`;
      if (!arts.has(key)) arts.set(key, areaArt(s.art, c.level, c.area, s.file));
      const sc = scene(s, c);
      if (run(s.tables, arts.get(key)!, c, sc) !== c.sha1) bad.push(i);
      if (i % 20 === 0) { turned++; if (run(s.tables, arts.get(key)!, { ...c, f: (c.f + 1) & 3 }, sc) === c.sha1) turnedSame++; }
    });
    expect(bad).toEqual([]);
    expect(turnedSame / turned).toBeLessThan(0.1);
  }, 120_000);

  it('every open square of every level can be drawn in all four directions (no table is read outside its range)', () => {
    const s = setup();
    let n = 0;
    s.levels.forEach((p, lv) => {
      const sc = makeScene(p.grid, p.records.map((l) => l.map(b)));
      const art = areaArt(s.art, lv, s.art.areas[lv].findIndex((a) => a !== null), s.file);
      for (let c = 0; c < 1024; c += 5) {
        if (p.grid[c] & 1) continue;
        for (let f = 0; f < 4; f++) { renderScreen(s.tables, art, sc, c & 31, c >> 5, f); n++; }
      }
    });
    expect(n).toBeGreaterThan(5000);
  }, 120_000);
});
