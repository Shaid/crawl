/** Structural checks on the user's files; skipped without data/. No game content is stated. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMazeSet, parsePic } from '../pictures.ts';
import { parseLevel, sectionTable } from '../maze.ts';
import { SET_FILES } from '../sets.ts';

const data = resolve(__dirname, '../../../data/wizardry7/gold');
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(data, n)));

describe.skipIf(!existsSync(resolve(data, 'SCENARIO.GLD')))('the user\'s files', () => {
  it('environment sets are tiled exactly by header, pieces and images', () => {
    for (const name of SET_FILES) {
      const bytes = read(`${name}.VGA`);
      const set = parseMazeSet(bytes);
      let at = 4 + set.images.length * 6 + set.pieces.length * 5;
      for (const img of set.images) {
        expect(img.pixels.byteOffset - bytes.byteOffset).toBe(at);
        at += img.pixels.length;
      }
      expect(at).toBe(bytes.length);
    }
  });

  it('framed pictures end at the end of their file', () => {
    let decoded = 0;
    for (const name of readdirSync(data).filter((f) => /^MON\d\d\.PIC$/.test(f))) {
      const bytes = read(name);
      const frames = parsePic(bytes);
      if (!frames) continue;
      decoded++;
      expect(Math.max(...frames.map((f) => f.pixels.byteOffset - bytes.byteOffset + f.pixels.length))).toBe(bytes.length);
    }
    expect(decoded).toBe(78);
  });

  it('maze records have the size and value range the layout needs', () => {
    const table = sectionTable(read('MASTER.HDR'));
    const last = table[9]!;
    const scenario = read('SCENARIO.GLD');
    expect(last.offset + last.size * last.count).toBe(scenario.length);
    const maze = table[2]!;
    for (let i = 0; i < maze.count; i++) {
      const level = parseLevel(scenario.subarray(maze.offset + i * maze.size, maze.offset + (i + 1) * maze.size));
      expect(Math.max(...level.wallNorth, ...level.wallEast)).toBeLessThan(8);
    }
  });
});
