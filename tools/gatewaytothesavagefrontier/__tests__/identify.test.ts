/** Identifying in the shop against the game's routine (vectors/identify.json, synthetic only). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { identify } from '../treasure.ts';

const v = JSON.parse(readFileSync(resolve(__dirname, '../vectors/identify.json'), 'utf8')) as {
  values: number[];
  cases: { own: number[]; pool: number[]; hidden: number; yes: boolean; ownAfter: number[]; poolAfter: number[]; hiddenAfter: number; changed: number }[];
};

function run(c: (typeof v.cases)[number], yes = c.yes) {
  const r = new Uint8Array(0x1b2), item = new Uint8Array(0x42), pool = [...c.pool];
  c.own.forEach((n, k) => { r[0xfc + 2 * k] = n >> 8; r[0xfd + 2 * k] = n & 0xff; });
  item[0x36] = c.hidden;
  const got = yes ? identify(r, item, pool, v.values) : 'no';
  return { ownAfter: c.own.map((_, k) => (r[0xfc + 2 * k] << 8) | r[0xfd + 2 * k]), poolAfter: pool, hiddenAfter: item[0x36], changed: got === 'identified' };
}

describe('identifying', () => {
  it('takes the money and shows the words as the game does', () => {
    const bad = v.cases.filter((c) => JSON.stringify(run(c)) !== JSON.stringify({ ownAfter: c.ownAfter, poolAfter: c.poolAfter, hiddenAfter: c.hiddenAfter, changed: !!c.changed }));
    expect(bad.length).toBe(0);
    expect(v.cases.filter((c) => c.changed).length).toBeGreaterThan(50);
    // control: without the asking nothing moves
    expect(v.cases.filter((c) => JSON.stringify(run(c, false).ownAfter) !== JSON.stringify(c.ownAfter)).length).toBeGreaterThan(30);
  });
});
