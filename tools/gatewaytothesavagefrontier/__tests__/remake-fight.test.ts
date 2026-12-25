/**
 * remake/fight.ts on the user's data: a fight of the first town's script
 * monsters played by key presses to its end, a save made in the middle, and a
 * lost one. Skipped without the extracted files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type GameJson } from '../remake/data.ts';
import { choose, direct, fightView, options, restoreFight, saveFight, startFight, type Fight, type Setting } from '../remake/fight.ts';
import { C } from '../combat.ts';
import { standInParty, type Character } from '../remake/party.ts';

const FILE = resolve('public/assets/gatewaytothesavagefrontier/amiga/engine/game.json');
const here = existsSync(FILE);
const json = (): GameJson => JSON.parse(readFileSync(FILE, 'utf8'));

function dice(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return n <= 1 ? 0 : Math.floor((s / 0x100000000) * n);
  };
}

/** made-up fighters on an open floor */
function party(hp: number, strong: boolean): Character[] {
  return standInParty().map((c) => {
    const r = c.record;
    r[0x78] = r[0x1a9] = hp;
    r[0x17] = 12;
    r[0x74] = 1;
    r[0xde] = 1;
    r[0xe4] = 12;
    // one blow a round of 1d8, a to-hit base and an armour
    r[0x11d] = 2;
    r[0x11f] = 1;
    r[0x121] = 8;
    r[0x123] = strong ? 40 : 0;
    r[0x73] = strong ? 80 : 30;
    r[0x125] = strong ? 70 : 40;
    r[0x12c] = 0xff;
    return c;
  });
}

function setting(members: Character[], pick: (n: number) => number, id: number, count: number): Setting {
  return {
    json: json(), members, pick, monsters: [{ id, count, picture: id }],
    place: { partyX: 7, partyY: 7, centreX: 7, centreY: 7, facing: 0, distance: 1, noRubble: true, dungeon: true },
    door: () => 1, wall: () => 0, square: () => 0,
    words: { difficulty: 2, noMissiles: 0, noWayBack: 0, surprise: 0, morale: 50, moveBonus: 0, partyHit: 0, monsterHit: 0 },
    ground: { revive: false, noItems: false },
  };
}

/** the player of the test: strikes a neighbour or the first it may aim at, else ends the turn */
function act(f: Fight): boolean {
  const opts = options(f);
  if (f.asking === 'after') return choose(f, '');
  if (f.asking === 'turn') return choose(f, 'Aim');
  if (f.asking === 'aim') {
    if (opts.includes('Target')) return choose(f, 'Target');
    choose(f, 'Exit');
    return choose(f, 'Done');
  }
  if (f.asking === 'done') return choose(f, opts.includes('Guard') ? 'Guard' : 'Quit');
  if (f.asking === 'treasure') return choose(f, opts.includes('Share') ? 'Share' : 'Exit');
  return choose(f, 'No');
}

function play(f: Fight): number {
  for (let i = 0; i < 3000; i++) if (!act(f)) return i;
  throw new Error('the fight does not end');
}

/** the first monster of the extracted files that is on the other side and weak */
function weakId(): number {
  return Number(Object.keys(json().monsters.cha)[0]);
}

describe.skipIf(!here)('a fight in the remake', () => {
  it('is won by a strong party, with experience', () => {
    const members = party(60, true);
    const pick = dice(1);
    const f = startFight(setting(members, pick, weakId(), 3));
    expect(fightView(f, json()).ground).toHaveLength(49);
    play(f);
    expect(f.result).not.toBeNull();
    expect(f.result!.lost).toBe(false);
    expect(f.result!.experience).toBeGreaterThan(0);
    expect(members.every((m) => m.record[0x19a] === 0)).toBe(true);
  });

  it('is lost by a weak party against many', () => {
    const members = party(2, false);
    const f = startFight(setting(members, dice(2), weakId(), 30));
    play(f);
    expect(f.result!.lost).toBe(true);
  });

  it('goes on from a save as it would have', () => {
    const run = (cut: number) => {
      const members = party(30, true);
      const pick = dice(3);
      let f = startFight(setting(members, pick, weakId(), 6));
      let n = 0;
      while (act(f)) {
        if (++n === cut) {
          const stored = JSON.parse(JSON.stringify(saveFight(f, members)));
          f = restoreFight(stored, json(), members, pick);
        }
        if (n > 3000) throw new Error('the fight does not end');
      }
      return { log: f.log, records: members.map((m) => Array.from(m.record)) };
    };
    const whole = run(0);
    expect(run(2)).toEqual(whole);
    expect(run(7)).toEqual(whole);
  });

  it('walks with the direction keys', () => {
    const f = startFight(setting(party(60, true), dice(4), weakId(), 1));
    expect(f.asking).toBe('turn');
    const before = [f.fighters[f.actor].x, f.fighters[f.actor].y];
    const moved = [0, 2, 4, 6].some((d) => {
      direct(f, d);
      return f.fighters[f.actor] && (f.fighters[f.actor].x !== before[0] || f.fighters[f.actor].y !== before[1]);
    });
    expect(moved).toBe(true);
  });

  /** made-up casters: clerics and magic-users with the level 1 and 2 spells ported */
  const casters = (ids: number[]) => party(60, true).map((c, i) => {
    for (let k = 0; k < 10; k++) c.record[0x1e + k] = ids[(k + i) % ids.length];
    c.record[0x10a] = c.record[0x10f] = 3;
    return c;
  });

  it('casts by the menu: every ported spell can be aimed, is used up, and the fight ends', () => {
    const used = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const members = casters([1, 2, 3, 4, 6, 9, 15, 19, 20, 21, 23]);
      let f = startFight(setting(members, dice(seed), weakId(), 8));
      for (let n = 0; ; n++) {
        if (n > 3000) throw new Error('the fight does not end');
        const o = options(f);
        if (f.asking === 'turn' && o.includes('Cast')) choose(f, 'Cast');
        else if (f.asking === 'spell') choose(f, o[n % (o.length - 1)]);
        else if (f.asking === 'target') {
          if (o.includes('Pick')) choose(f, 'Pick');
          else choose(f, o.includes('Done') ? 'Done' : 'Exit');
          if ((f.asking as string) === 'turn') choose(f, 'Done');
        } else if (!act(f)) break;
        if (n === 9) f = restoreFight(JSON.parse(JSON.stringify(saveFight(f, members))), json(), members, dice(seed + 100));
      }
      for (const m of members) for (const x of m.record.subarray(0x1e, 0x1e + 10)) if (x & 0x80) used.add(x & 0x7f);
    }
    expect([...used].sort((a, b) => a - b)).toEqual(expect.arrayContaining([1, 3, 9, 15, 21, 23]));
  }, 60_000);

  it('monsters with spells use them', () => {
    const stored = Object.keys(json().monsters.cha);
    let cast = false;
    for (const id of ['87', '67', '72', '73', '5', '92', '74', '64']) {
      if (!stored.includes(id)) continue;
      for (let seed = 1; seed <= 4 && !cast; seed++) {
        const f = startFight(setting(party(60, false), dice(seed), Number(id), 2));
        const log: string[] = [];
        for (let n = 0; n < 1500 && act(f); n++) log.push(...f.log);
        cast = [...log, ...f.log].some((l) => / casts | starts a spell/.test(l));
      }
    }
    expect(cast).toBe(true);
  }, 60_000);
});

const CLOUD_GROUND = 0x1e, CLOUD_SPELL = 34, BOLT = 51, DISPEL = 46;

/** the first of the party a magic-user with the cloud, the bolt and dispel magic */
function mages(): Character[] {
  const members = party(200, false);
  const r = members[0].record;
  r[0x10a + 5] = r[0x10f] = 5;
  r.fill(0, 0x1e, 0x1e + 84);
  r.set([CLOUD_SPELL, BOLT, DISPEL], 0x1e);
  return members;
}

const clouded = (f: Fight) => f.battle.map.reduce((n, t) => n + (t === CLOUD_GROUND ? 1 : 0), 0);

/** one command of a player who only ends turns, until the first member is asked */
function wait(f: Fight): void {
  if (f.asking === 'turn') choose(f, 'Done');
  else if (f.asking === 'done') choose(f, options(f).includes('Guard') ? 'Guard' : 'Quit');
  else choose(f, options(f).includes('Exit') ? 'Exit' : 'No');
}

/** false: the fight ended first */
function untilCaster(f: Fight): boolean {
  for (let i = 0; i < 400; i++) {
    if (f.asking === 'turn' && f.actor === 0 && options(f).includes('Cast')) return true;
    if (f.result) return false;
    wait(f);
  }
  throw new Error('the caster gets no turn');
}

/** cast the spell at the first monster the list of targets offers */
function castAt(f: Fight, spell: number, want = (i: number) => !!f.who[i]?.monster): boolean {
  if (!untilCaster(f)) return false;
  choose(f, 'Cast');
  const list = options(f);
  const at = [CLOUD_SPELL, BOLT, DISPEL].filter((id) => f.fighters[0].record.subarray(0x1e, 0x1e + 84).includes(id)).indexOf(spell);
  if (at < 0) return false;
  choose(f, list[at]);
  const pick = () => {
    for (let k = 0; k < 20 && !want(f.target); k++) choose(f, 'Next');
    // nobody wanted in reach: give it up
    if (!want(f.target)) return void choose(f, 'Exit');
    choose(f, 'Pick');
    if (f.asking === 'target' && options(f).includes('Done')) choose(f, 'Done');
  };
  pick();
  // a slow spell is aimed again when it goes off, later in the round
  for (let i = 0; i < 200 && f.asking !== 'target' && f.fighters[0].combat[C.spell] && !f.result; i++) wait(f);
  if (f.asking === 'target') pick();
  return true;
}

describe.skipIf(!here)('a cloud and a bolt in a remake fight', () => {
  const begin = (seed: number) => {
    const members = mages();
    const pick = dice(seed);
    return { members, pick, f: startFight(setting(members, pick, weakId(), 2)) };
  };

  it('lays the cloud on the field and draws it from the fight ground set', () => {
    const { f } = begin(11);
    expect(clouded(f)).toBe(0);
    expect(castAt(f, CLOUD_SPELL)).toBe(true);
    expect(f.clouds).toHaveLength(1);
    const cloud = f.clouds![0];
    const squares = cloud.on.filter(Boolean).length;
    expect(clouded(f)).toBe(squares);
    expect(squares).toBeGreaterThan(0);
    const tile = f.battle.tables.tiles[CLOUD_GROUND * 4 + 3];
    expect(tile).toBeGreaterThanOrEqual(0);
    expect(json().combat.ground[tile]).toBeDefined();
    const shown = fightView(f, json()).ground.filter((n) => n === tile).length;
    expect(shown).toBeGreaterThan(0);
  });

  it('keeps the cloud in a save and gives the ground back when it runs out', () => {
    const { members, pick, f: first } = begin(12);
    const ground = Array.from(first.battle.map);
    castAt(first, CLOUD_SPELL);
    const laid = clouded(first);
    const f = restoreFight(JSON.parse(JSON.stringify(saveFight(first, members))), json(), members, pick);
    expect(clouded(f)).toBe(laid);
    expect(f.clouds![0].owner).toBe(f.fighters[0]);
    expect(f.clouds![0].saved).toEqual(first.clouds![0].saved);
    const rounds = f.battle.env.round;
    for (let i = 0; i < 1000 && f.clouds!.length; i++) wait(f);
    // five rounds, one a level
    expect(f.battle.env.round - rounds).toBe(5);
    expect(clouded(f)).toBe(0);
    // bodies apart, the field is as before
    f.battle.map.forEach((t, i) => { if (t !== 0x1f) expect(t).toBe(ground[i]); });
  });

  it('can have the cloud dispelled', () => {
    let gone = 0, held = 0;
    for (let seed = 20; seed < 40; seed++) {
      const { f } = begin(seed);
      castAt(f, CLOUD_SPELL);
      const round = f.battle.env.round;
      // at somebody standing in or beside it
      const cloud = f.clouds![0];
      const inIt = (i: number) => !!cloud && i >= 0 && Math.abs(f.fighters[i].x - cloud.x) <= 1 && Math.abs(f.fighters[i].y - cloud.y) <= 1;
      if (!cloud || !castAt(f, DISPEL, inIt)) continue;
      // dispel magic goes before the cloud's own time is up
      if (f.battle.env.round - round >= 4) continue;
      if (!f.clouds!.length) { gone++; expect(clouded(f)).toBe(0); }
      else if (f.clouds![0].held) held++;
    }
    expect(gone).toBeGreaterThan(0);
    expect(held).toBeGreaterThan(0);
  });

  it('throws a bolt that hurts', () => {
    const { f } = begin(13);
    const monsters = () => f.fighters.filter((_, i) => f.who[i].monster).map((x) => x.record[0x1a9]);
    const before = monsters();
    castAt(f, BOLT);
    expect(monsters().reduce((a, b) => a + b)).toBeLessThan(before.reduce((a, b) => a + b));
    expect(f.fighters[0].record.subarray(0x1e, 0x1e + 84).includes(BOLT)).toBe(false);
  });
});
