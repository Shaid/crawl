/**
 * remake/fight.ts on the user's data: a fight of the first town's script
 * monsters played by key presses to its end, a save made in the middle, and a
 * lost one. Skipped without the extracted files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameJson } from '../remake/data.ts';
import { choose, direct, fightView, options, restoreFight, saveFight, startFight, type Fight, type Setting } from '../remake/fight.ts';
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
});
