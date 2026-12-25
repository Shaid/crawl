/**
 * The effect handlers of effects.ts against the game's 0x1D9B6 under Unicorn
 * (oracle/effects.py). The unit and spell tables are the user's: skipped
 * without the executable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { spellRow, casterLevel } from '../camp.ts';
import { effectWorld, fallen, type Spellbook } from '../casting.ts';
import { savingThrow, type CombatEnv, type Fighter } from '../combat.ts';
import { moment, working, type EffectEnv } from '../effects.ts';
import * as player from '../player.ts';
import * as sight from '../sight.ts';
import * as turns from '../turns.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type Values = Record<'roll' | 'save' | 'saveClass' | 'damage' | 'kind' | 'dice' | 'adding' | 'spell' | 'area' | 'moves' | 'strikes' | 'unseen' | 'saved' | 'moving' | 'flag32', number>;
type Case = Row & { moment: number; whom: number; values: Values; out: Values; fled?: number; f: (Row['f'][number] & { effects: string[]; armour?: string | null; after: { effects: string[] } })[] };

const read = (name: string): Case[] => JSON.parse(gunzipSync(readFileSync(new URL(`../vectors/${name}.json.gz`, import.meta.url))).toString()).moments;
const rows = read('effects');
/** the holds, gazes and other things monsters do (oracle/effects2.py) */
const second = read('effects2');
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

function run(row: Case, deaf = false): string {
  const data = hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
  const table = new Uint8Array(data.subarray(0x7ffe - 0x58de, 0x7ffe - 0x58de + 128 * 16));
  const made = build(tables(), { ...row, events: [], f: row.f.map((m) => ({ ...m, effects: [] })) } as unknown as Row);
  const { b, fighters } = made;
  const effects = new Map<Fighter, Uint8Array[]>(fighters.map((f, i) => [f, row.f[i].effects.map(hex)]));
  b.env.hasEffect = (f, id) => effects.get(f)!.some((e) => e[0] === id);
  const helpless = Array.from({ length: 4 }, (_, i) => data[0x7ffe - 0x5f3f + 1 + i]);
  b.env.helpless = (f) => helpless.some((id) => b.env.hasEffect!(f, id));
  b.env.noCount = !!(row as unknown as { noCount: number }).noCount;
  b.env.distance = (a, z) => sight.distance(b, a, z);
  const book: Spellbook = {
    env: b.env, table,
    lostWhenDown: new Uint8Array(data.subarray(0x7ffe - 0x6e30, 0x7ffe - 0x6e30 + 20)),
    effects: (f) => effects.get(f)!,
    setEffects: (f, list) => effects.set(f, list),
    adjacent: (f) => turns.adjacentTo(b, f),
    remove: (f) => turns.remove(b, f),
    all: () => fighters,
    reaches: (f, radius) => sight.reachList(b, f.x, f.y, sight.sizeOf(b, f), radius, 0xff).map((e) => b.combatants[e.id - 1].fighter),
    target: (f) => turns.targetOf(b, f),
    setTarget: (f, t) => turns.setTarget(b, f, t),
    countSides: () => player.countSides(b),
    readied: (f, slot) => { const a = row.f[fighters.indexOf(f)].armour; return slot === 2 && a ? hex(a) : null; },
    strike: (a, t) => { turns.strike(b, a, t, false, null); },
    surrender: (f) => { turns.leave(b, f, 4); if (f.record[0x19c] === 1) b.fled++; },
    standUp: (f, hp) => { if (!turns.standUp(b, f, hp)) return false; player.countSides(b); return true; },
    endTurn: (f) => turns.endTurn(f),
    kill: () => player.countSides(b),
  };
  const w = working();
  Object.assign(w, row.values, { area: !!row.values.area, unseen: false, saved: !!row.values.saved, moving: !!row.values.moving, flag32: !!row.values.flag32 });
  const actor = fighters[row.actor];
  let env: CombatEnv = b.env;
  const heard: EffectEnv = {
    pick: (n) => b.env.pick(n),
    actor: () => actor,
    hasEffect: (f, id) => b.env.hasEffect!(f, id),
    save: (f, cls, mod) => savingThrow(env, f, cls, mod),
    spellSaves: (spell) => !!spellRow(table, spell)[8],
    casterLevel: (spell) => casterLevel(actor.record, spell, table),
    unported: (e) => { throw new Error(`effect ${e} has no handler`); },
    hears: deaf ? () => false : undefined,
  };
  // (the whole attack a hold makes goes through the same moments)
  env = Object.assign(b.env, { vars: w, moment: (f: Fighter, when: number) => moment(heard, w, f, when) });
  heard.world = effectWorld(book, () => actor, env.moment!);
  env.down = (f) => fallen(book, f);
  try {
    moment(heard, w, fighters[row.whom], row.moment);
  } catch (e) {
    return (e as Error).message;
  }
  // (the pointer to the items' list, which the hammer gives a new head, is not compared)
  const diff = made.compare().split('; ').filter((d) => d && !d.startsWith('events') && !d.startsWith('view') && !/^record \d+ (15[2-5]:\S+ ?)+$/.test(d));
  for (const [name, want] of Object.entries(row.out)) {
    // (the flag of movement being worked out is not the handlers' to leave set)
    if (name === 'moving') continue;
    const got = Number(w[name as keyof Values]) & 0xff;
    if (got !== want) diff.push(`${name}: ${got} != ${want}`);
  }
  fighters.forEach((f, i) => {
    const got = effects.get(f)!.map((e) => toHex(e.subarray(0, 6))).join(' ');
    const want = row.f[i].after.effects.map((e) => e.slice(0, 12)).join(' ');
    if (got !== want) diff.push(`effects ${i}: ${got} != ${want}`);
  });
  // (turning the holder to the held is drawing, which the oracle stubs)
  if (row.moment === 14) for (let i = diff.length - 1; i >= 0; i--) if (/^combat \d+ b:\d+\/\d+$/.test(diff[i])) diff.splice(i, 1);
  if (row.fled !== undefined && b.fled !== row.fled) diff.push(`fled: ${b.fled} != ${row.fled}`);
  return diff.slice(0, 6).join('; ');
}

describe.skipIf(!haveGame())('the effects at their moments against the game', () => {
  it('changes what the game changes', () => {
    const bad = new Map<number, [number, string]>();
    for (const row of rows) {
      const diff = run(row);
      if (diff) bad.set(row.moment, [(bad.get(row.moment)?.[0] ?? 0) + 1, bad.get(row.moment)?.[1] ?? diff]);
    }
    expect([...bad]).toEqual([]);
    expect(rows.length).toBeGreaterThan(1400);
  }, 60_000);

  it('without the effects the values differ', () => {
    expect(rows.filter((row) => run(row, true)).length).toBeGreaterThan(400);
  }, 60_000);

  it('does what the monsters do', () => {
    const bad = new Map<number, [number, string]>();
    for (const row of second) {
      const diff = run(row);
      if (diff) bad.set(row.moment, [(bad.get(row.moment)?.[0] ?? 0) + 1, bad.get(row.moment)?.[1] ?? diff]);
    }
    expect([...bad]).toEqual([]);
    expect(second.length).toBe(1300);
    expect(second.filter((row) => run(row, true)).length).toBeGreaterThan(200);
  }, 60_000);
});
