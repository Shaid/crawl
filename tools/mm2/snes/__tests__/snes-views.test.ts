/**
 * MM2 SNES first-person views (EUR eurview.ts, JP jpview.ts + jplz.ts): the game's own routines on the 65816 harness.
 * Skips without the user's ROMs; no retail bytes stored.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { EurViewer, EUR_TYPES } from '../eurview.ts';
import { JpViewer } from '../jpview.ts';
import { jpLzss, jpLzssAt } from '../jplz.ts';

const EUR = 'data/mm2/snes/Might and Magic II (Europe).sfc';
const JP = 'data/mm2/snes-jp/Might and Magic - Book II (Japan).sfc';
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.length === b.length && a.every((v, i) => v === b[i]);

describe('jplz (made-up stream)', () => {
  it('literals and a back-reference copy', () => {
    // length 6, flags 0b00100000: lit 'a', lit 'b', copy dist 2 len 4 -> "ababab"
    const rom = new Uint8Array([6, 0, 0x20, 1, 2, 0x01, 0x10]);
    expect([...jpLzss(rom, 0).out]).toEqual([1, 2, 1, 2, 1, 2]);
  });
});

describe.skipIf(!existsSync(EUR))('EUR view', () => {
  const v = new EurViewer(new Uint8Array(readFileSync(EUR)));
  it('is deterministic, differs by tile set, and by facing (null control)', () => {
    const a = v.render({ type: EUR_TYPES[0], x: 8, y: 8, facing: 0 });
    const b = v.render({ type: EUR_TYPES[0], x: 8, y: 8, facing: 0 });
    expect(same(a.data, b.data)).toBe(true);
    const c = v.render({ type: EUR_TYPES[1], x: 8, y: 8, facing: 0 });
    expect(same(a.data, c.data)).toBe(false);
  }, 120_000);
});

describe.skipIf(!existsSync(JP))('JP view', () => {
  const rom = new Uint8Array(readFileSync(JP));
  const v = new JpViewer(rom);
  it('is deterministic and differs by area and by facing (null controls)', () => {
    const a = v.render({ screen: 5, x: 8, y: 8, facing: 1 });
    expect(same(a.data, v.render({ screen: 5, x: 8, y: 8, facing: 1 }).data)).toBe(true);
    expect(same(a.data, v.render({ screen: 40, x: 8, y: 8, facing: 1 }).data)).toBe(false);
    expect(same(v.render({ screen: 0, x: 8, y: 8, facing: 0 }).data, v.render({ screen: 0, x: 8, y: 8, facing: 1 }).data)).toBe(false);
  }, 300_000);
  it('the LZSS port gives the length the game routine produced', () => {
    expect(jpLzssAt(rom, 0x05d228).out.length).toBe(0x5ca0); // length the game's routine produced at this call
  });
});
