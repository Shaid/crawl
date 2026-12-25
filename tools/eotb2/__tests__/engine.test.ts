/** The EOB2 engine on the user's files: a new game, the pad through the program's button rectangles, save and load. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { H } from '../items.ts';
import { B } from '../remake/rules.ts';
import { BAG, button, makeEotb2Engine } from '../remake/engine.ts';
import { extract } from '../remake/extract.ts';
import { parseGfx, parseLevels } from '../remake/shell-entry.ts';

const DATA = join(import.meta.dirname, '../../../data/eotb2/dosvga');

describe.skipIf(!existsSync(join(DATA, 'START.EXE')))('EOB2 engine, walking', () => {
  const out = existsSync(DATA) ? mkdtempSync(join(tmpdir(), 'eotb2-')) : '';
  const made = existsSync(join(DATA, 'START.EXE')) ? extract(DATA, out) : { levels: 0, wallSets: 0 };
  const levels = out ? parseLevels(JSON.parse(readFileSync(join(out, 'levels.json'), 'utf8'))) : [];
  const gfx = out ? parseGfx(JSON.parse(readFileSync(join(out, 'gfx.json'), 'utf8'))) : null;
  if (out) rmSync(out, { recursive: true, force: true });
  const engine = makeEotb2Engine(levels, gfx);
  const files = { has: () => true, size: () => 1, read: (n: string) => new Uint8Array(readFileSync(join(DATA, n))) };

  it('walks from the new game\'s square, turns by a press on the pad and opens what it may', async () => {
    expect(made.levels).toBe(16);
    const world = await engine.load(files, 'dosvga'), st = engine.newGame(world, 1);
    const at = () => [st.g.u16(B.level), st.g.u16(B.party), st.g.u16(B.dir)];
    expect(at()).toEqual([4, 0xab, 2]);
    const r = button(world.ds, 55);                       // turn right
    engine.step(st, [{ kind: 'press', x: r.x + 2, y: r.y + 2 }]);
    expect(at()).toEqual([4, 0xab, 3]);
    // every reachable square of the start level by the four steps (doors as they stand)
    const seen = new Set([st.g.u16(B.party)]), queue = [st.g.u16(B.party)];
    while (queue.length) {
      const b = queue.pop()!;
      for (let d = 0; d < 4; d++) {
        const t = st.g.passable(b, d);
        if (t !== 0xffff && !seen.has(t)) { seen.add(t); queue.push(t); }
      }
    }
    expect(seen.size).toBeGreaterThan(20);
  });
  it('takes an item from underfoot by a press, keeps it through a save and puts it back', async () => {
    const world = await engine.load(files, 'dosvga');
    let done = 0;
    for (let level = 1; level <= 16 && !done; level++) {
      const st = engine.newGame(world, 1, { level }), g = st.g;
      for (let b = 0; b < 1024 && !done; b++) {
        if (!g.u16(g.block(b) + 6) || g.u16(g.block(b) + 8) || g.s8(g.block(b))) continue;
        for (let dir = 0; dir < 4 && !done; dir++) {
          g.w16(B.party, b);
          g.w16(B.dir, dir);
          for (const i of [6, 7]) {
            const r = button(world.ds, i), press = { kind: 'press' as const, x: r.x + 4, y: r.y + r.h - 2 };
            engine.step(st, [press]);
            const held = engine.view(st).held;
            if (held === null) continue;
            done++;
            expect(g.u16(g.block(b) + 6) === g.u16(H.hand)).toBe(false);
            const back = engine.restore(world, engine.save(st));
            expect(engine.view(back).held).toBe(held);
            const bag = { kind: 'press' as const, x: BAG.x + 2, y: BAG.y + 2 };
            engine.step(back, [bag]);
            expect([engine.view(back).held, engine.view(back).bag]).toEqual([null, 1]);
            engine.step(back, [bag]);
            engine.step(back, [press]);
            expect([engine.view(back).held, back.g.u16(back.g.block(b) + 6) > 0]).toEqual([null, true]);
            break;
          }
        }
      }
    }
    expect(done).toBe(1);
  });
  it('every level enters and a save restores the same view', async () => {
    const world = await engine.load(files, 'dosvga');
    for (let level = 1; level <= 16; level++) {
      const st = engine.newGame(world, 1, { level });
      expect(engine.view(st).level).toBe(level);
    }
    const st = engine.newGame(world, 7);
    engine.step(st, [{ kind: 'turn', dir: 'left' }]);
    engine.step(st, [{ kind: 'move', dir: 'forward' }]);
    const again = engine.restore(world, engine.save(st));
    expect(engine.view(again)).toEqual(engine.view(st));
    expect(engine.save(again)).toEqual(engine.save(st));
  });
  it('a stairs script takes the party to another level, and the squares left behind are saved', async () => {
    const world = await engine.load(files, 'dosvga');
    // every scripted square, entered by a step from a neighbour, until one changes the level
    let moved: ReturnType<typeof engine.newGame> | null = null;
    for (let level = 1; level <= 16 && !moved; level++) {
      const probe = engine.newGame(world, 1, { level });
      for (let b = 0; b < 1024 && !moved; b++) {
        if (!probe.g.u16(probe.g.block(b) + 8)) continue;
        for (let d = 0; d < 4; d++) {
          const from = probe.g.step(b, d ^ 2);
          const st = engine.newGame(world, 1, { level, block: from, dir: d });
          if (st.g.passable(from, d) === 0xffff) continue;
          engine.step(st, [{ kind: 'move', dir: 'forward' }]);
          if (st.g.u16(B.level) !== level || st.g.u16(B.sub) !== 0) { moved = st; break; }
        }
      }
    }
    expect(moved).not.toBeNull();
    expect(Object.keys(moved!.left).length).toBe(1);
    const again = engine.restore(world, engine.save(moved!));
    expect(engine.view(again)).toEqual(engine.view(moved!));
    expect(engine.save(again)).toEqual(engine.save(moved!));
  });
  it('a door button opens its door only when the click is on it', async () => {
    const world = await engine.load(files, 'dosvga');
    // every closed door that faces a free square and has a button picture, until one is found
    let tried = 0;
    for (let level = 1; level <= 16 && !tried; level++) {
      const probe = engine.newGame(world, 1, { level });
      for (let b = 0; b < 1024 && !tried; b++) {
        for (let d = 0; d < 4; d++) {
          const g = probe.g, wall = g.s8(g.block(b) + (d ^ 2));
          if ((g.flagsOf(wall) & 0x28) !== 0x28 || g.s8(B.wallShape + wall) !== -1 || g.s8(B.wallSpecial + wall) !== 1) continue;
          const from = g.step(b, d ^ 2), st = engine.newGame(world, 1, { level, block: from, dir: d });
          const view = engine.view(st);
          // the button: the last shape of the doorway straight ahead that is not a leaf
          const button = view.ops.flatMap(o => (o.op === 'shape' && o.ptr >>> 16 === 3 ? [o] : [])).at(-1);
          if (!button) continue;
          const shape = view.shapes.get(button.ptr)!;
          engine.step(st, [{ kind: 'press', x: 4, y: 110 }]);             // on the view, beside the button
          expect(st.g.u16(B.doors)).toBe(0);
          engine.step(st, [{ kind: 'press', x: button.x + shape.w * 4, y: button.y + (shape.h >> 1) }]);
          expect(st.g.u16(B.doors)).toBe(b);
          tried++;
          break;
        }
      }
    }
    expect(tried).toBe(1);
  });
});
