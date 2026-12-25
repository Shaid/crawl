/**
 * itemuse.ts, and casting out of an item, against the game's 0x30A88,
 * 0x3C77E and 0x162BA under Unicorn (oracle/itemuse.py). The spell table is
 * the user's: skipped without the executable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { castInFight, endangersFriends, fits, type Spellbook } from '../casting.ts';
import type { Fighter } from '../combat.ts';
import { chooseItem, isScroll, scrollSpells, useItem } from '../itemuse.ts';
import * as sight from '../sight.ts';
import * as turns from '../turns.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

interface Held { kinds: number[]; items: string[] }
type Plain = Held & { record: string; picks: [number, number][]; item: number; menu: number; mode: number; flag: number; wrote: number; asked: number[]; spent: number; left: [number, string][] };
type Full = Row & Held & { item: number; chosen: number[]; spent: number; left: [number, string][]; f: (Row['f'][number] & { effects: string[]; after: { effects: string[] } })[] };
type Choice = Row & Held & { may: number; picked: number | null };

const vectors: { uses: Plain[]; casts: Full[]; choices: Choice[] } = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/itemuse.json.gz', import.meta.url))).toString());
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

const data = () => hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
const spells = () => new Uint8Array(data().subarray(0x7ffe - 0x58de, 0x7ffe - 0x58de + 128 * 16));
const typesOf = (kinds: number[]) => {
  const t = new Uint8Array(128 * 16);
  kinds.forEach((k, i) => { t[i * 16] = k; });
  return t;
};
const picker = (picks: [number, number][]) => {
  let k = 0;
  return { pick: (n: number) => { const p = picks[k++]; if (p?.[0] !== n) throw new Error(`pick ${k - 1}: the port asks for ${n}, the game for ${p?.[0]}`); return p[1]; }, used: () => k };
};
const bag = (items: readonly Uint8Array[], all: readonly Uint8Array[]) => items.map((i) => [all.indexOf(i as Uint8Array<ArrayBuffer>), toHex(i)]);

/** `spoil` changes one rule, for the control */
function plain(row: Plain, table: Uint8Array, spoil: 'none' | 'free' | 'deaf' = 'none'): string {
  const types = typesOf(row.kinds), items = row.items.map(hex), record = hex(row.record), dice = picker(row.picks);
  const item = items[row.item], asked: number[] = [];
  try {
    // the menu shows what the scroll list gives; the oracle's menu answers regardless
    const out = useItem({
      types, record, items, item, chosen: row.menu, inFight: row.mode === 5 && spoil !== 'free',
      fightSpell: (s) => !!table[s * 16 + 0xb],
      cast: (s) => { asked.push(s); return !!row.wrote; },
      endTurn: () => {}, pick: dice.pick,
    });
    const diff: string[] = [];
    if (JSON.stringify(asked) !== JSON.stringify(row.asked)) diff.push(`asked ${asked} != ${row.asked}`);
    if (Number(out.spent) !== row.spent) diff.push(`spent ${out.spent}`);
    if (JSON.stringify(bag(out.items, items)) !== JSON.stringify(row.left)) diff.push('items differ');
    if (dice.used() !== row.picks.length) diff.push('picks left over');
    return diff.join('; ');
  } catch (e) {
    return (e as Error).message;
  }
}

function full(row: Full, table: Uint8Array, fromItem = true): string {
  const d = data();
  const made = build(tables(), { ...row, types: toHex(new Uint8Array(d.subarray(0x7ffe - 0x225a, 0x7ffe - 0x225a + 128 * 16))), events: [], f: row.f.map((m) => ({ ...m, effects: [] })) } as unknown as Row);
  const { b, fighters } = made;
  const effects = new Map<Fighter, Uint8Array[]>(fighters.map((f, i) => [f, row.f[i].effects.map(hex)]));
  b.env.hasEffect = (f, id) => effects.get(f)!.some((e) => e[0] === id);
  b.env.helpless = undefined;
  b.env.moment = undefined;
  b.env.noCount = !!(row as unknown as { noCount: number }).noCount;
  const book: Spellbook = {
    env: b.env, table, fromItem,
    lostWhenDown: new Uint8Array(d.subarray(0x7ffe - 0x6e30, 0x7ffe - 0x6e30 + 20)),
    effects: (f) => effects.get(f)!,
    setEffects: (f, list) => effects.set(f, list),
    adjacent: (f) => turns.adjacentTo(b, f),
    remove: (f) => turns.remove(b, f),
    all: () => fighters,
    around: (x, y, radius) => sight.reachList(b, x, y, 1, radius, 0xff).map((e) => b.combatants[e.id - 1].fighter),
    reaches: (f, radius) => sight.reachList(b, f.x, f.y, sight.sizeOf(b, f), radius, 0xff).map((e) => b.combatants[e.id - 1].fighter),
    target: (f) => turns.targetOf(b, f),
    unported: (e) => { throw new Error(`effect ${e} has no handler`); },
  };
  // only the classes of the made-up kinds matter to the use itself
  const types = typesOf(row.kinds), items = row.items.map(hex), a = fighters[row.actor];
  let left: readonly Uint8Array[] = items;
  try {
    const out = useItem({
      types, record: a.record, items, item: items[row.item], inFight: true,
      fightSpell: (s) => !!table[s * 16 + 0xb],
      cast: (s) => { castInFight(book, a, s, row.chosen.map((i) => fighters[i])); return false; },
      endTurn: () => turns.endTurn(a), pick: b.env.pick,
    });
    left = out.items;
    if (Number(out.spent) !== row.spent) return `spent ${out.spent}`;
  } catch (e) {
    return (e as Error).message;
  }
  const diff = made.compare().split('; ').filter((x) => x && !x.startsWith('events') && !x.startsWith('view') && !x.startsWith('counts'));
  if (JSON.stringify(bag(left, items)) !== JSON.stringify(row.left)) diff.push('items differ');
  fighters.forEach((f, i) => {
    const got = effects.get(f)!.map((e) => toHex(e.subarray(0, 6))).join(' ');
    const want = row.f[i].after.effects.map((e) => e.slice(0, 12)).join(' ');
    if (got !== want) diff.push(`effects ${i}: ${got} != ${want}`);
  });
  return diff.slice(0, 6).join('; ');
}

function choice(row: Choice, table: Uint8Array, mayAlways = false, friends = true): string {
  const types = typesOf(row.kinds), items = row.items.map(hex), dice = picker(row.picks as unknown as [number, number][]);
  const made = build(tables(), { ...row, types: toHex(types), picks: row.picks, events: [] } as unknown as Row);
  const { b, fighters } = made;
  const a = fighters[row.actor];
  const env = { ...b.env, pick: dice.pick };
  try {
    const got = chooseItem({
      env, types, items, may: mayAlways || !!row.may, others: b.env.counts[a.record[0x19c] ? 0 : 1], noMagic: false,
      fits: (spell, urgency) => fits({
        env, table, forced: false, sides: b.env.counts,
        opponents: (range) => sight.opponents(b, a, range).map((n) => b.combatants[n - 1].fighter),
        someoneHurt: () => sight.reachList(b, a.x, a.y, sight.sizeOf(b, a), 1, 0xff).map((e) => b.combatants[e.id - 1].fighter).some((t) => t.record[0x19c] === a.record[0x19c] && t.record[0x1a9] < t.record[0x78]),
        friendsNear: (at, id) => friends && endangersFriends(env, table, a, id, sight.reachList(b, at.x, at.y, 1, table[id * 16 + 0xf], 0xff).map((e) => b.combatants[e.id - 1].fighter)),
      }, a, spell, urgency),
    });
    const at = got ? items.indexOf(got as Uint8Array<ArrayBuffer>) : null;
    return at === row.picked ? '' : `picked ${at} != ${row.picked}`;
  } catch (e) {
    return (e as Error).message;
  }
}

describe.skipIf(!haveGame())('spells out of items against the game', () => {
  it('asks for and spends what the game does', () => {
    const table = spells();
    const bad = vectors.uses.map((row) => plain(row, table)).filter(Boolean);
    expect([bad.length, bad[0]]).toEqual([0, undefined]);
  }, 60_000);

  it('outside a fight the spending differs', () => {
    const table = spells();
    expect(vectors.uses.filter((row) => plain(row, table, 'free')).length).toBeGreaterThan(50);
  }, 60_000);

  it('casts out of an item as the game does', () => {
    const table = spells();
    const bad = vectors.casts.map((row) => full(row, table)).filter(Boolean);
    expect([bad.length, bad[0]]).toEqual([0, undefined]);
  }, 60_000);

  it('a casting not taken to be from an item differs', () => {
    const table = spells();
    expect(vectors.casts.filter((row) => full(row, table, false)).length).toBeGreaterThan(20);
  }, 60_000);

  it('the computer takes the item the game does', () => {
    const table = spells();
    const bad = vectors.choices.map((row) => choice(row, table)).filter(Boolean);
    expect([bad.length, bad[0]]).toEqual([0, undefined]);
    expect(vectors.choices.filter((row) => row.picked !== null).length).toBeGreaterThan(20);
    expect(vectors.choices.filter((row) => choice(row, table, true)).length).toBeGreaterThan(5);
  }, 60_000);

  it('knows a scroll and reads it for a cleric', () => {
    const types = typesOf([12]), item = new Uint8Array(0x50);
    item[0x36] = 1;
    item[0x3f] = 3;
    const r = new Uint8Array(0x1b2);
    expect(isScroll(types, item)).toBe(true);
    expect(scrollSpells(r, false, types, item)).toEqual([]);
    r[0x10a] = 1;
    expect(scrollSpells(r, false, types, item)).toEqual([3]);
  });
});
