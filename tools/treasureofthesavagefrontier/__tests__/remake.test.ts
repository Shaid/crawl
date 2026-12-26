/** The exported art and the engine on the user's files; skips without data/. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataHunk, exportEngineData, PALETTE_AT } from '../amiga/export-engine.ts';
import { makeTreasureEngine, START, type TreasureData } from '../remake/engine.ts';
import { renderView } from '../remake/view-factory.ts';
import paletteVectors from '../vectors/palette.json';

const dir = resolve(import.meta.dirname, '../../../data/ssi/TreasureSavageFrontNTSC/data');

describe.skipIf(!existsSync(join(dir, 'Treasure')))('treasures walking', () => {
  const out = mkdtempSync(join(tmpdir(), 'tsf-'));
  exportEngineData(dir, out);
  const data: TreasureData = JSON.parse(readFileSync(join(out, 'engine.json'), 'utf8'));
  rmSync(out, { recursive: true });

  it('takes the palette the program loads and the sky colour as it picks it', () => {
    const hunk = dataHunk(readFileSync(join(dir, 'Treasure')));
    expect(createHash('sha256').update(hunk.subarray(PALETTE_AT, PALETTE_AT + 96)).digest('hex')).toBe(paletteVectors.palette);
    for (const [opened, roofed, square, sky, floor] of paletteVectors.cases) {
      expect([paletteVectors.table[square >= 0x80 ? roofed : opened], floor]).toEqual([sky, 8]);
    }
  });

  it('walks, draws, saves and loads', () => {
    const engine = makeTreasureEngine(data);
    const s = engine.newGame(data, 1);
    expect([s.map, s.x, s.y, s.facing]).toEqual([16, START.x, START.y, START.facing]);
    engine.step(s, [{ kind: 'move', dir: 'forward' }]);
    expect([s.x, s.y]).toEqual([7, 12]);
    expect(new Set(renderView(data, engine.view(s))).size).toBeGreaterThan(3);
    const back = engine.restore(data, engine.save(s));
    expect(engine.view(back)).toEqual(engine.view(s));
    for (let i = 0; i < 29; i++) {
      engine.step(s, [{ kind: 'map', by: 1 }]);
      renderView(data, engine.view(s));
    }
  });
});
