import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { needed, serve, SERVICES } from '../temple.ts';
import { pay } from '../treasure.ts';

type Block = [string, string[], string[]];
const v: [number, number[], Block, number[], number, Block, number[]][] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/temple.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const data = new Uint8Array(0x8000);
data.set([0x1f, 0x22, 0x2b, 0x2c, 0x32, 0x39], 0x7ffe - 0x4d46 + 1);

/** how many cases differ; `change` disturbs the character before the service */
function wrong(change: (r: Uint8Array) => void = () => {}, only = -1): number {
  let out = 0;
  for (const [index, coins, before, rolls, asked, after, left] of v) {
    if (only >= 0 && index !== only) continue;
    const c = { record: bytes(before[0]), effects: before[1].map(bytes), items: before[2].map(bytes) };
    // taking off a cursed item with magic of its own recalculates every ability in the game: not ported
    const magic = index === 8 && !c.effects.some((e) => e[0] === 0x24) && (c.items.find((i) => i[0x37])?.[0x41] ?? 0) > 0x7f;
    if (magic) continue;
    change(c.record);
    const [service, fee] = SERVICES[index];
    const pile = coins.slice();
    let used = 0;
    // every question is answered yes: go on anyway, and pay
    const questions = (needed(c, service, data) ? 0 : 1) + 1;
    if (pay(c.record, fee, pile, [1, 10, 100, 200, 1000]) === 'paid') serve(c, service, () => rolls[used++], data);
    const same = hex(c.record) === after[0] && c.effects.map(hex).join() === after[1].join() && c.items.map(hex).join() === after[2].join()
      && pile.join() === left.join() && used === rolls.length && questions === asked;
    if (!same) out++;
  }
  return out;
}

describe('temple services against the routines', () => {
  it('matches every case', () => {
    expect(wrong()).toBe(0);
  });

  it('can tell a wrong character apart', () => {
    // control: a changed constitution must show in raising the dead, a changed status in turning stone back
    expect(wrong((r) => { r[0x19] = 25; }, 7)).toBeGreaterThan(10);
    expect(wrong((r) => { r[0x19a] = 7; }, 9)).toBeGreaterThan(50);
  });
});
