/** The EOB1 engine on the user's own files (skips without them). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbCmd, type EotbEvent, type EotbState } from '../remake/engine.ts';
import { levelFiles, readPaks, wallSet } from '../remake/extract.ts';
import { drawView, parseWallSet } from '../remake/draw.ts';
import { run } from '../script.ts';
import { A } from '../rules.ts';
import { fileSetFromMap } from '../../remake/engine.ts';

const dir = resolve(__dirname, '../../../data/eotb/dosvga');
const have = existsSync(resolve(dir, 'EOB.EXE'));

describe.skipIf(!have)('EOB1 engine on the retail files', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const files = fileSetFromMap(new Map(have ? ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null);
  const world = () => eng.load(files, 'dosvga') as ReturnType<typeof eng.newGame>['world'];
  const play = (st: EotbState, cmds: EotbCmd[], idle = 0) => {
    const ev: EotbEvent[] = [];
    for (const c of cmds) ev.push(...eng.step(st, [c]));
    for (let i = 0; i < idle; i++) ev.push(...eng.step(st, []));
    return ev;
  };

  it('is detected, and not without its files', () => {
    expect(eng.detect(files)?.variant).toBe('dosvga');
    expect(eng.detect(fileSetFromMap(new Map()))).toBeNull();
  });

  it('starts on level 1; walls stop the party; turning goes round', () => {
    const st = eng.newGame(world(), 1);
    const v = eng.view(st);
    expect([v.level, v.wallSet, v.facing]).toEqual([1, 'brick', 0]);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(...play(st, [{ kind: 'move', dir: 'forward' }]).map(e => e.type).filter(t => t === 'moved' || t === 'blocked'));
      play(st, [{ kind: 'turn', dir: 'right' }]);
    }
    expect(seen).toContain('moved');
    expect(seen).toContain('blocked');
    expect(eng.view(st).facing).toBe(0);
  });

  it('every script entry point on all 12 levels runs to its end, for each trigger', () => {
    const w = world();
    let entries = 0;
    for (let level = 1; level <= 12; level++) {
      const base = eng.newGame(w, 1, { level }), d = base.g.d.slice();
      for (let b = 0; b < 1024; b++) {
        if (!d[base.g.block(b) + 7] && !d[base.g.block(b) + 8]) continue;
        entries++;
        for (const flags of [1, 2, 4, 8, 16, 32, 64]) {
          const st = eng.newGame(w, 1, { level });
          expect(() => run(st.g, b, flags), `level ${level} block ${b} flags ${flags}`).not.toThrow();
        }
      }
    }
    expect(entries).toBeGreaterThan(500);
  }, 120_000);

  it('a wall switch from the level data opens a door over several ticks', () => {
    const st = eng.newGame(world(), 1, { block: 461, dir: 0 });
    const walls = () => eng.view(st).walls.join();
    const before = walls();
    play(st, [{ kind: 'click' }]);
    const first = walls();
    play(st, [], 60);
    expect(first).not.toBe(before);
    expect(walls()).not.toBe(first);   // the door kept moving on later ticks
    const after = walls();
    play(st, [], 60);
    expect(walls()).toBe(after);       // and stopped
  });

  it('a script message reaches the event list with its text', () => {
    const st = eng.newGame(world(), 1);
    const ev = play(st, [{ kind: 'click' }]);
    expect(ev.some(e => e.type === 'message' && e.text.length > 10)).toBe(true);
  });

  it('save / restore continues byte for byte; a save holds differences only', () => {
    const w = world();
    const cmds: EotbCmd[] = Array.from({ length: 120 }, (_, i) => {
      const r = (i * 7919 + 13) % 11;
      return r < 5 ? { kind: 'move', dir: 'forward' } : r < 7 ? { kind: 'turn', dir: 'left' } : r < 9 ? { kind: 'turn', dir: 'right' } : { kind: 'click' };
    });
    const a = eng.newGame(w, 7, { block: 461, dir: 0 });
    play(a, cmds.slice(0, 40));
    const saved = eng.save(a);
    expect(saved.length).toBeLessThan(40_000);
    const b = eng.restore(w, saved);
    play(a, cmds.slice(40));
    play(b, cmds.slice(40));
    expect(Buffer.from(eng.save(b)).equals(Buffer.from(eng.save(a)))).toBe(true);
    // null control: a game that did not play the same commands differs
    expect(Buffer.from(eng.save(eng.restore(w, saved))).equals(Buffer.from(eng.save(a)))).toBe(false);
  });

  it('level change: a level keeps its doors when the party comes back', () => {
    const st = eng.newGame(world(), 1, { block: 461, dir: 0 });
    play(st, [{ kind: 'click' }], 60);
    const walls = eng.view(st).walls.join();
    const go = (level: number) => { st.g.host.call('level.store', [st.g.u16(A.level)]); st.g.host.call('level.load', [level]); };
    go(2);
    expect(eng.view(st).level).toBe(2);
    expect(eng.view(st).walls.join()).not.toBe(walls);
    go(1);
    expect(eng.view(st).walls.join()).toBe(walls);
  });

  it('the first view draws', () => {
    const st = eng.newGame(world(), 1);
    const v = eng.view(st);
    const set = parseWallSet(wallSet(paks.get('BRICK.VCN')!, paks.get('BRICK.VMP')!, paks.get('BRICK.PAL')!));
    const p = drawView(v, set);
    expect([p.width, p.height]).toEqual([176, 120]);
    expect(new Set(Array.from({ length: p.width * p.height }, (_, i) => p.data[4 * i]! * 65536 + p.data[4 * i + 1]! * 256 + p.data[4 * i + 2]!)).size).toBeGreaterThan(8);
  });
});
