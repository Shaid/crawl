/**
 * The shop, the vault and the treasure page. The money and item rules are
 * treasure.ts (the game's); the menus, their words and the paging are ours.
 */

import { nameOf } from './party.ts';
import { itemName } from '../items.ts';
import { buy, coinValues, dropCoins, money, pool, price, share, takeCoins, takeItem, type Pile } from '../treasure.ts';
import type { Character } from './party.ts';

export type Place = 'shop' | 'vault' | 'treasure';
export interface TradeWait {
  kind: 'trade';
  place: Place;
  page: 'menu' | 'items' | 'coins' | 'put' | 'give' | 'leave';
  from: number;
}

export interface TradeContext {
  members: Character[];
  current: number;
  /** what lies before the party; for the vault, the vault itself */
  pile: Pile;
  /** the shop's price factor word */
  factor: number;
  data: Uint8Array;
  words: { coins: string[]; items: string[] };
  recalc: (c: Character) => void;
}

export interface TradeStep {
  wait: TradeWait | null;
  current: number;
  say: string[];
}

export const openTrade = (place: Place): TradeWait => ({ kind: 'trade', place, page: 'menu', from: 0 });

const PAGE = 4;
const nameLine = (ctx: TradeContext, item: Uint8Array) => itemName(item, ctx.words.items, false, false).trim() || 'item';

function rows(ctx: TradeContext, w: TradeWait): string[] {
  const c = ctx.members[ctx.current];
  switch (w.page) {
    case 'items': return ctx.pile.items.map((i) => (w.place === 'shop' ? `${nameLine(ctx, i)} (${price(i, ctx.factor)})` : nameLine(ctx, i)));
    case 'coins': return ctx.pile.coins.flatMap((n, k) => (n > 0 ? [`${ctx.words.coins[k]} ${n}`] : []));
    case 'put': return ['All coins', ...c.items.map((i) => nameLine(ctx, i))];
    case 'give': return ctx.members.map((m) => nameOf(m.record));
    default: return [];
  }
}

const menuOf = (ctx: TradeContext, w: TradeWait): string[] => {
  const coins = ctx.pile.coins.some((n) => n > 0);
  switch (w.place) {
    case 'shop': return ['Buy', ...(coins ? ['Take', 'Share'] : []), 'Pool', 'Who', 'Exit'];
    case 'vault': return ['Take', 'Store', ...(coins ? ['Coins', 'Share'] : []), 'Pool', 'Who', 'Exit'];
    default: return [...(ctx.pile.items.length ? ['Take'] : []), ...(coins ? ['Coins', 'Share'] : []), 'Pool', 'Who', 'Exit'];
  }
};

export function tradeOptions(ctx: TradeContext, w: TradeWait): string[] {
  if (w.page === 'menu') return menuOf(ctx, w);
  if (w.page === 'leave') return ['Yes', 'No'];
  const list = rows(ctx, w);
  return [...list.slice(w.from, w.from + PAGE), ...(list.length > PAGE ? ['More'] : []), 'Back'];
}

/** what to say when the place or one of its pages opens */
export function tradeIntro(ctx: TradeContext, w: TradeWait): string[] {
  const c = ctx.members[ctx.current];
  const held = ctx.pile.coins.flatMap((n, k) => (n > 0 ? [`${n} ${ctx.words.coins[k]}`] : [])).join(', ');
  const who = `${nameOf(c.record)} acts, with ${money(c.record, coinValues(ctx.data))} in gold.`;
  if (w.place === 'shop') return ['A shop.', who];
  if (w.place === 'vault') return ['The vault.', held ? `It holds ${held}.` : 'It holds no coins.', `${ctx.pile.items.length} things are stored.`, who];
  return [held ? `Before you: ${held}.` : 'No coins lie here.', `${ctx.pile.items.length} things lie here.`, who];
}

export function tradeChoose(ctx: TradeContext, w: TradeWait, index: number): TradeStep {
  const options = tradeOptions(ctx, w);
  const label = options[index];
  const c = ctx.members[ctx.current];
  const out: TradeStep = { wait: w, current: ctx.current, say: [] };
  if (label === undefined) return out;
  const to = (page: TradeWait['page'], from = 0) => { out.wait = { ...w, page, from }; };
  const records = ctx.members.map((m) => m.record);
  const recalcAll = () => ctx.members.forEach(ctx.recalc);

  if (w.page === 'menu') {
    switch (label) {
      case 'Buy': if (ctx.pile.items.length) to('items'); else out.say.push('There is nothing for sale.'); break;
      case 'Take':
        // in a shop the things are for sale, so only money can be taken
        if (w.place === 'shop') to('coins');
        else if (ctx.pile.items.length) to('items');
        else if (ctx.pile.coins.some((n) => n > 0)) to('coins');
        else out.say.push('There is nothing to take.');
        break;
      case 'Coins': to('coins'); break;
      case 'Store': to('put'); break;
      case 'Pool': pool(records, ctx.pile.coins); recalcAll(); out.say.push('The money is put together.'); break;
      case 'Share': share(records, ctx.pile.coins); recalcAll(); out.say.push('The money is shared out.'); break;
      case 'Who': to('give'); break;
      case 'Exit':
        // the vault keeps what is in it; elsewhere it is lost
        if (w.place !== 'vault' && (ctx.pile.coins.some((n) => n > 0) || (w.place === 'treasure' && ctx.pile.items.length))) {
          to('leave');
          out.say.push('Leave what is left behind?');
        } else out.wait = null;
        break;
    }
    return out;
  }
  if (w.page === 'leave') {
    if (label === 'Yes') out.wait = null;
    else to('menu');
    return out;
  }
  if (label === 'Back') { to('menu'); return out; }
  const list = rows(ctx, w);
  if (label === 'More' && index === options.length - 2) { to(w.page, w.from + PAGE < list.length ? w.from + PAGE : 0); return out; }
  const at = w.from + index;
  if (w.page === 'give') {
    out.current = at;
    to('menu');
    out.say.push(...tradeIntro({ ...ctx, current: at }, openTrade(w.place)).slice(-1));
    return out;
  }
  if (w.page === 'put') {
    if (at === 0) {
      depositAll(c, ctx.pile);
      ctx.recalc(c);
      out.say.push(`${nameOf(c.record)} stores their coins.`);
      to('menu');
      return out;
    }
    const item = c.items[at - 1];
    if (item[0x35]) out.say.push('Unready it first.');
    else {
      c.items.splice(at - 1, 1);
      ctx.pile.items.unshift(item);
      ctx.recalc(c);
      out.say.push(`${nameOf(c.record)} stores it.`);
      to('menu');
    }
    return out;
  }
  if (w.page === 'coins') {
    const kind = ctx.pile.coins.flatMap((n, k) => (n > 0 ? [k] : []))[at];
    // as much of that kind as the member can carry
    let low = 0, high = Math.min(ctx.pile.coins[kind], 0xffff);
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (takeCoins(c.record.slice(), ctx.pile.coins.slice(), kind, mid)) low = mid;
      else high = mid - 1;
    }
    if (low) takeCoins(c.record, ctx.pile.coins, kind, low);
    ctx.recalc(c);
    out.say.push(low ? `${nameOf(c.record)} takes ${low} ${ctx.words.coins[kind]}.` : `${nameOf(c.record)} cannot carry more.`);
    to('menu');
    return out;
  }
  const item = ctx.pile.items[at];
  const recalc = () => ctx.recalc(c);
  if (w.place === 'shop') {
    const result = buy(c.record, c.items, item, ctx.factor, ctx.pile.coins, coinValues(ctx.data), recalc);
    out.say.push(result === 'bought' ? `${nameOf(c.record)} buys it.` : result === 'laden' ? `${nameOf(c.record)} cannot carry more.` : 'That costs more than there is.');
  } else if (takeItem(c.record, c.items, item, recalc)) {
    ctx.pile.items.splice(at, 1);
    out.say.push(`${nameOf(c.record)} takes it.`);
    to(ctx.pile.items.length ? 'items' : 'menu');
  } else out.say.push(`${nameOf(c.record)} cannot carry more.`);
  return out;
}

/** every coin the member holds goes into the pile */
function depositAll(c: Character, pile: Pile): void {
  for (let k = 0; k < 7; k++) {
    const n = (c.record[0xfc + 2 * k] << 8) | c.record[0xfd + 2 * k];
    if (n) dropCoins(c.record, pile.coins, k, n);
  }
}
