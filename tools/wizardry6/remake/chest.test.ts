/**
 * The chest screen in the shell's terms (game-rules 40): on the user's own files (skipped without them). The routine is harness-checked in
 * __tests__/chest-screen.test.ts and the engine's commands in engine.test.ts; this checks the screen the shell shows (chest-view.ts,
 * screen-view.ts): the menu's picture, the pauses of a sprung trap played after the screen returned, their sounds, null controls.
 * No game text is asserted.
 */
import { describe, expect, it } from 'vitest';
import { A4 } from './image';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { W6ChestScene, PASS_MS, type ChestReplay } from './chest-view';

const have = haveRetail() && haveLevels();

describe.skipIf(!have)('the chest screen as the shell shows it', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(undefined, true), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const click = (st: W6State, k: number): W6Event[] => { const r = E.view(st).chest!.wait!.regions[k]!; return run(st, { kind: 'menuClick', x: r[0]! * 8 + 1, y: r[1]! * 8 + 1 }); };
  const fresh = (): W6State => {
    const st = E.newGame(world, 8, { start: 'stub' });
    for (let i = 0; i < 6; i++) { st.m.w16(A4 - 17922 + i * 432 + 24, 500); st.m.w16(A4 - 17922 + i * 432 + 26, 500); }
    run(st, { kind: 'chest', trapMask: 0x0002, treasure: 35 });
    return st;
  };
  const view = new Uint8Array(176 * 112).fill(5);

  it('draws the menu over the play screen, the 3D view behind the chest; the idle passes change nothing in the engine', () => {
    const st = fresh(), before = Buffer.from(E.save(st)).toString();
    const pic = playScreenOf(st, false, undefined, 0, true, 0, undefined, { preview: { passes: 1 }, view })!;
    expect(pic.chestWait?.prompt).toBe('menu');
    const plain = playScreenOf(st, false, undefined, 0, true, 0, undefined, { preview: { passes: 1 } })!;
    expect(Buffer.from(pic.indices).equals(Buffer.from(plain.indices))).toBe(false);                 // null control: without the view another picture
    const explore = playScreenOf({ ...st, mode: 'explore', chest: null }, false)!;
    expect(Buffer.from(pic.indices).equals(Buffer.from(explore.indices))).toBe(false);
    expect(Buffer.from(E.save(st)).toString()).toBe(before);
  });

  it('plays the pauses of a sprung trap after the screen returned, with their sounds; a click shortens them', () => {
    const scene = (skip: boolean) => {
      const st = fresh(), s = new W6ChestScene(), heard: number[] = [];
      s.onSound = (n) => heard.push(n);
      s.update(st);
      expect(s.busy()).toBe(false);
      const ev = [...click(st, 2)];
      s.update(st);
      ev.push(...click(st, 0));
      const done = ev.find((e) => e.what === 'chest-done') as W6Event & { replay: ChestReplay };
      expect(done).toBeDefined();
      s.finish(st, done.replay);
      expect(s.busy()).toBe(true);
      const pictures = new Set<string>();
      let ticks = 0;
      for (; s.busy() && ticks < 2000; ticks++) {
        if (skip) s.skip(); else s.tick(PASS_MS);
        if (!skip && s.busy() && ticks % 3 === 0) {
          const pic = playScreenOf(s.ending!, false, undefined, 0, true, 0, undefined, { preview: s.preview(), view })!;
          pictures.add(Buffer.from(pic.indices).toString('base64'));
        }
      }
      return { ticks, heard, pictures: pictures.size };
    };
    const played = scene(false), skipped = scene(true);
    expect(played.ticks).toBeGreaterThan(skipped.ticks);
    expect(played.pictures).toBeGreaterThan(2);
    expect(played.heard.length).toBeGreaterThan(0);
    expect(skipped.heard).toEqual(played.heard);
  }, 120_000);
});
