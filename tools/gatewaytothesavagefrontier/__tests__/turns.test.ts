/**
 * sight.ts and turns.ts against the game's computer turn (0x14050 -> 0x174A2)
 * on made-up fights (oracle/ai.py). The routines read tile tables of the
 * executable, so this needs the user's file.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TurnTables } from '../sight.ts';
import * as turns from '../turns.ts';
import { build, haveGame, Mismatch, tables, type Row } from './fight-row.ts';

const rows = (JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/ai.json.gz'))).toString()) as { turns: Row[] }).turns;

/** the game's turn replayed; returns what differs ('' for nothing) */
function play(t: TurnTables, row: Row, change: (b: turns.Battle) => void = () => {}): string {
  const p = build(t, row);
  change(p.b);
  try {
    const f = p.fighters[row.actor];
    if (turns.beginTurn(p.b, f) && f.record[0x19d]) turns.computerTurn(p.b, f);
  } catch (e) {
    return e instanceof Mismatch ? e.message : `error: ${(e as Error).message}`;
  }
  return p.compare();
}

describe.skipIf(!haveGame())('the computer turn', () => {
  it(`plays ${rows.length} turns as the game`, () => {
    const t = tables();
    const bad = rows.flatMap((row, i) => {
      const d = play(t, row);
      return d ? [`turn ${i}: ${d}`] : [];
    });
    expect({ count: bad.length, first: bad.slice(0, 12) }).toEqual({ count: 0, first: [] });
  });

  it('notices a wrong fact', { timeout: 60_000 }, () => {
    const t = tables();
    const differ = (change: (b: turns.Battle) => void, t2 = t) => rows.filter((row) => play(t2, row, change) !== '').length;
    expect(differ((b) => { b.view = { x: b.view.x + 1, y: b.view.y }; })).toBeGreaterThan(rows.length / 4);
    expect(differ((b) => { b.enemyShare = 100 - b.enemyShare; })).toBeGreaterThan(20);
    expect(differ((b) => { b.env.hasEffect = () => false; })).toBeGreaterThan(0);
    // walls that do not stop a line: the reach lists come out wrong
    expect(differ(() => {}, { ...t, tiles: t.tiles.map((v, i) => (i % 4 === 2 ? 0 : v)) as Uint8Array })).toBeGreaterThan(10);
  });
});
