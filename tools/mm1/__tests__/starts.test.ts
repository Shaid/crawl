/* eslint-disable @typescript-eslint/no-explicit-any -- the harness event table is dynamic JSON */
/** `mm1-start-nontown`: the committed start table equals its derivation from the committed harness event table (no retail data needed). */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { deriveStarts, MM1_STARTS } from '../starts.ts';

const EV = 'tools/mm1/rules_oracle/ovr-events.json.gz';
describe.skipIf(!existsSync(EV))('MM1 non-town starts', () => {
  const ev = existsSync(EV) ? JSON.parse(gunzipSync(readFileSync(EV)).toString()) : {};
  it('MM1_STARTS is the derivation from the event table; every square is on the grid', () => {
    expect(deriveStarts(ev)).toEqual(MM1_STARTS);
    for (const s of Object.values(MM1_STARTS)) { expect(s.x).toBeGreaterThanOrEqual(0); expect(s.x).toBeLessThan(16); expect(s.y).toBeLessThan(16); expect(s.from.length).toBeGreaterThan(0); }
    expect(Object.keys(MM1_STARTS).length).toBeGreaterThanOrEqual(40);
  });
  it('Sorpigal is reached from five screens at one square; the stairs pairs arrive where they left', () => {
    expect(MM1_STARTS[0].from.length).toBe(5);
    expect(MM1_STARTS[41]).toEqual({ ...MM1_STARTS[42], from: ['ENF2'] });
  });
  it('null control: with the register-computed teleporters kept, the table changes', () => {
    expect(deriveStarts(ev, true)).not.toEqual(MM1_STARTS);
  });
});
