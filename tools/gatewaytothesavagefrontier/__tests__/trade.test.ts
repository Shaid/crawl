/** The shop, temple, vault and treasure menus on a made-up party and pile. */
import { joinLoot } from '../treasure.ts';
import { describe, expect, it } from 'vitest';
import { standInParty } from '../remake/party.ts';
import { openTrade, tradeChoose, tradeOptions, type Place, type TradeContext, type TradeWait } from '../remake/trade.ts';
import { emptyPile } from '../treasure.ts';

function setup(place: Place) {
  const members = standInParty();
  const item = new Uint8Array(0x42);
  item[0x3d] = 40;
  item[0x39] = 10;
  const pile = emptyPile();
  pile.items.push(item);
  const data = new Uint8Array(0x8000);
  [1, 10, 100, 200, 1000].forEach((v, k) => new DataView(data.buffer).setUint32(0x7ffe - 0x6196 + 4 * k, v));
  const ctx: TradeContext = { members, current: 0, pile, factor: 0, data, words: { coins: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], items: [] }, recalc: () => {}, dice: () => 3 };
  let wait: TradeWait | null = openTrade(place);
  const press = (label: string) => {
    const index = tradeOptions(ctx, wait!).indexOf(label);
    expect(index, `${label} in ${tradeOptions(ctx, wait!)}`).toBeGreaterThanOrEqual(0);
    const step = tradeChoose(ctx, wait!, index);
    wait = step.wait;
    ctx.current = step.current;
    return step.say;
  };
  return { ctx, pile, members, press, open: () => wait !== null };
}
const gold = (r: Uint8Array) => (r[0x102] << 8) | r[0x103];

describe('trade menus', () => {
  it('sells what the pile shows, and keeps it on the shelf', () => {
    const { ctx, members, pile, press, open } = setup('shop');
    members[0].record[0x103] = 100;
    press('Buy');
    press('item (40)');
    expect(members[0].items.length).toBeGreaterThan(0);
    expect(pile.items.length).toBe(1);
    expect(gold(members[0].record) + 5 * ((members[0].record[0x104] << 8) | members[0].record[0x105])).toBe(60);
    expect(ctx.current).toBe(0);
    press('Back');
    press('Exit');
    expect(open()).toBe(false);
  });

  it('stores coins in the vault and gives them back', () => {
    const { members, pile, press, open } = setup('vault');
    members[0].record[0x103] = 30;
    members[0].record[0x18d] = 30; // and they weigh that
    press('Store');
    press('All coins');
    expect(gold(members[0].record)).toBe(0);
    expect(pile.coins[3]).toBe(30);
    press('Coins');
    press('d 30');
    expect(gold(members[0].record)).toBe(30);
    press('Exit');
    expect(open()).toBe(false);
  });

  it('buys an item from the party and appraises a gem', () => {
    const { members, press } = setup('shop');
    const item = new Uint8Array(0x42);
    item[0x3d] = 100;
    members[0].items.length = 0;
    members[0].items.push(item);
    const r = members[0].record;
    r[0x107] = 1;
    press('Sell');
    press('item (50)');
    press('Yes');
    expect(members[0].items.length).toBe(0);
    expect(r[0x105] * 5 + r[0x103]).toBe(50);
    press('Gems');
    press('Gem');
    press('Keep');
    expect(members[0].items.length).toBe(1);
    expect(r[0x107]).toBe(0);
    press('Exit');
  });

  it('charges for a temple service and asks first where there is no need', () => {
    const { members, press } = setup('temple');
    const r = members[0].record;
    r[0x78] = 20;
    r[0x1a9] = 5;
    r[0x103] = 250;
    press('Cure');
    press('More');
    press('More');
    press('More');
    press('Restore sight (1000)');
    press('No');
    press('Cure');
    press('Heal light (100)');
    press('Yes');
    expect(r[0x1a9]).toBe(8);
    press('Exit');
  });

  it('asks before leaving a treasure behind', () => {
    const { pile, press, open } = setup('treasure');
    press('Exit');
    press('No');
    press('Take');
    press('item');
    expect(pile.items.length).toBe(0);
    press('Exit');
    expect(open()).toBe(false);
  });
});

describe('treasure laid out before a fight', () => {
  const pile = () => ({ coins: [1, 0, 0, 5, 0, 0, 2], items: [Uint8Array.of(9)] });
  const result = (lost: boolean, fled: boolean) => ({ coins: [10, 0, 0, 0, 0, 0, 1], treasure: [Uint8Array.of(7)], lost, fled });
  it('joins the loot of a fight that is won, behind the monsters\' things, once', () => {
    const r = result(false, false), left = joinLoot(r, pile());
    expect(r.coins).toEqual([11, 0, 0, 5, 0, 0, 3]);
    expect(r.treasure.map((i) => i[0])).toEqual([7, 9]);
    expect(joinLoot(r, left)).toEqual(emptyPile());
    expect(r.coins).toEqual([11, 0, 0, 5, 0, 0, 3]);
  });
  it('is lost with a fight that is lost or fled', () => {
    for (const r of [result(true, false), result(false, true)]) {
      expect(joinLoot(r, pile())).toEqual(emptyPile());
      expect(r.coins[0]).toBe(10); expect(r.treasure).toHaveLength(1);
    }
  });
});
