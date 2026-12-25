import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodeGlibImage } from '../goldbox-glib-image.ts';
import { glibLeaves } from '../goldbox-glib-catalog.ts';

/** 8x2 block: header + body. */
const block = (flags: number, body: number[]) => Uint8Array.of(0, 2, 0, 0, 0, 0, 1, flags, ...body);

describe('decodeGlibImage (synthetic)', () => {
  it('reads plain planes, mask first and 1 = transparent', () => {
    const image = decodeGlibImage(block(0x01, [0x0f, 0x0f, 0xff, 0x00, 0x80, 0x00, 0, 0, 0, 0]));
    expect([...image.pixels.subarray(0, 8)]).toEqual([3, 1, 1, 1, -1, -1, -1, -1]);
  });
  it('reads packed rows with the planes of a row together', () => {
    // two rows of four plane bytes each: ff 00 00 00
    const row = [0, 0xff, 0xfe, 0x00];
    const image = decodeGlibImage(block(0x02, [...row, ...row, 0]));
    expect([...image.pixels]).toEqual(Array.from({ length: 16 }, () => 1));
    expect(image.unused).toBe(1);
  });
  it('reads the four mask-stream token kinds', () => {
    // row 0: one masked byte; row 1: one repeated byte. planes of 2 bytes.
    const mask = [0x41, 0xf0, 0, 0x81, 0];
    const planes = [0xff, 0x0f, 0, 0, 0, 0, 0, 0];
    const image = decodeGlibImage(block(0x03, [0, mask.length + 1, 0, 2, ...mask, 0, ...planes]));
    expect([...image.pixels]).toEqual([1, 1, 1, 1, -1, -1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 1]);
  });
  it('rejects a row wider than the header', () => {
    expect(() => decodeGlibImage(block(0x03, [0, 4, 0, 0, 0x02, 0, 0, 0]))).toThrow(/wider/);
  });
});

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

// images decoded, blocks that are not (empty frames and Treasures' text file excluded)
for (const [title, good, bad] of [
  ['GatewayToSavageFrontier', 3281, 0],
  ['TreasureSavageFrontNTSC', 2273, 0],
  ['DarkQueenOfKrynn', 1497, 3],
] as const) {
  const dir = resolve('data/ssi', title, 'data');
  describe.skipIf(!existsSync(dir))(`${title} GLIB images`, () => {
    it('decodes every image block but the known ones', () => {
      let ok = 0;
      let failed = 0;
      for (const file of files(dir).filter((f) => /\.(glb|tlb)$/i.test(f))) {
        for (const leaf of glibLeaves(readFileSync(file)).leaves) {
          const d = leaf.data;
          if (leaf.tag !== 'TILE' || d.length <= 8 || (d[0] === 0 && d[1] === 0) || ((d[0] << 8) | d[1]) > 512) continue;
          try {
            decodeGlibImage(d);
            ok++;
          } catch {
            failed++;
          }
        }
      }
      expect([ok, failed]).toEqual([good, bad]);
    });
  });
}
