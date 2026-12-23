/**
 * The shell view's keyboard path in a fight and the playback of a resolved round, on the user's files (skipped without them). The 3D walker is replaced by a
 * surface that draws nothing; the canvas is a stand-in that keeps nothing.
 * Run: `npx vitest run tools/wizardry6/remake/view-factory.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
import { createW6View } from './view-factory';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles, RETAIL_DIR } from './node-files';
import type { ViewContext, ViewSurface } from '../../remake/registry';

vi.mock('../../remake/walker-surface', () => ({ createWalkerSurface: async () => ({ render: () => {}, dispose: () => {} }) }));

const have = haveRetail() && haveLevels();

interface Debug { screen(): { combat: { entryDone: boolean } | null; round: { steps: number; frame: number; frames: number } | null; scan: unknown; grave: boolean } }
const debug = () => (globalThis as unknown as { __w6Shell: Debug }).__w6Shell;

describe.skipIf(!have)('W6 shell view: a fight from the keyboard', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);

  async function start(first: W6Cmd[] = [{ kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 }]) {
    const world = E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World;
    const st: W6State = E.newGame(world, 4, { start: 'stub' });
    let events: W6Event[] = E.step(st, first);
    const commands: W6Cmd[] = [], shown: Uint8ClampedArray[] = [];
    const g = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => { shown.push(img.data); },
      drawImage: () => {},
    };
    const canvas = { getContext: () => g, ownerDocument: { createElement: () => ({ getContext: () => g, remove: () => {} }) } };
    const ctx = {
      canvas, side: {}, assetBase: '', state: () => st, setStatus: () => {},
      command: (c: unknown) => { commands.push(c as W6Cmd); events.push(...E.step(st, [c as W6Cmd])); },
    } as unknown as ViewContext;
    const surface: ViewSurface = await createW6View(ctx);
    const frame = (dtMs: number) => { const ev = events; events = []; surface.render(E.view(st) as never, { dtMs, ticks: 0, events: ev } as never); };
    const key = (code: string): boolean => surface.key!({ type: 'down', code, key: code, repeat: false, mods: { shift: false, ctrl: false, alt: false, meta: false } } as never);
    const act = (c: W6Cmd): void => { events.push(...E.step(st, [c])); };
    return { st, commands, shown, frame, key, act };
  }

  it('the order menu takes keys only once the monsters stand, the round then plays and takes none, and the next order menu takes them again', async () => {
    const v = await start();
    v.frame(0);
    expect(debug().screen().combat?.entryDone).toBe(false);
    expect(v.key('Enter')).toBe(true);
    expect(v.commands).toHaveLength(0);                       // not while the monsters slide in
    for (let i = 0; i < 12; i++) v.frame(200);
    expect(debug().screen().combat?.entryDone).toBe(true);
    expect(v.key('ArrowDown')).toBe(true);
    expect(v.commands.at(-1)?.kind).toBe('menuKey');
    // Return takes the offered order of every member, then confirms
    const round = () => v.st.fight?.round ?? 0;
    for (let i = 0; i < 80 && round() === 0; i++) { v.key('Enter'); v.frame(20); }
    expect(round()).toBe(1);
    expect(v.commands.every(c => c.kind === 'menuKey')).toBe(true);
    // the round is playing: the picture moves, and keys order nothing
    const playing = debug().screen().round!;
    expect(playing.steps).toBeGreaterThan(100);
    expect(playing.frames).toBeGreaterThan(10);
    const sent = v.commands.length;
    expect(v.key('ArrowDown')).toBe(true);
    expect(v.key('Space')).toBe(true);
    expect(v.commands).toHaveLength(sent);
    // Return ends the delay under way: the round is over sooner than its length
    let passes = 0;
    while (debug().screen().round && passes < 2000) { if (passes % 5 === 0) v.key('Enter'); v.frame(20); passes++; }
    expect(passes).toBeLessThan(playing.steps);
    expect(debug().screen().round).toBeNull();
    expect(v.commands).toHaveLength(sent);
    if (v.st.mode !== 'combat') return;                       // the fight ended in one round
    v.frame(20);
    expect(v.key('ArrowDown')).toBe(true);
    expect(v.commands.length).toBeGreaterThan(sent);
  }, 60000);

  it('left alone, a round plays for its own length', async () => {
    const v = await start();
    for (let i = 0; i < 12; i++) v.frame(200);
    const round = () => v.st.fight?.round ?? 0;
    for (let i = 0; i < 80 && round() === 0; i++) { v.key('Enter'); v.frame(20); }
    const playing = debug().screen().round!;
    let passes = 0;
    while (debug().screen().round && passes < 5000) { v.frame(20); passes++; }
    expect(passes).toBeGreaterThanOrEqual(playing.steps - 2);
  }, 60000);

  it('what a square does is played in order: keys wait for it, and a wiped party gets its picture, one key and the party menu', async () => {
    const v = await start([]);
    v.frame(20);
    v.act({ kind: 'warp', level: 3, x: 11, y: 4, facing: 0 });
    v.frame(20);
    expect(v.st.mode).toBe('over');
    expect(debug().screen().scan).toBeTruthy();
    expect(debug().screen().grave).toBe(false);
    v.key('KeyW');
    expect(v.commands).toHaveLength(0);
    for (let i = 0; i < 2000 && !debug().screen().grave; i++) { if (i % 20 === 0) v.key('Enter'); v.frame(20); }
    expect(debug().screen().grave).toBe(true);
    expect(v.commands).toHaveLength(0);                       // Return ended waits and pages only
    v.key('Enter'); v.frame(20);
    expect(v.st.mode).toBe('create');
  }, 60000);
});
