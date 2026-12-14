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
import { W6MessageLayer, TICK_MS } from './msg-layer';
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
  it('top strip: an active party effect changes only the strip rows (LAB_054D from the user\'s mazedata.ega)', () => {
    const st = E.newGame(world, 1, { start: 'stub' }) as W6State;
    const a = playScreenOf(st)!;
    const k0 = screenKey(st, false);
    st.m.w16(A4 - 18138 + 4, 3);                                     // effect 1 on
    expect(screenKey(st, false)).not.toBe(k0);
    const b = playScreenOf(st)!;
    let top = 0, other = 0;
    for (let i = 0; i < 64000; i++) if (a.indices[i] !== b.indices[i]) { if (i < 24 * 320) top++; else other++; }
    expect(other).toBe(0); expect(top).toBeGreaterThan(0);
  });
  it('message layer: a box holds input, blinks, and ends on a press; the screen after it is the screen before', () => {
    const st = E.newGame(world, 1, { start: 'stub' }) as W6State;
    const p = playScreenOf(st)!, live = { screen: p.screen, windows: p.windows }, before = Buffer.from(p.indices);
    // the first id of a message: one with a record whose predecessor has none
    let id = 0;
    for (let k = 1000; k < 9000 && !id; k++) if (st.world.msg?.(k) !== undefined && st.world.msg?.(k - 1) === undefined && st.world.msg?.(k + 1) !== undefined) id = k;
    expect(id).toBeGreaterThan(0);
    const L = new W6MessageLayer();
    L.events(st, [{ tick: 0, what: 'message', id, routine: 'box', mode: 0 }], live);
    expect(L.busy()).toBe(true);
    const shown = Buffer.from(live.screen.indices());
    expect(shown.equals(before)).toBe(false);
    const v0 = L.version;
    L.tick(st, live, 10 * TICK_MS);                                   // ten ticks: the corner mark blinks once
    expect(L.version).toBeGreaterThan(v0);
    for (let n = 0; n < 50 && L.busy(); n++) L.press(st, live);
    expect(L.busy()).toBe(false);
    expect(Buffer.from(live.screen.indices()).equals(before)).toBe(true);
    // a bump: the row-18 line for 2 x 5 ticks, then the divider again
    L.events(st, [{ tick: 0, what: 'bump', message: 0x7e4 }], live);
    const rows18 = (b: Uint8Array) => Buffer.from(b.subarray(144 * 320, 152 * 320));
    expect(rows18(live.screen.indices()).equals(rows18(before))).toBe(false);
    L.tick(st, live, 10 * TICK_MS);
    expect(rows18(live.screen.indices()).equals(rows18(before))).toBe(true);
  });
  it('no screen without the fonts and portraits (the view falls back to the walker picture)', () => {
    const w2 = E.load(retailFiles(), 'amiga') as W6World;
    expect(playScreenOf(E.newGame(w2, 1, { start: 'stub' }) as W6State)).toBeNull();
  });
});
