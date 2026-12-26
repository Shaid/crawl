/** The party strip, the two hit tests and the portraits' names against the program (rules_oracle/rules17.py; made-up state). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buttonAt, faceFile, partyList, portraitAt } from '../frame.ts';
import { g } from '../rules-mem.ts';
import { drawList, type Draw } from '../view.ts';
import { ImageMem, DATA_BASE } from '../image-mem.ts';

interface Vectors {
  strip: { mem: [number, string][]; tops: number[]; list: string }[];
  hit: { x: number[]; y: number[]; w: number[]; h: number[]; at: [number, number]; button: number; count: number; cols: number[]; p: [number, number]; portrait: number }[];
  face: { roster: number; args: number[] }[];
}
const v = JSON.parse(gunzipSync(readFileSync(new URL('../rules_oracle/vectors/frame.json.gz', import.meta.url))).toString()) as Vectors;

const image = () => new ImageMem();
const mark = (slot: number) => 0x00aa0000 + slot;
/** the program's list as items, read by the same reader as the view's list */
function parse(hex: string): Draw[] {
  const m = image(), at = 0x21fe;
  for (let i = 0; i < hex.length / 2; i++) m.w8(g(at) + i, parseInt(hex.slice(2 * i, 2 * i + 2), 16));
  return drawList(m, at);
}
const bare = (d: Draw) => [d.sheet, d.x, d.y, d.flags, d.frame];

describe('the party strip', () => {
  const run = (bend: (i: number) => number) => v.strip.filter((c, k) => {
    const m = image();
    for (const [disp, hex] of c.mem) for (let i = 0; i < hex.length / 2; i++) m.w8(g(disp) + i, parseInt(hex.slice(2 * i, 2 * i + 2), 16));
    const top = (_: unknown, a: number) => c.tops[(a - g(-0x0c78)) / 0x130]!;
    return JSON.stringify(partyList(m, s => mark(s) + bend(k), top).map(bare)) === JSON.stringify(parse(c.list).map(bare));
  }).length;
  it('lists what the program lists', () => {
    expect(v.strip.length).toBe(400);
    expect(run(() => 0)).toBe(400);
    const drawn = v.strip.flatMap(c => parse(c.list));
    expect(new Set(drawn.map(d => d.sheet)).size).toBeGreaterThanOrEqual(12);
  });
  it('a wrong sheet fails (null control)', () => { expect(run(() => 1)).toBeLessThan(10); });
});

describe('the hit tests', () => {
  const load = (c: Vectors['hit'][number]) => {
    const m = image(), base = DATA_BASE + 0x4000 + 0x7ffe;
    c.x.forEach((x, i) => m.w16(base + 2 * i, x));
    m.w16(base + 2 * c.x.length, 0xffff);
    c.y.forEach((n, i) => m.w8(base + 0x100 + i, n));
    c.w.forEach((n, i) => m.w8(base + 0x200 + i, n));
    c.h.forEach((n, i) => m.w8(base + 0x300 + i, n));
    [-0x1056, -0x1048, -0x1be, -0x1c2].forEach((d, i) => m.w32(g(d), base + 0x100 * i));
    m.w8(g(-0x1672), c.count);
    c.cols.forEach((n, i) => m.w16(g(-0x2ff4) + 2 * i, n));
    return m;
  };
  it('the button and the portrait under the pointer', () => {
    let hits = 0, faces = 0;
    for (const c of v.hit) {
      const m = load(c);
      expect(buttonAt(m, ...c.at)).toBe((c.button & 0xffff) - 1);
      expect(portraitAt(m, ...c.p)).toBe(c.portrait - 1);
      if (c.button) hits++;
      if (c.portrait) faces++;
    }
    expect(hits).toBeGreaterThan(200);
    expect(faces).toBeGreaterThan(200);
  });
});

describe('portrait names', () => {
  it('a member of the roster has one of five names and a number, a hireling a number', () => {
    const names = ['a', 'b', 'c', 'd', 'e'];
    for (const c of v.face) {
      // the arguments the program hands its formatting routine: the format, then the values
      const [, first, second] = c.args;
      expect(faceFile(c.roster, names)).toBe(c.roster < 0x14 ? `${names[first! - 0x1000]}${second}.fac` : `hire${first}.fac`);
    }
  });
});
