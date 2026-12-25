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
import { snesArt } from './node-art';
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
    paintLayer({ rgba, under, cells }, idx, out);
    const px = (x: number, y: number) => [...out.subarray(4 * ((R.y + y) * 320 + R.x + x), 4 * ((R.y + y) * 320 + R.x + x) + 3)];
    expect(px(10, 10)).toEqual([1, 2, 3]);
    for (const [x, y] of [[3, 3], [20, 20], [50, 50], [-1, 10], [R.w, 10]] as const) expect(px(x, y)).toEqual([0, 0, 0]);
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
    expect(l.rgba.filter(v => v).length).toBeGreaterThan(500);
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

/** scenario section 4's record has a name */
function fightable(sc: Uint8Array, i: number): boolean { return sc[SEC4.off + i * SEC4.size]! !== 0; }
