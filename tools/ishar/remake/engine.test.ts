/**
 * The engine on the user's own files (skipped without them): the real scripts boot into the game, walking changes
 * the picture, and a save restored into a new state plays on identically.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { FileSet } from '../../remake/engine.ts';
import { INTRO_TO_GAME } from './drive.ts';
import { makeEngine, type Cmd, type State } from './engine.ts';
import { haveData, nodeInstall } from './node-install.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe.skipIf(!haveData())('Ishar engine (needs data/ishar/amigaaga and the extracted scripts)', () => {
  const install = haveData() ? nodeInstall() : null;
  const files: FileSet = {
    has: n => (n === 'T.X' ? true : !!install!.file(n)),
    read: n => install!.file(n),
    size: n => install!.file(n)?.length,
  };
  const engine = makeEngine(install?.scripts);

  const run = (s: State, to: number) => {
    while (s.machine.ticks < to) {
      const at = s.machine.ticks, cmds: Cmd[] = [];
      for (const [t, act] of INTRO_TO_GAME) {
        if ('key' in act) { if (t === at) cmds.push({ t: 'key', code: act.key }); continue; }
        if (t === at) cmds.push({ t: 'mouse', x: act.click[0], y: act.click[1], buttons: 1 });
        if (t + 6 === at) cmds.push({ t: 'mouse', x: act.click[0], y: act.click[1], buttons: 0 });
      }
      engine.step(s, cmds);
    }
    expect(s.halted).toBeNull();
  };

  it('boots into the game, walks, saves and restores', () => {
    const world = engine.load(files, 'ishar-amiga-aga') as ReturnType<typeof engine.newGame>['world'];
    const a = engine.newGame(world, 1);
    run(a, 9500);
    const scripts = () => a.machine.vm.ram.r16(0xb506);
    expect(scripts()).toBeGreaterThan(30);
    const standing = sha(a.machine.screen.pixels);
    run(a, 9780);
    expect(sha(a.machine.screen.pixels)).not.toBe(standing);

    const saved = engine.save(a);
    expect(saved.length).toBeLessThan(2_500_000);
    const b = engine.restore(world, saved);
    expect(sha(b.machine.memory)).toBe(sha(a.machine.memory));
    expect(sha(b.machine.screen.pixels)).toBe(sha(a.machine.screen.pixels));
    run(a, 9900);
    run(b, 9900);
    expect(sha(b.machine.memory)).toBe(sha(a.machine.memory));
    expect(sha(b.machine.screen.pixels)).toBe(sha(a.machine.screen.pixels));
    // null control: without the last click the turn does not happen
    const c = engine.restore(world, saved);
    while (c.machine.ticks < 9900) engine.step(c, []);
    expect(sha(c.machine.screen.pixels)).not.toBe(sha(a.machine.screen.pixels));
    console.log(`save size ${saved.length} bytes`);
  }, 120_000);
});
