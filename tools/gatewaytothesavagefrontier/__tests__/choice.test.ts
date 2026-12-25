/** casting.ts `chooseSpell` against the game's 0x16394 (oracle/choice.py). Needs the user's executable. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { chooseSpell } from '../casting.ts';
import { opponents } from '../sight.ts';
import { build, haveGame, tables, type Row } from './fight-row.ts';

type Choice = Omit<Row, 'types' | 'events'> & { mayCast: number; forced: number; chosen: number; answers: [string, number][] };
const rows: Choice[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/choice.json.gz', import.meta.url))).toString()).choices;

function run(row: Choice, urgency = 0): string {
  const data = hunkData(readFileSync(resolve('data/ssi/GatewayToSavageFrontier/data/GateWay')))[1];
  const table = new Uint8Array(data.subarray(0x7ffe - 0x58de, 0x7ffe - 0x58de + 100 * 16));
  if (urgency) for (let i = 0; i < 100; i++) table[i * 16 + 0xd] = urgency;
  const { b, fighters } = build(tables(), { ...row, types: '00'.repeat(2048), events: [] } as Row);
  const f = fighters[row.actor];
  f.combat[1] = row.mayCast;
  let next = 0;
  const answer = (name: string) => {
    const a = row.answers[next++];
    if (a?.[0] !== name) throw new Error(`the port asks ${name}, the game ${a?.[0]}`);
    return a[1] !== 0;
  };
  try {
    const got = chooseSpell({
      env: b.env, table, forced: !!row.forced, sides: b.env.counts,
      opponents: (range) => opponents(b, f, range).map((n) => fighters[n - 1]),
      someoneHurt: () => answer('heal'),
      friendsNear: () => answer('friends'),
    }, f);
    return got === row.chosen ? '' : `${got} != ${row.chosen}`;
  } catch (e) {
    return (e as Error).message;
  }
}

describe.skipIf(!haveGame())('the computer choosing a spell', () => {
  it('chooses as the game does', () => {
    expect(rows.map((r) => run(r)).filter(Boolean).slice(0, 5)).toEqual([]);
    expect(rows.filter((r) => r.chosen).length).toBeGreaterThan(50);
  }, 60_000);

  it('other urgencies are seen', () => {
    expect(rows.some((r) => run(r, 1))).toBe(true);
  }, 60_000);
});
