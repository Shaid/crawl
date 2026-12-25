import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  canEnter, cellAt, decodeLevel, toggleDoor, type Ap1Level,
} from '../../abandonedplaces/amiga/view-model.ts';
import { stepPose } from '../games-abandonedplaces.ts';
import { makeScene } from '../../abandonedplaces/amiga/draw.ts';
import { parseLevel, LEVEL_BYTES, readEntrances, entranceOf } from '../../abandonedplaces/amiga/export-walker.ts';

function synth(rows: string[]): Ap1Level {
  const grid = new Uint16Array(1024);
  rows.forEach((r, y) => [...r].forEach((c, x) => { grid[y * 32 + x] = c === '#' ? 1 : c === 'i' ? 0x2000 : c === 'H' ? 0x4000 : 0; }));
  return { id: 0, label: 't', index: 0, file: 'x', areas: [[1]], teleports: [], start: { x: 0, y: 0, facing: 0, area: 0 }, scene: makeScene(grid, Array.from({ length: 10 }, () => [])) };
}
/** A level with one record of one list (`words` = the record's big-endian words). */
function withRecord(list: number, words: number[]): Ap1Level {
  const l = synth(['#####', '#...#', '#...#', '#####']);
  const r = new Uint8Array(0x40);
  words.forEach((w, i) => { r[i * 2] = w >> 8; r[i * 2 + 1] = w & 0xff; });
  const lists: Uint8Array[][] = Array.from({ length: 10 }, () => []);
  lists[list].push(r);
  return { ...l, scene: makeScene(l.scene.grid, lists) };
}

describe('AP1 movement / collision (synthetic)', () => {
  const lvl = synth(['#####', '#...#', '#.i.#', '#.H.#', '#####']);
  it('walls block, open admit, facing 0 is -y, east is +x', () => {
    expect(stepPose(lvl, { x: 1, y: 2, facing: 0 }, 'fwd')).toEqual({ x: 1, y: 1, facing: 0 });
    expect(stepPose(lvl, { x: 1, y: 1, facing: 0 }, 'fwd')).toBeNull();
    expect(stepPose(lvl, { x: 1, y: 1, facing: 1 }, 'fwd')).toEqual({ x: 2, y: 1, facing: 1 });
    expect(stepPose(lvl, { x: 1, y: 1, facing: 0 }, 'turnR')).toEqual({ x: 1, y: 1, facing: 1 });
    expect(stepPose(lvl, { x: 1, y: 1, facing: 0 }, 'turnL')).toEqual({ x: 1, y: 1, facing: 3 });
  });
  it('strafe/back follow the move tables 0xAD72/82/92', () => {
    expect(stepPose(lvl, { x: 2, y: 1, facing: 0 }, 'right')).toEqual({ x: 3, y: 1, facing: 0 });
    expect(stepPose(lvl, { x: 2, y: 1, facing: 0 }, 'left')).toEqual({ x: 1, y: 1, facing: 0 });
    expect(stepPose(lvl, { x: 2, y: 1, facing: 0 }, 'back')).toEqual({ x: 2, y: 2, facing: 0 });
  });
  it('monsters block; a closed door blocks until opened; a trigger square without a teleport blocks', () => {
    expect(canEnter(withRecord(8, [1, 2, 1]), 2, 1)).toBe(false);
    const door = withRecord(6, [1, 2, 1, 0, 0x0001]);
    expect(canEnter(door, 2, 1)).toBe(false);
    expect(toggleDoor(door, 2, 1)).toBe(true);
    expect(canEnter(door, 2, 1)).toBe(true);
    expect(canEnter(withRecord(7, [1, 2, 1]), 2, 1)).toBe(false);
    expect(canEnter(withRecord(7, [5, 2, 1]), 2, 1)).toBe(true);
  });
  it('illusory (0x2000) is walkable; 0x4000 never blocks the party', () => {
    expect(canEnter(lvl, 2, 2)).toBe(true);
    expect(canEnter(lvl, 2, 3)).toBe(true);
    expect(canEnter(lvl, -1, 0)).toBe(false);
  });
});

const R = resolve('public/assets/abandonedplaces/amiga/walker');
const have = existsSync(resolve(R, 'levels.json')) && existsSync(resolve('build/cache/abandonedplaces/dungeon1'));
const J = (p: string) => JSON.parse(readFileSync(resolve(R, p), 'utf8'));

describe.skipIf(!have)('AP1 real data', () => {
  const raw = J('levels.json');
  const levels = raw.map(decodeLevel) as Ap1Level[];

  it('36 levels; every list walk ends exactly at the 10,916-byte record boundary (36/36)', () => {
    expect(levels.length).toBe(36);
    for (let f = 1; f <= 3; f++) {
      const d = new Uint8Array(readFileSync(resolve(`build/cache/abandonedplaces/dungeon${f}`)));
      for (let n = 0; n < 12; n++) expect(parseLevel(d.subarray(n * LEVEL_BYTES, (n + 1) * LEVEL_BYTES)).end).toBe(LEVEL_BYTES);
    }
  });
  it('border is solid and start poses / teleport sources are open cells (null control: shifted sources are not)', () => {
    let srcOpen = 0, src = 0, shifted = 0;
    for (const l of levels) {
      for (let i = 0; i < 32; i++) for (const [x, y] of [[i, 0], [i, 31], [0, i], [31, i]]) expect(cellAt(l, x, y) & 1).toBe(1);
      expect(cellAt(l, l.start.x, l.start.y) & 1).toBe(0);
      for (const t of l.teleports) { src++; if (!(cellAt(l, t.x, t.y) & 1)) srcOpen++; if (!(cellAt(l, (t.x + 5) % 32, (t.y + 9) % 32) & 1)) shifted++; }
    }
    expect(srcOpen).toBe(src);
    expect(shifted).toBeLessThan(src * 0.8);
  });
  it('same-level teleport destinations are open cells', () => {
    for (const l of levels) for (const t of l.teleports) if (t.level === 0 || t.level - 1 === l.index) expect(cellAt(l, t.dx, t.dy) & 1).toBe(0);
  });
  it('cross-level teleport destinations land on open cells of level (value-1): 23/24 vs 7/24 for the (value) null', () => {
    let a = 0, b = 0, n = 0;
    for (const l of levels) {
      const base = l.id - l.index;
      for (const t of l.teleports) {
        if (t.level <= 0 || t.level - 1 === l.index) continue;
        n++;
        const tgt = levels[base + t.level - 1], alt = levels[base + t.level];
        if (tgt && !(cellAt(tgt, t.dx, t.dy) & 1)) a++;
        if (alt && !(cellAt(alt, t.dx, t.dy) & 1)) b++;
      }
    }
    expect(n).toBeGreaterThanOrEqual(20);
    expect(a / n).toBeGreaterThan(0.9);
    expect(b / n).toBeLessThan(0.5);
  });
  it('entrance table of `code`: 17 entries stand beside an exit of their own level, facing away (null: facing reversed)', () => {
    const entrances = readEntrances(new Uint8Array(readFileSync(resolve('build/cache/abandonedplaces/code'))));
    let hit = 0, reversed = 0;
    for (const l of levels) {
      const exits = l.teleports.filter((t) => t.level < 0);
      if (entranceOf(entrances, l.index + 1, exits)) hit++;
      if (entranceOf(entrances.map((e) => ({ ...e, facing: (e.facing + 2) & 3 })), l.index + 1, exits)) reversed++;
    }
    expect(hit).toBe(17);
    expect(reversed).toBeLessThan(3);
  });
});
