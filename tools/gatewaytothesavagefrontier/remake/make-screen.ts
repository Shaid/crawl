/**
 * The company: making a character and adding, removing and dropping members.
 * The rules are creation.ts and companion.ts (the game's); the pages and words
 * are ours. Made characters stay on a roster, as the game keeps them in files:
 * the view puts it in the shell's title store, so a new game has them too. The
 * user's files are never written.
 */
import { addRefusal, freeSlot, leave, type Refused } from '../companion.ts';
import {
  ABILITY, AGE, ALIGNMENT, alignmentsFor, blankCharacter, chooseAlignment, chooseClass, chooseGender, chooseRace, CLASS, classesFor,
  GENDER, keepRoll, PLATINUM, RACE, RACES, rollAge, rollCharacter, STATS, type NewCharacter,
} from '../creation.ts';
import type { Words } from './data.ts';
import { figureParts } from './fight.ts';
import { nameOf, type Character } from './party.ts';
import type { SheetView } from './sheet.ts';

export type MakePage = 'start' | 'hall' | 'add' | 'drop' | 'race' | 'gender' | 'class' | 'alignment' | 'roll' | 'name' | 'look' | 'keep';

export interface MakeWait {
  kind: 'make';
  page: MakePage;
  options: string[];
  /** what the options stand for, and the first one shown of a long list */
  values: number[];
  from: number;
  /** opened from a script's party menu, not at the start */
  script: boolean;
  /** the character being made, as plain numbers for the save */
  draft?: { record: number[]; effects: number[][] };
  note: string;
}

export interface MakeContext {
  members: Character[];
  current: number;
  roster: Character[];
  /** the party of the user's saved game, if there is one */
  saved: Character[] | null;
  data: Uint8Array;
  words: Words;
  dice: (count: number, sides: number) => number;
  random: (n: number) => number;
  refresh: (c: Character) => void;
}

export interface MakeStep {
  /** null: the party sets out */
  wait: MakeWait | null;
  current: number;
  say: string[];
}

const PER_PAGE = 5;
const HEADS = 14, BODIES = 32;
const cap = (s: string) => s.replace(/(^|[ -])[a-z]/g, (c) => c.toUpperCase());

const draftOf = (c: NewCharacter) => ({ record: [...c.record], effects: c.effects.map((e) => [...e]) });
const made = (w: MakeWait): NewCharacter => ({ record: Uint8Array.from(w.draft!.record), effects: w.draft!.effects.map((e) => Uint8Array.from(e)) });

function wait(page: MakePage, script: boolean, options: string[], more: Partial<MakeWait> = {}): MakeWait {
  return { kind: 'make', page, options, values: [], from: 0, script, note: '', ...more };
}

export const startMenu = (ctx: MakeContext): MakeWait => wait('start', false, [...(ctx.saved ? ['Saved party'] : []), 'Make a party']);

/** the roster's characters who are not in the party: whom "add" offers */
export function waiting(ctx: Pick<MakeContext, 'members' | 'roster'>): number[] {
  const riding = new Set(ctx.members.map((m) => nameOf(m.record)));
  return ctx.roster.flatMap((c, i) => (riding.has(nameOf(c.record)) ? [] : [i]));
}

const copyOf = (c: Character): Character => ({ record: c.record.slice(), items: c.items.map((i) => i.slice()), effects: c.effects.map((e) => e.slice()), ...(c.picture === undefined ? {} : { picture: c.picture }) });

/** the roster's character of this name is written over, as the game's file would be */
function store(roster: Character[], c: Character): void {
  const at = roster.findIndex((r) => nameOf(r.record) === nameOf(c.record));
  if (at < 0) roster.push(copyOf(c));
  else roster[at] = copyOf(c);
}

function forget(roster: Character[], name: string): void {
  const at = roster.findIndex((r) => nameOf(r.record) === name);
  if (at >= 0) roster.splice(at, 1);
}

export function hall(ctx: MakeContext, script: boolean, note = ''): MakeWait {
  const any = ctx.members.length > 0;
  return wait('hall', script, [
    'Create', ...(waiting(ctx).length ? ['Add'] : []), ...(any ? ['Remove', 'Drop', 'Next', script ? 'Back' : 'Set out'] : []),
  ], { note });
}

/** a long list as pages of five, then More, then Back */
function listed(page: MakePage, script: boolean, names: string[], values: number[], from: number, more: Partial<MakeWait> = {}): MakeWait {
  const shown = names.slice(from, from + PER_PAGE);
  const paged = names.length > PER_PAGE;
  return wait(page, script, [...shown, ...(paged ? ['More'] : []), 'Back'], { ...more, values, from });
}

function choices(ctx: MakeContext, page: MakePage, script: boolean, from: number, c?: NewCharacter): MakeWait {
  const draft = c && draftOf(c);
  if (page === 'add') {
    const free = waiting(ctx);
    return listed(page, script, free.map((i) => nameOf(ctx.roster[i].record)), free, from);
  }
  const r = c!.record;
  const values = page === 'race' ? [...RACES] : page === 'class' ? classesFor(ctx.data, r[RACE]) : page === 'alignment' ? alignmentsFor(ctx.data, r[CLASS]) : [0, 1];
  const names = page === 'race' ? ctx.words.races : page === 'class' ? ctx.words.classes : page === 'alignment' ? ctx.words.alignments : ctx.words.sexes;
  return listed(page, script, values.map((v) => cap(names[v] ?? String(v))), values, from, { draft });
}

const REFUSALS: Record<Refused, string> = {
  paladin: 'A paladin will not ride with the wicked.', rangers: 'Three rangers are company enough.',
  evil: 'The paladin will not have the wicked along.', full: 'There is no room for another.',
};

export function makeChoose(ctx: MakeContext, w: MakeWait, index: number): MakeStep {
  const label = w.options[index];
  let { current } = ctx;
  const step = (next: MakeWait | null, ...say: string[]): MakeStep => ({ wait: next, current, say });
  const toHall = (note = '') => step(hall({ ...ctx, current }, w.script, note));
  if (label === undefined) return step(w);
  const c = w.draft ? made(w) : null;
  const picked = index < Math.min(PER_PAGE, w.values.length - w.from) ? w.values[w.from + index] : undefined;
  if (label === 'More') return step(choices(ctx, w.page, w.script, w.from + PER_PAGE < w.values.length ? w.from + PER_PAGE : 0, c ?? undefined));
  switch (w.page) {
    case 'start': {
      if (label !== 'Saved party') return toHall();
      ctx.members.push(...ctx.saved!.map(copyOf));
      current = 0;
      return step(null);
    }
    case 'hall': {
      if (label === 'Create') return step(choices(ctx, 'race', w.script, 0, blankCharacter(ctx.data, ctx.random)));
      if (label === 'Add') return step(choices(ctx, 'add', w.script, 0));
      if (label === 'Next') { current = (current + 1) % ctx.members.length; return toHall(); }
      if (label === 'Drop') return step(wait('drop', w.script, ['Yes', 'No']));
      if (label === 'Remove') {
        const who = ctx.members[current];
        // one of the game's own people is not kept: they leave as if dropped
        if (who.record[0xf7] < 0x80) store(ctx.roster, who);
        const name = nameOf(who.record);
        current = leave(ctx.members, current);
        return toHall(`${name} waits behind.`);
      }
      return step(null);
    }
    case 'drop': {
      if (label !== 'Yes') return toHall();
      const name = nameOf(ctx.members[current].record);
      current = leave(ctx.members, current);
      forget(ctx.roster, name);
      return toHall(`${name} is gone for good.`);
    }
    case 'add': {
      if (picked === undefined) return toHall();
      const who = copyOf(ctx.roster[picked]);
      const why = addRefusal(ctx.members.map((m) => m.record), who.record, ctx.members.length);
      if (why) return toHall(REFUSALS[why]);
      who.record[0x147] = freeSlot(ctx.members);
      ctx.members.push(who);
      ctx.refresh(who);
      current = ctx.members.length - 1;
      return toHall(`${nameOf(who.record)} joins.`);
    }
    case 'race': case 'gender': case 'class': case 'alignment': {
      if (picked === undefined) return toHall();
      if (w.page === 'race') { chooseRace(c!, picked); return step(choices(ctx, 'gender', w.script, 0, c!)); }
      if (w.page === 'gender') { chooseGender(c!, picked); return step(choices(ctx, 'class', w.script, 0, c!)); }
      if (w.page === 'class') { chooseClass(c!, ctx.data, picked); return step(choices(ctx, 'alignment', w.script, 0, c!)); }
      chooseAlignment(c!, picked);
      rollAge(c!, ctx.data, ctx);
      rollCharacter(c!, ctx.data, ctx);
      return step(wait('roll', w.script, ['Keep', 'Again', 'Give up'], { draft: draftOf(c!) }));
    }
    case 'roll': {
      if (label === 'Give up') return toHall();
      if (label === 'Again') {
        rollCharacter(c!, ctx.data, ctx);
        return step({ ...w, draft: draftOf(c!) });
      }
      keepRoll(c!);
      return step(wait('name', w.script, [], { draft: draftOf(c!) }));
    }
    case 'look': {
      if (label === 'Head') c!.record[0x145] = (c!.record[0x145] + 1) % HEADS;
      else if (label === 'Body') c!.record[0x146] = (c!.record[0x146] + 1) % BODIES;
      else return step(wait('keep', w.script, ['Save', 'Discard'], { draft: w.draft }));
      return step({ ...w, draft: draftOf(c!) });
    }
    case 'keep': {
      if (label !== 'Save') return toHall();
      const who: Character = { record: c!.record, items: [], effects: c!.effects };
      // the record says whether it has effects
      if (who.effects.length) who.record[0xf5] = 1;
      store(ctx.roster, who);
      return toHall(`${nameOf(who.record)} is ready to be added.`);
    }
    default: return step(w);
  }
}

/** the name, typed; an empty one gives the character up, as the game does */
export function makeName(ctx: MakeContext, w: MakeWait, typed: string): MakeWait {
  const name = typed.trim().slice(0, 15);
  if (!name) return hall(ctx, w.script);
  const record = w.draft!.record.slice();
  for (let i = 0; i < 16; i++) record[i] = i < name.length ? name.charCodeAt(i) & 0x7f : 0;
  return wait('look', w.script, ['Head', 'Body', 'Done'], { draft: { record, effects: w.draft!.effects } });
}

function sheetLines(ctx: MakeContext, r: Uint8Array): string[] {
  const of = (list: string[], i: number) => cap(list[i] ?? String(i));
  const short = ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'];
  const abilities = STATS.map((_, i) => {
    const value = r[ABILITY + 1 + 2 * i];
    return `${short[i]} ${value}${i === 0 && value === 18 && r[0x1c] ? `(${String(r[0x1c] % 100).padStart(2, '0')})` : ''}`;
  });
  const levels = [0, 1, 2, 3, 4, 5, 6].map((k) => r[0x10a + k]).filter((v) => v > 0).join('/');
  return [
    `${of(ctx.words.races, r[RACE])} ${of(ctx.words.sexes, r[GENDER])} ${of(ctx.words.classes, r[CLASS])}`,
    of(ctx.words.alignments, r[ALIGNMENT]),
    `Age ${(r[AGE] << 8) | r[AGE + 1]}  Level ${levels}`,
    abilities.slice(0, 3).join('  '),
    abilities.slice(3).join('  '),
    `Hit points ${r[0x78]}  Platinum ${(r[PLATINUM] << 8) | r[PLATINUM + 1]}`,
  ];
}

const TITLES: Record<MakePage, string> = {
  start: 'Who sets out?', hall: 'The company', add: 'Add whom?', drop: 'Drop for good?', race: 'Which people?', gender: 'Man or woman?',
  class: 'Which calling?', alignment: 'Which leaning?', roll: 'The dice', name: 'What name?', look: 'The figure', keep: 'Save this one?',
};

export function makeView(ctx: MakeContext, w: MakeWait): SheetView {
  const c = w.draft ? made(w) : null;
  const party = () => ctx.members.map((m, i) => `${i === ctx.current ? '>' : ' '} ${nameOf(m.record)}`);
  const free = waiting(ctx).map((i) => nameOf(ctx.roster[i].record));
  const lines = w.page === 'hall' ? [...party(), ...(free.length ? [`Waiting: ${free.join(', ')}`] : [])]
    : w.page === 'drop' ? party()
      : c && (w.page === 'roll' || w.page === 'keep' || w.page === 'look' || w.page === 'name') ? sheetLines(ctx, c.record) : [];
  return {
    page: 'sheet', title: TITLES[w.page], lines, items: [], selected: 0, note: w.note,
    ...(c && (w.page === 'look' || w.page === 'keep') ? { figure: figureParts(c.record, ctx.data) } : {}),
  };
}
