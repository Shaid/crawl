/** A person's screen locks the movement pad, so what stands low on it can be clicked (made-up script, user's files). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEmc } from '../emc.ts';
import { makeLolEngine, type LolState } from '../remake/engine.ts';
import { loadAssets } from '../remake/level-data.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');

/** a made-up `.INF` with one function for each square given */
function made(squares: number[], mask: number, code: number[]) {
  const words = [mask, ...code, 0x4802], order = Array<number>(1024).fill(0xffff);
  for (const n of squares) order[n] = 0;
  const bytes = (w: number[]) => w.flatMap(v => [v >> 8, v & 255]);
  const chunk = (id: string, b: number[]) => [...id].map(c => c.charCodeAt(0)).concat([0, 0, b.length >> 8, b.length & 255], b, b.length & 1 ? [0] : []);
  const body = [...chunk('TEXT', []), ...chunk('ORDR', bytes(order)), ...chunk('DATA', bytes(words))];
  return loadEmc(Uint8Array.from([...'FORM'].map(c => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'EMC2'].map(c => c.charCodeAt(0)), body)));
}
const call = (fn: number, ...args: number[]) => [...[...args].reverse().flatMap(a => [0x2300, a & 0xffff]), 0x4e00 | fn, ...(args.length ? [0x4c00 | args.length] : [])];

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore engine: a person\'s screen', () => {
  const run = async (code: number[]) => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    const engine = makeLolEngine(a.levels, a), world = { exe: readFileSync(EXE), ...a };
    const s = engine.newGame(world, 5) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    for (let i = 0; i < 40 && (s.held || s.talk.pages.length); i++) engine.step(s, [i % 2 ? { kind: 'more' } : { kind: 'answer' }]);
    s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
    const g = s.g, here = g.u16(0x7fd0), d = [0, 1, 2, 3].find(k => g.passable(g.newBlock(here, k ^ 2), k ^ 2))!;
    g.w16(0x7fdf, d);
    s.script = made([here], 0x4000, code);
    s.world = { ...s.world, levels: s.world.levels.map(l => ({ ...l, inf: l.level === s.level ? new Uint8Array(0) : l.inf })) };
    // turning runs the square's own function; the view then faces as before for the step back
    g.w16(0x7fdf, (d + 1) & 3);
    engine.step(s, [{ kind: 'turn', dir: 'left' }]);
    expect([s.g.u16(0x7fd0), s.g.u16(0x7fdf)]).toEqual([here, d]);
    s.script = made([], 0, []);
    // a point of the pad's step-back strip, low in the view
    engine.step(s, [{ kind: 'click', at: { x: 200, y: 130 } }]);
    return { moved: s.g.u16(0x7fd0) !== here, lock: s.g.u16(0x7fd6) & 2, byte: s.g.fs[0x44] };
  };

  it('holds the party while the screen is up', async () => {
    expect(await run(call(146, 1, 1, 1, 0, 0, 0))).toEqual({ moved: false, lock: 2, byte: 1 });
  });
  it('lets it go once the screen is taken down', async () => {
    expect(await run([...call(146, 1, 1, 1, 0, 0, 0), ...call(147, 0, 0, 0, 0)])).toEqual({ moved: true, lock: 0, byte: 0 });
  });
  it('keeps a screen the step onto a square opens, with a small one up before', async () => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    const engine = makeLolEngine(a.levels, a), world = { exe: readFileSync(EXE), ...a };
    const s = engine.newGame(world, 5) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    for (let i = 0; i < 40 && (s.held || s.talk.pages.length); i++) engine.step(s, [i % 2 ? { kind: 'more' } : { kind: 'answer' }]);
    s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
    const g = s.g, here = g.u16(0x7fd0), d = [0, 1, 2, 3].find(k => g.passable(g.newBlock(here, k), k))!, next = g.newBlock(here, d);
    g.w16(0x7fdf, d);
    s.script = made([next], 0x0001, call(146, 1, 1, 1, 0, 0, 0));
    s.g.fs[0x44] = 1; s.g.w16(0x7fd6, 1);
    engine.step(s, [{ kind: 'move', dir: 'forward' }]);
    expect([s.g.u16(0x7fd0), s.g.fs[0x44], s.g.u16(0x7fd6) & 2]).toEqual([next, 1, 2]);
  });
  it('control: the scene byte alone holds nobody', async () => {
    expect(await run(call(154))).toEqual({ moved: true, lock: 0, byte: 1 });
  });
});
