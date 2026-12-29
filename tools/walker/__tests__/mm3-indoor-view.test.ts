/**
 * `tools/walker/mm3-indoor-view.ts` against the Python reference (`scripts/mm3lib/dos_indoor_view.py`), on made-up
 * walls. Both read the table `scripts/mm3lib/dos_view_tables.py` makes from the user's MM3.EXE; skipped without it.
 * The expected value is a hash of the reference's draw lists for the same 400 cases.
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWallList, type IndoorViewTable } from '../mm3-indoor-view.ts';

const TABLE_PATH = resolve(import.meta.dirname, '../../../public/assets/mm3/dosvga/data/indoor-view.json');

/** the same generator as the reference run used */
function random(seed: number): (n: number) => number {
  let s = BigInt(seed);
  return (n) => {
    s = (s * 1664525n + 1013904223n) & 0xffffffffn;
    return Number(s >> 16n) % n;
  };
}

const walls = (r: (n: number) => number) => Array.from({ length: 256 }, () => r(0x10000));
const SHIFT: Record<number, number> = { 0x7000: 12, 0x0700: 8, 0x0070: 4, 0x0007: 0 };

describe('buildWallList', { skip: !existsSync(TABLE_PATH) }, () => {
  it('draws what the reference draws', () => {
    const table = JSON.parse(readFileSync(TABLE_PATH, 'utf8')) as IndoorViewTable;
    const r = random(1);
    const out = Array.from({ length: 400 }, () => {
      const w = walls(r);
      const [x, y, facing, alt, torch] = [r(16), r(16), r(4), r(2), r(3)];
      const getWall = (dx: number, dy: number, mask: number) => {
        const a = x + dx, b = y + dy;
        return a >= 0 && a < 16 && b >= 0 && b < 16 ? (w[b * 16 + a]! >> SHIFT[mask]!) & 7 : 1;
      };
      return buildWallList(table, getWall, facing, alt, torch).map((d) => [d.sprite, d.frame, d.x, d.y, d.flags]);
    });
    expect(createHash('sha256').update(JSON.stringify(out)).digest('hex'))
      .toBe('9ba73fe28b6e62fb3ef0217781978f1ba1e3e2d2a84de47b12fbb57af0eee064');
  });
});
