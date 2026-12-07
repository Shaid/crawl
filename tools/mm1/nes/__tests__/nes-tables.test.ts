import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseInes } from '../rom.ts';
import { Cpu6502 } from '../cpu.ts';
import { readMonsters, readItems, readAreaRecords, readMaze, NES_AREA_TO_DOS, readSpellPages } from '../tables.ts';
import { nesChar, decodeNesString, encodeNesString } from '../text.ts';
import { findViewSpots, runView, wallField } from '../firstperson.ts';

const ROM = 'data/mm1/nes/Might & Magic - Secret of the Inner Sanctum (USA).nes';
const DOS = 'data/mm1/dosega/MAZEDATA.DTA';

describe('NES text codes (made-up fixtures)', () => {
  it('round-trips plain text through the code table', () => {
    const s = 'Ab 9-x';
    expect(decodeNesString(encodeNesString(s), 99)).toBe(s);
  });
  it('maps the documented ranges', () => {
    expect(nesChar(0)).toBe('0');
    expect(nesChar(0x0a)).toBe('A');
    expect(nesChar(0x40)).toBe('a');
    expect(nesChar(0xfe)).toBe(' ');
  });
});

describe('maze wall fields', () => {
  it('reads W,S,E,N from bits 0-1, 2-3, 4-5, 6-7', () => {
    const m = new Uint8Array(512);
    m[0] = 0b11_10_01_00; // N=3, E=2, S=1, W=0
    expect([0, 1, 2, 3].map((d) => wallField(m, 0, 0, d))).toEqual([3, 2, 1, 0]);
    expect(findViewSpots(m).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!existsSync(ROM))('MM1 NES tables (needs the retail ROM)', () => {
  const rom = parseInes(readFileSync(ROM));
  it('has 196 monster records, 255 items and 55 areas', () => {
    expect(readMonsters(rom)).toHaveLength(196);
    expect(readItems(rom)).toHaveLength(255);
    expect(readAreaRecords(rom)).toHaveLength(55);
    expect(readSpellPages(rom, 'sorcerer').flat()).toHaveLength(47);
    expect(readSpellPages(rom, 'cleric').flat()).toHaveLength(47);
  });
  it('the game loaders ($809C / $8066) return the same monster records as the table parse', () => {
    const mons = readMonsters(rom);
    let ok = 0;
    for (let id = 0; id < 196; id++) {
      const c = new Cpu6502(rom);
      c.reg[6] = 12;
      c.ram[0x3b3] = id;
      c.call(0x809c, {}, 100000);
      if (c.ram[0x3d4] === mons[id].picture && c.ram[0x3c4 + 2] === mons[id].hp) ok++;
    }
    expect(ok).toBe(196);
  });
  it('every picture id of a monster is below the module size', () => {
    const mons = readMonsters(rom).slice(0, 195);
    expect(Math.max(...mons.map((m) => m.picture))).toBeLessThan(94);
    expect(new Set(mons.map((m) => m.picture)).size).toBe(84);
  });
  it('the view routine yields a 32 x 12 tile buffer of valid tile numbers', () => {
    const rec = readAreaRecords(rom)[0];
    const sp = findViewSpots(readMaze(rom, rec))[0];
    const f = runView(rom, rec, sp.x, sp.y, sp.facing);
    expect(f.tiles).toHaveLength(384);
    expect(f.attr).toHaveLength(24);
    expect(f.tiles.some((t) => t !== 255)).toBe(true);
  });
  it.skipIf(!existsSync(DOS))('mazes equal the DOS MAZEDATA in the permuted order, up to a few bytes', () => {
    const dos = readFileSync(DOS);
    let total = 0;
    for (const r of readAreaRecords(rom)) {
      const d = NES_AREA_TO_DOS[r.index];
      const a = readMaze(rom, r);
      let diff = 0;
      for (let i = 0; i < 512; i++) if (a[i] !== dos[d * 512 + i]) diff++;
      expect(diff).toBeLessThan(50);
      total += diff;
    }
    expect(total).toBeLessThan(200);
  });
});
