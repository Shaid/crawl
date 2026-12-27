/** That the engine answers a monster's ranged attack codes 3 and 4, with a made-up monster on the user's files. The
 *  attack's rules themselves are compared elsewhere (`scripts29.test.ts`); this is the wiring. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLolEngine, type LolState } from '../remake/engine.ts';
import { loadAssets } from '../remake/level-data.ts';
import { clearMonsters } from '../monster-turn.ts';
import { defineKind, placeMonster } from '../monsters.ts';

const ROOT = join(import.meta.dirname, '../../..');
const EXE = join(ROOT, 'data/landsoflore/dosvga/MAIN.EXE');
const LEVELS = join(ROOT, 'public/assets/landsoflore/dosvga/engine/levels.json');

describe.skipIf(!existsSync(EXE) || !existsSync(LEVELS))('Lands of Lore engine: ranged attacks', () => {
  /** the party, and next to it, looking at it, a monster whose one attack is `code` (0: none) */
  const run = async (code: number) => {
    const a = (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(join(LEVELS, '..', p), 'utf8')) as T))!;
    const engine = makeLolEngine(a.levels, a), exe = readFileSync(EXE), world = { exe, ...a };
    const s = engine.newGame(world, 5) as LolState;
    engine.step(s, [{ kind: 'champion', n: 0 }]);
    for (let i = 0; i < 40 && (s.held || s.talk.pages.length || s.g.fs[0x44]); i++) engine.step(s, [i % 2 ? { kind: 'more' } : { kind: 'turn', dir: 'right' }]);
    s.held = null; s.talk.pages = []; s.g.fs[0x44] = 0; s.g.w16(0x7fd6, 0);
    s.script = { ...s.script, order: [] };
    const g = s.g, far = (seg: number, ofs: number) => exe[0x3800 + seg * 16 + ofs] ?? 0;
    const here = g.u16(0x7fd0), d = [0, 1, 2, 3].find(k => g.passable(g.newBlock(here, k), k))!;
    g.w16(0x7fdf, d);
    clearMonsters(g);
    // made-up kind: no size, quick, much health, one use of one attack
    const kind = Array<number>(42).fill(0);
    kind[0] = 2; kind[2] = kind[3] = 0x100; for (let i = 17; i < 25; i++) kind[i] = 0x100; kind[5] = kind[6] = kind[7] = kind[8] = 0x100;
    kind[26] = 200; kind[30] = code ? 1 : 0; kind[31] = 1; kind[32] = code;
    defineKind(g, kind, []);
    const facing = d ^ 2, place = placeMonster(g, [g.newBlock(here, d), 0x80, 0x80, facing, 2, 0, 7, 0, 0, 0, 0], far, { sound: () => {} } as never);
    expect(place).not.toBe(0xffff);
    const members = () => [0, 1, 2, 3].filter(m => g.f16(0x362d + 0x82 * m) & 1).map(m => g.f16(0x362d + 0x82 * m + 0x39));
    const health = members();
    s.talk.lines = []; s.talk.x = 0; s.talk.line = 0;
    const seen: { type: string; text?: string; id?: number }[] = [];
    let used = false;
    for (let i = 0; i < 200 && !used; i++) {
      seen.push(...engine.step(s, [{ kind: 'more' }]) as typeof seen);
      used = g.f8(0x15fa + 0x2e * place + 0x25) === 0 && !!code;
    }
    return { s, used, seen, health, after: members() };
  };
  const sounds = (seen: { type: string; id?: number }[]) => seen.filter(e => e.type === 'sound').map(e => e.id);

  it('code 4: the breath is heard and costs the party health', async () => {
    const r = await run(4);
    expect(r.used).toBe(true);
    expect(sounds(r.seen)).toEqual(expect.arrayContaining([0x94, 0xac]));
    expect(r.after.every((v, i) => v < r.health[i]!)).toBe(true);
  });

  it('code 3: the call for help prints its line', async () => {
    const r = await run(3);
    expect(r.used).toBe(true);
    expect(r.s.talk.lines.length).toBeGreaterThan(0);
  });

  it('control: a monster with no such attack does neither', async () => {
    const r = await run(0);
    expect(sounds(r.seen)).not.toContain(0x94);
    expect(r.s.talk.lines).toEqual([]);
  });
});
