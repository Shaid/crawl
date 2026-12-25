/**
 * fight.ts against the game's end of round (0x14144) and end of fight
 * (0x39E60 with 0x39AF0 and 0x39D30) on made-up fighters (oracle/after.py).
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as fight from '../fight.ts';
import { hunkData } from '../amiga/export-view.ts';
import type { Fighter } from '../combat.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type EndRow = Row & { end: { round: number; quiet: number; away: number; noWayBack: number; answer: number; asked: number; over: number; status: [number, number][]; sides: number[] } };
type SettleRow = Row & {
  items: string[][];
  ground: { revive: number; noItems: number; partySize: number };
  result: { lost: number; fled: number; beaten: number; standing: number; xp: number; coins: number[]; treasure: string[]; records: string[]; effects: [number, number][] };
  removed: number;
};
const v = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/after.json.gz'))).toString()) as { ends: EndRow[]; settles: SettleRow[] };
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const out = (b: Uint8Array) => Buffer.from(b).toString('hex');

function end(t: ReturnType<typeof tables>, row: EndRow, tweak = 0): string {
  const p = build(t, row);
  const b = p.b;
  b.env.round = row.end.round;
  b.quietEnd = row.end.quiet + tweak;
  b.gotAway = row.end.away !== 0;
  b.noWayBack = row.end.noWayBack !== 0;
  let asked = 0;
  const got = fight.endOfRound(b, () => (asked++, row.end.answer === 0x59));
  const diff: string[] = [];
  if (+got.over !== row.end.over) diff.push(`over ${got.over}`);
  if (asked !== row.end.asked) diff.push(`asked ${asked}`);
  const status = p.fighters.map((f) => [f.record[0x19a], f.combat[0x10]]);
  if (JSON.stringify(status) !== JSON.stringify(row.end.status)) diff.push('status');
  if (JSON.stringify([...b.env.counts]) !== JSON.stringify(row.end.sides)) diff.push(`sides ${b.env.counts}`);
  return diff.join('; ');
}

function settle(row: SettleRow, tweak: Partial<fight.Ground0> = {}): string {
  const list = row.f.map((m, i) => ({
    fighter: { record: hex(m.record), combat: hex(m.combat) } as unknown as Fighter,
    items: row.items[i].map(hex),
  }));
  const effects: [number, number][] = [];
  const data = hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
  const got = fight.settle(list, { revive: row.ground.revive !== 0, noItems: row.ground.noItems !== 0, partySize: row.ground.partySize, ...tweak },
    (f, index) => effects.push([list.findIndex((x) => x.fighter === f), data[fight.AFTER_EFFECTS + index]]));
  const want = row.result, diff: string[] = [];
  const same = (what: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) diff.push(`${what} ${JSON.stringify(a).slice(0, 80)} != ${JSON.stringify(b).slice(0, 80)}`);
  };
  same('lost', +got.lost, want.lost);
  same('beaten', +got.beaten, want.beaten);
  if (want.standing) same('xp', got.experience, want.xp);
  same('coins', got.coins, want.coins);
  same('treasure', got.treasure.map(out), want.treasure);
  same('effects', effects, want.effects);
  list.forEach((x, i) => {
    const b = hex(want.records[i]);
    const at = [...b.keys()].filter((k) => b[k] !== x.fighter.record[k]);
    if (at.length) diff.push(`record ${i} at ${at.map((k) => `${k.toString(16)}:${x.fighter.record[k]}/${b[k]}`).join(' ')}`);
  });
  same('removed', got.removed.length, row.removed);
  return diff.join('; ');
}

const bad = <T>(rows: T[], play: (row: T) => string) => rows.flatMap((row, i) => {
  const d = play(row);
  return d ? [`${i}: ${d}`] : [];
});

describe.skipIf(!haveGame())('after the blows', () => {
  it(`ends ${v.ends.length} rounds as the game`, () => {
    const t = tables();
    const b = bad(v.ends, (row) => end(t, row));
    expect({ count: b.length, first: b.slice(0, 10) }).toEqual({ count: 0, first: [] });
  });

  it(`ends ${v.settles.length} fights as the game: survivors, experience, treasure`, () => {
    const b = bad(v.settles, (row) => settle(row));
    expect({ count: b.length, first: b.slice(0, 10) }).toEqual({ count: 0, first: [] });
  });

  it('notices a wrong fact', { timeout: 60_000 }, () => {
    const t = tables();
    expect(bad(v.ends, (row) => end(t, row, 8)).length).toBeGreaterThan(30);
    expect(bad(v.settles, (row) => settle(row, { partySize: row.ground.partySize + 1 })).length).toBeGreaterThan(100);
    expect(bad(v.settles, (row) => settle(row, { revive: !row.ground.revive })).length).toBeGreaterThan(30);
    expect(bad(v.settles, (row) => settle(row, { noItems: !row.ground.noItems })).length).toBeGreaterThan(100);
  });
});
