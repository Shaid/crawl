import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as t from '../treasure.ts';

const v = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/money.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
/** the made-up property records, where the routines look for them */
const data = new Uint8Array(0x8000);
data.set(bytes(v.prop), t.PROPERTIES);
/** item bytes without the name (which the game's naming writes) and the link */
const body = (i: Uint8Array) => hex(i.slice(0, 0x2a)) + '00000000' + hex(i.slice(0x2e));
const replay = (rolls: number[], wanted?: number[][]) => {
  let k = 0;
  const dice = (n: number, s: number) => {
    if (wanted) expect([n, s]).toEqual(wanted[k]);
    return rolls[k++];
  };
  return { dice, used: () => k };
};

/** the generator leaves bytes it does not set at zero; the vectors' name bytes are zero */
const made = (change: (b: Uint8Array) => void = () => {}) => (v.made as [number, number[], number[][], string][]).filter(([type, rolls, wanted, after]) => {
  const d = replay(rolls, wanted);
  const item = t.makeItem(type, d.dice, data);
  change(item);
  return body(item) !== after || d.used() !== rolls.length;
}).length;

describe('money and treasure against the routines', () => {
  it('makes random items', () => {
    expect(made()).toBe(0);
    expect(made((b) => { b[0x3d] ^= 1; })).toBe(v.made.length);
  });

  it('sets a pile from the script command', () => {
    for (const [coins, kind, rolls, after, items] of v.script) {
      const pile = t.emptyPile();
      const d = replay(rolls);
      t.scriptTreasure(pile, coins, kind, d.dice, data, () => []);
      expect(pile.coins.map((c) => c | 0)).toEqual(after);
      expect(pile.items.map(body)).toEqual(items);
      expect(d.used()).toBe(rolls.length);
    }
  });

  const run = (name: string, records: Uint8Array[], coins: number[], extra: number[]) => {
    if (name === 'pool') t.pool(records, coins);
    else if (name === 'share') t.share(records, coins);
    else if (name === 'cut') t.guestsCut(records, coins);
    else if (name === 'take') t.takeCoins(records[extra[0]], coins, extra[1], extra[2]);
    else t.dropCoins(records[extra[0]], [1, 6, 8].includes(extra[3]) ? coins : null, extra[1], extra[2]);
  };
  const ops = (shift = 0) => (v.ops as [string, string[], number[], number[], string[], number[]][]).filter(([name, before, c, extra, after, left]) => {
    const records = before.map(bytes);
    records.forEach((r) => { r[0x18d] += shift; });
    const coins = c.slice();
    run(name, records, coins, extra);
    records.forEach((r) => { r[0x18d] -= shift; });
    return records.map(hex).join() !== after.join() || coins.join() !== left.join();
  }).length;

  it('pools, shares, takes, drops and cuts', () => {
    expect(ops()).toBe(0);
    // control: with every load a little heavier the money goes elsewhere
    expect(ops(60)).toBeGreaterThan(20);
  });

  it('takes and buys items', () => {
    let bought = 0;
    for (const [op, before, item, after, count, factor, c, left] of v.buys) {
      const r = bytes(before);
      const items: Uint8Array[] = [];
      if (op === 'take') t.takeItem(r, items, bytes(item), () => {});
      else {
        const coins = (c as number[]).slice();
        if (t.buy(r, items, bytes(item), factor, coins, [1, 10, 100, 200, 1000], () => {}) === 'bought') bought++;
        expect(coins).toEqual(left);
      }
      expect(hex(r)).toBe(after);
      expect(items.length).toBe(count);
    }
    expect(bought).toBeGreaterThan(50);
  });
});
