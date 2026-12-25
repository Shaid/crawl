import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { partyChoose, partyMenu } from '../remake/training-screen.ts';
import { goldOf, learnable, levelUp, payFee, TRAIN_FEE, trainingOffer } from '../training.ts';

interface Case {
  table: number; record: string; items: string[]; other: string | null; trainer: number; yes: boolean; says: string[]; prompted: boolean;
  dice: [number, number, number][]; asked: boolean; out: string; otherOut: string | null;
}
const v: { tables: Record<string, string>[]; cases: Case[]; lists: { table: number; record: string; ids: number[] }[] } =
  JSON.parse(gunzipSync(readFileSync(new URL('../vectors/training.json.gz', import.meta.url))).toString());
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const hunks = v.tables.map((t) => {
  const data = new Uint8Array(0x10000);
  for (const [at, b] of Object.entries(t)) data.set(bytes(b), 0x7ffe - parseInt(at, 16));
  return data;
});

/** what the hall does with a case, as the oracle recorded the game */
function run(c: Case, trainer = c.trainer) {
  const data = hunks[c.table];
  const r = bytes(c.record), other = c.other ? bytes(c.other) : null;
  const items = c.items.map(bytes);
  const says: string[] = [], dice: [number, number, number][] = [];
  let prompted = false, asked = false;
  // the hall asks who pays before it looks at the character
  let payer: Uint8Array | null = r;
  if (!r[0x19a] && goldOf(r, data) < TRAIN_FEE) {
    says.push('gold');
    // the picker gives the other character once, then nobody
    payer = other;
    if (payer && goldOf(payer, data) < TRAIN_FEE) { says.push('gold'); payer = null; }
  }
  if (payer) {
    const offer = trainingOffer(r, trainer, data);
    if (offer.refused) says.push(offer.refused);
    else {
      prompted = true;
      if (c.yes) {
        payFee(payer, data);
        asked = levelUp(r, items, offer.mask, data, (count, sides) => {
          const d = c.dice[dice.length];
          dice.push([count, sides, d?.[2] ?? count]);
          return d?.[2] ?? count;
        }).learn;
      }
    }
  }
  return { says, prompted, dice, asked, out: hex(r), otherOut: other ? hex(other) : null };
}

const theirs = (c: Case) => ({ says: c.says, prompted: c.prompted, dice: c.dice, asked: c.asked, out: c.out, otherOut: c.otherOut });

describe('training hall (0x2595A with 0x45186)', () => {
  it('refuses, charges and raises as the game does', () => {
    for (const c of v.cases) expect(run(c)).toEqual(theirs(c));
    expect(v.cases.filter((c) => c.prompted && c.yes).length).toBeGreaterThan(200);
  });

  it('control: a hall that teaches nothing raises nobody', () => {
    const trained = v.cases.filter((c) => c.prompted && c.yes);
    expect(trained.every((c) => !run(c, 0).prompted)).toBe(true);
  });

  it('control: other tables give other results', () => {
    const trained = v.cases.filter((c) => c.prompted && c.yes);
    const changed = trained.filter((c) => run({ ...c, table: (c.table + 1) % hunks.length }).out !== c.out);
    expect(changed.length).toBeGreaterThan(trained.length * 0.9);
  });

  it('lists the spells that may be learnt (0x3C8A8)', () => {
    for (const l of v.lists) expect(learnable(bytes(l.record), hunks[l.table])).toEqual(l.ids);
    expect(v.lists.some((l) => l.ids.length > 3)).toBe(true);
  });
});

describe('the hall in the remake', () => {
  const found = v.cases.find((c) => c.prompted && c.yes && !c.says.length && c.record.slice(0xf7 * 2, 0xf8 * 2) < '80')!;
  const ctx = (record: Uint8Array) => {
    let roll = 0;
    return {
      members: [{ record, items: found.items.map(bytes), effects: [] }], current: 0, trainer: found.trainer, noBegin: 0, data: hunks[found.table],
      spellNames: Array.from({ length: 101 }, (_, i) => `S${i}`), classNames: Array.from({ length: 17 }, (_, i) => `C${i}`), types: new Uint8Array(16 * 100), dice: (count: number) => found.dice[roll++]?.[2] ?? count, refresh: () => {},
    };
  };

  it('asks, charges and raises through its pages', () => {
    const record = bytes(found.record), c = ctx(record);
    const menu = partyMenu(c);
    expect(menu.options.filter((o) => o !== 'Switch class')).toEqual(['Train', 'Next character', 'Modify', 'Go on', 'Company']);
    const agree = partyChoose(c, menu, 0).wait!;
    expect([agree.page, agree.options]).toEqual(['agree', ['Yes', 'No']]);
    const after = partyChoose(c, agree, 0).wait!;
    expect(['menu', 'learn']).toContain(after.page);
    expect(hex(record)).toBe(found.out);
    expect(partyChoose(c, partyMenu(c), partyMenu(c).options.indexOf('Go on')).wait).toBeNull();
  });

  it('takes nothing when the answer is no', () => {
    const record = bytes(found.record), c = ctx(record);
    const agree = partyChoose(c, partyMenu(c), 0).wait!;
    const before = hex(record);
    expect(partyChoose(c, agree, 1).wait!.page).toBe('menu');
    expect(hex(record)).toBe(before);
  });
});
