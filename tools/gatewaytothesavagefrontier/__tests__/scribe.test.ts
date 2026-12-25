/** Scribing (camp.ts) against the game's routines (oracle/camp.py scribe; made-up characters, scrolls and tables). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { rest, scribe, timeToRest, type Member } from '../camp.ts';
import { campChoose, campOptions, openCamp, type CampContext } from '../remake/camp-screen.ts';
import type { Character } from '../remake/party.ts';

type Pairs = [number, number][];
interface Raw { record: Pairs; effects: [number, number, number, number][] }
interface Case { members: Raw[]; items: string[][]; after?: string[][]; out?: { record: Pairs }[] }
const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/scribe.json.gz'))).toString()) as {
  scribe: (Case & { spell: number })[];
  need: (Case & { minutes: number })[];
  rest: (Case & { digits: number[]; clock: number[]; dice: [number, number, number][] })[];
  spells: number[];
};

const table = Uint8Array.from(v.spells);
// the made-up item types of the harness: 0x50 and 0x51 are scrolls
const types = new Uint8Array(128 * 16);
types[0x50 * 16] = 11;
types[0x51 * 16] = 13;
types[0x52 * 16] = 5;
const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const toHex = (a: Uint8Array) => Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
const members = (c: Case): Member[] => c.members.map((m, i) => {
  const record = new Uint8Array(0x1b2);
  for (const [o, x] of m.record) record[o] = x;
  return { record, items: c.items[i].map(hex), effects: m.effects.map(([id, turns, data, ends]) => Uint8Array.from([id, 0, turns >> 8, turns & 0xff, data, ends, 0, 0, 0, 0])) };
});
/** without the game's address of the first item */
const recorded = (c: Case) => c.out!.map((o) => o.record.filter(([at]) => !(at >= 0x152 && at < 0x156)));
const changed = (c: Case, after: Member[]) => after.map((m, i) => {
  const was = members(c)[i].record;
  return Array.from(m.record.keys()).filter((o) => m.record[o] !== was[o] && !(o >= 0xf2 && o < 0xf6) && !(o >= 0x152 && o < 0x156) && !(o >= 0x18e && o < 0x192)).map((o) => [o, m.record[o]]);
});
const packs = (list: Member[]) => list.map((m) => m.items.map(toHex));

describe('scribing against the game', () => {
  it('marks a scroll as the command does', () => {
    let marked = 0;
    for (const c of v.scribe) {
      const [m] = members(c);
      if (scribe(m.record, m.items, c.spell, table, types) === 'marked') marked++;
      expect(packs([m])).toEqual(c.after);
    }
    expect(marked).toBeGreaterThan(20);
  });

  it('counts scrolls into the time to rest', () => {
    let differ = 0;
    for (const c of v.need) {
      const [m] = members(c);
      expect(timeToRest(m.record, table, m.items, types)).toBe(c.minutes);
      expect(changed(c, [m])).toEqual(recorded(c));
      if (timeToRest(members(c)[0].record, table) !== c.minutes) differ++;
    }
    expect(differ).toBeGreaterThan(50);
  });

  const run = (c: (typeof v.rest)[number], known = true) => {
    const list = members(c);
    let k = 0;
    const res = rest({
      members: list, table, types: known ? types : undefined, time: [...c.digits], clock: [...c.clock], healCounter: 0, interval: 0, chance: 0, study: true,
      dice: () => c.dice[k++][2],
    });
    return { list, res };
  };

  it('learns from scrolls in a rest', () => {
    let scribed = 0;
    let differ = 0;
    for (const c of v.rest) {
      const { list, res } = run(c);
      expect(changed(c, list)).toEqual(recorded(c));
      expect(packs(list)).toEqual(c.after);
      scribed += res.learned.filter((l) => l.scribed).length;
      if (JSON.stringify(packs(run(c, false).list)) !== JSON.stringify(c.after)) differ++;
    }
    expect(scribed).toBeGreaterThan(100);
    // control: with no scroll known for one, the packs differ
    expect(differ).toBeGreaterThan(50);
  });
});

describe('scribing from the camp screen', () => {
  it('marks a scroll, then a rest copies it into the book', () => {
    const made = Uint8Array.from(v.spells);
    const id = Array.from({ length: 56 }, (_, i) => i + 1).find((i) => made[i * 16] === 2 && made[i * 16 + 1] === 1)!;
    const record = new Uint8Array(0x1b2);
    record[0x19b] = 1;
    record[0x78] = record[0x1a9] = 8;
    record[0x10a] = 1;      // may read it as a cleric would
    record[0x12e + 2 * 6] = 1;
    const scroll = new Uint8Array(0x42);
    scroll[0x2e] = 0x50;
    scroll[0x31] = 0xd2;
    scroll[0x3f] = id;
    const c = { record, items: [scroll], effects: [] } as unknown as Character;
    const ctx: CampContext = {
      members: [c], words: { spells: [] } as unknown as CampContext['words'], spells: made, types, limits: new Uint8Array(8),
      clock: [0, 0, 0, 0, 0, 0, 0], healCounter: 0, interval: 0, chance: 0, dice: () => 1,
    };
    let w = openCamp(0);
    const press = (label: string) => { const step = campChoose(ctx, w, campOptions(ctx, w).indexOf(label)); w = step.wait!; return step; };
    press('Scribe');
    press('Copy');
    expect(scroll[0x3f]).toBe(id | 0x80);
    press('Exit');
    press('Rest');
    expect(w.minutes).toBeGreaterThan(0);
    const step = press('Begin');
    expect(record[0x78 + id]).toBe(1);
    expect(c.items).toHaveLength(0);
    expect(step.said!.join(' ')).toContain('copied');
  });
});
