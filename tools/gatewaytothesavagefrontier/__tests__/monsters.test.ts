/** monsters.ts against the game's converters on made-up bytes (oracle/monsters.py). */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { monsterItem, monsterRecord } from '../monsters.ts';

const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/monsters.json.gz'))).toString()) as { records: [string, string][]; items: [string, string][] };
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const out = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('a stored monster', () => {
  it(`converts ${v.records.length} records as the game`, () => {
    for (const [from, to] of v.records) expect(out(monsterRecord(hex(from)))).toBe(to);
  });
  it(`converts ${v.items.length} items as the game`, () => {
    for (const [from, to] of v.items) expect(out(monsterItem(hex(from)))).toBe(to);
  });
});
