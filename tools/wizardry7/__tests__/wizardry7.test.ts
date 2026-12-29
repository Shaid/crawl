/** Made-up data only; nothing here comes from the game's files. */
import { describe, expect, it } from 'vitest';
import { parseMazeSet, parsePalette, parsePic } from '../pictures.ts';
import { canStepForward, cellAt, edge, outsideValue, packed, parseLevel, sectionTable, usedBlocks } from '../maze.ts';
import { drawView, SCREEN_W, type ViewAssets } from '../view.ts';
import { similarity } from '../compare-bmp.ts';

/** one 8x2 image, one piece record (column 1, row 3) */
function madeUpSet(): Uint8Array {
  const b = new Uint8Array(32 + 16);
  const d = new DataView(b.buffer);
  d.setUint16(0, 1, true);
  d.setUint16(2, 1, true);
  d.setUint16(4, 2, true); // paragraph 2 -> offset 32
  b[8] = 1;
  b[9] = 2;
  b.set([0, 1, 0, 0, 1], 10);
  for (let i = 0; i < 16; i++) b[32 + i] = i === 3 ? 255 : i + 10;
  return b;
}

const assets = (): ViewAssets => ({
  sets: [parseMazeSet(madeUpSet())],
  pics: [],
  shadeLimit: new Uint8Array(256).fill(255),
  limits: { wallRight: 300, bottom: -1, bottomAs: -1 },
});

describe('pictures', () => {
  it('reads a set', () => {
    const set = parseMazeSet(madeUpSet());
    expect(set.images[0]!.width).toBe(8);
    expect(set.images[0]!.pixels[1]).toBe(11);
    expect(set.pieces[0]).toEqual({ image: 0, destX: 1, destY: 0, clip: 0, width: 1 });
  });

  it('reads a framed picture and refuses the length-prefixed kind', () => {
    const b = new Uint8Array(8 + 64);
    b.set([1, 0, 1, 1, 8, 0, 0, 0]);
    expect(parsePic(b)![0]!.pixels.length).toBe(64);
    const c = new Uint8Array(10);
    c[0] = 6;
    expect(parsePic(c)).toBeNull();
  });

  it('scales 6-bit palette values', () => {
    const p = new Uint8Array(768);
    p.set([63, 0, 32]);
    expect(parsePalette(p)[0]).toEqual({ r: 255, g: 0, b: 130 });
  });

  it('matches a doubled bitmap only when it is the same picture', () => {
    const img = { width: 2, height: 1, pixels: Uint8Array.from([5, 6]) };
    const bmp = { width: 4, height: 2, pixels: Uint8Array.from([5, 5, 6, 6, 5, 5, 6, 6]) };
    expect(similarity(img, bmp)).toBe(1);
    expect(similarity({ ...img, pixels: Uint8Array.from([6, 5]) }, bmp)).toBeLessThan(1);
  });
});

describe('view', () => {
  it('draws a piece, keyed and mirrored', () => {
    // one source pixel is a 2x2 block
    const at = (s: Uint8Array, x: number, y: number) => s[y * 2 * SCREEN_W + x * 2];
    const plain = drawView([[1, 0, 0, 2, -1]], assets());
    expect(at(plain, 8, 0)).toBe(10);
    expect(at(plain, 11, 0)).toBe(0); // 255 is skipped in mode 2
    expect(at(drawView([[1, 0, 0, 0, -1]], assets()), 11, 0)).toBe(255);
    expect(at(drawView([[1, 0, 0, 2, 0]], assets()), 8, 0)).toBe(17);
  });

  it('fills rows inclusively and columns exclusively', () => {
    const s = drawView([[0, 1, 1, 2, 1, 7]], assets());
    const row = (y: number) => [...s.subarray(y * SCREEN_W + 1, y * SCREEN_W + 5)];
    expect(row(2)).toEqual([0, 7, 7, 0]);
    expect(row(3)).toEqual([0, 0, 0, 0]);
  });
});

describe('maze', () => {
  // two blocks side by side, the rest unused at (0,0)
  const record = new Uint8Array(2768);
  record[0x490] = 8;
  record[0x491] = 16;
  record[0x4a0] = 8;
  record[0x4a1] = 8;
  record[0x90] = 0x20; // square 1: north edge 2
  record[0x290 + 32] = 0x01; // square 64: east edge 1
  const level = parseLevel(record);

  it('reads packed fields', () => {
    expect(packed(Uint8Array.from([0b11000000, 0b00000001]), 0, 1, 6)).toBe(0b000111);
    expect(level.wallNorth[1]).toBe(2);
    expect(level.wallEast[64]).toBe(1);
  });

  it('places blocks on the grid and finds edges of neighbours', () => {
    expect(cellAt(level, 9, 8)).toBe(1);
    expect(cellAt(level, 16, 8)).toBe(64);
    expect(cellAt(level, 40, 40)).toBe(-1);
    expect(usedBlocks(level)).toEqual([0, 1]);
    expect(edge(level, 9, 2, 1)).toBe(2); // south of (9,9) is the north edge of square 1
    expect(edge(level, 65, 3, 1)).toBe(1); // west of the second square is the first's east edge
    expect(edge(level, 0, 3, 1)).toBe(outsideValue(1));
    expect([outsideValue(1), outsideValue(2), outsideValue(6)]).toEqual([2, 4, 0]);
  });

  it('steps through some edge values only', () => {
    expect(canStepForward(level, 1, 0, 1)).toBe(false);
    expect(canStepForward(level, 64, 1, 1)).toBe(true);
  });

  it('adds up the section table', () => {
    const m = new Uint8Array(40);
    m.set([4, 0, 8, 0]);
    m[20] = 3;
    m[22] = 2;
    expect(sectionTable(m)[1]).toEqual({ offset: 12, size: 8, count: 2 });
  });
});
