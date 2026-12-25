/**
 * Whole attacks by fighters who carry effects against the game's 0x1888C under
 * Unicorn (oracle/attacks.py): combat.ts with effects.ts heard at its moments.
 * Skipped without the executable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { spellRow, casterLevel } from '../camp.ts';
import { effectGone, effectWorld, fallen, type Spellbook } from '../casting.ts';
import { attack, savingThrow, type Fighter } from '../combat.ts';
import { moment, working, type EffectEnv } from '../effects.ts';
import * as player from '../player.ts';
import * as sight from '../sight.ts';
import * as turns from '../turns.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type Case = Row & { target: number; behind: number; over: number; fled: number; f: (Row['f'][number] & { effects: string[]; armour?: string | null; after: { effects: string[] } })[] };

const rows: Case[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/attacks.json.gz', import.meta.url))).toString()).attacks;
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** `control`: nothing is heard, or invisibility stays on whoever strikes */
function run(row: Case, control?: 'deaf' | 'unseen'): string {
  const data = hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
  const table = new Uint8Array(data.subarray(0x7ffe - 0x58de, 0x7ffe - 0x58de + 128 * 16));
  const made = build(tables(), { ...row, events: [], f: row.f.map((m) => ({ ...m, effects: [] })) } as unknown as Row);
  const { b, fighters } = made;
  const effects = new Map<Fighter, Uint8Array[]>(fighters.map((f, i) => [f, row.f[i].effects.map(hex)]));
  const env = b.env;
  env.hasEffect = (f, id) => effects.get(f)!.some((e) => e[0] === id);
  const helpless = Array.from({ length: 4 }, (_, i) => data[0x7ffe - 0x5f3f + 1 + i]);
  env.helpless = (f) => helpless.some((id) => env.hasEffect!(f, id));
  env.noCount = !!(row as unknown as { noCount: number }).noCount;
  env.distance = (a, z) => sight.distance(b, a, z);
  const book: Spellbook = {
    env, table,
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
    endTurn: (f) => turns.endTurn(f),
    kill: () => player.countSides(b),
    readied: (f, slot) => { const a = row.f[fighters.indexOf(f)].armour; return slot === 2 && a ? hex(a) : null; },
    strike: (a, z) => { turns.strike(b, a, z, false, null); },
    surrender: (f) => { turns.leave(b, f, 4); if (f.record[0x19c] === 1) b.fled++; },
    standUp: (f, hp) => { if (!turns.standUp(b, f, hp)) return false; player.countSides(b); return true; },
  };
  const w = working();
  const actor = fighters[row.actor];
  const heard: EffectEnv = {
    pick: (n) => env.pick(n),
    actor: () => actor,
    hasEffect: (f, id) => env.hasEffect!(f, id),
    save: (f, cls, mod) => savingThrow(env, f, cls, mod),
    spellSaves: (spell) => !!spellRow(table, spell)[8],
    casterLevel: (spell) => casterLevel(actor.record, spell, table),
    unported: (e) => { throw new Error(`effect ${e} has no handler`); },
    hears: control === 'deaf' ? () => false : undefined,
  };
  env.vars = w;
  env.moment = (f, when) => moment(heard, w, f, when);
  heard.world = effectWorld(book, () => actor, env.moment);
  if (control !== 'unseen') {
    env.strikes = (f) => {
      for (const e of effects.get(f)!.filter((x) => x[0] === 0x19)) {
        effects.set(f, effects.get(f)!.filter((x) => x !== e));
        effectGone(book, f, e);
      }
    };
  }
  env.down = (f) => fallen(book, f);
  let over: number;
  try {
    over = attack(env, actor, fighters[row.target], !!row.behind, null);
  } catch (e) {
    return (e as Error).message;
  }
  const diff = made.compare().split('; ').filter((d) => d && !d.startsWith('events') && !d.startsWith('view') && !/^record \d+ (15[2-5]:\S+ ?)+$/.test(d));
  if (b.fled !== row.fled) diff.push(`fled: ${b.fled} != ${row.fled}`);
  if (Number(over !== 0) !== Number(row.over !== 0)) diff.push(`turn over: ${over} != ${row.over}`);
  fighters.forEach((f, i) => {
    const got = effects.get(f)!.map((e) => toHex(e.subarray(0, 6))).join(' ');
    const want = row.f[i].after.effects.map((e) => e.slice(0, 12)).join(' ');
    if (got !== want) diff.push(`effects ${i}: ${got} != ${want}`);
  });
  return diff.slice(0, 5).join('; ');
}

describe.skipIf(!haveGame())('attacks with effects against the game', () => {
  it('leaves both sides as the game does', () => {
    const bad = rows.map((row, i) => [i, run(row)] as const).filter((x) => x[1]);
    expect([bad.length, bad.slice(0, 4)]).toEqual([0, []]);
    expect(rows.length).toBe(1200);
  }, 120_000);

  it('differs with the effects unheard, or with invisibility kept', () => {
    expect(rows.filter((row) => run(row, 'deaf')).length).toBeGreaterThan(200);
    expect(rows.filter((row) => run(row, 'unseen')).length).toBeGreaterThan(50);
  }, 120_000);
});
