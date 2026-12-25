import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeKrynnPicture, readKrynnPictureDirectory, unpackByteRun1 } from '../goldbox-krynn-pic.ts';

describe('unpackByteRun1', () => {
  it('handles literals, repeats and the no-op byte', () => {
    expect([...unpackByteRun1(Uint8Array.of(1, 7, 8, 128, 0xfd, 9))]).toEqual([7, 8, 9, 9, 9, 9]);
  });
  it('throws on a truncated run', () => {
    expect(() => unpackByteRun1(Uint8Array.of(3, 1))).toThrow();
  });
});

for (const [title, deltaSprites, total] of [
  ['ChampionsOfKrynn', true, 96],
  ['DeathKnightsOfKrynn', false, 62],
] as const) {
  const dir = resolve('data/ssi', title, 'data');
  describe.skipIf(!existsSync(dir))(`${title} sprites and pictures`, () => {
    it('decodes every entry with nothing left over', () => {
      let entries = 0;
      for (const file of readdirSync(dir).filter((f) => /^(sprit|pic)\d\.daa$/i.test(f))) {
        const sprite = /^sprit/i.test(file);
        for (const e of readKrynnPictureDirectory(readFileSync(resolve(dir, file)))) {
          const picture = decodeKrynnPicture(e.id, e.data, !sprite || deltaSprites);
          expect([picture.width, picture.height]).toEqual([88, 88]);
          entries++;
        }
      }
      expect(entries).toBe(total);
    });
  });
}
