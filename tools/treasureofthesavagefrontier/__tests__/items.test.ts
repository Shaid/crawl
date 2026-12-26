/** items.ts against the game's routine 0x24700 (oracle/items.py; made-up characters, items and types). */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recalculate as gateway } from '../../gatewaytothesavagefrontier/items.ts';
import { readCharacter } from '../../gatewaytothesavagefrontier/remake/party.ts';
import { recalculate, ITEM_SIZE } from '../items.ts';

type Bytes = [number, number][];
interface Case { record: Bytes; items: Bytes[]; types: Record<string, number[]>; effects: number[]; out: Bytes; slots: number[]; kinds: number[]; coinWeight: number }
const vectors = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/items.json.gz'))).toString()) as Case[];

const bytes = (size: number, fields: Bytes) => {
  const out = new Uint8Array(size);
  for (const [o, v] of fields) out[o] = v;
  return out;
};

function agrees(c: Case, port: typeof recalculate, record: Bytes = c.record, effects = c.effects): boolean {
  const types = new Uint8Array(256 * 16);
  for (const [t, row] of Object.entries(c.types)) types.set(row, +t * 16);
  const r = bytes(0x1b2, record);
  const items: Uint8Array[] = c.items.map((i) => bytes(ITEM_SIZE, i));
  const before = r.slice();
  const res = port(r, items, types, effects);
  // the oracle clears the effect list pointer and leaves out the item pointers
  const out = Array.from(r.keys()).filter((i) => before[i] !== r[i] && !(i >= 0x152 && i < 0x18a)).map((i) => [i, r[i]]);
  const want = c.out.filter(([o]) => !(o >= 0x152 && o < 0x156));
  return JSON.stringify([out, res.slots.map((s) => (s ? items.indexOf(s) : -1)), items.map((i) => i[0x2e]), res.readiedWeight])
    === JSON.stringify([want, c.slots, c.kinds, c.coinWeight]);
}
const misses = (field: number, value: number) => vectors.filter((c) => !agrees(c, recalculate, [...c.record.filter(([o]) => o !== field), [field, value]])).length;

describe('Treasures recalculate', () => {
  it('derives the values as the game does', () => {
    expect(vectors.length).toBe(900);
    expect(vectors.filter((c) => !agrees(c, recalculate)).length).toBe(0);
  });

  it('would fail with a changed input or with Gateway in its place', () => {
    expect(misses(0x17, 3)).toBeGreaterThan(100);
    expect(misses(0x74, 0)).toBeGreaterThan(100);
    expect(vectors.filter((c) => c.effects.some((e) => e !== 5) && !agrees(c, recalculate, c.record, [])).length).toBeGreaterThan(100);
    expect(vectors.filter((c) => !agrees(c, (r, i, t) => gateway(r, i, t))).length).toBeGreaterThan(100);
  });

  // the saved characters hold what the game last derived: deriving again changes nothing
  const data = resolve(__dirname, '../../../data/ssi/TreasureSavageFrontNTSC/data');
  it.skipIf(!existsSync(resolve(data, 'save')))('leaves the saved characters as they are', () => {
    const types = new Uint8Array(readFileSync(resolve(data, 'diska/ITEMS.DAT')));
    const changed = readdirSync(resolve(data, 'save')).filter((n) => /\.guy$/i.test(n)).map((n) => {
      const { record, items, effects } = readCharacter(new Uint8Array(readFileSync(resolve(data, 'save', n))), 0).character;
      const before = record.slice();
      recalculate(record, items, types, effects.map((e) => e[0]));
      return record.some((v, i) => v !== before[i] && !(i >= 0x156 && i < 0x18a));
    });
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.some(Boolean)).toBe(false);
  });
});
