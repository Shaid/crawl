/**
 * AP2 view renderer against the game's own routine 0x66CC (vectors: amiga/oracle/view.py).
 * Needs the exported walker assets (npx tsx tools/abandonedplaces2/amiga/export-walker.ts) and the unpacked
 * files; skips without them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeLevel, decodeRes, moveInto, renderView, resNamesFor, type ApLevel, type ApTables, type Facing, type Theme } from '../amiga/view-model.ts';

const ROOT = resolve('public/assets/abandonedplaces2/amiga/walker');
const RND = resolve('build/cache/abandonedplaces2/rnd.dat');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/view.json.gz');
const have = existsSync(resolve(ROOT, 'levels.json')) && existsSync(RND) && existsSync(VECTORS);
const J = (p: string) => JSON.parse(readFileSync(resolve(ROOT, p), 'utf8'));

describe.skipIf(!have)('AP2 view vs the game renderer', () => {
  const run = (turn: number) => {
    const tables = J('tables.json') as ApTables;
    const levels = J('levels.json');
    const rndDat = readFileSync(RND);
    const cases: [number, number, number, number, string][] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    const cache = new Map<number, { level: ApLevel; theme: Theme }>();
    const bad: string[] = [];
    for (const [n, x, y, f, sha] of cases) {
      let e = cache.get(n);
      if (!e) {
        const level = decodeLevel(levels[n]);
        e = { level, theme: { res: Object.fromEntries(resNamesFor(level).map((r) => [r, decodeRes(J(`res/${r}.json`))])) } };
        cache.set(n, e);
      }
      let i = 0;
      const px = renderView(e.level, tables, e.theme, x, y, ((f + turn) & 3) as Facing, { rnd: () => rndDat[++i & 0x1ff] & 1 });
      if (createHash('sha1').update(px).digest('hex') !== sha) bad.push(`L${n} (${x},${y},${f})`);
    }
    return { total: cases.length, bad };
  };

  it('every vector is reproduced pixel for pixel', () => {
    const r = run(0);
    expect(r.total).toBeGreaterThan(500);
    expect(r.bad).toEqual([]);
  }, 60000);
  it('null control: a turned facing does not reproduce them', () => {
    const r = run(1);
    expect(r.bad.length / r.total).toBeGreaterThan(0.9);
  }, 60000);
});

const MOVES = resolve('tools/abandonedplaces2/amiga/vectors/move.json');

describe.skipIf(!have || !existsSync(MOVES))('AP2 movement vs the game movement test', () => {
  const hashes: string[] = JSON.parse(readFileSync(MOVES, 'utf8')).levels;
  const outcome = (l: ApLevel, skipBit = 0) => {
    const out: number[] = [];
    for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) {
      const m = moveInto(l, x ^ skipBit, y);
      if (m.kind === 'stairs') out.push(2, m.level, m.x, m.y);
      else out.push(m.kind === 'step' ? 1 : 0);
    }
    return createHash('sha1').update(Uint8Array.from(out)).digest('hex');
  };
  it('every cell of all 28 levels: blocked, step or stairs (mirrored targets do not match)', () => {
    const levels = J('levels.json');
    expect(hashes.length).toBe(28);
    for (let n = 0; n < 28; n++) {
      const l = decodeLevel(levels[n]);
      expect(outcome(l), `level ${n}`).toBe(hashes[n]);
      expect(outcome(l, 1), `level ${n} null`).not.toBe(hashes[n]);
    }
  });
  it('stairs below level 28 lead back: an adjacent stair returns to the cell beside the source', () => {
    const levels = J('levels.json').map(decodeLevel) as ApLevel[];
    let total = 0, back = 0, shifted = 0;
    for (const l of levels) for (const s of l.stairs) {
      if (s.level >= 28) continue;
      total++;
      const near = (ox: number) => levels[s.level].stairs.some((t) => t.level === l.id &&
        Math.abs(t.x - (s.dx + ox)) + Math.abs(t.y - s.dy) === 1 && Math.abs(t.dx - s.x) + Math.abs(t.dy - s.y) === 1);
      if (near(0)) back++;
      if (near(5)) shifted++;
    }
    expect(total).toBeGreaterThan(40);
    expect(back).toBe(total);
    expect(shifted).toBeLessThan(total / 4);
  });
});
