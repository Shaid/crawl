/**
 * player.ts against the game's own player turn (0x14050 -> 0x13DFC) with the
 * menus answered by a made-up script, and its attack from the aiming screen
 * 0x1A3E8 (oracle/player.py).
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as player from '../player.ts';
import type { TurnTables } from '../sight.ts';
import * as turns from '../turns.ts';
import { build, haveGame, Mismatch, tables, type Row } from './fight-row.ts';

type TurnRow = Row & { script: { commands: number[]; walk: number[]; done: number[]; yes: number[] }; asked: string[]; noWayBack: number; friends: number };
type AimRow = Row & { aim: { target: number; reach: number; done: number; answer: number }; asked: string[]; noWayBack: number; friends: number };
const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/player.json.gz'))).toString()) as { turns: TurnRow[]; aims: AimRow[] };

/** the oracle's script played through the port, as the game's menus would */
function turn(t: TurnTables, row: TurnRow, change: (b: turns.Battle) => void = () => {}): string {
  const p = build(t, row);
  const { b, fighters } = p;
  b.noWayBack = row.noWayBack !== 0;
  change(b);
  const f = fighters[row.actor];
  const script = { commands: [...row.script.commands], walk: [...row.script.walk], done: [...row.script.done], yes: [...row.script.yes] };
  const asked: string[] = [];
  const answer = (kind: string, list: number[], otherwise: number) => {
    asked.push(kind);
    return list.shift() ?? otherwise;
  };
  const ask = { flee: () => answer('yesno', script.yes, 0x4e) === 0x59, ally: () => answer('yesno', script.yes, 0x4e) === 0x59 };
  const walk = (key: number): boolean => {
    const from = player.beginMove(f);
    let done = false;
    for (let guard = 0; !done && player.canWalk(f) && key && key !== 0x0d && key !== 0x44 && guard < 200; guard++) {
      if (key === 0x20) key = answer('walk', script.walk, 0x44);
      if (!key || key === 0x55) player.undoMove(b, f, from);
      else if (key >= 0x81 && key <= 0x88) done = player.moveStep(b, f, (key - 0x80) % 8, ask) === 'done';
      if (key && key !== 0x0d && key !== 0x44) key = 0x20;
    }
    player.endMove(f);
    return done;
  };
  try {
    if (turns.beginTurn(b, f) && f.record[0x19b]) {
      let done = false;
      for (let guard = 0; !done && guard < 60; guard++) {
        const command = script.commands.length ? answer('command', script.commands, 0x44) : 0x44;
        if (command === 0x20) {
          for (const x of fighters) if (x.record[0xf7] < 0x80) x.record[0x19d] = 0;
        } else if (command === 0x4d) done = walk(0x20);
        else if (command >= 0x81) done = walk(command);
        else if (command === 0x51) {
          player.quick(b, f);
          done = true;
        } else if (command === 0x44) {
          // the "done" menu
          const choice = answer('done', script.done, 0x51);
          if (choice === 0x47) player.guard(b, f);
          else if (choice === 0x44) player.delay(f);
          else if (choice === 0x42) {
            turns.bandage(b);
            player.quit(f);
          } else player.quit(f);
          done = true;
        }
        if (!done) {
          if (b.show) turns.recentre(b, f.x, f.y, 2);
        }
      }
    }
  } catch (e) {
    return e instanceof Mismatch ? e.message : `error: ${(e as Error).message}`;
  }
  let diff = p.compare();
  if (JSON.stringify(asked) !== JSON.stringify(row.asked)) diff += `; asked ${asked.join(',')} != ${row.asked.join(',')}`;
  if (+b.turnedOnFriends !== row.friends) diff += '; friends';
  return diff;
}

function aim(t: TurnTables, row: AimRow, change: (b: turns.Battle) => void = () => {}): string {
  const p = build(t, row);
  const { b, fighters } = p;
  b.noWayBack = row.noWayBack !== 0;
  change(b);
  const f = fighters[row.actor], target = fighters[row.aim.target];
  let done: boolean | null = null;
  try {
    player.lookAt(b, target);
    if (player.mayAim(b, f, target)) done = player.aimAttack(b, f, target, () => row.aim.answer === 0x59);
  } catch (e) {
    return e instanceof Mismatch ? e.message : `error: ${(e as Error).message}`;
  }
  let diff = p.compare();
  if (+(done === true) !== row.aim.done) diff += `; done ${done} != ${row.aim.done}`;
  if (+b.turnedOnFriends !== row.friends) diff += '; friends';
  return diff;
}

const bad = <T>(rows: T[], play: (row: T) => string) => rows.flatMap((row, i) => {
  if (process.env.ROW && i !== +process.env.ROW) return [];
  const d = play(row);
  return d ? [`${i}: ${d}`] : [];
});

describe.skipIf(!haveGame())('the player turn', () => {
  it(`plays ${v.turns.length} scripted turns as the game`, () => {
    const t = tables();
    const out = bad(v.turns, (row) => turn(t, row));
    expect({ count: out.length, first: out.slice(0, 10) }).toEqual({ count: 0, first: [] });
  });

  it(`attacks from the aiming screen as the game (${v.aims.length})`, () => {
    const t = tables();
    const out = bad(v.aims, (row) => aim(t, row));
    expect({ count: out.length, first: out.slice(0, 10) }).toEqual({ count: 0, first: [] });
  });

  it('notices a wrong fact', { timeout: 60_000 }, () => {
    const t = tables();
    expect(bad(v.turns, (row) => turn(t, row, (b) => { b.noWayBack = !b.noWayBack; })).length).toBeGreaterThan(0);
    expect(bad(v.turns, (row) => turn(t, row, (b) => { b.map.fill(0x17); })).length).toBeGreaterThan(100);
    expect(bad(v.aims, (row) => aim(t, row, (b) => { b.env.partyHit += 8; b.env.monsterHit += 8; })).length).toBeGreaterThan(20);
    expect(bad(v.aims, (row) => aim(t, row, (b) => { b.map.fill(0x17); })).length).toBeGreaterThan(20);
  });
});
