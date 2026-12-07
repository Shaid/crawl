/**
 * Inventory phase M3 (R1): the non-combat spell dispatcher CODE+0xCD90 and its 41 handlers as a TypeScript port (`tools/mm2/ncspells.ts`) against the routines
 * recorded whole in Unicorn (`rules_oracle/rules22.py`): `expspell` (the dispatcher alone) and `expcast` (the sheet's cast CODE+0x6E08 around it): strict read
 * footprint, the write set, every key taken, the host calls, and with the user's `mm2` (strings) the picture at every key wait and both final pages. Null controls.
 */
import { describe, it, expect } from 'vitest';
import { load } from './vectors';
import { portAgrees, haveExe } from './xpvec';
import { unruns } from './picvec';
import { NC_HANDLER, PORTED_HANDLERS } from '../ncspells.ts';
import { castNonCombat, NC_SPELLS } from '../rules4.ts';
import { castNonCombat2, NC_SPELLS2 } from '../rules5.ts';
import { playPort } from './xpvec';
import type { Mem } from '../rules-mem.ts';

/** a plain memory over a vector's start bytes (unread bytes read 0): for the earlier state ports, whose footprint differs (no text) */
class LooseMem implements Mem {
  cur = new Map<number, number>(); pre = new Map<number, number>();
  constructor(init: Record<string, number>, wpre: Record<string, number>) { for (const o of [init, wpre]) for (const [k, v] of Object.entries(o)) { this.cur.set(+k, v); this.pre.set(+k, v); } }
  r8(a: number) { return this.cur.get(a) ?? 0; } r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); } r32(a: number) { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  w8(a: number, v: number) { this.cur.set(a, v & 0xff); } w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); } w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v); }
}
/** the game state the handlers change: the roster, the party / world bytes A4-31220..-31120, the cast flags and costs, the calendar entry, the RNG seed */
const stateByte = (a: number) => { const d = a - A4; return (d >= -10814 && d < -10814 + 130 * 48) || (d >= -31220 && d < -31120) || [-31084, -31064, -31056, -16138, -16137, -16136, -16135, -31158, -31157].includes(d) || (d >= -24802 && d < -24798); };

const A4 = 0x167ffe;

describe('inventory M3: the non-combat spell dispatcher equals the routine (rules22 vectors)', () => {
  it('every handler of the jump table is ported', () => {
    const want = [...new Set(NC_HANDLER.filter((h): h is number => h !== null))].sort();
    expect(PORTED_HANDLERS.sort()).toEqual(want);
    expect(want.length).toBe(41);
  });
  for (const u of ['expspell', 'expcast']) {
    it(`${u}: every vector${haveExe ? ' (pictures included)' : ' (no mm2: memory, keys and calls only)'}`, () => {
      const V = load(u);
      expect(V.length).toBeGreaterThan(20);
      const bad = V.map((v, i) => [i, v.arg, portAgrees(v, u)] as const).filter(([, , e]) => e !== null);
      expect(bad.slice(0, 4)).toEqual([]);
    });
  }
  it('expspell: the vectors reach every handler', () => {
    const V = load('expspell');
    const hit = new Set(V.map(v => NC_HANDLER[v.arg] ?? null).filter(h => h !== null));
    expect(hit.size).toBe(41);
  });
  it('expspell null control: the caster pointer one record on in the start memory, or the first key changed', () => {
    const V = load('expspell').filter(v => v.keys.length);
    const broke = V.filter(v => portAgrees(v, 'expspell', {}, true) !== null).length;
    expect(broke).toBeGreaterThan(V.length * 0.8);
    const W = load('expspell');
    const k = A4 - 18380;
    const broke2 = W.filter(v => { const init = unruns(v.init); if (init[String(k + 3)] === undefined) return true; init[String(k + 3)] = (init[String(k + 3)] + 130) & 0xff; return portAgrees({ ...v, init }, 'expspell') !== null; }).length;
    expect(broke2).toBeGreaterThan(W.length * 0.6);
  });
  it('expspell: the state equals the earlier state ports (rules4 `castNonCombat`, rules5 `castNonCombat2`) fed the keys each prompt took', () => {
    const V = load('expspell');
    let n = 0;
    for (const v of V) {
      if (!NC_SPELLS.includes(v.arg) && !NC_SPELLS2.includes(v.arg)) continue;
      if (v.arg === 5) continue;   // Location: the M screen's state is not the handler's
      const r = playPort(v, 'expspell');
      // the keys by prompt: a key-range prompt's accepted key (the last of its run) to `picks`, the raw-key loops (item, Fly's region, Detect Magic) whole to `ikeys`
      const picks: number[] = [], ikeys: number[] = [];
      r.ctxs.forEach((c, i) => {
        if (c === 'cast.item' || c === 'cast.flyRegion' || c === 'cast.detect') ikeys.push(v.keys[i]);
        else if (r.ctxs[i + 1] !== c || i === r.ctxs.length - 1) picks.push(v.keys[i]);
      });
      const m = new LooseMem(unruns(v.init), unruns(v.wpre));
      const io = { keys: [] as number[], picks, kills: [] as number[], ikeys };
      if (NC_SPELLS.includes(v.arg)) castNonCombat(m, v.arg, io); else castNonCombat2(m, v.arg, io);
      const fin = unruns(v.fin), got: Record<string, number> = {};
      for (const [a, x] of m.cur) if (x !== m.pre.get(a) && stateByte(a)) got[String(a)] = x;
      const want = Object.fromEntries(Object.entries(fin).filter(([a]) => stateByte(+a)));
      expect(got, `spell ${v.arg} keys ${v.keys}`).toEqual(want);
      n++;
    }
    expect(n).toBeGreaterThan(V.length * 0.6);
  });
  it('expcast null control: the first key changed', () => {
    const V = load('expcast');
    const broke = V.filter(v => portAgrees(v, 'expcast', {}, true) !== null).length;
    expect(broke).toBeGreaterThan(V.length * 0.8);
  });
});
