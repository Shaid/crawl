/**
 * The remake's play screen from an engine state (screen-view.ts): the game's routines (screen.ts, harness-checked in __tests__/screen.test.ts) fed from the engine's memory.
 * Needs the user's files (Bane, WFONT*, WPORT*) and the generated level files; skipped without them.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEngine, type W6State, type W6World } from './engine';
import { haveRetail, haveLevels, retailFiles, loadAssets, RETAIL_DIR, SCREEN_FILES } from './node-files';
import { playScreenOf, screenKey } from './screen-view';
import { exploreRegionAt, EXPLORE_REGIONS } from '../screen';
import { A4 } from './image';

const ok = haveRetail() && haveLevels() && SCREEN_FILES.every(n => existsSync(resolve(RETAIL_DIR, n)));

describe.skipIf(!ok)('play screen from the engine state', () => {
  const E = makeEngine(loadAssets());
  const world = E.load(retailFiles(undefined, true), 'amiga') as W6World;
  it('draws the frame, the party boxes and the command window; redraws on a record change only', () => {
    const st = E.newGame(world, 1, { start: 'stub' }) as W6State;
    expect(st.mode).toBe('explore');
    const p = playScreenOf(st)!;
    expect(p).not.toBeNull();
    expect(p.screen.list.length).toBe(9);                               // 8 play windows + the command window
    // every member box's name row is drawn from font 3 (the first box starts at cell (1, 5))
    const k0 = screenKey(st, false);
    st.m.w16(A4 - 17922 + 24, 0);                                   // the HP bar empties
    expect(screenKey(st, false)).not.toBe(k0);
    const q = playScreenOf(st)!;
    expect(Buffer.from(q.indices).equals(Buffer.from(p.indices))).toBe(false);
    // the side-step icons differ from the turn icons only inside the command window (cells x 20..39, y 19..23)
    const s = playScreenOf(st, true)!;
    let outside = 0, inside = 0;
    for (let i = 0; i < 64000; i++) if (s.indices[i] !== q.indices[i]) { const x = i % 320, y = (i / 320) | 0; if (x >= 160 && y >= 152) inside++; else outside++; }
    expect(outside).toBe(0); expect(inside).toBeGreaterThan(0);
  });
  it('pointer regions sit on the command window icons', () => {
    for (const r of EXPLORE_REGIONS) expect(exploreRegionAt(r.x1 * 8, r.y1 * 8)).toBe(r.id);
    expect(exploreRegionAt(0, 0)).toBe(-1);
  });
  it('no screen without the fonts and portraits (the view falls back to the walker picture)', () => {
    const w2 = E.load(retailFiles(), 'amiga') as W6World;
    expect(playScreenOf(E.newGame(w2, 1, { start: 'stub' }) as W6State)).toBeNull();
  });
});
