/** The calls that show a script's picture against START.EXE (`rules_oracle/picture.py`). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FRAME, pictureBlits, pictureCalls, type PictureCall } from '../picture.ts';

interface Vector { name: string; last: string | null; place: number; x: number; y: number; flags: number; table: number[]; calls: PictureCall[] }
const cases = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '../rules_oracle/vectors/picture.json.gz'))).toString()) as Vector[];
const segment = (v: Vector) => {
  const ds = new Uint8Array(0x2000);
  v.table.forEach((n, i) => ds.set([n & 255, n >> 8], FRAME.table + 2 * i));
  ds.set([102, 0], FRAME.name);                                   // a made-up frame file, "f"
  return ds;
};

describe("a script's picture", () => {
  it(`makes the program's calls in ${cases.length} made-up cases`, () => {
    expect(cases.length).toBeGreaterThan(200);
    for (const v of cases) expect(pictureCalls(segment(v), v.last, v.name, v)).toEqual(v.calls);
  });
  it('does not when the flags or the loaded picture are taken wrongly', () => {
    const wrong = (f: (v: Vector) => PictureCall[]) => cases.filter(v => JSON.stringify(f(v)) !== JSON.stringify(v.calls)).length;
    expect(wrong(v => pictureCalls(segment(v), v.last, v.name, { ...v, flags: v.flags ^ 2 }))).toBe(cases.length);
    expect(wrong(v => pictureCalls(segment(v), v.last?.toLowerCase() ?? null, v.name.toLowerCase(), v))).toBeGreaterThan(5);
    expect(wrong(v => pictureCalls(segment(v), null, v.name, v))).toBeGreaterThan(50);
  });
  it('leaves the frame with the picture on it, or the picture alone', () => {
    const ds = segment({ table: [20, 40, 96, 121, 1, 0, 8, 0] } as Vector);
    const shown = (last: string | null, flags: number, place = 0) => pictureBlits(ds, pictureCalls(ds, last, 'p', { place, x: 20, y: 96, flags }), 'p');
    const frame = { file: 'f', sx: 0, sy: 0, x: 0, y: 0, w: 184, h: 121 }, picture = { file: 'p', sx: 160, sy: 96, x: 8, y: 8, w: 160, h: 96 };
    expect(shown(null, 0)).toEqual([frame, picture]);
    expect(shown(null, 2)).toEqual([frame, { ...picture, fade: true }]);        // flag 2: it dissolves in
    expect(shown('p', 0)).toEqual([picture]);
    expect(shown(null, 1)).toEqual([picture]);
    expect(shown(null, 0, 1)).toEqual([{ file: 'p', sx: 160, sy: 96, x: 0, y: 0, w: 320, h: 121 }]);
  });
});
