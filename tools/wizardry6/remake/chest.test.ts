/**
 * The chest screen in the shell's terms (game-rules 40): on the user's own files (skipped without them). The routine is harness-checked in
 * __tests__/chest-screen.test.ts and the engine's commands in engine.test.ts; this checks the screen the shell shows (chest-view.ts,
 * screen-view.ts): the menu's picture, the pauses of a sprung trap played after the screen returned, their sounds, null controls.
 * No game text is asserted.
 */
import { describe, expect, it } from 'vitest';
import { A4 } from './image';
import { makeEngine, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { W6Keys } from './keys';
import { haveLevels, haveRetail, loadAssets, retailFiles } from './node-files';
import { playScreenOf } from './screen-view';
import { W6ChestScene, PASS_MS, type ChestReplay } from './chest-view';

const whatsOf = (evs: W6Event[]) => evs.map(e => e.what);
const have = haveRetail() && haveLevels();

describe.skipIf(!have)('the chest screen as the shell shows it', () => {
  const E = have ? makeEngine(loadAssets()) : (undefined as never);
  const world: W6World = have ? (E.load(retailFiles(undefined, true), 'amiga') as W6World) : (undefined as never);
  const run = (st: W6State, ...cmds: W6Cmd[]): W6Event[] => E.step(st, cmds);
  const click = (st: W6State, k: number): W6Event[] => { const r = E.view(st).chest!.wait!.regions[k]!; return run(st, { kind: 'menuClick', x: r[0]! * 8 + 1, y: r[1]! * 8 + 1 }); };
  const fresh = (seed = 8): W6State => {
    const st = E.newGame(world, seed, { start: 'stub' });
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

  it('a won fight plays its lines one after the other, then waits at the hand-out screen: pictures, sounds, a click takes an item', () => {
    let st: W6State | null = null, evs: W6Event[] = [];
    for (let seed = 1; seed < 20 && !st; seed++) {
      const s = E.newGame(world, seed, { start: 'stub' });
      run(s, { kind: 'warp', level: 3, x: 5, y: 5 }, { kind: 'encounter', id: 8 });
      for (let r = 0; r < 40 && s.mode === 'combat'; r++) evs = run(s, { kind: 'round' });
      if (E.view(s).loot.length) st = s;
    }
    expect(evs.map((e) => e.what)).toContain('victory');
    const s = new W6ChestScene(), heard: number[] = [], pics: string[] = [];
    s.onSound = (n) => heard.push(n);
    s.update(st!);
    expect(s.busy()).toBe(true);                                        // the victory line's pause
    const shot = () => Buffer.from(playScreenOf(st!, false, undefined, 0, true, 0, undefined, { preview: s.preview(), view })!.indices).toString('base64');
    for (let n = 0; n < 5000 && s.busy(); n++) { if (n % 40 === 0) pics.push(shot()); s.tick(PASS_MS); }
    expect(s.busy()).toBe(false);
    expect(new Set(pics).size).toBeGreaterThan(2);                      // a line more at each pause
    expect(heard.filter((n) => n === 0).length).toBeGreaterThanOrEqual(2);
    const w = playScreenOf(st!, false, undefined, 0, true, 0, undefined, { preview: s.preview(), view })!.chestWait!;
    expect(w.prompt).toBe('loot');
    const n = E.view(st!).loot.length;
    expect(w.regions).toHaveLength(n + 1);
    click(st!, 0);
    expect(E.view(st!).chest!.wait!.prompt).toBe('pick');
    click(st!, 0);
    expect(E.view(st!).loot).toHaveLength(n - 1);
  }, 120_000);

  it('an item that must be taken and no room anywhere: Esc puts everything back, and the treasure is there again when the party has room (remake addition)', () => {
    const P = (i: number) => A4 - 17922 + i * 432, ship = new W6Keys(false);
    const fill = (st: W6State, first: number, bag: number) => { for (let i = 0; i < 6; i++) { st.m.w8(P(i) + 428, 10); st.m.w8(P(i) + 429, i ? 12 : bag); for (let k = 0; k < 22; k++) { st.m.w16(P(i) + 64 + 8 * k, first); st.m.w8(P(i) + 70 + 8 * k, 1); } } };
    // every treasure spot without a chest that leaves the party before a must-take item
    let tried = 0;
    for (const L of world.levels) L.links.entities.kind.forEach((kind, k) => {
      const o = L.links.regionOrigin[L.links.entities.region[k]!];
      if (kind !== 3 || !o || tried >= 9) return;
      const at = { level: L.id, x: o.x + L.links.entities.localX[k]!, y: o.y + L.links.entities.localY[k]! };
      const come = (bag: number, first = 1) => { const st = E.newGame(world, 5, { start: 'stub' }); fill(st, first, bag); run(st, { kind: 'warp', ...at }); for (let n = 0; n < 9 && st.mode === 'chest' && E.view(st).chest!.wait?.prompt === 'page'; n++) run(st, { kind: 'menuKey', key: 13 }); return st; };
      const st = come(12), v = E.view(st), must = v.loot.find(l => l.mustTake);
      if (st.mode !== 'chest' || !must || must.id === 1) return;
      tried++;
      expect(v.chest!.stuck).toBe(true);
      const packs = () => Array.from({ length: 6 * 432 }, (_, b) => st.m.u8(P(0) + b)).join(), before = packs();
      expect(whatsOf(click(st, v.loot.length))).not.toContain('chest-done');                       // the game's own exit stays shut
      expect(st.mode).toBe('chest');
      const saved = E.restore(world, E.save(st));
      const esc = ship.key('Escape', E.view(st))!;
      expect(esc).toEqual({ kind: 'lootLeave' });
      expect(whatsOf(run(st, esc))).toContain('loot-put-back');
      expect(st.mode).toBe('explore'); expect(packs()).toBe(before);
      run(saved, esc); expect(Buffer.from(E.save(saved)).equals(Buffer.from(E.save(st)))).toBe(true);
      // with room, coming to the square again offers it, and it can be taken
      st.m.w8(P(0) + 429, 11); run(st, { kind: 'warp', ...at });
      for (let n = 0; n < 9 && E.view(st).chest?.wait?.prompt === 'page'; n++) run(st, { kind: 'menuKey', key: 13 });
      const w = E.view(st), j = w.loot.findIndex(l => l.id === must.id);
      expect(j).toBeGreaterThanOrEqual(0); expect(w.chest!.stuck).toBeUndefined();
      // null controls: with room Esc is the game's own key (nothing), and the command is refused
      expect(ship.key('Escape', w)).toEqual({ kind: 'menuKey', key: 0x1b });
      expect(whatsOf(run(st, { kind: 'lootLeave' }))).toEqual(['refused']);
      if (j) click(st, j);
      click(st, j); click(st, 0);
      expect(Array.from({ length: 22 }, (_, s) => st.m.u16(P(0) + 64 + 8 * s)).includes(must.id) || E.view(st).loot.every(l => l.id !== must.id)).toBe(true);
    });
    expect(tried).toBe(3);   // every such spot of the user's data
  }, 120_000);

  it('plays the pauses of a sprung trap after the screen returned, with their sounds; a click shortens them', () => {
    // a chest with nothing in it, so that the screen ends with the trap
    const seed = Array.from({ length: 80 }, (_, k) => k + 1).find((k) => { const st = fresh(k); click(st, 2); click(st, 0); return st.mode === 'explore'; })!;
    const scene = (skip: boolean) => {
      const st = fresh(seed), s = new W6ChestScene(), heard: number[] = [];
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
