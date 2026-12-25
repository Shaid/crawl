/**
 * turning.ts against the game's 0x16090 under Unicorn (oracle/turning.py).
 * The turning table is the user's: skipped without the executable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { computerTurns } from '../turning.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type Case = Omit<Row, 'types'> & { turned: number };

const rows: Case[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/turning.json.gz', import.meta.url))).toString()).turns;

function run(row: Case, shift = 0): string {
  const data = hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
  const table = data.subarray(0x7ffe - 0x6ea4 - 10 + shift);
  const types = Buffer.from(data.subarray(0x7ffe - 0x225a, 0x7ffe - 0x225a + 128 * 16)).toString('hex');
  const made = build(tables(), { ...row, types, events: [] } as unknown as Row);
  let turned = false;
  try {
    turned = computerTurns(made.b, made.fighters[row.actor], table);
  } catch (e) {
    return (e as Error).message;
  }
  const diff = made.compare().split('; ').filter((d) => d && !d.startsWith('events') && !d.startsWith('view'));
  if (Number(turned) !== row.turned) diff.push(`turned ${turned}`);
  return diff.slice(0, 6).join('; ');
}

describe.skipIf(!haveGame())('turning undead against the game', () => {
  it('turns and destroys the ones the game does', () => {
    const bad = rows.map((row) => run(row)).filter(Boolean);
    expect([bad.length, bad[0]]).toEqual([0, undefined]);
    expect(rows.filter((row) => row.turned).length).toBeGreaterThan(100);
  }, 60_000);

  it('a table read one column off is seen', () => {
    expect(rows.filter((row) => run(row, 1)).length).toBeGreaterThan(20);
  }, 60_000);
});
