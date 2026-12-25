import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PARTY_LINES, partyLines } from '../party-menu.ts';

interface Case { kinds: number[]; current: number; trainer: number; camped: number; load: number; can: number; human: number; flags: number[] }
const cases: Case[] = JSON.parse(gunzipSync(readFileSync(new URL('../vectors/partymenu.json.gz', import.meta.url))).toString());
const lines = (c: Case, trainer = c.trainer) => partyLines({ kinds: c.kinds, current: c.current, trainer, noBegin: c.camped, load: !!c.load, canChange: !!c.can, human: !!c.human });
const theirs = (c: Case) => PARTY_LINES.filter((_, i) => c.flags[i]);

describe('party menu lines (0x285F2)', () => {
  it('offers what the game offers', () => {
    for (const c of cases) expect(lines(c)).toEqual(theirs(c));
  });

  it('control: without the trainer word the training line is missed', () => {
    const with_ = cases.filter((c) => theirs(c).includes('train'));
    expect(with_.length).toBeGreaterThan(50);
    expect(with_.every((c) => !lines(c, 0).includes('train'))).toBe(true);
  });
});
