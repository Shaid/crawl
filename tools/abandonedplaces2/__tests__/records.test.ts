/** AP2 derived character values against the game (vectors: amiga/oracle/records.py); the new-game block. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { advance, CHARACTER_BYTES, derive, SAVE_BLOCK } from '../amiga/records.ts';

const CACHE = resolve('build/cache/abandonedplaces2');
const VECTORS = resolve('tools/abandonedplaces2/amiga/vectors/records.json.gz');
const have = ['main', 'menu', 'item.dat', 'itemdesc.dat', 'dng_00.dat'].every((n) => existsSync(resolve(CACHE, n))) && existsSync(VECTORS);
const read = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));

describe.skipIf(!have)('AP2 records', () => {
  const run = (tamper: (main: Uint8Array) => void = () => undefined): { n: number; bad: number } => {
    const files = { main: read('main'), items: read('item.dat'), itemDesc: read('itemdesc.dat') };
    tamper(files.main);
    const cases: { words: Record<string, number>; hash: string }[] = JSON.parse(gunzipSync(readFileSync(VECTORS)).toString()).cases;
    let bad = 0;
    for (const v of cases) {
      const c = new Uint8Array(CHARACTER_BYTES);
      for (const [o, w] of Object.entries(v.words)) { c[+o] = w >> 8; c[+o + 1] = w & 0xff; }
      derive(files, c);
      if (createHash('sha1').update(c).digest('hex').slice(0, 12) !== v.hash) bad++;
    }
    return { n: cases.length, bad };
  };
  it('derived values equal the game for 800 made-up characters', () => {
    expect(run()).toEqual({ n: 800, bad: 0 });
  });
  it('null control: with one ability table shifted a word the records differ', () => {
    expect(run((m) => m.copyWithin(0x20 + 0x116e4, 0x20 + 0x116e6, 0x20 + 0x11730)).bad).toBeGreaterThan(100);
  });
  it('new game: the block inside `menu` ends where the next routine of `main` begins and puts the party on an open square', () => {
    expect(SAVE_BLOCK.address + SAVE_BLOCK.length).toBe(0x93cc);
    const block = read('menu').subarray(SAVE_BLOCK.fileOffsetInMenu, SAVE_BLOCK.fileOffsetInMenu + SAVE_BLOCK.length);
    const at = (a: number): number => (block[a - SAVE_BLOCK.address] << 8) | block[a - SAVE_BLOCK.address + 1];
    const level = at(0x8b40), x = at(0x8b3a), y = at(0x8b3c), facing = at(0x8b38);
    expect([level, x, y, facing]).toEqual([0, 10, 15, 0]);
    const dng = read('dng_00.dat');
    const grid = (dng[6] << 8) | dng[7];
    const cell = dng.subarray(grid + 8 * (y * dng[1] + x), grid + 8 * (y * dng[1] + x) + 8);
    expect(cell[5] & 0x81).toBe(0);
  });
  it.skipIf(!existsSync(resolve(CACHE, 'rnd.dat')))('level and hit points equal the game for 600 made-up characters', () => {
    const files = { main: read('main'), items: read('item.dat'), itemDesc: read('itemdesc.dat') };
    const dice = read('rnd.dat');
    const cases: { words: Record<string, number>; rnd: number; after: number; hash: string }[] = JSON.parse(gunzipSync(readFileSync(resolve('tools/abandonedplaces2/amiga/vectors/advance.json.gz'))).toString()).cases;
    let bad = 0;
    for (const v of cases) {
      const c = new Uint8Array(CHARACTER_BYTES);
      for (const [o, w] of Object.entries(v.words)) { c[+o] = w >> 8; c[+o + 1] = w & 0xff; }
      if (advance(files, c, dice, v.rnd) !== v.after || createHash('sha1').update(c).digest('hex').slice(0, 12) !== v.hash) bad++;
    }
    expect([cases.length, bad]).toEqual([600, 0]);
  });
});
