import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseInes } from '../rom.ts';
import { readPictures, MONSTER_TABLE, PORTRAIT_TABLE, MONSTER_FULL_WIDTH_FROM_ID, renderSpritePicture } from '../pictures.ts';
import { readAreas, readViewBackgrounds, readWallPieces } from '../view.ts';

const ROM = 'data/mm1/nes/Might & Magic - Secret of the Inner Sanctum (USA).nes';
const have = existsSync(ROM);

describe.skipIf(!have)('MM1 NES graphics (needs the retail ROM)', () => {
  const rom = parseInes(readFileSync(ROM));
  it('has the MMC3 / CHR-ROM layout', () => {
    expect(rom.mapper).toBe(4);
    expect(rom.prg.length).toBe(262144);
    expect(rom.chr.length).toBe(262144);
  });
  it('reads 94 monster and 78 portrait records', () => {
    const m = readPictures(rom, MONSTER_TABLE, { fullWidthFromId: MONSTER_FULL_WIDTH_FROM_ID });
    const p = readPictures(rom, PORTRAIT_TABLE, { layout: 'halves' });
    expect(m).toHaveLength(94);
    expect(p).toHaveLength(78);
    expect(new Set(m.map((x) => x.addr)).size).toBe(89);
    expect(m.filter((x) => x.kind === 'bg')).toHaveLength(21);
    for (const x of p) expect(x.kind).toBe('sprite');
  });
  it('sprite pictures are opaque somewhere and transparent elsewhere', () => {
    const s = readPictures(rom, MONSTER_TABLE).find((x) => x.kind === 'sprite');
    if (!s || s.kind !== 'sprite') throw new Error('no sprite picture');
    const img = renderSpritePicture(rom, s);
    let opaque = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i]) opaque++;
    expect(opaque).toBeGreaterThan(100);
    expect(opaque).toBeLessThan(64 * 64);
  });
  it('reads 55 areas, 8 backgrounds and 300 wall pieces', () => {
    expect(readAreas(rom)).toHaveLength(55);
    const bgs = readViewBackgrounds(rom);
    expect(bgs).toHaveLength(8);
    for (const b of bgs) expect(b.tiles).toHaveLength(384);
    expect(readWallPieces(rom)).toHaveLength(300);
  });
});
