/**
 * Gateway's `recalculate` against Treasures' routine 0x24700 (oracle/items.py;
 * made-up characters, items and types): what agrees may be shared.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recalculate, ITEM_SIZE } from '../../gatewaytothesavagefrontier/items.ts';

type Bytes = [number, number][];
interface Case { record: Bytes; items: Bytes[]; types: Record<string, number[]>; out: Bytes; slots: number[]; coinWeight: number }
const vectors = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/items.json.gz'))).toString()) as Case[];

const bytes = (size: number, fields: Bytes): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(size);
  for (const [o, v] of fields) out[o] = v;
  return out;
};

function agrees(c: Case, record: Bytes = c.record): boolean {
  const types = new Uint8Array(256 * 16);
  for (const [t, row] of Object.entries(c.types)) types.set(row, +t * 16);
  const r = bytes(0x1b2, record);
  const items: Uint8Array[] = c.items.map((i) => bytes(ITEM_SIZE, i));
  const before = r.slice();
  const res = recalculate(r, items, types);
  const out = Array.from(r.keys()).filter((i) => before[i] !== r[i] && !(i >= 0x152 && i < 0x18a)).map((i) => [i, r[i]]);
  return JSON.stringify([out, res.slots.map((s) => (s ? items.indexOf(s) : -1)), res.readiedWeight])
    === JSON.stringify([c.out, c.slots, c.coinWeight]);
}

describe('Treasures recalculate', () => {
  // Not the same routine: the differences are in bytes 0x18A, 0x18B, 0x19E, 0x19F, 0x1A0,
  // the damage dice (0x1A3, 0x1A5, 0x1A7) and 0x1AA, mostly 0x19F (THAC0). So it is not shared.
  it('agrees with Gateway in 389 of 600 made-up cases, and no more', () => {
    expect(vectors.filter((c) => agrees(c)).length).toBe(389);
  });
});
