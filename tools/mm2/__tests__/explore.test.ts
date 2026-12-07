/**
 * Inventory phase M3: the explore commands' TypeScript ports (`tools/mm2/explore.ts`, over the memory-faithful text layer `textlayer.ts`) against the routines
 * recorded whole in Unicorn (`rules_oracle/rules17.py` `exp*`): strict read footprint, the write set, every key taken, the host calls, and with the user's `mm2`
 * (strings) the picture at every key wait and both final pages. Null controls: a changed first key breaks agreement.
 */
import { describe, it, expect } from 'vitest';
import { load } from './vectors';
import { portAgrees, haveExe } from './xpvec';
import { unruns } from './picvec';

const UNITS = ['expopts', 'expexchange', 'expdismiss', 'expsheet', 'exptrade'];
const A4 = 0x167ffe;

describe('inventory M3: explore command ports equal the routines (rules17 vectors)', () => {
  for (const u of UNITS) {
    it(`${u}: every vector${haveExe ? ' (pictures included)' : ' (no mm2: memory, keys and calls only)'}`, () => {
      const V = load(u);
      expect(V.length).toBeGreaterThan(20);
      const bad = V.map((v, i) => [i, portAgrees(v, u)] as const).filter(([, e]) => e !== null);
      expect(bad.slice(0, 3)).toEqual([]);
    });
    it(`${u}: null control (the first key changed)`, () => {
      const V = load(u);
      const broke = V.filter(v => portAgrees(v, u, {}, true) !== null).length;
      expect(broke).toBeGreaterThan(V.length * 0.8);
    });
  }

  // rules21 `exppanel`: the right panel's redraw CODE+0x5E28 with the mini map CODE+0x1E74 run whole (the character sheet's last redraw), no key wait
  it(`exppanel: every vector${haveExe ? ' (pictures included)' : ' (no mm2: memory and calls only)'}`, () => {
    const V = load('exppanel');
    expect(V.length).toBeGreaterThan(20);
    const bad = V.map((v, i) => [i, portAgrees(v, 'exppanel')] as const).filter(([, e]) => e !== null);
    expect(bad.slice(0, 3)).toEqual([]);
  });
  it('exppanel: null control (the light protection byte one higher in the start memory)', () => {
    const V = load('exppanel');
    const k = String(A4 - 31147);
    const broke = V.filter(v => { const init = unruns(v.init); init[k] = (init[k] + 1) & 0xff; return portAgrees({ ...v, init }, 'exppanel') !== null; }).length;
    expect(broke).toBeGreaterThan(V.length * 0.8);
  });
});
