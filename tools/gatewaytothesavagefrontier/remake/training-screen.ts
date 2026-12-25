/**
 * The party menu a script opens, and the training hall in it. The rules are
 * party-menu.ts and training.ts (the game's); the pages and words are ours.
 */
import { partyLines } from '../party-menu.ts';
import { goldOf, learn, learnable, levelUp, payFee, TRAIN_FEE, trainingOffer } from '../training.ts';
import { nameOf, type Character } from './party.ts';

export interface PartyWait {
  kind: 'party';
  page: 'menu' | 'payer' | 'agree' | 'learn';
  options: string[];
  /** who pays */
  payer?: number;
  /** the classes that go up */
  mask?: number;
  /** the spells offered */
  spells?: number[];
}

export interface PartyContext {
  members: Character[];
  current: number;
  /** words 7EA8 (classes taught) and 4CFD (no setting out) */
  trainer: number;
  noBegin: number;
  data: Uint8Array;
  spellNames: readonly string[];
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
  const lines = partyLines({
    kinds: ctx.members.map((c) => c.record[0xf7]), current: ctx.current, trainer: ctx.trainer, noBegin: ctx.noBegin,
    load: false, canChange: false, human: false,
  });
  return { kind: 'party', page: 'menu', options: [...(lines.includes('train') ? ['Train', 'Next character'] : []), 'Go on', COMPANY] };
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
    case 'learn':
      learn(who().record, w.spells![index]);
      return menu(`${name()} has learnt ${label}.`);
  }
}
