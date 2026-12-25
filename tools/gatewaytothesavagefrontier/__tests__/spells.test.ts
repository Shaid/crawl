/**
 * casting.ts and effects.ts against the game's 0x3CFAA under Unicorn
 * (oracle/spells.py). The spell and effect tables are the user's: skipped
 * without the executable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { recalculate } from '../items.ts';
import { countSides } from '../player.ts';
import { castInFight, inCloud, takeOff, type Spellbook } from '../casting.ts';
import type { Fighter } from '../combat.ts';
import * as turns from '../turns.ts';
import * as player from '../player.ts';
import * as sight from '../sight.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type Cast = Omit<Row, 'types'> & { spell: number; chosen: number[]; f: (Row['f'][number] & { effects: string[]; after: { effects: string[] } })[] };

const rows: Cast[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/spells.json.gz', import.meta.url))).toString()).casts;
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** `spoil` changes one rule, for the control */
function run(row: Cast, spoil?: (table: Uint8Array) => void, deaf = false, open = false, keep = false): string {
  const data = hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
  const table = new Uint8Array(data.subarray(0x7ffe - 0x58de, 0x7ffe - 0x58de + 128 * 16));
  spoil?.(table);
  const types = new Uint8Array(data.subarray(0x7ffe - 0x225a, 0x7ffe - 0x225a + 128 * 16));
  const made = build(tables(), { ...row, types: toHex(types), events: [], f: row.f.map((m) => ({ ...m, effects: [] })) } as unknown as Row);
  const { b, fighters } = made;
  const effects = new Map<Fighter, Uint8Array[]>(fighters.map((f, i) => [f, row.f[i].effects.map(hex)]));
  b.env.hasEffect = (f, id) => effects.get(f)!.some((e) => e[0] === id);
  b.env.helpless = undefined;
  b.env.moment = undefined;
  b.env.noCount = !!(row as unknown as { noCount: number }).noCount;
  const book: Spellbook = {
    env: b.env, table,
    field: { ground: b, dungeon: !open && (row as unknown as { dungeon?: number }).dungeon === 1, clouds: [], bodies: [] },
    lostWhenDown: new Uint8Array(data.subarray(0x7ffe - 0x6e30, 0x7ffe - 0x6e30 + 20)),
    effects: (f) => effects.get(f)!,
    setEffects: (f, list) => effects.set(f, list),
    adjacent: (f) => turns.adjacentTo(b, f),
    all: () => fighters,
    around: (x, y, radius) => sight.reachList(b, x, y, 1, radius, 0xff).map((e) => b.combatants[e.id - 1].fighter),
    setTarget: (f, t) => turns.setTarget(b, f, t),
    countSides: () => player.countSides(b),
    reaches: (f, radius) => sight.reachList(b, f.x, f.y, sight.sizeOf(b, f), radius, 0xff).map((e) => b.combatants[e.id - 1].fighter),
    target: (f) => turns.targetOf(b, f),
    remove: (f) => turns.remove(b, f),
    kill: () => countSides(b),
    endTurn: (f) => turns.endTurn(f),
    limits: new Uint8Array(data.subarray(0x7ffe - 0x5e9d, 0x7ffe - 0x5e9d + 8)),
    unported: (e) => { throw new Error(`effect ${e} has no handler`); },
    hears: deaf ? () => false : undefined,
  };
  b.env.clouds = (f) => inCloud(book, f);
  const more = row as unknown as { itemTypes?: string; f: { items?: string[]; after: { items?: string[] } }[] };
  const packs = new Map<Fighter, Uint8Array[]>(fighters.map((f, i) => [f, (more.f[i].items ?? []).map(hex)]));
  if (more.itemTypes) b.env.itemTypes = hex(more.itemTypes);
  if (more.f.some((m) => m.items)) {
    book.items = (f) => packs.get(f)!;
    book.limits = new Uint8Array(8);
    book.rearm = (f) => { const { slots } = recalculate(f.record, packs.get(f)!, b.env.itemTypes); f.weapon = slots[0]; };
  }
  try {
    const chosen = row.chosen.map((i) => fighters[i]), actor = fighters[row.actor];
    castInFight(book, actor, row.spell, chosen, true);
    const then = (row as unknown as { then?: number | 'end' }).then;
    if (then === 'end' && !keep) {
      const who = row.spell === 34 ? actor : chosen[0] ?? actor;
      const e = effects.get(who)!.find((x) => x[0] === ({ 34: 0x28, 10: 0x0b, 28: 0x17 } as Record<number, number>)[row.spell]);
      if (e) takeOff(book, who, e);
    } else if (typeof then === 'number' && !keep) castInFight(book, actor, then, chosen, true);
  } catch (e) {
    return (e as Error).message;
  }
  const diff = made.compare().split('; ').filter((d) => d && !d.startsWith('events')
    // the fireball's and the cloud's drawing scroll the window to the aimed square: not ported
    && !([47, 34, 26].includes(row.spell) && d.startsWith('view')));
  fighters.forEach((f, i) => {
    // the link to the next effect is the game's address
    const got = effects.get(f)!.map((e) => toHex(e.subarray(0, 6))).join(' ');
    const want = row.f[i].after.effects.map((e) => e.slice(0, 12)).join(' ');
    if (got !== want) diff.push(`effects ${i}: ${got} != ${want}`);
    if (more.f[i].after.items) {
      const have = packs.get(f)!.map(toHex).join(' '), should = more.f[i].after.items!.join(' ');
      if (have !== should) diff.push(`items ${i}: ${packs.get(f)!.length} != ${more.f[i].after.items!.length}`);
    }
  });
  return diff.slice(0, 6).join('; ');
}

describe.skipIf(!haveGame())('casting in a fight against the game', () => {
  it('gives every casting as the game does', () => {
    const bad = new Map<number, [number, string]>();
    for (const row of rows) {
      const diff = run(row);
      if (diff) bad.set(row.spell, [(bad.get(row.spell)?.[0] ?? 0) + 1, bad.get(row.spell)?.[1] ?? diff]);
    }
    expect([...bad]).toEqual([]);
    expect(rows.length).toBeGreaterThan(1400);
  }, 60_000);

  it('the effects are heard: without them casts differ', () => {
    expect(rows.filter((row) => run(row, undefined, true)).length).toBeGreaterThan(20);
  }, 60_000);

  it('a changed spell table is seen', () => {
    // nothing can be saved against
    expect(rows.slice(0, 300).some((row) => run(row, (t) => { for (let i = 0; i < 100; i++) t[i * 16 + 8] = 0; }))).toBe(true);
  }, 60_000);
});

describe.skipIf(!haveGame())('lightning among walls against the game', () => {
  const bolts: Cast[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/lightning.json.gz', import.meta.url))).toString()).casts;

  it('gives every bolt as the game does', () => {
    expect(bolts.map((row) => run(row)).filter(Boolean).slice(0, 3)).toEqual([]);
    expect(bolts.length).toBe(400);
  }, 60_000);

  it('a bolt that no wall throws back differs', () => {
    expect(bolts.filter((row) => run(row, undefined, false, true)).length).toBeGreaterThan(20);
  }, 60_000);
});

describe.skipIf(!haveGame())('a stinking cloud taken away against the game', () => {
  const clouds: Cast[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/clouds.json.gz', import.meta.url))).toString()).casts;

  it('gives the field back as the game does', () => {
    expect(clouds.map((row) => run(row)).filter(Boolean).slice(0, 3)).toEqual([]);
    expect(clouds.length).toBe(150);
  }, 60_000);

  it('a cloud left lying differs', () => {
    expect(clouds.filter((row) => run(row, undefined, false, false, true)).length).toBeGreaterThan(50);
  }, 60_000);
});

describe.skipIf(!haveGame())('charm, slow poison, snake charm, hammer and remove curse against the game', () => {
  const more: Cast[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/spells-more.json.gz', import.meta.url))).toString()).casts;

  it('gives every casting as the game does', () => {
    const bad = new Map<number, [number, string]>();
    for (const row of more) {
      const diff = run(row);
      if (diff) bad.set(row.spell, [(bad.get(row.spell)?.[0] ?? 0) + 1, bad.get(row.spell)?.[1] ?? diff]);
    }
    expect([...bad]).toEqual([]);
    expect(more.length).toBe(750);
  }, 60_000);

  it('a charm or a hammer left in place differs', () => {
    const ended = more.filter((row) => (row as unknown as { then?: string }).then === 'end');
    expect(ended.filter((row) => run(row, undefined, false, false, true)).length).toBeGreaterThan(30);
  }, 60_000);
});

describe.skipIf(!haveGame())('the spells only items carry, and knock, against the game', () => {
  const items: Cast[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/spells-items.json.gz', import.meta.url))).toString()).casts;

  it('gives every casting as the game does', () => {
    const bad = new Map<number, [number, string]>();
    for (const row of items) {
      const diff = run(row);
      if (diff) bad.set(row.spell, [(bad.get(row.spell)?.[0] ?? 0) + 1, bad.get(row.spell)?.[1] ?? diff]);
    }
    expect([...bad]).toEqual([]);
    expect(items.length).toBe(180);
  }, 60_000);
});
