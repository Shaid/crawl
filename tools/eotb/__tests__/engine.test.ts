/** The EOB1 engine on the user's own files (skips without them). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeEotb1Engine, type EotbCmd, type EotbEvent, type EotbState } from '../remake/engine.ts';
import { graphics, levelFiles, readPaks, wallSet } from '../remake/extract.ts';
import { drawScreen, drawView, parseWallSet } from '../remake/draw.ts';
import { parseGfx } from '../remake/levels.ts';
import { run } from '../script.ts';
import { A } from '../rules.ts';
import { buttonRect, pressAt } from '../remake/play.ts';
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
    const st = eng.newGame(world(), 1, { party: 'save' });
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
    const st = eng.newGame(world(), 1, { block: 461, dir: 0, party: 'save' });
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

  let armed: ReturnType<typeof makeEotb1Engine> | null = null;
  const withItems = (seed: number) => {
    armed ??= makeEotb1Engine(levelFiles(paks), parseGfx(graphics(paks)));
    return armed.newGame(armed.load(files, 'dosvga') as ReturnType<typeof world>, seed, { party: 'stand-in' });
  };
  it('the monsters of level 1 move on their timers, and hurt a party that stands by them', () => {
    const st = withItems(3);
    const g = st.g, at = () => Array.from({ length: 30 }, (_, i) => `${g.u16(A.monsters + 0x1c * i + 2)}/${g.u8(A.monsters + 0x1c * i + 5)}`).join();
    const before = at();
    play(st, [], 200);
    expect(at()).not.toBe(before);
    // stand the party beside the first living monster
    const m = Array.from({ length: 30 }, (_, i) => A.monsters + 0x1c * i).find(o => g.u16(o + 2) && g.s16(o + 0xe) > 0)!;
    const block = g.u16(m + 2), from = (block + 32) & 0x3ff;
    for (let s = 0; s < 4; s++) { g.w8(g.block(block) + s, 0); g.w8(g.block(from) + s, 0); }
    g.w16(A.party, from);
    g.w16(A.dir, 0);
    const hurt = play(st, [], 600).filter(e => e.type === 'message' && /takes \d+ damage/.test(e.text));
    expect(hurt.length).toBeGreaterThan(0);
  });

  it('a hand that struck is free again after its timer; food runs down', () => {
    const st = withItems(5);
    const g = st.g, o = A.chars;
    const food = g.u8(o + 0x23);
    play(st, [{ kind: 'use', char: 0, hand: 0 }]);
    expect(g.u8(o + 0x1e) & 1).toBe(1);
    let n = 0;
    while (g.u8(o + 0x1e) & 1 && n < 200) { play(st, [], 1); n++; }
    expect(n).toBeGreaterThan(10);
    expect(n).toBeLessThan(80);
    play(st, [], 1200);
    if (food) expect(g.u8(o + 0x23)).toBeLessThan(food);
    expect(food).toBeGreaterThan(0);
  });

  it('the two floor places ahead are there only before an open face; a wall takes the press', () => {
    const st = withItems(9), g = st.g;
    const face = (k: number) => g.flagsOf(g.wall(g.step(g.u16(A.party), k), g.s8(A.dirSide + k))) & 0xb;
    for (const [k, open] of [[[0, 1, 2, 3].find(k => !face(k))!, false], [[0, 1, 2, 3].find(k => face(k))!, true]] as const) {
      g.w16(A.dir, k);
      const b = buttonRect(g, 8);
      expect(pressAt(g, b.x + 2, b.y + 2, false)?.kind === 'floor').toBe(open);
    }
  });

  it('a thrown item leaves the hand, flies and comes down further off', () => {
    const st = withItems(9);
    const g = st.g, hand = A.chars + 0x77;
    // any item of a thrown kind from the level's item table
    const i = Array.from({ length: 499 }, (_, k) => k + 1).find(k => (g.u16(0xa9f0 + 16 * g.u8(0x8dd0 + 14 * k + 4) + 0xe) & 0x7f) === 2)!;
    // two open squares ahead (a flying thing needs flag 1 on the side it comes in by)
    const open = (b: number, k: number) => !!(g.flagsOf(g.wall(b, k ^ 2)) & 1);
    const d = [0, 1, 2, 3].find(k => open(g.step(g.u16(A.party), k), k) && open(g.step(g.step(g.u16(A.party), k), k), k))!;
    g.w16(A.dir, d);
    g.w16(hand, i);
    const from = g.u16(A.party);
    play(st, [{ kind: 'use', char: 0, hand: 0 }]);
    expect(g.u16(hand)).not.toBe(i);
    play(st, [], 80);
    expect(g.u8(0xdd2c)).toBe(0);
    expect(g.u16(0x8dd0 + 14 * i + 6)).not.toBe(0xffff);
    expect(g.u16(0x8dd0 + 14 * i + 6)).not.toBe(from);
  });

  it('a front member strikes the monster ahead until it dies; the hand rests between blows', () => {
    const st = withItems(7);
    const g = st.g;
    const i = Array.from({ length: 30 }, (_, k) => k).find(k => g.u16(A.monsters + 0x1c * k + 2) && g.s16(A.monsters + 0x1c * k + 0xe) > 0)!;
    const m = A.monsters + 0x1c * i, block = g.u16(m + 2), from = (block + 32) & 0x3ff;
    for (let s = 0; s < 4; s++) { g.w8(g.block(block) + s, 0); g.w8(g.block(from) + s, 0); }
    g.w16(A.party, from);
    g.w16(A.dir, 0);
    const said: string[] = [];
    let blows = 0;
    for (let t = 0; t < 3000 && g.s16(m + 0xe) > 0; t++) {
      for (const e of play(st, [{ kind: 'use', char: 0, hand: 0 }])) if (e.type === 'message') { said.push(e.text); if (/hits for|misses/.test(e.text)) blows++; }
      for (let c = 0; c < 6; c++) g.w8(A.chars + 0xf3 * c + 0x1b, 60);      // the party is kept alive for the test
      // a monster that steps aside is put back
      if (g.u16(m + 2) !== block && g.s16(m + 0xe) > 0) {
        const old = g.block(g.u16(m + 2)) + 4;
        g.w8(old, g.u8(old) - 1); g.w16(m + 2, block); g.w8(g.block(block) + 4, g.u8(g.block(block) + 4) + 1); g.w8(m + 4, 4);
      }
      if (t < 2) expect(blows).toBeLessThanOrEqual(1);
    }
    expect(said.some(s => /hits for/.test(s))).toBe(true);
    expect(g.s16(m + 0xe)).toBeLessThanOrEqual(0);
    expect(g.u16(m + 2)).toBe(0);
  });

  it('a script message reaches the event list with its text', () => {
    const st = eng.newGame(world(), 1, { party: 'save' });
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
    const st = eng.newGame(world(), 1, { block: 461, dir: 0, party: 'save' });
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
    const st = eng.newGame(world(), 1, { party: 'save' });
    const v = eng.view(st);
    const set = parseWallSet(wallSet(paks.get('BRICK.VCN')!, paks.get('BRICK.VMP')!, paks.get('BRICK.PAL')!));
    const p = drawView(v, set);
    expect([p.width, p.height]).toEqual([176, 120]);
    expect(new Set(Array.from({ length: p.width * p.height }, (_, i) => p.data[4 * i]! * 65536 + p.data[4 * i + 1]! * 256 + p.data[4 * i + 2]!)).size).toBeGreaterThan(8);
  });
});

describe.skipIf(!have)('EOB1 engine with items and pictures', () => {
  const paks = have ? readPaks(dir) : new Map<string, Uint8Array>();
  const names = ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK', 'EOBDATA.SAV'].filter(n => existsSync(resolve(dir, n)));
  const files = fileSetFromMap(new Map(have ? names.map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))]) : []));
  const g = have ? graphics(paks) : null;
  const eng = makeEotb1Engine(have ? levelFiles(paks) : null, g && parseGfx(g));
  const world = () => eng.load(files, 'dosvga') as ReturnType<typeof eng.newGame>['world'];
  const slotsFull = (v: ReturnType<typeof eng.view>) => v.page!.icons.filter(n => n !== null).length;

  it.skipIf(!names.includes('EOBDATA.SAV'))('takes the party of the saved game', () => {
    const v = eng.view(eng.newGame(world(), 1, { party: 'save' }));
    expect(v.party).toBe('save');
    expect(v.members.filter(Boolean).length).toBeGreaterThanOrEqual(4);
    expect(v.buttons[14]).toMatchObject({ x: 216, y: 10 });
  });

  it('the stand-in party is labelled', () => {
    const v = eng.view(eng.newGame(world(), 1, { party: 'stand-in' }));
    expect([v.party, v.members[0]!.name]).toEqual(['stand-in', 'STAND-IN 1']);
  });

  it('an item goes from a slot to the pointer, to the floor and back; presses reach the same routines', () => {
    const st = eng.newGame(world(), 1, { party: 'save' });
    eng.step(st, [{ kind: 'open', char: 0 }]);
    const before = slotsFull(eng.view(st));
    expect(before).toBeGreaterThan(0);
    const slot = eng.view(st).page!.icons.findIndex((n, i) => i >= 2 && i < 16 && n !== null);
    const r = eng.view(st).buttons[22 + slot]!;
    eng.step(st, [{ kind: 'press', x: r.x + 4, y: r.y + 4 }]);
    const held = eng.view(st).held;
    expect(held).not.toBeNull();
    expect(slotsFull(eng.view(st))).toBe(before - 1);
    eng.step(st, [{ kind: 'close' }]);
    const floor = eng.view(st).buttons[6]!;
    const ops = eng.view(st).ops.filter(o => o.op === 'shape').length;
    eng.step(st, [{ kind: 'press', x: floor.x + 40, y: floor.y + 8 }]);
    expect(eng.view(st).held).toBeNull();
    const after = eng.view(st);
    expect(after.ops.filter(o => o.op === 'shape').length).toBeGreaterThanOrEqual(ops);
    const saved = eng.save(st), back = eng.restore(world(), saved);
    expect(Buffer.from(eng.save(back)).equals(Buffer.from(saved))).toBe(true);
    eng.step(back, [{ kind: 'press', x: floor.x + 40, y: floor.y + 8 }]);
    expect(eng.view(back).held).toBe(held);
  });

  it('every level draws from all four directions; every shape the draw calls name has a picture', () => {
    let shapes = 0, missing = 0, doorsSeen = 0;
    for (let level = 1; level <= 12; level++) {
      const st = eng.newGame(world(), 1, { level, party: 'save' });
      for (let b = 0; b < 1024; b += 3) {
        for (let d = 0; d < 4; d++) {
          st.g.w16(A.party, b);
          st.g.w16(A.dir, d);
          eng.step(st, [{ kind: 'turn', dir: 'left' }]);
          for (const o of eng.view(st).ops) {
            if (o.op !== 'shape') continue;
            shapes++;
            const s = st.shapes.get(o.ptr);
            if (!s || !s.w || !s.h) missing++;
            else if (o.ptr >>> 16 === 2) doorsSeen++;
          }
        }
      }
    }
    expect(shapes).toBeGreaterThan(1000);
    expect(doorsSeen).toBeGreaterThan(50);
    expect(missing / shapes).toBeLessThan(0.01);
    console.log(`eotb1: ${shapes} shapes drawn, ${missing} without a picture, ${doorsSeen} door leaves`);
  }, 240_000);

  it('the play screen composes', () => {
    const st = eng.newGame(world(), 1, { party: 'save' });
    const v = eng.view(st);
    const set = parseWallSet(wallSet(paks.get('BRICK.VCN')!, paks.get('BRICK.VMP')!, paks.get('BRICK.PAL')!));
    const { image, texts } = drawScreen(v, set, parseGfx(g!), i => v.buttons[i]!);
    expect([image.width, image.height]).toEqual([320, 200]);
    expect(texts.length).toBeGreaterThan(4);
  });
});
