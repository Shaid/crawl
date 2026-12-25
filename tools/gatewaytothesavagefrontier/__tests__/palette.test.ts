import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { combatColours } from '../palette.ts';

interface Case { table: string; flooded: number; dungeon: number; out: string }
const cases: Case[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/palette.json.gz', import.meta.url))).toString());
const run = (c: Case, dungeon = !!c.dungeon) => {
  const data = new Uint8Array(0x8000);
  data.set(Buffer.from(c.table, 'hex'), 0x7ffe - 0x7494);
  return Buffer.from(combatColours(data, { dungeon, flooded: !!c.flooded }).flat()).toString('hex');
};

describe('the combat palette (0x10028)', () => {
  it('is the table with two colours set by the place', () => {
    for (const c of cases) expect(run(c)).toBe(c.out);
  });

  it('control: indoors and out differ', () => {
    const dry = cases.filter((c) => !c.flooded);
    expect(dry.length).toBeGreaterThan(10);
    expect(dry.every((c) => run(c, !c.dungeon) !== c.out)).toBe(true);
  });
});
