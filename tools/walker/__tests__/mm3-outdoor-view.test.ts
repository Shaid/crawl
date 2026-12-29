/**
 * `tools/walker/mm3-outdoor-view.ts` against the Python reference (`scripts/mm3lib/dos_outdoor_view.py`), on made-up
 * walls. Both read the table `scripts/mm3lib/dos_view_tables.py` makes from the user's MM3.EXE; skipped without it.
 * The expected value is a hash of the reference's draw lists for the same 400 cases.
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOutdoorDrawList, type OutdoorViewTable } from '../mm3-outdoor-view.ts';

const TABLE_PATH = resolve(import.meta.dirname, '../../../public/assets/mm3/dosvga/data/outdoor-view.json');

/** the same generator as the reference run used */
function random(seed: number): (n: number) => number {
  let s = BigInt(seed);
  return (n) => {
    s = (s * 1664525n + 1013904223n) & 0xffffffffn;
    return Number(s >> 16n) % n;
  };
}

const walls = (r: (n: number) => number) => Array.from({ length: 256 }, () => r(0x10000));

describe('buildOutdoorDrawList', { skip: !existsSync(TABLE_PATH) }, () => {
  it('draws what the reference draws', () => {
    const table = JSON.parse(readFileSync(TABLE_PATH, 'utf8')) as OutdoorViewTable;
    const r = random(2);
    const out = Array.from({ length: 400 }, () => {
      const w = walls(r);
      const sheets = Array.from({ length: 7 }, () => r(table.terrain.length));
      const [x, y, facing, alt] = [r(16), r(16), r(4), r(2)];
      const getWallWord = (dx: number, dy: number) => {
        const a = x + dx, b = y + dy;
        return a >= 0 && a < 16 && b >= 0 && b < 16 ? w[b * 16 + a]! : 0;
      };
      return buildOutdoorDrawList(table, getWallWord, sheets, facing, alt).map((d) => [d.sprite, d.frame, d.x, d.y, d.flags]);
    });
    expect(createHash('sha256').update(JSON.stringify(out)).digest('hex'))
      .toBe('6d5e5049597b9093503a1cb1a4c79f7a67bd866d285c4033e774f33ab4d53a25');
  });
});
