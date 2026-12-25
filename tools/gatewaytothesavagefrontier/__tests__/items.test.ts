/** items.ts against the game's routines (oracle/items.py; made-up characters, items, types and words). */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedGame } from '../remake/party.ts';
import { drop, halve, itemName, join, ready, recalculate, tooMuch, ITEM_SIZE } from '../items.ts';

type Bytes = [number, number][];
interface Case { record: Bytes; items: Bytes[]; types: Record<string, number[]> }
const vectors = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/items.json.gz'))).toString()) as {
  recalculate: (Case & { out: Bytes; slots: number[]; coinWeight: number })[];
  ready: (Case & { which: number; combat: boolean; monster: number; readied: number; result: string })[];
  drop: (Case & { which: number; left: number[][]; slots: number[] })[];
  carry: (Case & { item: Bytes; over: number })[];
  halve: (Case & { which: number; left: number[][] })[];
  join: (Case & { which: number; left: number[][] })[];
  names: (Case & { detect: number; yes: number; name: string })[];
};

const bytes = (size: number, fields: Bytes) => {
  const out = new Uint8Array(size);
  for (const [o, v] of fields) out[o] = v;
  return out;
};
function world(c: Case) {
  const types = new Uint8Array(256 * 16);
  for (const [t, row] of Object.entries(c.types)) types.set(row, +t * 16);
  return { r: bytes(0x1b2, c.record), items: c.items.map((i): Uint8Array => bytes(ITEM_SIZE, i)), types };
}
const changed = (a: Uint8Array, b: Uint8Array) => Array.from(b.keys()).filter((i) => a[i] !== b[i] && !(i >= 0x156 && i < 0x18a) && !(i >= 0x152 && i < 0x156)).map((i) => [i, b[i]]);
const state = (list: Uint8Array[], all: Uint8Array[]) => list.map((i) => {
  const at = all.indexOf(i);
  return [at < 0 ? all.length : at, i[0x35], i[0x3a]];
});

function run(c: Case & { out: Bytes; slots: number[]; coinWeight: number }) {
  const { r, items, types } = world(c);
  const before = r.slice();
  const res = recalculate(r, items, types);
  return { out: changed(before, r), slots: res.slots.map((s) => (s ? items.indexOf(s) : -1)), coinWeight: res.readiedWeight };
}

describe('the character and item routines', () => {
  it('recalculates as the game does', () => {
    let bad = 0;
    for (const c of vectors.recalculate) if (JSON.stringify(run(c)) !== JSON.stringify({ out: c.out, slots: c.slots, coinWeight: c.coinWeight })) bad++;
    expect(bad).toBe(0);
  });

  it('would fail with a changed input', () => {
    const miss = (field: number, value: number) => vectors.recalculate.filter((c) => {
      const record = [...c.record.filter(([o]) => o !== field), [field, value] as [number, number]];
      return JSON.stringify(run({ ...c, record }).out) !== JSON.stringify(c.out);
    }).length;
    expect(miss(0x17, 3)).toBeGreaterThan(1000);
    expect(miss(0x11, 3)).toBeGreaterThan(500);
  });

  it('readies and puts away', () => {
    const results: string[] = [];
    for (const c of vectors.ready) {
      const { r, items, types } = world(c);
      const { slots } = recalculate(r, items, types);
      r[0x19d] = c.monster;
      const item = items[c.which];
      const got = ready(r, item, types, slots, c.combat);
      const kind = got === 'readied' || got === 'unreadied' ? got : got === 'inUse' ? 'inUse' : got === 'nothing' ? 'unreadied' : 'refused';
      results.push(`${kind} ${item[0x35]}`);
      expect([kind, item[0x35]]).toEqual([c.result, c.readied]);
    }
    expect(new Set(results).size).toBeGreaterThanOrEqual(4);
  });

  it('drops, halves and joins', () => {
    for (const c of vectors.drop) {
      const { r, items, types } = world(c);
      recalculate(r, items, types);
      const left = drop(items, items[c.which]);
      expect(state(left, items)).toEqual(c.left);
    }
    for (const [name, routine] of [['halve', halve], ['join', join]] as const) {
      let bad = 0;
      for (const c of vectors[name]) {
        const { items } = world(c);
        const left = routine(items, items[c.which]) ?? items;
        if (JSON.stringify(state(left, items)) !== JSON.stringify(c.left)) bad++;
      }
      expect([name, bad]).toEqual([name, 0]);
    }
  });

  it('tests what can still be carried', () => {
    let full = 0;
    for (const c of vectors.carry) {
      const { r, items, types } = world(c);
      recalculate(r, items, types);
      expect(Number(tooMuch(r, bytes(ITEM_SIZE, c.item)))).toBe(c.over);
      full += c.over;
    }
    expect(full).toBeGreaterThan(20);
    expect(full).toBeLessThan(vectors.carry.length - 20);
  });

  it('builds the name', () => {
    const words = Array.from({ length: 20 }, (_, i) => `W${i + 1}${'abcdefg'[(i + 1) % 7]}`);
    for (const c of vectors.names) expect(itemName(world(c).items[0], words, !!c.detect, !!c.yes)).toBe(c.name);
  });
});

const DATA = resolve(__dirname, '../../../data/ssi/GatewayToSavageFrontier/data');

describe.skipIf(!existsSync(resolve(DATA, 'Save/savgamA.dat')))('the shipped saved party', () => {
  it('already holds what recalculate writes', () => {
    const { members } = readSavedGame(new Uint8Array(readFileSync(resolve(DATA, 'Save/savgamA.dat'))));
    const types = new Uint8Array(readFileSync(resolve(DATA, 'DiskA/Items.dat')));
    for (const c of members) {
      const r = c.record.slice();
      recalculate(r, c.items, types);
      expect(changed(c.record, r)).toEqual([]);
      // control: with nothing carried the numbers differ
      const bare = c.record.slice();
      recalculate(bare, [], types);
      expect(changed(c.record, bare).length).toBeGreaterThan(0);
    }
  });
});
