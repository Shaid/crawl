/**
 * The character screen and the item commands, over the ported routines
 * (items.ts). What the values are and what each command does is the game's;
 * the screen's layout, its option words and its messages are ours.
 */
import { settleAttributes } from '../recalc.ts';
import { cast, castSupported, targetKind, type Dice } from '../camp.ts';
import { drop, halve, hasEffect, itemName, join, ready, recalculate, sheetValues, tooMuch } from '../items.ts';
import { isScroll, itemSpell, scrollSpells, useItem } from '../itemuse.ts';
import type { Words } from './data.ts';
import { nameOf, type Character } from './party.ts';

export type SheetPage = 'sheet' | 'items' | 'drop' | 'trade' | 'scroll' | 'on';

/** `spell`: the one being used out of the item */
export interface SheetWait { kind: 'sheet'; page: SheetPage; member: number; item: number; note: string; spell?: number }

export interface SheetView {
  page: SheetPage; title: string; lines: string[]; items: string[]; selected: number; note: string;
  /** a combat figure shown beside the page */
  figure?: { body: number; head: number; colours: [number, number][] };
}

export interface SheetContext {
  members: Character[];
  types: Uint8Array;
  limits: Uint8Array;
  words: Words;
  /** the spell table and dice, for using items */
  spells: Uint8Array;
  dice: Dice;
}

export const openSheet = (member: number): SheetWait => ({ kind: 'sheet', page: 'sheet', member, item: 0, note: '' });

export function refresh(ctx: SheetContext, c: Character) {
  return recalculate(c.record, c.items, ctx.types);
}

export function sheetOptions(ctx: SheetContext, w: SheetWait): string[] {
  switch (w.page) {
    case 'sheet': return ['Items', 'Next', 'Previous', 'Exit'];
    case 'items': return ['Ready', 'Use', 'Drop', 'Halve', 'Join', 'Trade', 'Exit'];
    case 'scroll': return [...written(ctx, w).map((id) => ctx.words.spells[id] || `spell ${id}`), 'Exit'];
    case 'on': return [...ctx.members.map((c) => nameOf(c.record)), 'Exit'];
    case 'drop': return ['Yes', 'No'];
    case 'trade': return [...ctx.members.map((c) => nameOf(c.record)), 'Exit'];
  }
}

/** what the chosen scroll shows, without touching it */
function written(ctx: SheetContext, w: SheetWait): number[] {
  const c = ctx.members[w.member], item = c.items[w.item];
  return item ? scrollSpells(c.record, c.effects.some((e) => e[0] === 0x10), ctx.types, item.slice()) : [];
}

/** use the chosen item's spell on member `on`, outside a fight */
function apply(ctx: SheetContext, w: SheetWait, spell: number, on: number): string {
  const c = ctx.members[w.member], item = c.items[w.item];
  let note = '';
  const out = useItem({
    types: ctx.types, record: c.record, items: c.items, item, chosen: spell, inFight: false,
    fightSpell: () => false,
    cast: (id) => {
      const res = cast(ctx.members, w.member, on, id, ctx.spells, ctx.dice, true, ctx.limits, ctx.types);
      settleAttributes(ctx.members, res.log, ctx.limits);
      note = res.miscast ? 'The magic goes astray.' : `${ctx.words.spells[id] || 'The spell'} takes hold.`;
      return res.done;
    },
    endTurn: () => {}, pick: (n) => ctx.dice(1, n) - 1,
  });
  c.items = out.items;
  if (!out.cast) note = 'The writing means nothing to them.';
  for (const m of ctx.members) refresh(ctx, m);
  return note;
}

const COINS = 0xfc;

export function sheetView(ctx: SheetContext, w: SheetWait): SheetView {
  const c = ctx.members[w.member];
  const r = c.record;
  const words = ctx.words;
  const items = c.items.map((i) => itemName(i, words.items, false, true).trim());
  const base = { page: w.page, title: nameOf(r), items, selected: w.item, note: w.note };
  if (w.page !== 'sheet') return { ...base, lines: [] };
  const v = sheetValues(r);
  const sign = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '');
  const coins: string[] = [];
  words.coins.forEach((name, i) => {
    const n = (r[COINS + 2 * i] << 8) | r[COINS + 2 * i + 1];
    if (n) coins.push(`${name} ${n}`);
  });
  const levels: number[] = [];
  for (let i = 0; i < 8; i++) if (r[0x10a + i] || r[0x112 + i]) levels.push(((r[0x10a + i] + r[0x112 + i]) << 24) >> 24);
  const strength = r[0x11] === 18 && r[0x1c] ? `18/${String(r[0x1c] % 100).padStart(2, '0')}` : String(r[0x11]);
  return {
    ...base,
    lines: [
      `${words.sexes[r[0x11a]] ?? ''} ${words.races[r[0x74]] ?? ''}  age ${(r[0x76] << 8) | r[0x77]}`,
      words.alignments[r[0x11c]] ?? '',
      words.classes[r[0x75]] ?? '',
      `level ${levels.join('/')}   experience ${((r[0x128] << 24) | (r[0x129] << 16) | (r[0x12a] << 8) | r[0x12b]) >>> 0}`,
      `STR ${strength}  INT ${r[0x13]}  WIS ${r[0x15]}`,
      `DEX ${r[0x17]}  CON ${r[0x19]}  CHA ${r[0x1b]}`,
      `AC ${v.armourClass}   hit points ${v.hp}/${v.maxHp}`,
      `THAC0 ${v.thac0}   damage ${v.damage.dice}d${v.damage.sides}${sign(v.damage.bonus)}`,
      `encumbrance ${v.encumbrance}   movement ${v.movement}`,
      `status ${words.status[r[0x19a]] ?? ''}`,
      ...(coins.length ? [coins.join('  ')] : []),
    ],
  };
}

const NOTES = {
  cursed: 'It is cursed and stays on.',
  wrongClass: 'This class cannot use it.',
  inUse: 'Something else is already in that place.',
  handsFull: 'Both hands are full.',
} as const;

/**
 * One choice on the screen. Returns the next wait (null: the screen closes) and
 * what is not ported that was touched.
 */
export function sheetChoose(ctx: SheetContext, w: SheetWait, index: number): { wait: SheetWait | null; unported?: string } {
  const options = sheetOptions(ctx, w);
  const choice = options[index];
  if (choice === undefined) return { wait: w };
  const c = ctx.members[w.member];
  const item = c.items[w.item];
  const next = (change: Partial<SheetWait>) => ({ wait: { ...w, note: '', ...change } });
  const clamp = () => Math.max(0, Math.min(w.item, c.items.length - 1));
  if (w.page === 'sheet') {
    if (choice === 'Exit') return { wait: null };
    if (choice === 'Items') return next({ page: 'items', item: 0 });
    const n = ctx.members.length;
    const member = (w.member + (choice === 'Next' ? 1 : n - 1)) % n;
    refresh(ctx, ctx.members[member]);
    return next({ member });
  }
  if (w.page === 'drop') {
    if (choice !== 'Yes' || !item) return next({ page: 'items' });
    c.items = drop(c.items, item);
    refresh(ctx, c);
    return next({ page: 'items', item: clamp() });
  }
  if (w.page === 'trade') {
    const to = ctx.members[index];
    if (!to || to === c || !item) return next({ page: 'items' });
    refresh(ctx, to);
    if (tooMuch(to.record, item)) return next({ page: 'items', note: 'Too much for them to carry.' });
    c.items = drop(c.items, item);
    to.items = [...to.items, item];
    refresh(ctx, c);
    refresh(ctx, to);
    return next({ page: 'items', item: clamp() });
  }
  if (w.page === 'scroll' || w.page === 'on') {
    if (choice === 'Exit' || !item) return next({ page: 'items' });
    const spell = w.page === 'scroll' ? written(ctx, w)[index] : w.spell!;
    if (w.page === 'scroll') {
      // the writing is unveiled by looking at it
      scrollSpells(c.record, c.effects.some((e) => e[0] === 0x10), ctx.types, item);
      if (!castSupported(ctx.spells, spell)) return next({ page: 'items', note: 'That is of no use here.' });
      if (targetKind(ctx.spells, spell) === 'one') return next({ page: 'on', spell, note: 'On whom?' });
    }
    const note = apply(ctx, w, spell, w.page === 'on' ? index : w.member);
    return next({ page: 'items', item: clamp(), note });
  }
  if (choice === 'Exit') return next({ page: 'sheet' });
  if (!item) return next({ note: 'There is nothing there.' });
  const { slots } = refresh(ctx, c);
  switch (choice) {
    case 'Ready': {
      const effect = hasEffect(item);
      const result = ready(c.record, item, ctx.types, slots);
      refresh(ctx, c);
      const done = result === 'readied' || result === 'unreadied';
      return {
        ...next({ note: result in NOTES ? NOTES[result as keyof typeof NOTES] : '' }),
        ...(done && effect ? { unported: 'the item\'s own magic' } : {}),
      };
    }
    case 'Use': {
      if (!item[0x35]) return next({ note: 'Take it in hand first.' });
      if (isScroll(ctx.types, item)) {
        return written(ctx, w).length ? next({ page: 'scroll', note: 'Which spell?' }) : next({ note: 'They cannot make anything of it.' });
      }
      const spell = itemSpell(item);
      if (!spell) return next({ note: 'Nothing comes of it.' });
      // the game lets a charge go to waste on a spell for fights; we keep it
      if (!castSupported(ctx.spells, spell)) return next({ note: 'That is of no use here.' });
      if (targetKind(ctx.spells, spell) === 'one') return next({ page: 'on', spell, note: 'On whom?' });
      const note = apply(ctx, w, spell, w.member);
      return next({ item: Math.max(0, Math.min(w.item, c.items.length - 1)), note });
    }
    case 'Drop':
    case 'Trade':
      if (item[0x35]) return next({ note: 'Put it away first.' });
      return next({ page: choice === 'Drop' ? 'drop' : 'trade', note: choice === 'Drop' ? 'Drop it for good?' : 'Who is it for?' });
    case 'Halve': {
      const out = halve(c.items, item);
      if (!out) return next({ note: 'It cannot be halved.' });
      c.items = out;
      break;
    }
    case 'Join': {
      const out = join(c.items, item);
      if (!out) return next({ note: 'There is nothing to join with it.' });
      c.items = out;
      break;
    }
    default: break;
  }
  refresh(ctx, c);
  return next({ item: c.items.indexOf(item) < 0 ? clamp() : c.items.indexOf(item) });
}
