/* eslint-disable @typescript-eslint/no-explicit-any -- harness vectors are untyped JSON */
/** The outdoor view's draw list against the program (rules_oracle/rules15.py: made-up state; the user's maps by hash). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { g, StrictMem } from '../rules-mem';
import { ImageMem } from '../image-mem';
import { redrawOutdoor } from '../view';
import { loadBlocks } from '../walk';
import { dataHunk, EXE, mazeFiles } from './retail';
import { load } from './vectors';

const present = existsSync(EXE);
const data = present ? dataHunk() : null;
type Opts = Parameters<typeof redrawOutdoor>[1];

describe.skipIf(!present)('mm3 outdoor view against the program', () => {
  const vs = (present ? load('outview') : []) as any[];
  for (const v of vs) for (const a of v.rom ?? []) v.init[a] = data!.at(a - 0x207ffe);
  const same = (v: any, o: Opts) => {
    const m = new StrictMem(v.init, v.wpre);
    try { redrawOutdoor(m, o); } catch { return false; }
    const got = m.changes() as Record<string, number>, keys = new Set([...Object.keys(got), ...Object.keys(v.fin)]);
    for (const k of keys) if (got[k] !== v.fin[k]) return false;
    return true;
  };
  it('writes the same flags, counters and draw list', () => {
    expect(vs.length).toBeGreaterThan(100);
    expect(vs.filter(v => !same(v, {})).length).toBe(0);
  });
  it('null controls differ', () => {
    for (const o of [{ plainGround: true }, { noThings: true }]) expect(vs.filter(v => !same(v, o)).length).toBeGreaterThan(vs.length / 2);
  });
});

const RETAIL = 'tools/mm3/rules_oracle/generated/retailoutview.json';
describe.skipIf(!present || !existsSync(RETAIL))("mm3 outdoor view of the user's maps", () => {
  it('draws the same list', () => {
    const views = JSON.parse(readFileSync(RETAIL, 'utf8')) as { map: number; block: number; x: number; y: number; f: number; len: number; sha: string }[];
    const files = mazeFiles();
    let bad = 0;
    for (const v of views) {
      const m = new ImageMem();
      data!.fill(m);
      loadBlocks(m, v.map, { maze: id => files(id)!, flag: () => false });
      for (const d of [0xc6a, 0xc6e, 0xc72, 0xc76, 0xc7a, 0xc7e, 0xc82, 0xc86, 0xc8a]) m.w32(g(d), 0x00aa0000 + d);
      for (const [d, x] of [[0xdb9, v.block], [-0x1667, v.x], [-0x1666, v.y], [-0x1668, v.f], [-0x3305, 1], [-0x104a, 1]] as const) m.w8(g(d), x);
      redrawOutdoor(m);
      const lst = Uint8Array.from({ length: v.len }, (_, i) => m.r8(g(0x21fe + i)));
      if (createHash('sha256').update(lst).digest('hex') !== v.sha) bad++;
    }
    expect({ views: views.length > 500, bad }).toEqual({ views: true, bad: 0 });
  });
});
