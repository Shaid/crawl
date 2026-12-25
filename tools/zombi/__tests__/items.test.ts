import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { objectFrame, parseObjects, roomBlits, roomDraws } from '../amiga/items.ts';
import { parseSeq } from '../../shared/cyberpaint-seq.ts';

const load = (f: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../amiga/oracle', f), 'utf8'));

describe('Zombi item overlay vs the game routines (made-up slot grids)', () => {
  const v = load('item-vectors.json');
  it('value -> frame is identical for all 256 values', () => {
    expect(Array.from({ length: 256 }, (_, i) => objectFrame(i))).toEqual(v.frames);
  });
  it('draw list is identical; drawing every square instead is not', () => {
    let differ = 0;
    const frames = v.headers.map(([x, y, width, height]: number[]) => ({ x, y, width, height }));
    for (const [slots, draws, blits] of v.rooms) {
      expect(roomDraws(slots)).toEqual(draws);
      // slots holding numbers past the last picture make the game read outside its table
      if (draws.every(([n]: number[]) => objectFrame(n!) >= 1 && objectFrame(n!) <= 67)) expect(roomBlits(slots, frames)).toEqual(blits);
      if (slots.filter((s: number) => s && s !== 255).length !== draws.length) differ++;
    }
    expect(differ).toBeGreaterThan(100);
  });
});

const DATA = resolve('data/zombi/amiga/data');

describe.skipIf(!existsSync(resolve(DATA, 'i-lieux')))('Zombi objects (the user\'s files)', () => {
  it('every location draws what the game draws (hash)', () => {
    const b = readFileSync(resolve(DATA, 'i-lieux'));
    const frames = parseSeq(new Uint8Array(readFileSync(resolve(DATA, 'objet.seq')))).frames;
    const h = createHash('sha256');
    let n = 0;
    for (let loc = 1; loc < 90; loc++) {
      const slots = b.subarray((loc - 1) * 50 + 10, (loc - 1) * 50 + 50);
      const draws = roomDraws(slots);
      n += draws.length;
      h.update(JSON.stringify([draws, roomBlits(slots, frames)]));
    }
    const want = load('item-retail.json');
    expect([n, h.digest('hex')]).toEqual([want.draws, want.sha256]);
  });
  it('i-objets gives every sprite its size in 16-px squares and its offset; shifted by one it does not', () => {
    const recs = parseObjects(new Uint8Array(readFileSync(resolve(DATA, 'i-objets'))));
    const frames = parseSeq(new Uint8Array(readFileSync(resolve(DATA, 'objet.seq')))).frames;
    expect(frames.length).toBe(67);
    const fits = (shift: number) => recs.filter((r, i) => {
      const f = frames[i + shift];
      return f && f.width <= r.cols * 16 + 1 && f.width > (r.cols - 1) * 16 && f.height <= r.rows * 16 && f.height > (r.rows - 1) * 16;
    }).length;
    expect(fits(0)).toBe(66);
    expect(fits(1)).toBeLessThan(45);
    let cells = 0;
    for (const r of recs) {
      expect(r.offset).toBe(cells * 64);
      cells += r.cols * r.rows;
    }
  });
});
