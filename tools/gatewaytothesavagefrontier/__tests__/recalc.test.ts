import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { recalcStat, type Recalc, type Stat } from '../recalc.ts';

interface Member { record: [number, number][]; effects: number[][] }
const file = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/recalc.json.gz', import.meta.url))).toString()) as {
  limits: number[]; rows: { stat: Stat; member: Member; items: string[]; out: Member }[];
};

/** the changed bytes and the effects left, as the game leaves them */
function run(row: (typeof file.rows)[number], limits: Uint8Array): string {
  const before = new Uint8Array(0x1b2);
  for (const [at, v] of row.member.record) before[at] = v;
  const c: Recalc = {
    record: before.slice(),
    items: row.items.map((h) => new Uint8Array(Buffer.from(h, 'hex'))),
    effects: row.member.effects.map(([id, turns, data, ends]) => Uint8Array.from([id, 0, turns >> 8, turns & 0xff, data, ends, 0, 0, 0, 0])),
  };
  recalcStat(c, row.stat, limits);
  const changed = [...c.record].flatMap((v, i) => (v !== before[i] ? [[i, v]] : []));
  return JSON.stringify([changed, c.effects.map((e) => [e[0], (e[2] << 8) | e[3], e[4], e[5]])]);
}
const want = (row: (typeof file.rows)[number]) => JSON.stringify([row.out.record, row.out.effects]);
const limits = Uint8Array.from(file.limits);

describe('the attribute recalculation against the game', () => {
  it('gives every attribute as the game does', () => {
    expect(file.rows.filter((row) => run(row, limits) !== want(row)).map((row) => [row.stat, run(row, limits), want(row)]).slice(0, 4)).toEqual([]);
    expect(file.rows.length).toBe(2400);
  });

  it('without the items or with other limits many differ', () => {
    expect(file.rows.filter((row) => run({ ...row, items: [] }, limits) !== want(row)).length).toBeGreaterThan(100);
    expect(file.rows.filter((row) => row.stat === 4 && run(row, new Uint8Array(8).fill(3)) !== want(row)).length).toBeGreaterThan(20);
  });
});
