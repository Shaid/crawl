/**
 * The engine's combat order menu (game-rules 18.7): the game's LAB_0C05 (combat-menu.ts, harness-checked in __tests__/screen4.test.ts) driven by
 * `menuKey` / `menuClick`. On the user's files (skipped without them): fights played to their end by clicks only and by keys only, a save in the
 * middle of the menu restores to the same wait and plays on to the same end, and null controls (another click, another key) change the result.
 */
import { describe, expect, it } from 'vitest';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { MENU_KEYS } from './menu';

const have = haveRetail() && haveLevels();

describe.skipIf(!have)('order menu in the engine (the user\'s files)', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const fight = (seed: number, id: number) => { const st = E.newGame(world, seed, { start: 'stub' }); run(st, { kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id }); return st; };
  /** the centre of region k of the current wait, in pixels */
  const clickOn = (st: W6State, k: number): W6Cmd => {
    const r = E.view(st).fight!.menu!.regions[k]!;
    return { kind: 'menuClick', x: ((r[0] + r[2]) >> 1) * 8 + 3, y: r[1] * 8 + 3 };
  };
  /** clicks only: the first region at every wait (the first offered option, group 1, the confirm menu's first entry) */
  const byClicks = (st: W6State, max = 400, from = 0): W6Event[] => {
    const out: W6Event[] = [];
    for (let n = from; n < max && st.mode === 'combat'; n++) out.push(...run(st, clickOn(st, 0)));
    return out;
  };
  const byKeys = (st: W6State, max = 400): W6Event[] => {
    const out: W6Event[] = [];
    for (let n = 0; n < max && st.mode === 'combat'; n++) out.push(...run(st, { kind: 'menuKey', key: MENU_KEYS.Enter! }));
    return out;
  };
  const orders = (ev: W6Event[]) => ev.filter(e => e.what === 'orders').length;

  it('a fight is opened with the menu waiting on the first member', () => {
    const st = fight(3, 8);
    const w = E.view(st).fight!.menu!;
    expect(w.kind).toBe('input');
    expect(w.prompt).toBe('menu');
    expect(w.member).toBe(0);
    expect(w.regions.length).toBeGreaterThan(3);
  });
  it('clicks only: rounds are ordered through the menu and the fight ends', () => {
    const st = fight(3, 8);
    const ev = byClicks(st);
    expect(st.mode).not.toBe('combat');
    expect(orders(ev)).toBeGreaterThan(0);
    expect(ev.some(e => e.what === 'attack' && typeof e.actor === 'string')).toBe(true);
  });
  it('keys only (Return at every wait) does the same', () => {
    const st = fight(3, 8);
    const ev = byKeys(st);
    expect(st.mode).not.toBe('combat');
    expect(orders(ev)).toBeGreaterThan(0);
  });
  it('a save in the middle of the menu restores to the same wait and plays on to the same end', () => {
    const a = fight(5, 8);
    run(a, clickOn(a, 0), clickOn(a, 0));
    const bytes = E.save(a);
    const b = E.restore(world, bytes);
    expect(JSON.stringify(E.view(b).fight!.menu)).toBe(JSON.stringify(E.view(a).fight!.menu));
    const ea = byClicks(a), eb = byClicks(b);
    expect(JSON.stringify(eb.map(e => ({ ...e, tick: 0 })))).toBe(JSON.stringify(ea.map(e => ({ ...e, tick: 0 }))));
    expect(Buffer.from(E.save(b)).toString()).toBe(Buffer.from(E.save(a)).toString());
  });
  it('null controls: another first option and another key change the round', () => {
    const play = (pick: number) => { const st = fight(7, 8); const ev: W6Event[] = []; ev.push(...run(st, clickOn(st, pick))); ev.push(...byClicks(st, 60)); return JSON.stringify(ev.map(e => ({ ...e, tick: 0 }))); };
    expect(play(1)).not.toBe(play(0));
    const k = (key: number) => { const st = fight(7, 8); run(st, { kind: 'menuKey', key: MENU_KEYS.ArrowDown! }, { kind: 'menuKey', key }); return JSON.stringify(E.view(st).fight!.menu); };
    expect(k(MENU_KEYS.Enter!)).not.toBe(k(0x7e));
  });
  it('the debug `round` still runs the stand-in plan and reopens the menu', () => {
    const st = fight(3, 8);
    run(st, clickOn(st, 0));
    run(st, { kind: 'round' });
    if (st.mode === 'combat') expect(E.view(st).fight!.menu!.member).toBe(0);
  });
});
