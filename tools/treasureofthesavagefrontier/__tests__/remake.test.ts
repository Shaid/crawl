/** The exported art and the engine on the user's files; skips without data/. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataHunk, exportEngineData, PALETTE_AT } from '../amiga/export-engine.ts';
import { fromBase64, makeTreasureEngine, START, type Cmd, type TreasureData } from '../remake/engine.ts';
import { clearMonsters, loadMonsters } from '../remake/script.ts';
import { renderView } from '../remake/view-factory.ts';
import paletteVectors from '../vectors/palette.json';

const dir = resolve(import.meta.dirname, '../../../data/ssi/TreasureSavageFrontNTSC/data');

describe.skipIf(!existsSync(join(dir, 'Treasure')))('treasures walking', () => {
  const out = mkdtempSync(join(tmpdir(), 'tsf-'));
  exportEngineData(dir, out);
  const data: TreasureData = JSON.parse(readFileSync(join(out, 'engine.json'), 'utf8'));
  rmSync(out, { recursive: true });

  it('takes the palette the program loads and the sky colour as it picks it', () => {
    const hunk = dataHunk(readFileSync(join(dir, 'Treasure')));
    expect(createHash('sha256').update(hunk.subarray(PALETTE_AT, PALETTE_AT + 96)).digest('hex')).toBe(paletteVectors.palette);
    for (const [opened, roofed, square, sky, floor] of paletteVectors.cases) {
      expect([paletteVectors.table[square >= 0x80 ? roofed : opened], floor]).toEqual([sky, 8]);
    }
  });

  it('walks, draws, saves and loads', () => {
    const engine = makeTreasureEngine(data);
    const s = engine.newGame(data, 1);
    expect([s.map, s.x, s.y, s.facing]).toEqual([16, START.x, START.y, START.facing]);
    for (let i = 0; i < 50 && s.run.wait; i++) engine.step(s, [s.run.wait.kind === 'menu' ? { kind: 'choose', n: 0 } : { kind: 'key' }]);
    expect(s.run.wait).toBeNull();
    expect(new Set(renderView(data, engine.view(s))).size).toBeGreaterThan(3);
    const back = engine.restore(data, engine.save(s));
    expect({ ...engine.view(back), lines: [], message: '' }).toEqual({ ...engine.view(s), lines: [], message: '' });
    for (let i = 0; i < 29; i++) {
      engine.step(s, [{ kind: 'map', by: 1 }]);
      renderView(data, engine.view(s));
    }
  });

  it('runs the start block: a menu, a picture, a question, and the same through save and load', () => {
    const engine = makeTreasureEngine(data);
    const cmd = (k: string) => (k === 'W' ? { kind: 'move', dir: 'forward' } : k === 'A' ? { kind: 'move', dir: 'left' }
      : k === 'D' ? { kind: 'move', dir: 'right' } : k === '_' ? { kind: 'key' } : { kind: 'choose', n: Number(k) - 1 }) as Cmd;
    const play = (keys: string, reload: boolean) => {
      let s = engine.newGame(data, 1);
      const waits = new Set<string>();
      for (const k of keys) {
        if (reload) s = engine.restore(data, engine.save(s));
        // text waits before a command that is not itself the answer
        for (let i = 0; i < 20 && k !== '_' && s.run.wait?.kind === 'key'; i++) engine.step(s, [{ kind: 'key' }]);
        engine.step(s, [cmd(k)]);
        if (s.run.wait) waits.add(s.run.wait.kind);
      }
      const { x, y, facing, block, picture, wait } = engine.view(s);
      return { x, y, facing, block, picture, wait, waits: [...waits].sort() };
    };
    for (const reload of [false, true]) {
      // the path ends at a yes/no question
      expect(play('W1WWAWWWWDW', reload)).toEqual({ x: 3, y: 9, facing: 0, block: 16, picture: 28, wait: 'menu', waits: ['ask', 'menu'] });
      // both answers at the gate end with the clear-and-stop command: no other block is loaded
      expect(play('W1WAWWWWWWWWWW2__', reload)).toMatchObject({ x: 0, y: 11, block: 16, wait: null });
    }
  });

  it('keeps the square stepped from, for the scripts that put the party back', () => {
    const engine = makeTreasureEngine(data);
    const s = engine.newGame(data, 1);
    for (let i = 0; i < 20 && s.run.wait; i++) engine.step(s, [s.run.wait.kind === 'menu' ? { kind: 'choose', n: 0 } : { kind: 'key' }]);
    engine.step(s, [{ kind: 'move', dir: 'forward' }]);
    for (let i = 0; i < 20 && s.run.wait; i++) engine.step(s, [s.run.wait.kind === 'menu' ? { kind: 'choose', n: 0 } : { kind: 'key' }]);
    expect([s.run.mem.words[0x17], s.run.mem.words[0x18]]).toEqual([START.x, START.y]);
  });

  it('loads the monsters a script names, keeps them through a save and forgets them after the fight', () => {
    const engine = makeTreasureEngine(data);
    const s = engine.newGame(data, 1);
    const kinds = Object.keys(data.monsters!.cha).map(Number);
    loadMonsters(s.run, { cha: (id) => fromBase64(data.monsters!.cha[id]), itm: () => undefined, spc: () => undefined }, [kinds[0], 3, 1, 2, 0]);
    expect(s.run.monsters.list.length).toBe(3);
    expect(engine.restore(data, engine.save(s)).run.monsters.list.map((m) => m.record.length)).toEqual([0x1b2, 0x1b2, 0x1b2]);
    clearMonsters(s.run);
    expect(engine.restore(data, engine.save(s)).run.monsters.list).toEqual([]);
  });
});
