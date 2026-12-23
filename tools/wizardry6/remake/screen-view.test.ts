/**
 * The remake's play screen from an engine state (screen-view.ts): the game's routines (screen.ts, harness-checked in __tests__/screen.test.ts) fed from the engine's memory.
 * Needs the user's files (Bane, WFONT*, WPORT*) and the generated level files; skipped without them.
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEngine, stepState, type W6State, type W6World } from './engine';
import { W6CombatScene, VIEW_RECT } from './combat-view';
import { D as CS } from '../combat-screen';
import { haveRetail, haveLevels, retailFiles, loadAssets, RETAIL_DIR, SCREEN_FILES } from './node-files';
import { playScreenOf, screenKey, shownCells } from './screen-view';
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
  it('the character sheet covers the 3D view and the top strip: the shell paints neither over it', () => {
    const st = E.newGame(world, 1, { start: 'stub' }) as W6State;
    st.m.w16(A4 - 18138 + 4, 3);                                     // a party effect on, so the strip has something to draw
    const open = playScreenOf(st)!;
    expect(shownCells(open.screen, open.windows.view).length).toBe(22 * 14);
    const click = (k: number) => { const r = E.view(st).options!.wait!.regions[k]!; stepState(st, [{ kind: 'menuClick', x: r[0]! * 8 + 4, y: r[1]! * 8 + 4 }]); };
    stepState(st, [{ kind: 'options' }]);
    const menu = playScreenOf(st)!;
    expect(shownCells(menu.screen, menu.windows.view).length).toBe(22 * 14);                            // the menu is below the view
    click(1); click(0);
    const sheet = playScreenOf(st)!;
    expect(shownCells(sheet.screen, sheet.windows.view)).toEqual([]);
    expect(shownCells(sheet.screen, sheet.windows.top)).toEqual([]);
    // the strip's rows are the sheet's: the same with the effect off
    st.m.w16(A4 - 18138 + 4, 0);
    expect(Buffer.from(playScreenOf(st)!.indices.subarray(0, 24 * 320)).equals(Buffer.from(sheet.indices.subarray(0, 24 * 320)))).toBe(true);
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
  it('combat: the combat windows and group list over the exploration screen, monsters in the view window, the exploration screen after', () => {
    const st = E.newGame(world, 3, { start: 'stub' }) as W6State;
    const ex = playScreenOf(st)!;
    stepState(st, [{ kind: 'encounter' }]);
    expect(st.mode).toBe('combat');
    // the engine ran the formation LAB_0A69: group 1's members have cells, the grid names group 1, a picture slot is in use
    const G1 = st.m.u32(A4 + CS.members + 4);
    expect(Array.from({ length: st.m.u8(G1 + 413) }, (_, i) => st.m.u8(G1 + 44 * i + 42)).some(c => c !== 0xff)).toBe(true);
    expect(Array.from({ length: 10 }, (_, k) => st.m.u16(A4 + CS.grid + 2 * k)).some(g => g === 1)).toBe(true);
    expect([4, 5, 6].some(s => st.m.u8(A4 + CS.slotUsed + s) === 1)).toBe(true);
    const p = playScreenOf(st)!;
    expect(p.combat).toBeDefined();
    expect(p.screen.list.length).toBe(11);                              // + the group window and the combat command window
    const diff = (a: Uint8Array, b: Uint8Array, y0: number, y1: number, x0 = 0, x1 = 320) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (a[y * 320 + x] !== b[y * 320 + x]) n++; return n; };
    expect(diff(p.indices, ex.indices, 152, 192, 160, 320)).toBeGreaterThan(0);  // the group list
    // the monsters: drawn into the drawing BitMap over a black 3D view and presented in the view window; the engine state is untouched
    const before = JSON.stringify([...st.m.b]);
    const sc = new W6CombatScene(st);
    sc.target = { screen: p.screen, windows: p.windows }; sc.viewPixels = () => new Uint8Array(VIEW_RECT.w * VIEW_RECT.h);
    for (let k = 0; k < 6; k++) sc.tick(1000);
    expect(sc.entryDone).toBe(true);
    const shown = p.screen.indices();
    expect(diff(shown, new Uint8Array(64000), VIEW_RECT.y, VIEW_RECT.y + VIEW_RECT.h, VIEW_RECT.x, VIEW_RECT.x + VIEW_RECT.w)).toBeGreaterThan(50);
    expect(diff(shown, p.indices, 0, 144, 0, VIEW_RECT.x) + diff(shown, p.indices, 0, 144, VIEW_RECT.x + VIEW_RECT.w, 320) + diff(shown, p.indices, 152, 200)).toBe(0);
    // the entry line (message 0x7e9) on row 18: the previous state was not 0x12 (LAB_0AB5 sets A4-10862)
    expect(st.m.u16(A4 + CS.entryMsg)).toBe(1);
    expect(diff(shown, p.indices, 144, 152)).toBeGreaterThan(0);
    expect(JSON.stringify([...st.m.b])).toBe(before);
    // fight to the end; back on the map the screen is the exploration screen again
    for (let n = 0; n < 200 && st.mode === 'combat'; n++) stepState(st, [{ kind: 'round' }]);
    if (st.mode === 'chest') { stepState(st, [{ kind: 'menuKey', key: 8 }, { kind: 'menuKey', key: 13 }]); }
    if (st.mode === 'explore') {
      const after = playScreenOf(st)!;
      expect(after.combat).toBeUndefined();
      expect(after.screen.list.length).toBe(9);
      expect(diff(after.indices, ex.indices, 144, 200)).toBe(0);        // the bottom as before the fight
    }
  });
  it('no screen without the fonts and portraits (the view falls back to the walker picture)', () => {
    const w2 = E.load(retailFiles(), 'amiga') as W6World;
    expect(playScreenOf(E.newGame(w2, 1, { start: 'stub' }) as W6State)).toBeNull();
  });
});
