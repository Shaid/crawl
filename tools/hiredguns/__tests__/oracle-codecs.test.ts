/**
 * The game's own unpackers against the ports: `decrunch` (crunch.ts) over every crunched figure
 * file, and `ancient`'s RNC1 (which every exporter relies on) over every RNC1 file.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crunchHeader, decrunch } from '../amiga/crunch.ts';
import { DATA_DIR, hgAvailable, runUnpacker, unpacked } from '../amiga/oracle.ts';

const figures = (): string[] => ['CharactersGfx', 'MonstersGfx'].flatMap((d) =>
  readdirSync(resolve(DATA_DIR, d)).filter((f) => f.endsWith('.gfx')).map((f) => `${d}/${f}`));

function rncFiles(dir = ''): string[] {
  return readdirSync(resolve(DATA_DIR, dir)).flatMap((f) => {
    const rel = join(dir, f);
    const p = resolve(DATA_DIR, rel);
    if (statSync(p).isDirectory()) return rncFiles(rel);
    return readFileSync(p).subarray(0, 4).toString('latin1') === 'RNC\x01' ? [rel] : [];
  });
}

const differing = (a: Uint8Array, b: Uint8Array): number => {
  let n = Math.abs(a.length - b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++;
  return n;
};
const raw = (rel: string) => new Uint8Array(readFileSync(resolve(DATA_DIR, rel)));

describe.skipIf(!hgAvailable() || !existsSync(DATA_DIR))('Hired Guns unpackers vs the game', () => {
  it('decrunch() equals the game routine on all 31 figure files', () => {
    const files = figures();
    expect(files.length).toBe(31);
    for (const f of files) {
      const src = raw(f);
      const game = runUnpacker('decrunch', src, crunchHeader(src).unpacked);
      expect(game.stubs, f).toBe(0);
      expect(game.d0 & 0xff, `${f} checksum residue`).toBe(0);
      expect(differing(decrunch(src), game.out), f).toBe(0);
    }
  }, 60_000);

  it('null control: one flipped packed bit changes the game output and checksum', () => {
    const src = raw('CharactersGfx/Adele.gfx');
    const good = decrunch(src);
    const bad = src.slice();
    bad[src.length - 100]! ^= 0x10;
    const game = runUnpacker('decrunch', bad, good.length);
    expect(game.d0 & 0xff).not.toBe(0);
    expect(differing(good, game.out)).toBeGreaterThan(0);
  });

  it('ancient RNC1 output equals the game RNC1 routine on all 108 files', () => {
    const files = rncFiles();
    expect(files.length).toBe(108);
    for (const f of files) {
      const want = unpacked(f);
      const game = runUnpacker('rnc', raw(f), want.length);
      expect(game.stubs, f).toBe(0);
      expect(differing(want, game.out), f).toBe(0);
    }
  }, 120_000);

  it('null control: the RNC1 comparison fails against a different file', () => {
    const a = unpacked('Maps/01.map');
    const game = runUnpacker('rnc', raw('Maps/02.map'), a.length);
    expect(differing(a, game.out)).toBeGreaterThan(0);
  });
});
