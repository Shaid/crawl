/**
 * The party menu a script opens, and the training hall in it. The rules are
 * party-menu.ts and training.ts (the game's); the pages and words are ours.
 */
import { partyLines } from '../party-menu.ts';
import {
  beginModify, changeClass, classChoices, dropModified, goldOf, keepModified, learn, learnable, levelUp, mayModify, modifyStep,
  payFee, TRAIN_FEE, trainingOffer, type Modifying,
} from '../training.ts';
import { nameOf, type Character } from './party.ts';

export interface PartyWait {
  kind: 'party';
  page: 'menu' | 'payer' | 'agree' | 'learn' | 'class' | 'modify' | 'rename';
  options: string[];
  /** who pays */
  payer?: number;
  /** the classes that go up */
  mask?: number;
  /** the spells offered */
  spells?: number[];
  /** the classes offered */
  classes?: number[];
  modify?: Modifying;
}

export interface PartyContext {
  members: Character[];
  current: number;
  /** words 7EA8 (classes taught) and 4CFD (no setting out) */
  trainer: number;
  noBegin: number;
  data: Uint8Array;
  spellNames: readonly string[];
  classNames: readonly string[];
  /** the item types */
  types: Uint8Array;
  dice: (count: number, sides: number) => number;
  refresh: (c: Character) => void;
}

export interface PartyStep {
  /** null: the party sets out */
  wait: PartyWait | null;
  current: number;
  say: string[];
}

/** the menu line that opens create, add, remove and drop (make-screen.ts) */
export const COMPANY = 'Company';

export function partyMenu(ctx: PartyContext): PartyWait {
  const r = ctx.members[ctx.current]?.record;
  const lines = partyLines({
    kinds: ctx.members.map((c) => c.record[0xf7]), current: r ? ctx.current : -1, trainer: ctx.trainer, noBegin: ctx.noBegin,
    // 0x45FF2: human; 0x45EFE: no class put by
    load: false, canChange: !!r && r[0x74] === 7, human: !!r && !r.subarray(0x112, 0x119).some((v) => v > 0 && v < 0x80),
  });
  return {
    kind: 'party', page: 'menu', options: [
      ...(lines.includes('train') ? ['Train'] : []), ...(lines.includes('train') || ctx.members.length > 1 ? ['Next character'] : []),
      ...(lines.includes('changeClass') ? ['Switch class'] : []), ...(lines.includes('modify') ? ['Modify'] : []), 'Go on', COMPANY,
    ],
  };
}

const ABILITIES = ['Strength', 'Intelligence', 'Wisdom', 'Dexterity', 'Constitution', 'Charisma', 'Hit points'];

/** the editor's page: the field the cursor is on, and what it stands at */
function editing(r: Uint8Array, m: Modifying): [PartyWait, string] {
  const value = m.field === 6 ? `${r[0x78]}` : `${r[0x11 + 2 * m.field]}${m.field === 0 && r[0x1c] ? `/${String(r[0x1c] % 100).padStart(2, '0')}` : ''}`;
  return [{ kind: 'party', page: 'modify', options: ['Next', 'Previous', 'Add', 'Sub', 'Keep', 'Exit', 'Rename'], modify: m }, `${ABILITIES[m.field]}: ${value}`];
}

const REFUSALS = { status: 'is in no state to train.', class: 'finds no teacher for that calling here.', experience: 'has more to learn on the road first.' };

export function partyChoose(ctx: PartyContext, w: PartyWait, index: number): PartyStep {
  const label = w.options[index];
  let { current } = ctx;
  const step = (wait: PartyWait | null, ...say: string[]): PartyStep => ({ wait, current, say });
  const menu = (...say: string[]) => step(partyMenu({ ...ctx, current }), ...say);
  if (label === undefined) return step(w);
  const who = () => ctx.members[current];
  const name = () => nameOf(who().record);
  // the hall asks who pays, then looks at the pupil
  const examine = (payer: number): PartyStep => {
    const offer = trainingOffer(who().record, ctx.trainer, ctx.data);
    if (offer.refused) return menu(`${name()} ${REFUSALS[offer.refused]}`);
    return step({ kind: 'party', page: 'agree', options: ['Yes', 'No'], payer, mask: offer.mask },
      `${name()} may train for ${TRAIN_FEE} gold. Agreed?`);
  };
  switch (w.page) {
    case 'menu':
      if (label === 'Go on') return step(null);
      if (label === 'Next character') {
        current = (current + 1) % ctx.members.length;
        return menu(`${name()} steps forward.`);
      }
      if (label === 'Modify') {
        if (!mayModify(who().record)) return menu(`${name()} has seen too much to be remade.`);
        const [wait, line] = editing(who().record, beginModify(who().record));
        return step(wait, line);
      }
      if (label === 'Switch class') {
        const classes = classChoices(who().record, ctx.data);
        if (!classes.length) return menu(`${name()} is fit for no other calling.`);
        return step({ kind: 'party', page: 'class', options: [...classes.map((id) => ctx.classNames[id]), 'Cancel'], classes },
          `What will ${name()} become?`);
      }
      if (who().record[0x19a]) return menu(`${name()} ${REFUSALS.status}`);
      if (goldOf(who().record, ctx.data) >= TRAIN_FEE) return examine(current);
      return step({ kind: 'party', page: 'payer', options: [...ctx.members.map((c) => nameOf(c.record)), 'Nobody'] },
        `${name()} has not got ${TRAIN_FEE} gold. Who will pay?`);
    case 'payer': {
      const c = ctx.members[index];
      if (!c) return menu();
      if (goldOf(c.record, ctx.data) < TRAIN_FEE) return step(w, `${nameOf(c.record)} has not got enough.`);
      return examine(index);
    }
    case 'agree': {
      if (label !== 'Yes') return menu();
      const c = who();
      payFee(ctx.members[w.payer!].record, ctx.data);
      const { learn: ask } = levelUp(c.record, c.items, w.mask!, ctx.data, ctx.dice);
      ctx.refresh(c);
      const done = `${name()} has gained a level.`;
      const spells = ask ? learnable(c.record, ctx.data) : [];
      if (!spells.length) return menu(done);
      return step({ kind: 'party', page: 'learn', options: spells.map((id) => ctx.spellNames[id]), spells }, done, 'Which spell will be learnt?');
    }
    case 'class': {
      if (label === 'Cancel') return menu();
      const c = who();
      changeClass(c.record, c.items, w.classes![index], ctx.data, ctx.types);
      ctx.refresh(c);
      return menu(`${name()} takes up a new calling: ${label}.`);
    }
    // answered by partyName
    case 'rename': return step(w);
    case 'modify': {
      const c = who(), m = { ...w.modify! };
      if (label === 'Keep' || label === 'Exit') {
        if (label === 'Keep') keepModified(c.record, ctx.data);
        else dropModified(c.record, m);
        ctx.refresh(c);
        return menu(label === 'Keep' ? `${name()} is remade.` : `${name()} stays as before.`);
      }
      // the game's editor edits the name in place as one more field; ours asks for it
      if (label === 'Rename') return step({ kind: 'party', page: 'rename', options: [], modify: m }, 'New name?');
      if (label === 'Next') m.field = (m.field + 1) % 7;
      else if (label === 'Previous') m.field = (m.field + 6) % 7;
      else modifyStep(c.record, m.field, label === 'Add', ctx.data);
      const [wait, line] = editing(c.record, m);
      return step(wait, line);
    }
    case 'learn':
      learn(who().record, w.spells![index]);
      return menu(`${name()} has learnt ${label}.`);
  }
}

/** the typed name, up to 15 letters; an empty one keeps the old. Then the abilities again. */
export function partyName(ctx: PartyContext, w: PartyWait, typed: string): PartyStep {
  const c = ctx.members[ctx.current];
  const name = typed.trim().slice(0, 15);
  if (name) for (let i = 0; i < 16; i++) c.record[i] = i < name.length ? name.charCodeAt(i) & 0x7f : 0;
  const [wait, line] = editing(c.record, w.modify!);
  return { wait, current: ctx.current, say: [line] };
}
