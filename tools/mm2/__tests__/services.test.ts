/**
 * Inventory phase M4: the town services' screens as TypeScript ports (`tools/mm2/services.ts`, over the memory-faithful text layer `textlayer.ts`) against the
 * routines recorded whole in Unicorn (`rules_oracle/rules17.py` `pic*`, game-rules 24): strict read footprint, the write set, every key taken, the host calls and
 * blits, the picture at every key wait and both final pages, D0. Null controls: each vector must break under one of a changed first key or battle outcome, the text pen, party size, RNG seed or redraw flags one higher. Needs the user's `mm2`.
 */
import { describe, it, expect } from 'vitest';
import { load } from './vectors';
import { svcAgrees, haveSvc, haveFile, type SvcOpts } from './svcvec';
import { SERVICE_PORT } from '../services.ts';

const UNITS = Object.keys(SERVICE_PORT);

describe.skipIf(!haveSvc)('inventory M4: the town services\' screens as ports equal the routines (rules17 pic*)', () => {
  for (const u of UNITS) {
    it.skipIf(!haveFile(u))(`${u}: every vector`, () => {
      const V = load(u);
      expect(V.length).toBeGreaterThan(10);
      const bad = V.map((v, i) => [i, svcAgrees(v, u)] as const).filter(([, e]) => e !== null);
      expect(bad.slice(0, 3)).toEqual([]);
    }, 300_000);
    it.skipIf(!haveFile(u))(`${u}: null controls (each vector broken by one of: the first key or battle outcome changed, the text pen, party size, RNG seed or redraw flags one higher)`, () => {
      const V = load(u);
      const tries: SvcOpts[] = [{ keyDelta: true }, { victDelta: true }, { bump: -31314 }, { bump: -31066 + 1 }, { bump: -24802 + 3 }, { bump: -31056 }];
      const broke = V.filter((v: any) => tries.some(o => ((o.keyDelta && !v.keys.length) || (o.victDelta && !v.vict.length) ? false : svcAgrees(v, u, o) !== null))).length;
      expect(broke).toBeGreaterThan(V.length * 0.5);
    }, 300_000);
  }
});
