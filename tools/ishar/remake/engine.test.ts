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
  const engine = makeEngine(install?.scripts, { pacing: false });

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

    // a file the game has open goes with the save (made-up contents)
    const held = a.machine as unknown as { open: { name: string; data: Uint8Array; at: number } | null };
    held.open = { name: 'X.DAT', data: Uint8Array.of(1, 2, 3), at: 1 };
    const saved = engine.save(a);
    expect(saved.length).toBeLessThan(400_000);
    const b = engine.restore(world, saved);
    expect(b.machine.openFile()).toEqual(a.machine.openFile());
    held.open = null;
    (b.machine as unknown as { open: null }).open = null;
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

  it('sounds when the pad is used, and paces passes by the original\'s processor time', () => {
    const world = engine.load(files, 'ishar-amiga-aga') as ReturnType<typeof engine.newGame>['world'];
    const a = engine.newGame(world, 1);
    run(a, 9500);
    const standing = engine.save(a);
    const loud = (s: State) => s.machine.heard.splice(0).some(([l]) => l.some(x => Math.abs(x) > 0.01));
    /** hold the turn button for `ticks` blanks: the times the compass changes, and whether anything sounded */
    const hold = (ticks: number, pacing: boolean) => {
      const s = engine.restore(world, standing), m = s.machine;
      m.pacing = pacing;
      m.listening = true;
      for (let i = 0; i < 100; i++) m.tick();
      loud(s);
      const compass = () => sha(Uint8Array.from({ length: 35 * 54 }, (_, i) => m.screen.pixels[(10 + Math.floor(i / 54)) * 320 + 262 + (i % 54)]!));
      let seen = compass(), turns = 0, sounded = 0;
      m.pointer(303, 108, 0);
      for (let i = 0; i < 6; i++) m.tick();
      for (let i = 0; i < 300; i++) {
        if (i === 0 && ticks) m.pointer(303, 108, 1);
        if (i === ticks) m.pointer(303, 108, 0);
        m.tick();
        if (loud(s)) sounded++;
        if (compass() !== seen) { seen = compass(); turns++; }
      }
      return { turns, sounded };
    };
    expect(hold(8, true).turns).toBe(1);
    // null control: without the processor's time the same hold repeats
    expect(hold(8, false).turns).toBeGreaterThan(1);
    const pressed = hold(8, false);
    expect(pressed.sounded).toBeGreaterThan(0);
    // null control: a machine that does not listen keeps nothing, and the game runs the same
    const [x, y] = [engine.restore(world, standing), engine.restore(world, standing)];
    x.machine.listening = true;
    for (let i = 0; i < 100; i++) { x.machine.tick(); y.machine.tick(); }
    expect(x.machine.heard.length).toBeGreaterThan(0);
    expect(y.machine.heard).toEqual([]);
    expect(sha(y.machine.memory)).toBe(sha(x.machine.memory));
  }, 120_000);

  // the movement pad and the game's disk menu, as screen coordinates
  it('saves and loads through the game\'s own disk menu', () => {
    const s = engine.newGame(engine.load(files, 'ishar-amiga-aga') as ReturnType<typeof engine.newGame>['world'], 1);
    run(s, 9950);
    const press = (cmd: Cmd) => engine.step(s, [cmd]);
    const wait = (n: number) => { for (let i = 0; i < n; i++) engine.step(s, []); };
    const click = (x: number, y: number) => {
      press({ t: 'mouse', x, y, buttons: 1 }); wait(5); press({ t: 'mouse', x, y, buttons: 0 }); wait(300);
    };
    const type = (text: string) => {
      for (const c of text) { engine.step(s, [{ t: 'key', code: c.charCodeAt(0), down: true }, { t: 'key', code: c.charCodeAt(0), down: false }]); wait(15); }
      wait(200);
    };
    /** the compass at the top right */
    const compass = () => {
      const p = s.machine.screen.pixels, rows: number[] = [];
      for (let y = 10; y < 45; y++) rows.push(...p.subarray(y * 320 + 262, y * 320 + 316));
      return sha(Uint8Array.from(rows));
    };
    const before = compass();
    click(308, 58); click(133, 146); click(266, 157);   // disk, save, accept the fee
    type('ab\r');
    type('\r');                                          // "insert the save disk"
    wait(300);
    expect([...s.machine.files].map(([k, v]) => [k, v.length])).toEqual([['AB.SAV', 5216]]);
    click(266, 108);                                    // turn left
    expect(compass()).not.toBe(before);
    click(308, 58); click(160, 154);                    // disk, load
    type('ab\r');
    type('\r');
    wait(600);
    expect(s.halted).toBeNull();
    expect(compass()).toBe(before);
  }, 120_000);
});
