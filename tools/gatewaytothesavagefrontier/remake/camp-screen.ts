/**
 * The camp screen over the ported routines (camp.ts): rest, memorise, cast and
 * a look at a character. What each does is the game's; the screen's layout,
 * option words and messages are ours, as are the choice of the time to rest
 * (the game's own suggestion, then whole hours added or taken off).
 */
import { isScroll, scrollList } from '../itemuse.ts';
import { settleAttributes } from '../recalc.ts';
import { canMemorise, cast, castSupported, freeSlots, memorise, forgetPending, forgetScribing, rest, scribe, type ScribeResult, spellRow, targetKind, timeToRest, type Dice } from '../camp.ts';
import type { Words } from './data.ts';
import { nameOf, type Character } from './party.ts';
import type { SheetView } from './sheet.ts';

export type CampPage = 'main' | 'rest' | 'memorise' | 'scribe' | 'cast' | 'target';

export interface CampWait {
  kind: 'camp';
  page: CampPage;
  member: number;
  /** the row chosen in a list */
  item: number;
  /** minutes to rest */
  minutes: number;
  /** the spell waiting for its target */
  spell: number;
  note: string;
}

export interface CampContext {
  members: Character[];
  words: Words;
  spells: Uint8Array;
  /** the item types, to know scrolls by */
  types: Uint8Array;
  /** the class limits the attribute recalculation reads */
  limits: Uint8Array;
  clock: number[];
  healCounter: number;
  checkCounter?: number;
  interval: number;
  chance: number;
  dice: Dice;
}

export const openCamp = (member: number): CampWait => ({ kind: 'camp', page: 'main', member, item: 0, minutes: 0, spell: 0, note: '' });

const spellName = (ctx: CampContext, id: number) => ctx.words.spells[id] || `spell ${id}`;

/** the spells a character knows and may memorise now */
export function choosable(ctx: CampContext, c: Character): { id: number; free: number }[] {
  const out: { id: number; free: number }[] = [];
  for (let id = 1; id < 101; id++) {
    if (!c.record[0x78 + id] || !canMemorise(c.record, id, ctx.spells)) continue;
    const [cls, level] = spellRow(ctx.spells, id);
    if (cls > 2 || level < 1 || level > 6) continue;
    const free = freeSlots(c.record, level, cls, ctx.spells);
    if (free > 0 && free < 0x80) out.push({ id, free });
  }
  return out;
}

const memorisedOf = (c: Character) => Array.from(c.record.subarray(0x1e, 0x1e + 0x54)).filter((v) => v > 0 && v < 0x80);
const pendingOf = (c: Character) => Array.from(c.record.subarray(0x1e, 0x1e + 0x54)).filter((v) => v > 0x7f).map((v) => v - 0x80);

/** the game's list off the scrolls a member carries (0x3C8A8): a row a writing */
function onScrolls(ctx: CampContext, c: Character): { id: number; marked: boolean }[] {
  const readMagic = c.effects.some((e) => e[0] === 0x10);
  return scrollList(c.record, readMagic, ctx.types, ctx.spells, c.items, false).filter((e) => e !== null);
}

/** the spells marked on scrolls, waiting for a rest */
const marked = (ctx: CampContext, c: Character) => c.items.filter((i) => isScroll(ctx.types, i))
  .flatMap((i) => [i[0x3f], i[0x40], i[0x41]]).filter((v) => v > 0x7f).map((v) => v - 0x80);

const SCRIBED: Record<ScribeResult, string> = {
  marked: 'It will be copied during the next rest.', known: 'That spell is in the book already.', already: 'That one is waiting to be copied.',
  full: 'No room for a spell of that level.', none: 'No scroll gives that spell.', unfit: 'In no state to study.',
};

const clockText = (minutes: number) => `${Math.floor(minutes / 1440)} days ${Math.floor(minutes / 60) % 24} hours ${minutes % 60} minutes`;

export function campOptions(ctx: CampContext, w: CampWait): string[] {
  switch (w.page) {
    case 'main': return ['Rest', 'Memorise', 'Scribe', 'Cast', 'View', 'Next', 'Exit'];
    case 'rest': return ['Begin', 'More', 'Less', 'Day', 'Exit'];
    case 'memorise': return ['Add', 'Forget', 'Exit'];
    case 'scribe': return ['Copy', 'Forget', 'Exit'];
    case 'cast': return ['Cast', 'Exit'];
    case 'target': return [...ctx.members.map((c) => nameOf(c.record)), 'Exit'];
  }
}

export function campView(ctx: CampContext, w: CampWait): SheetView {
  const view = campPage(ctx, w);
  if (view.page === 'items' && !view.items.length && !view.note) view.note = 'Nothing here for this one.';
  return view;
}

function campPage(ctx: CampContext, w: CampWait): SheetView {
  const c = ctx.members[w.member];
  const names = (ids: number[]) => ids.map((id) => spellName(ctx, id)).join(', ') || 'none';
  const base = { title: `Camp - ${nameOf(c.record)}`, note: w.note, selected: w.item, items: [] as string[], lines: [] as string[] };
  switch (w.page) {
    case 'main':
      return {
        ...base, page: 'sheet',
        lines: [`hit points ${c.record[0x1a9]}/${c.record[0x78]}`, `memorised: ${names(memorisedOf(c))}`, `to memorise: ${names(pendingOf(c))}`],
      };
    case 'rest': return { ...base, page: 'sheet', lines: [`rest for ${clockText(w.minutes)}`] };
    case 'memorise':
      return {
        ...base, page: 'items', lines: [`to memorise: ${names(pendingOf(c))}`],
        items: choosable(ctx, c).map((s) => `level ${spellRow(ctx.spells, s.id)[1]} ${spellName(ctx, s.id)} (${s.free} free)`),
      };
    case 'scribe':
      return { ...base, page: 'items', lines: [`to copy: ${names(marked(ctx, c))}`], items: onScrolls(ctx, c).map((e) => `level ${spellRow(ctx.spells, e.id)[1]}  ${spellName(ctx, e.id)}${e.marked ? '  *' : ''}`) };
    case 'cast':
      return { ...base, page: 'items', items: memorisedOf(c).map((id) => spellName(ctx, id) + (castSupported(ctx.spells, id) ? '' : ' (not from here)')) };
    case 'target': return { ...base, page: 'sheet', lines: [`${spellName(ctx, w.spell)} on whom?`] };
  }
}

/** rows in the list of the present page */
export const campRows = (ctx: CampContext, w: CampWait) => campView(ctx, w).items.length;

export interface CampStep {
  /** null: the camp is left */
  wait: CampWait | null;
  view?: boolean;
  /** text for the log */
  said?: string[];
  unported?: string[];
  disturbed?: boolean;
  /** the clock and the healing counter moved */
  healCounter?: number;
  checkCounter?: number;
}

function doCast(ctx: CampContext, w: CampWait, spell: number, target: number): CampStep {
  const res = cast(ctx.members, w.member, target, spell, ctx.spells, ctx.dice, false, ctx.limits, ctx.types);
  res.log = settleAttributes(ctx.members, res.log, ctx.limits);
  const who = nameOf(ctx.members[w.member].record);
  const note = res.miscast ? 'The spell is miscast.' : `${who} casts ${spellName(ctx, spell)}.`;
  return {
    wait: { ...w, page: 'cast', item: 0, note },
    said: [note],
    unported: [...new Set(res.log.map((l) => `${l.what} of effect ${l.effect}`))],
  };
}

export function campChoose(ctx: CampContext, w: CampWait, index: number): CampStep {
  const choice = campOptions(ctx, w)[index];
  if (choice === undefined) return { wait: w };
  const c = ctx.members[w.member];
  const to = (change: Partial<CampWait>): CampStep => ({ wait: { ...w, note: '', ...change } });
  switch (w.page) {
    case 'main':
      if (choice === 'Exit') return { wait: null };
      if (choice === 'View') return { wait: w, view: true };
      if (choice === 'Next') return to({ member: (w.member + 1) % ctx.members.length });
      if (choice === 'Rest') {
        const minutes = Math.max(0, ...ctx.members.map((m) => timeToRest(m.record, ctx.spells, m.items, ctx.types)));
        return to({ page: 'rest', minutes });
      }
      return to({ page: choice === 'Memorise' ? 'memorise' : choice === 'Scribe' ? 'scribe' : 'cast', item: 0 });
    case 'rest': {
      if (choice === 'Exit') return to({ page: 'main' });
      if (choice === 'More') return to({ minutes: Math.min(99 * 1440, w.minutes + 60) });
      if (choice === 'Less') return to({ minutes: Math.max(0, w.minutes - 60) });
      // ours: resting a day at a time, or healing takes two dozen presses
      if (choice === 'Day') return to({ minutes: Math.min(99 * 1440, w.minutes + 1440) });
      if (!w.minutes) return to({ note: 'Choose how long first.' });
      const time = [0, w.minutes % 10, Math.floor(w.minutes / 10) % 6, Math.floor(w.minutes / 60) % 24, Math.floor(w.minutes / 1440), 0, 0];
      const run = {
        members: ctx.members, table: ctx.spells, types: ctx.types, time, clock: ctx.clock, healCounter: ctx.healCounter, checkCounter: ctx.checkCounter,
        interval: ctx.interval, chance: ctx.chance, study: true, dice: ctx.dice,
      };
      const res = rest(run);
      res.log = settleAttributes(ctx.members, res.log, ctx.limits);
      const said = res.learned.map((l) => `${nameOf(ctx.members[l.member].record)} has ${l.scribed ? 'copied' : 'memorised'} ${spellName(ctx, l.spell)}.`);
      if (res.healed) said.push('The party is healing.');
      said.push(res.interrupted ? 'The rest is broken off!' : 'The party has rested.');
      const unported = [...new Set(res.log.map((l) => `${l.what} of effect ${l.effect}`))];
      const common = { said, unported, healCounter: run.healCounter, checkCounter: run.checkCounter };
      if (res.interrupted) return { wait: null, disturbed: true, ...common };
      return { wait: { ...w, page: 'main', note: said[said.length - 1] }, ...common };
    }
    case 'memorise': {
      if (choice === 'Exit') return to({ page: 'main' });
      if (choice === 'Forget') {
        forgetPending(c.record);
        return to({});
      }
      const spell = choosable(ctx, c)[w.item];
      if (!spell) return to({ note: 'There is nothing to choose.' });
      memorise(c.record, spell.id);
      return to({ item: Math.min(w.item, Math.max(0, choosable(ctx, c).length - 1)) });
    }
    case 'scribe': {
      if (choice === 'Exit') return to({ page: 'main' });
      if (choice === 'Forget') {
        forgetScribing(c.items, ctx.types);
        return to({});
      }
      const id = onScrolls(ctx, c)[w.item]?.id;
      if (!id) return to({ note: 'There is no scroll to read.' });
      return to({ note: SCRIBED[scribe(c.record, c.items, id, ctx.spells, ctx.types)] });
    }
    case 'cast': {
      if (choice === 'Exit') return to({ page: 'main' });
      const spell = memorisedOf(c)[w.item];
      if (!spell) return to({ note: 'No spell is memorised.' });
      if (targetKind(ctx.spells, spell) === 'none') return to({ note: 'That spell is for battle.' });
      if (!castSupported(ctx.spells, spell)) return to({ note: 'That spell is not in the remake yet.' });
      if (targetKind(ctx.spells, spell) === 'one') return to({ page: 'target', spell });
      return doCast(ctx, w, spell, w.member);
    }
    case 'target':
      return ctx.members[index] ? doCast(ctx, w, w.spell, index) : to({ page: 'cast' });
  }
}
