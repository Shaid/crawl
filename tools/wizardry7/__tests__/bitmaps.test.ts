/** bitmaps.ts on made-up art and rules; verify.ts compares it with the program. */
import { describe, expect, it } from 'vitest';
import { bitmapKind, bitmapPiece, parseBitmap } from '../bitmaps.ts';
import type { MazeSet } from '../pictures.ts';
import type { BitmapRules } from '../program.ts';

const rules: BitmapRules = {
  kinds: [{ count: 2, slot: null, slotExcluded: false, kind: 0 }, { count: 3, slot: 1, slotExcluded: true, kind: 1 }],
  behaviour: { 0: 'plain', 1: 'plain' },
  baseException: { placement: -2, image: -2 },
  flips: [],
  neverMirrored: [],
  leftEdge: -1,
  rightEdge: 639,
};

/** An 8x2 BMP: bottom row 1..8, top row 9..15 and a transparent 255. */
function bmp(): Uint8Array {
  const b = new Uint8Array(14 + 40 + 1024 + 16);
  const d = new DataView(b.buffer);
  b.set([0x42, 0x4d]);
  d.setUint32(14, 40, true);
  d.setInt32(18, 8, true);
  d.setInt32(22, 2, true);
  d.setUint16(28, 8, true);
  b.set(Array.from({ length: 16 }, (_, i) => (i === 15 ? 255 : i + 1)), 14 + 40 + 1024);
  return b;
}

const set = { images: [], pieces: [{ image: 0, destX: 0, destY: 3, clip: 1, width: 1 }] } as unknown as MazeSet;

describe('the bitmap path', () => {
  it('knows a set by its image count and slot', () => {
    expect(bitmapKind(rules, 2, 5)).toBe(0);
    expect(bitmapKind(rules, 3, 0)).toBe(1);
    expect(bitmapKind(rules, 3, 1)).toBeUndefined();
  });

  it('draws bottom-up at twice the piece position, skipping 255', () => {
    const screen = new Uint8Array(640 * 400).fill(77);
    const image = parseBitmap(bmp());
    expect(bitmapPiece(screen, rules, set, { images: [image], kind: 0 }, 0, 2, -1)).toBe(true);
    expect([...screen.subarray(6 * 640 + 16, 6 * 640 + 24)]).toEqual([9, 10, 11, 12, 13, 14, 15, 77]);
    expect([...screen.subarray(7 * 640 + 16, 7 * 640 + 24)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('falls back for a set it does not know or an image it lacks', () => {
    const screen = new Uint8Array(640 * 400);
    expect(bitmapPiece(screen, rules, set, { images: [], kind: 0 }, 0, 2, -1)).toBe(false);
    expect(bitmapPiece(screen, rules, set, { images: [parseBitmap(bmp())], kind: undefined }, 0, 2, -1)).toBe(false);
    expect(screen.some((v) => v)).toBe(false);
  });
});
