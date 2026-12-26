/** The shell engine out of doors on the user's files (skipped without them): the way out is searched, never written down. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileSetFromMap } from '../../remake/engine';
import { paintView, type SheetsJson } from '../remake/draw';
import { enterMap, makeMm3Engine, type Mm3Cmd, type Mm3State, type WorldJson } from '../remake/engine';
import { g } from '../rules-mem';
import { loadBlocks, MOVE, W } from '../walk';
import { EXE } from './retail';

const ASSETS = 'public/assets/mm3/amiga/engine';
const present = existsSync(EXE) && existsSync(`${ASSETS}/sheets.json`);

describe.skipIf(!present)('mm3 shell engine out of doors', () => {
  const engine = makeMm3Engine(present ? JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson : null);
  const files = fileSetFromMap(new Map(present ? [['Might&MagicIII', new Uint8Array(readFileSync(EXE))], ['global.cc', new Uint8Array(1)]] : []));
  const sheets = present ? JSON.parse(readFileSync(`${ASSETS}/sheets.json`, 'utf8')) as SheetsJson : null;
  const world = () => engine.load(files, 'amiga') as NonNullable<ReturnType<typeof engine.load>>;
  const copy = (s: Mm3State) => engine.restore(world() as never, engine.save(s));
  const move = (s: Mm3State, code: number) => engine.step(s, [{ kind: 'move', code }]);
  /** the first way outside from a new game by steps, turns and answers */
  let found: Mm3State | null = null;
  const outside = (): Mm3State => {
    if (found) return copy(found);
    const queue = [engine.newGame(world() as never, 1)], seen = new Set<string>();
    while (queue.length) {
      const s = queue.shift()!;
      const cmds: Mm3Cmd[] = s.ask ? (s.ask.kind === 'yesno' ? [{ kind: 'yes', yes: true }, { kind: 'yes', yes: false }] : [{ kind: 'pick', who: -1 }])
        : [MOVE.forward, MOVE.left, MOVE.right].map(code => ({ kind: 'move', code }));
      for (const c of cmds) {
        const n = copy(s);
        engine.step(n, [c]);
        const v = engine.view(n);
        if (v.screen || v.fight || v.lost) continue;
        if (v.outdoor) return copy(found = n);
        const key = `${v.map},${v.x},${v.y},${v.facing},${n.ask?.label ?? ''},${n.ask?.answers.length ?? ''}`;
        if (!seen.has(key)) { seen.add(key); queue.push(n); }
      }
    }
    throw new Error('no way outside found');
  };
  const painted = (s: Mm3State) => {
    const screen = new Uint8Array(64000).fill(255), v = engine.view(s);
    expect(paintView(screen, sheets!, v)).toEqual([]);
    // the view window is covered
    expect(screen.filter(c => c !== 255).length).toBeGreaterThan(20000);
    return Buffer.from(screen).toString('base64');
  };

  it('gets out, draws the outdoors from known pictures, and keeps it through a save', () => {
    const s = outside(), v = engine.view(s);
    expect(v.ground?.filter(n => n).length).toBeGreaterThan(3);
    const picture = painted(s), back = copy(s);
    expect(engine.view(back).draws).toEqual(v.draws);
    expect(painted(back)).toBe(picture);
    // day and night take their own sky
    const night = copy(s);
    night.m.w16(g(-0x131a), v.night ? 0x200 : 0x40);
    expect(engine.view(night).night).toBe(!v.night);
    expect(painted(night)).not.toBe(picture);
  });

  it('walks outside, and needs flying to cross water', () => {
    const s = outside();
    // look for a step that moves the party, then make the square ahead of it water (a zero ground kind)
    let from: Mm3State | null = null, to: Mm3State | null = null;
    for (let turn = 0; turn < 4 && !to; turn++) {
      const n = copy(s);
      move(n, MOVE.forward);
      const a = engine.view(s), b = engine.view(n);
      if (!n.ask && b.outdoor && b.map === a.map && (a.x !== b.x || a.y !== b.y)) { from = copy(s); to = n; } else move(s, MOVE.left);
    }
    expect(to).not.toBeNull();
    const b = engine.view(to!), a = engine.view(from!);
    // a made-up obstacle on the party's side of the square, and no ground beyond: water
    const here = g(-0xde + (a.y << 5) + (a.x << 1)), ahead = g(-0xde + (b.y << 5) + (b.x << 1));
    from!.m.w16(here, from!.m.r16(here) | from!.m.r16(g(-0x32fa + 2 * a.facing)));
    from!.m.w16(ahead, from!.m.r16(ahead) & ~0x70);
    const wet = copy(from!);
    move(wet, MOVE.forward);
    expect([engine.view(wet).x, engine.view(wet).y]).toEqual([a.x, a.y]);
    from!.m.w8(g(-0x165d), 1);
    move(from!, MOVE.forward);
    expect([engine.view(from!).x, engine.view(from!).y]).toEqual([b.x, b.y]);
  });

  it('crosses from one outdoor map into the next', () => {
    // fly, stand one square short of each edge facing it, and step twice (the first step loads the neighbour)
    let crossed = 0;
    for (let turns = 0; turns < 4; turns++) {
      const s = outside(), start = engine.view(s).map;
      for (let i = 0; i < turns; i++) move(s, MOVE.left);
      const f = engine.view(s).facing;
      if (f < 2) s.m.w8(g(W.y), f === 0 ? 14 : 1); else s.m.w8(g(W.x), f === 2 ? 14 : 1);
      for (let i = 0; i < 2; i++) { s.m.w8(g(-0x165d), 1); if (!s.ask) move(s, MOVE.forward); }
      const v = engine.view(s);
      if (v.map === start || s.ask) continue;
      crossed++;
      expect(v.outdoor).toBe(true);
      expect(f < 2 ? v.y : v.x).toBe(f === 0 || f === 2 ? 0 : 15);
      painted(s);
    }
    expect(crossed).toBeGreaterThan(0);
  });

  it('loads and draws every outdoor map of the user\'s', () => {
    const base = outside();
    let drawn = 0;
    for (let map = 41; map <= 64; map++) {
      const s = copy(base);
      loadBlocks(s.m, map, { maze: id => s.world.mazes.get(id)!, flag: () => false });
      s.m.w8(g(W.map), map);
      enterMap(s, map, engine.view(base).map);
      move(s, MOVE.left);
      if (!s.ask) painted(s);
      drawn++;
    }
    expect(drawn).toBe(24);
  });
});
