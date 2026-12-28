import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  composePicture, readPictureFile, readPictureScript, SCENE, secondFileZone, type Composed, type PictureEnv,
} from '../horrorsoft-picture-script.ts';
import { discoverZones, unpackPkd } from '../horrorsoft-vga.ts';
import type { HorrorsoftGame } from '../horrorsoft-world.ts';

const bytesOf = (words: number[]): Uint8Array => new Uint8Array(words.flatMap((w) => [(w >> 8) & 255, w & 255]));

/** A first file of zone 1 with two sets of colours and these scripts, numbered from 100. */
function firstFile(scripts: number[][], fill = 0): Uint8Array {
  const words = [0, 2, 0, 56, 0, 16, 0, 0, ...Array<number>(10).fill(0), 0, scripts.length, 0, 0, 0, 120, 0, 120, 0, 0];
  for (let i = 0; i < 32; i++) words.push(i < 16 ? i : 0x700 + i - 16);
  let at = 120 + 8 * scripts.length;
  scripts.forEach((s, i) => {
    words.push(100 + i, fill, 0, at);
    at += 2 * s.length + 2;
  });
  return bytesOf([...words, ...scripts.flatMap((s) => [...s, 0])]);
}
/** Piece 1: 16 x 2 in colour 15; piece 2: 16 x 1 with colour 15 on the left half. */
const second = bytesOf([
  0, 0, 0, 0, 0, 24, 2, 16, 0, 40, 1, 16, ...Array<number>(8).fill(0xffff), ...Array<number>(4).fill(0xff00),
]);

function compose(game: HorrorsoftGame, scripts: number[][], env: Partial<PictureEnv> = {}, fill = 0): Composed {
  const first = readPictureFile(game, firstFile(scripts, fill));
  return composePicture(100, { zone: (n) => (n === 1 ? { first, second } : undefined), ...env });
}
const at = (c: Composed, x: number, y: number): number => c.indices[y * SCENE.w + x] as number;

describe('made-up picture scripts', () => {
  it('reads commands with their operands', () => {
    const f = readPictureFile('elvira2', firstFile([[22, 1, 10, 1, 2, 3, 0], [59]]));
    expect(f.pictures.map((p) => p.number)).toEqual([100, 101]);
    expect(readPictureScript(f, (f.pictures[0] as { offset: number }).offset).map((c) => [c.command, c.args])).toEqual([
      [22, [1]], [10, [1, 2, 3, 0]],
    ]);
    expect(() => readPictureScript(readPictureFile('elvira2', firstFile([[77]])), 128)).toThrow();
  });

  it('fills the scene and draws at 8-pixel steps, clipped', () => {
    const c = compose('elvira2', [[10, 1, 1, 5, 0, 10, 1, -1, 126, 0]], {}, 3);
    expect([at(c, 7, 5), at(c, 8, 5), at(c, 23, 6), at(c, 24, 5), at(c, 8, 7)]).toEqual([3, 15, 15, 3, 3]);
    expect([at(c, 0, 126), at(c, 7, 126), at(c, 8, 126)]).toEqual([15, 15, 3]);
    expect(c.draws).toBe(2);
  });

  it('mirrors, and draws colour 0 only when told to', () => {
    const c = compose('elvira2', [[10, 2, 0, 0, 0, 10, 2, 0, 1, 1, 10, 2, 0, 2, 2]], {}, 3);
    expect([at(c, 0, 0), at(c, 15, 0)]).toEqual([15, 3]);
    expect([at(c, 0, 1), at(c, 15, 1)]).toEqual([3, 15]);
    expect([at(c, 0, 2), at(c, 15, 2)]).toEqual([15, 0]);
  });

  it('sets colours, with three fixed ones in Elvira', () => {
    expect(compose('elvira2', [[22, 1]]).palette[13]).toEqual({ r: 0xee, g: 0x11, b: 0xaa });
    // Elvira's 23 is the same command.
    expect(compose('elvira', [[23, 1]]).palette[13]).toEqual({ r: 0xaa, g: 0, b: 0 });
    expect(compose('elvira', [[23, 1001]]).palette[13]).toEqual({ r: 0xee, g: 0x11, b: 0xaa });
  });

  it('asks variables, bits and items, and notes what it asked', () => {
    const script = [[5, 20, 4, 10, 1, 0, 0, 0, 43, 7, 10, 1, 4, 0, 0, 6, 2, 10, 1, 8, 0, 0]];
    const none = compose('elvira2', script, { slots: new Map([[2, { item: 9, parent: 8, state: 0 }]]), room: 6 });
    expect(none.draws).toBe(0);
    expect([...none.reads]).toEqual([['var 20', 0], ['bit 7', 0], ['slot 2 here', 0]]);
    const all = compose('elvira2', script, {
      vars: new Map([[20, 4]]), bits: new Set([7]), slots: new Map([[2, { item: 9, parent: 6, state: 0 }]]), room: 6,
    });
    expect(all.draws).toBe(3);
  });

  it('jumps, loops and runs other scripts', () => {
    expect(compose('elvira2', [[18, 10, 10, 1, 0, 0, 0, 10, 1, 4, 0, 0]]).draws).toBe(1);
    expect(compose('elvira2', [[20, 2, 0, 10, 1, 0, 0, 0, 21, -20]]).draws).toBe(3);
    expect(compose('elvira2', [[2, 101, 10, 1, 0, 0, 0], [10, 1, 4, 0, 0]]).draws).toBe(2);
  });

  it('knows windows and the fifth bitplane', () => {
    const c = compose('elvira2', [[26, 10, 4, 13, 2, 5, 31, 10, 10, 1, 0, 0, 0, 45, 10, 1]]);
    // Window 10 starts at (64, 13) on the screen, the scene at (48, 3).
    expect([at(c, 16, 10), at(c, 16, 12), at(c, 16, 15), at(c, 15, 10)]).toEqual([31, 16, 0, 0]);
  });

  it('stops at piece 0 in Waxworks', () => {
    expect(compose('waxworks', [[10, 0, 0, 0, 0, 10, 1, 0, 0, 0]]).draws).toBe(0);
  });

  it('gives Waxworks zones without pieces a shared file', () => {
    expect([secondFileZone('waxworks', 20, false), secondFileZone('waxworks', 85, false)]).toEqual([18, 94]);
    expect([secondFileZone('waxworks', 20, true), secondFileZone('elvira', 20, false)]).toEqual([20, 20]);
  });
});

// ------------------------------------------------- the user's files, if there

const ROOT = resolve(__dirname, '../../..');
/** Picture scripts and a hash over their pixels, with all variables 0. */
const KNOWN: Record<HorrorsoftGame, [count: number, sha: string]> = {
  elvira: [59, '3851bdbc298885ed8527a2fa'],
  elvira2: [139, '8af23915ad240cfbc58280b6'],
  waxworks: [669, 'c3dbc254a5a3d00e193a3a9e'],
};
for (const game of ['elvira', 'elvira2', 'waxworks'] as const) {
  const folder = join(ROOT, 'data', game, 'amiga/data');
  describe.skipIf(!existsSync(join(folder, 'runit')))(`${game}, the user's files`, () => {
    it('composes the pictures as when they were compared with the program', () => {
      const read = (name: string): Uint8Array => unpackPkd(new Uint8Array(readFileSync(join(folder, name))));
      const names = new Map(discoverZones(readdirSync(folder), game === 'waxworks' ? 'waxworks' : 'elvira').map((z) => [z.zone, z]));
      const hash = createHash('sha256');
      let count = 0;
      // Every fourth zone keeps this short; the harness has compared them all.
      for (const [n, z] of [...names].filter((_, i) => i % 4 === 0)) {
        const type2 = z.type2 ?? names.get(secondFileZone(game, n, false))?.type2;
        if (!z.type1 || !type2) continue;
        const files = { first: readPictureFile(game, read(z.type1)), second: read(type2) };
        for (const p of files.first.pictures) {
          const c = composePicture(p.number, { zone: (k) => (k === n ? files : undefined), room: 1 });
          hash.update(c.indices);
          count++;
        }
      }
      expect([count, hash.digest('hex').slice(0, 24)]).toEqual(KNOWN[game]);
    }, 25000);
  });
}
