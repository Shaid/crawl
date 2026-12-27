/** How the engine runs scripts from scripts and changes a wall set, with made-up scripts on the user's files. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEmc } from '../emc.ts';
import { makeLolEngine, type LolCmd, type LolState } from '../remake/engine.ts';
import { loadAssets } from '../remake/level-data.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');

/** a made-up `.INF`: each entry of `functions` is the event mask and the code of one function, by its number */
function made(functions: Record<number, [mask: number, code: number[]]>, text: string[] = []) {
  const code: number[] = [], order = Array<number>(1024).fill(0xffff);
  for (const [n, [mask, words]] of Object.entries(functions)) { order[+n] = code.length; code.push(mask, ...words, 0x4802); }
  const bytes = (w: number[]) => w.flatMap(v => [v >> 8, v & 255]);
  const chunk = (id: string, b: number[]) => [...id].map(c => c.charCodeAt(0)).concat([0, 0, b.length >> 8, b.length & 255], b, b.length & 1 ? [0] : []);
  let at = 2 * text.length;
  const heads = text.flatMap(t => { const head = [at >> 8, at & 255]; at += t.length + 1; return head; });
  const body = [...chunk('TEXT', [...heads, ...text.flatMap(t => [...[...t].map(c => c.charCodeAt(0)), 0])]), ...chunk('ORDR', bytes(order)), ...chunk('DATA', bytes(code))];
  return loadEmc(Uint8Array.from([...'FORM'].map(c => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'EMC2'].map(c => c.charCodeAt(0)), body)));
}
/** call a function of the game's with constant arguments */
const call = (fn: number, ...args: number[]) => [...[...args].reverse().flatMap(a => [0x2300, a & 0xffff]), 0x4e00 | fn, ...(args.length ? [0x4c00 | args.length] : [])];

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore engine: scripts', () => {
  const setup = async () => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    const engine = makeLolEngine(a.levels, a), world = { exe: readFileSync(EXE), ...a };
    const s = engine.newGame(world, 5) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    for (let i = 0; i < 40 && (s.held || s.talk.pages.length || s.g.fs[0x44]); i++) engine.step(s, [i % 2 ? { kind: 'more' } : { kind: 'turn', dir: 'right' }]);
    return { engine, world, s };
  };
  const flag = (s: LolState, n: number) => (s.g.u16(0x804c + 2 * (n >> 4)) >> (n & 15)) & 1;
  /** the party faces a square it can step to; the two squares' numbers */
  const facingOpen = (s: LolState) => {
    const g = s.g, here = g.u16(0x7fd0), d = [0, 1, 2, 3].find(k => g.passable(g.newBlock(here, k), k))!;
    g.w16(0x7fdf, d);
    return [here, g.newBlock(here, d)] as const;
  };

  for (const waits of [false, true]) {
    it(`a step taken by a script runs the square's script inside it${waits ? ', and one that waits holds both' : ''}`, async () => {
      const { engine, s } = await setup();
      s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
      const [here, next] = facingOpen(s);
      // turning runs the square's own function: it turns no further, but steps forward and then sets flag 201
      s.script = made({
        [here]: [0x4000, [...call(4, 0), ...call(7, 901, 1)]],
        // run on entering (1) and once more when the step is done (2)
        [next]: [3, [...(waits ? call(88) : []), ...call(7, 900, 1)]],
      });
      s.world = { ...s.world, levels: s.world.levels.map(l => ({ ...l, inf: l.level === s.level ? new Uint8Array(0) : l.inf })) };
      // the turn back afterwards faces the same way again
      s.g.w16(0x7fdf, (s.g.u16(0x7fdf) + 1) & 3);
      expect([flag(s, 900), flag(s, 901)]).toEqual([0, 0]);
      engine.step(s, [{ kind: 'turn', dir: 'left' }]);
      expect(s.g.u16(0x7fd0)).toBe(next);
      if (waits) {
        expect(flag(s, 900)).toBe(0);
        expect(flag(s, 901)).toBe(0);
        // the second run of the square entered, then the script that stepped
        expect((s.held as { after?: unknown[] } | null)?.after?.length).toBe(2);
        engine.step(s, [{ kind: 'answer' }]);
        expect(flag(s, 900)).toBe(1);
        engine.step(s, [{ kind: 'answer' }]);
        expect([flag(s, 900), flag(s, 901), s.held]).toEqual([1, 1, null]);
      } else {
        expect(flag(s, 900)).toBe(1);
        expect(flag(s, 901)).toBe(1);
      }
    });
  }

  it('function 9 changes the wall set, and a save keeps it', async () => {
    const { engine, world, s } = await setup();
    const sets = Object.keys(world.vmps);
    expect(sets).toContain('yvel2');
    const other = sets.find(k => k !== s.wallSet)!;
    s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
    s.script = made({ [s.g.u16(0x7fd0)]: [0x4000, call(9, 0, 0, 0, 0, 0, 0xffff)] }, [other.toUpperCase()]);
    expect(engine.view(s).wallSet).not.toBe(other);
    engine.step(s, [{ kind: 'turn', dir: 'left' } as LolCmd]);
    expect(engine.view(s).wallSet).toBe(other);
    expect((engine.restore(world, engine.save(s)) as LolState).wallSet).toBe(other);
  });

  it('a script that waits in a loop for an animation run gets to its end, and not without the upkeep', async () => {
    for (const upkeep of [true, false]) {
      const { engine, s } = await setup();
      s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
      // slot 0, entry 0: frames 0 to 3 once, no next entry, no sound; then `while (163(0) === -1) 95()`
      const head = [...call(35, 0, 0, 0, 3, 0, -1, 0, 1, -1, 0), ...call(36, 0, 0)];
      // the function starts at word 0, its mask: the first instruction is word 1
      const loop = 1 + head.length, test = [...call(163, 0), 0x4200, 0x43ff, 0x5102];
      const body = upkeep ? call(95) : call(2);
      const end = loop + test.length + 2 + body.length + 1;
      s.script = made({ [s.g.u16(0x7fd0)]: [0x4000, [...head, ...test, 0x2f00, end, ...body, 0x8000 | loop, ...call(7, 902, 1)]] });
      const events = engine.step(s, [{ kind: 'turn', dir: 'left' }]) as { type: string }[];
      expect(flag(s, 902)).toBe(upkeep ? 1 : 0);
      expect(events.some(e => e.type === 'error')).toBe(!upkeep);
    }
  });
});
