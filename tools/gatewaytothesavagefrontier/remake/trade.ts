/**
 * The shop, the temple, the vault and the treasure page. The money, item and
 * service rules are treasure.ts and temple.ts (the game's); the menus, their words and the paging are ours.
 */

import { nameOf } from './party.ts';
import { itemName } from '../items.ts';
import { IDENTIFY_FEE, identify, appraise, buy, canKeep, coinValues, dropCoins, keepStone, money, offer, pay, pool, price, sellItem, sellStone, share, stonesOf, takeCoins, takeItem, type Pile, type Stone } from '../treasure.ts';
import { needed, serve, SERVICES, type Service } from '../temple.ts';
import type { Unported } from '../camp.ts';
import type { Character } from './party.ts';

export type Place = 'shop' | 'vault' | 'treasure' | 'temple';
export interface TradeWait {
  kind: 'trade';
  place: Place;
  page: 'menu' | 'items' | 'coins' | 'put' | 'give' | 'leave' | 'services' | 'anyway' | 'pay' | 'sell' | 'identify' | 'know' | 'deal' | 'stones' | 'stone';
  from: number;
  /** the temple service chosen */
  service?: number;
  /** the item offered for */
  offered?: number;
  /** the stone just appraised */
  stone?: { kind: Stone; value: number };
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
  dice: (count: number, sides: number) => number;
}

export interface TradeStep {
  wait: TradeWait | null;
  current: number;
  say: string[];
  unported?: Unported[];
}

const SERVICE_NAMES: Record<Service, string> = {
  blindness: 'Restore sight', disease: 'Heal sickness', light: 'Heal light', serious: 'Heal serious', critical: 'Heal grave',
  heal: 'Full heal', poison: 'Draw poison', raise: 'Revive the dead', curse: 'Lift curse', stone: 'Undo petrifying',
};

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
    case 'sell': return c.items.map((i) => `${nameLine(ctx, i)} (${offer(i)})`);
    case 'identify': return c.items.map((i) => nameLine(ctx, i));
    case 'services': return SERVICES.map(([name, fee]) => `${SERVICE_NAMES[name]} (${fee})`);
    default: return [];
  }
}

const menuOf = (ctx: TradeContext, w: TradeWait): string[] => {
  const coins = ctx.pile.coins.some((n) => n > 0);
  switch (w.place) {
    case 'temple': return ['Cure', 'Gems', ...(coins ? ['Take', 'Share'] : []), 'Pool', 'Who', 'Exit'];
    case 'shop': return ['Buy', 'Sell', 'Identify', 'Gems', ...(coins ? ['Take', 'Share'] : []), 'Pool', 'Who', 'Exit'];
    case 'vault': return ['Take', 'Store', ...(coins ? ['Coins', 'Share'] : []), 'Pool', 'Who', 'Exit'];
    default: return [...(ctx.pile.items.length ? ['Take'] : []), ...(coins ? ['Coins', 'Share'] : []), 'Pool', 'Who', 'Exit'];
  }
};

export function tradeOptions(ctx: TradeContext, w: TradeWait): string[] {
  if (w.page === 'menu') return menuOf(ctx, w);
  if (w.page === 'leave' || w.page === 'anyway' || w.page === 'pay' || w.page === 'deal' || w.page === 'know') return ['Yes', 'No'];
  const r = ctx.members[ctx.current].record;
  if (w.page === 'stones') return [...(stonesOf(r, 'gem') ? ['Gem'] : []), ...(stonesOf(r, 'jewel') ? ['Jewel'] : []), 'Back'];
  if (w.page === 'stone') return [...(canKeep(r) ? ['Keep'] : []), 'Sell'];
  const list = rows(ctx, w);
  return [...list.slice(w.from, w.from + PAGE), ...(list.length > PAGE ? ['More'] : []), 'Back'];
}

/** what to say when the place or one of its pages opens */
export function tradeIntro(ctx: TradeContext, w: TradeWait): string[] {
  const c = ctx.members[ctx.current];
  const held = ctx.pile.coins.flatMap((n, k) => (n > 0 ? [`${n} ${ctx.words.coins[k]}`] : [])).join(', ');
  const who = `${nameOf(c.record)} acts, with ${money(c.record, coinValues(ctx.data))} in gold.`;
  if (w.place === 'shop') return ['A shop.', who];
  if (w.place === 'temple') return ['A temple.', who];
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
      case 'Cure': to('services'); break;
      case 'Sell': if (c.items.length) to('sell'); else out.say.push('There is nothing to sell.'); break;
      case 'Identify': if (c.items.length) to('identify'); else out.say.push('There is nothing to look at.'); break;
      case 'Gems':
        if (stonesOf(c.record, 'gem') || stonesOf(c.record, 'jewel')) to('stones');
        else out.say.push(`${nameOf(c.record)} has no stones to show.`);
        break;
      case 'Buy': if (ctx.pile.items.length) to('items'); else out.say.push('There is nothing for sale.'); break;
      case 'Take':
        // in a shop the things are for sale, so only money can be taken
        if (w.place === 'shop' || w.place === 'temple') to('coins');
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
  if (w.page === 'know') {
    if (label === 'Yes') {
      const got = identify(c.record, c.items[w.offered!], ctx.pile.coins, coinValues(ctx.data));
      ctx.recalc(c);
      out.say.push(got === 'poor' ? 'That costs more than there is.' : got === 'nothing' ? 'There is nothing more to learn about it.' : `It is: ${nameLine(ctx, c.items[w.offered!]).trim()}.`);
    }
    to('menu');
    return out;
  }
  if (w.page === 'deal') {
    if (label === 'Yes') {
      const got = sellItem(c.record, c.items, c.items[w.offered!], ctx.pile.coins);
      ctx.recalc(c);
      out.say.push(`Sold for ${got} gold.`);
    }
    to('menu');
    return out;
  }
  if (w.page === 'stones' && label !== 'Back') {
    const kind: Stone = label === 'Gem' ? 'gem' : 'jewel';
    const value = appraise(c.record, kind, ctx.dice);
    ctx.recalc(c);
    out.wait = { ...w, page: 'stone', stone: { kind, value } };
    out.say.push(`It is worth ${value} gold.`);
    return out;
  }
  if (w.page === 'stone') {
    const { kind, value } = w.stone!;
    if (label === 'Keep') keepStone(c.items, kind, value);
    else sellStone(c.record, value, ctx.pile.coins);
    ctx.recalc(c);
    to(stonesOf(c.record, 'gem') || stonesOf(c.record, 'jewel') ? 'stones' : 'menu');
    return out;
  }
  if (w.page === 'anyway' || w.page === 'pay') {
    const [service, fee] = SERVICES[w.service!];
    if (label !== 'Yes') { to('menu'); return out; }
    if (w.page === 'anyway') {
      to('pay');
      out.say.push(`It costs ${fee} gold. Pay?`);
      return out;
    }
    const paid = pay(c.record, fee, ctx.pile.coins, coinValues(ctx.data));
    if (paid !== 'paid') out.say.push('That costs more than there is.');
    else {
      out.unported = serve(c, service, ctx.dice, ctx.data);
      ctx.recalc(c);
      out.say.push(`The priest sees to ${nameOf(c.record)}.`);
    }
    to('menu');
    return out;
  }
  if (label === 'Back') { to('menu'); return out; }
  const list = rows(ctx, w);
  if (label === 'More' && index === options.length - 2) { to(w.page, w.from + PAGE < list.length ? w.from + PAGE : 0); return out; }
  const at = w.from + index;
  if (w.page === 'identify') {
    out.wait = { ...w, page: 'know', offered: at };
    out.say.push(`To learn what it is costs ${IDENTIFY_FEE} gold. Pay?`);
    return out;
  }
  if (w.page === 'sell') {
    const item = c.items[at];
    if (item[0x35]) out.say.push('Unready it first.');
    else {
      out.wait = { ...w, page: 'deal', offered: at };
      out.say.push(`The offer is ${offer(item)} gold. Deal?`);
    }
    return out;
  }
  if (w.page === 'services') {
    const [service, fee] = SERVICES[at];
    const page = needed(c, service, ctx.data) ? 'pay' : 'anyway';
    out.wait = { ...w, page, service: at };
    out.say.push(page === 'pay' ? `It costs ${fee} gold. Pay?` : `${nameOf(c.record)} shows no need of that. Ask for it still?`);
    return out;
  }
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
