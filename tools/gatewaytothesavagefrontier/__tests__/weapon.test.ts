/** weapon.ts against the game's 0x1660A on made-up items (oracle/weapon.py). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { opponents } from '../sight.ts';
import { chooseWeapon } from '../weapon.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type WeaponRow = Row & { items: string[]; aimed: number | null; noMissiles: number; result: { readied: number[]; record: string; combat: string } };
const rows = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/weapon.json.gz'))).toString()) as WeaponRow[];
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));

function choose(t: ReturnType<typeof tables>, row: WeaponRow, noMissiles = row.noMissiles !== 0): string {
  const p = build(t, row);
  const f = p.fighters[row.actor];
  const items = row.items.map(hex);
  p.b.env.noCount = noMissiles;
  chooseWeapon(p.b.env, {
    fighter: f, items, target: row.aimed === null ? null : p.fighters[row.aimed],
    pressed: () => opponents(p.b, f, 1).length > 0, noMissiles,
  });
  const diff: string[] = [];
  const readied = items.map((i) => i[0x35]);
  if (JSON.stringify(readied) !== JSON.stringify(row.result.readied)) diff.push(`readied ${readied} != ${row.result.readied}`);
  const want = hex(row.result.record);
  // +0x152 to +0x189 are the game's pointers to what is carried and worn
  const at = [...want.keys()].filter((k) => (k < 0x152 || k >= 0x18a) && want[k] !== f.record[k]);
  if (at.length) diff.push(`record at ${at.map((k) => `${k.toString(16)}:${f.record[k]}/${want[k]}`).join(' ')}`);
  return diff.join('; ');
}

const bad = (play: (row: WeaponRow) => string) => rows.flatMap((row, i) => {
  const d = play(row);
  return d ? [`${i}: ${d}`] : [];
});

describe.skipIf(!haveGame())('the computer’s weapon', () => {
  it(`chooses as the game in ${rows.length} cases`, () => {
    const t = tables();
    const b = bad((row) => choose(t, row));
    expect({ count: b.length, first: b.slice(0, 10) }).toEqual({ count: 0, first: [] });
  });

  it('notices a wrong fact', () => {
    const t = tables();
    expect(bad((row) => choose(t, row, row.noMissiles === 0)).length).toBeGreaterThan(20);
  });
});
