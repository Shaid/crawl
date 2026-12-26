/** The engine on the user's extracted files (skipped without them): menu, restore, steps, save and load. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeEotb3Engine, type State } from './engine.ts';
import { parsePack, type PackFile } from './pack.ts';

const FILE = 'public/assets/eotb3/dosvga/engine/game.json';

describe.skipIf(!existsSync(FILE))('EOB3 engine', () => {
  const engine = () => makeEotb3Engine(parsePack(JSON.parse(readFileSync(FILE, 'utf8')) as PackFile));
  const click = (e: ReturnType<typeof engine>, s: State, x: number, y: number) => {
    e.step(s, [{ kind: 'mouse', x, y }, { kind: 'mouse', x, y, button: 'left', down: true }, { kind: 'mouse', x, y, button: 'left', down: false }]);
    for (let i = 0; i < 30; i++) e.step(s, []);
  };
  const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

  it('goes by the game\'s own screens into the dungeon, walks, and a save restores the same machine', () => {
    const e = engine(), world = e.load(null as never, 'dosvga') as ReturnType<typeof parsePack>;
    const s = e.newGame(world, 1) as State;
    expect(s.stopped).toBeNull();
    click(e, s, 160, 115); // the menu's second line
    click(e, s, 40, 22); // the first saved game
    const still = e.view(s).pixels;
    click(e, s, 165, 133); // turn
    click(e, s, 147, 133); // step
    expect(same(still, e.view(s).pixels)).toBe(false);
    const t = e.restore(world, e.save(s));
    expect(same(e.view(t).pixels, e.view(s).pixels)).toBe(true);
    for (const x of [s, t]) { click(e, x, 127, 133); click(e, x, 147, 133); }
    expect(same(e.view(t).pixels, e.view(s).pixels)).toBe(true);
    expect(same(e.save(t), e.save(s))).toBe(true);
    expect(s.stopped).toBeNull();
    // what the game asked for and did not get: sound only
    expect([...s.host.missing.keys()].filter(n => !/sound|music|sequence/.test(n))).toEqual([]);
  }, 120_000);
});
