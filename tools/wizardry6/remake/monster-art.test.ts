/**
 * The SNES monsters in the fights (monster-art.ts): presentation only, right place, never over a window. The first part runs on made-up pictures; the rest needs the
 * user's files and `npm run w6:snes:monsters`. Run: `npx vitest run tools/wizardry6/remake/monster-art.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { D as CS } from '../combat-screen';
import { W6CombatScene, VIEW_RECT as R } from './combat-view';
import { makeEngine, stepState, takeRoundSnapshot, type W6State, type W6World } from './engine';
import { A4, SEC4 } from './image';
import { MonsterArt, checkIndex, layerOf, paintLayer, type MonsterArtIndex } from './monster-art';
import { snesArt, snesWalls } from './node-art';
import { SnesWalls, featureByte } from './snes-walls';
import { canStepWindow } from '../snes/view-model';
import { viewPlanes } from './engine';
import { haveLevels, haveRetail, loadAssets, retailFiles, RETAIL_DIR } from './node-files';
import { recordRound } from './round-view';
import { playScreenOf } from './screen-view';

const made = (period: number): MonsterArtIndex => ({ v: 1, monsters: [null, [0, 0]], palettes: [Array.from({ length: 32 }, (_, i) => i)],
  records: [{ period, y: 40, x: 96, loop: 1, frames: [0, 1, 2], cells: [[0, 0, 30, 90, 0, 0], [30, 0, 30, 90, 0, 0], [60, 0, 8, 8, 0, 0]] }] });

describe('the layer (made-up pictures)', () => {
  it('the animation goes on from its loop point; a see-through figure does not strobe', () => {
    const a = new MonsterArt(made(6), async () => null), at = (ms: number) => { a.now = ms; return a.frameAt(0, 0); };
    expect([0, 100, 200, 300, 400].map(at)).toEqual([0, 1, 2, 1, 2]);
    const f = new MonsterArt(made(2), async () => null);
    for (let ms = 0; ms < 500; ms += 7) { f.now = ms; expect(f.frameAt(0, 0)).not.toBe(2); }
  });
  it('is painted only where the view window is on top and still shows what the figure stood in front of', () => {
    const n = R.w * R.h, rgba = new Uint32Array(n).fill(0xff030201), under = new Uint8Array(n).fill(5), cells = new Uint8Array(n / 64).fill(1), idx = new Uint8Array(64000).fill(5), out = new Uint8ClampedArray(256000);
    cells[0] = 0; idx[(R.y + 20) * 320 + R.x + 20] = 7; rgba[50 * R.w + 50] = 0;
    const cover = new Uint8Array(n), walls = new Uint32Array(n).fill(0xff060504);
    cover[60 * R.w + 60] = 1; rgba[60 * R.w + 60] = 0;
    paintLayer({ rgba, under, cells, cover }, idx, out);
    const px = (x: number, y: number) => [...out.subarray(4 * ((R.y + y) * 320 + R.x + x), 4 * ((R.y + y) * 320 + R.x + x) + 3)];
    expect(px(10, 10)).toEqual([1, 2, 3]);
    for (const [x, y] of [[3, 3], [20, 20], [50, 50], [-1, 10], [R.w, 10]] as const) expect(px(x, y)).toEqual([0, 0, 0]);
    // with other walls: behind the figures, not where one of the game's own pictures is, and under no window
    paintLayer({ rgba, under, cells, cover }, idx, out, walls);
    expect(px(10, 10)).toEqual([1, 2, 3]); expect(px(50, 50)).toEqual([4, 5, 6]);
    for (const [x, y] of [[3, 3], [20, 20], [60, 60], [-1, 10]] as const) expect(px(x, y)).toEqual([0, 0, 0]);
  });
  it('refuses a file that is not an index', () => { for (const j of [null, {}, { v: 2 }, { v: 1, monsters: [] }]) expect(checkIndex(j)).toBeNull(); });
});

const art0 = haveRetail() && haveLevels() ? snesArt() : null;
describe.skipIf(!art0)('on the user\'s files', () => {
  const E = art0 ? makeEngine(loadAssets()) : (undefined as never), world = art0 ? (E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World) : (undefined as never);
  const fight = (id: number, seed = 5): W6State => { const st = E.newGame(world, seed, { start: 'stub' }) as W6State; stepState(st, [{ kind: 'encounter', id }]); return st; };
  const lead = (st: W6State) => st.m.u8(st.m.u32(A4 + CS.members + 4) + 410);

  it('the SNES table goes by the Amiga\'s monster numbers: every named monster has a picture, and shifting it by one breaks that', () => {
    const sc = world.scenario, named = Array.from({ length: 250 }, (_, i) => i).filter(i => fightable(sc, i)), ix = art0!.index!;
    const miss = (by: number) => named.filter(i => !ix.monsters[i + by]).length;
    expect(named.length).toBeGreaterThan(150);
    expect(miss(0)).toBe(0); expect(miss(1)).toBeGreaterThan(5); expect(miss(-1)).toBeGreaterThan(5);
  });
  it('a scene with the SNES pictures leaves the engine alone, runs the same course and shows figures only inside the view', async () => {
    const st = fight(8), before = JSON.stringify([...st.m.b]), art = snesArt()!;
    await art.want([lead(st)]);
    const run = (skin: MonsterArt | null) => {
      const p = playScreenOf(st)!, sc = new W6CombatScene(st, undefined, skin);
      sc.target = { screen: p.screen, windows: p.windows }; sc.viewPixels = () => new Uint8Array(R.w * R.h);
      for (let k = 0; k < 12; k++) sc.tick(1000);
      return { mem: JSON.stringify([...sc.mem.over].sort((a, b) => a[0] - b[0])), p };
    };
    const plain = run(null), other = run(art);
    expect(other.mem).toBe(plain.mem);
    expect(JSON.stringify([...st.m.b])).toBe(before);
    const l = layerOf(art, other.p.screen, other.p.windows.view)!;
    expect(l.rgba!.filter(v => v).length).toBeGreaterThan(500);
    // the figures are gone from the game's own picture; switched off they are back
    expect(other.p.screen.indices().reduce((n, v, i) => n + (v !== plain.p.screen.indices()[i] ? 1 : 0), 0)).toBeGreaterThan(200);
    art.on = false;
    expect([...run(art).p.screen.indices()]).toEqual([...plain.p.screen.indices()]);
    expect(art.shown).toBeNull();
  }, 30000);
  it('a round recorded with them ends in the same state as without, and its pictures move', async () => {
    const st = fight(8), art = snesArt()!;
    await art.want([lead(st)]);
    stepState(st, [{ kind: 'round' }]);
    const snap = takeRoundSnapshot(st)!, view = new Uint8Array(R.w * R.h), a = recordRound(st, snap, view)!, b = recordRound(st, snap, view, undefined, art)!;
    expect(b.steps).toBe(a.steps);
    expect(JSON.stringify([...b.end.m.b])).toBe(JSON.stringify([...a.end.m.b]));
    expect(b.end.rng.s).toEqual(a.end.rng.s);
    expect(new Set(b.frames.map(f => f.layer?.rgba)).size).toBeGreaterThan(5);
    expect(a.frames.every(f => f.layer === undefined)).toBe(true);
  }, 30000);
});

const walls0 = haveRetail() && haveLevels() ? snesWalls() : null;
describe('the SNES feature byte', () => {
  it('keeps the SNES byte where both agree or it only dresses an empty square, takes the Amiga\'s else', () => {
    expect([featureByte(12, 1, 0x1c), featureByte(12, 2, 0x1c), featureByte(0, 0, 0x4e), featureByte(0, 0, 13), featureByte(7, 1, 0), featureByte(3, 2, 14), featureByte(0, 0, 0x25)]).toEqual([0x1c, 0x2c, 0x4e, 13, 0, 0x23, 0]);
  });
});
describe.skipIf(!walls0)('the SNES walls on the Amiga maze', () => {
  const E = walls0 ? makeEngine(loadAssets()) : (undefined as never), world = walls0 ? (E.load(retailFiles(RETAIL_DIR, true), 'amiga') as W6World) : (undefined as never);
  it('show a wall that appears in the live maze, and the same picture again once it is gone; the state is only read', () => {
    const st = E.newGame(world, 1, { start: 'stub' }) as W6State, before = JSON.stringify([...st.m.b]), q = viewPlanes(st), o = world.levels[st.pose.level]!.origin, w = walls0 as SnesWalls;
    const c = Array.from({ length: q.width * q.height }, (_, i) => i).find(i => q.region![i]! >= 0 && !q.wallA[i] && !q.feature![i] && i + q.width < q.wallA.length && q.region![i + q.width]! >= 0 && !q.feature![i + q.width])!;
    const at = (planes: typeof q) => ({ level: st.pose.level, x: (c % q.width) + o.x, y: Math.floor(c / q.width) + o.y, facing: 0, planes, origin: o });
    const open = w.picture(at(q))!, wallA = [...q.wallA]; wallA[c] = 2;
    const shut = w.picture(at({ ...q, wallA }))!;
    expect(open.length).toBe(176 * 112); expect(shut.some((v, i) => v !== open[i])).toBe(true);
    expect([...w.picture(at(q))!]).toEqual([...open]);
    // the SNES's own step rule agrees: north is open, then shut
    const f = (w as unknown as { f: { pieces: Parameters<typeof canStepWindow>[0] } }).f.pieces, can = (p: ReturnType<typeof at>) => canStepWindow(f, w.windowAt(p)!, p.x, p.y, 0, 0);
    expect(can(at(q))).toBe(true); expect(can(at({ ...q, wallA }))).toBe(false);
    expect(JSON.stringify([...st.m.b])).toBe(before);
  });
  it('every square of the regions has a picture, or the Amiga walls stay', () => {
    let have = 0, none = 0;
    world.levels.forEach((L, lv) => { const q = { ...L.planes, level: lv } as never as ReturnType<typeof viewPlanes>; for (let i = 0; i < q.width * q.height; i += 7) if ((q.region![i] ?? -1) >= 0) { if (walls0!.picture({ level: lv, x: (i % q.width) + L.origin.x, y: Math.floor(i / q.width) + L.origin.y, facing: i % 4, planes: q, origin: L.origin })) have++; else none++; } });
    expect(have).toBeGreaterThan(1000); expect(none).toBeLessThan(have / 20);
  }, 60000);
});

/** scenario section 4's record has a name */
function fightable(sc: Uint8Array, i: number): boolean { return sc[SEC4.off + i * SEC4.size]! !== 0; }
