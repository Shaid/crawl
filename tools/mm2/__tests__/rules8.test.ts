/**
 * The town services of event opcode 0x0E (game-rules section 17): each routine run WHOLE in the oracle (`rules_oracle/rules9.py`) with a scripted key
 * stream; the port must read only what the game read, write the same bytes, consume exactly the same keys and log the same host calls.
 */
import { describe, expect, it } from 'vitest';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { runService, type ServiceName, type SvcOpts, type SvcIo } from '../rules8.ts';

const UNITS: [string, ServiceName][] = [['svcinn', 'inn'], ['svctrain', 'training'], ['svctemple', 'temple'], ['svcguild', 'guild'], ['svcshop', 'shop']];

function play(v: any, name: ServiceName, o: SvcOpts = {}) {
  const m = new StrictMem(v.init, v.wpre);
  const keys = [...v.keys];
  const io: SvcIo & { calls: [string, number[]][] } = { calls: [], key: () => { if (!keys.length) throw new Error('key script exhausted'); return keys.shift()!; } };
  runService(m, name, io, o);
  return { m, left: keys.length, calls: io.calls };
}
function agrees(v: any, name: ServiceName, o: SvcOpts = {}): boolean {
  try {
    const r = play(v, name, o);
    return JSON.stringify(r.m.changes()) === JSON.stringify(v.fin) && r.left === 0 && JSON.stringify(r.calls) === JSON.stringify(v.calls);
  } catch { return false; }
}

describe('town services (opcode 0x0E): whole routines against the game', () => {
  for (const [unit, name] of UNITS) {
    it(`${name} (${unit}) matches: footprint, keys consumed, host calls`, () => {
      const V = load(unit);
      expect(V.length).toBeGreaterThan(30);
      for (const v of V) {
        const r = play(v, name);
        expect(r.m.changes()).toEqual(v.fin);
        expect(r.left).toBe(0);
        expect(r.calls).toEqual(v.calls);
      }
      expect(V.some((v: any) => Object.keys(v.fin).length > 4)).toBe(true);
    });
  }
  const bad = (unit: string, name: ServiceName, o: SvcOpts) => load(unit).filter((v: any) => !agrees(v, name, o)).length;
  it('null control: training eligibility with XP strictly above the need disagrees', () => { expect(bad('svctrain', 'training', { eligGt: true })).toBeGreaterThan(0); });
  it('null control: a donation that always blesses (no rand(1,100) > 90) disagrees', () => { expect(bad('svctemple', 'temple', { blessAlways: true })).toBeGreaterThan(0); });
  it('null control: hirelings not healed for free disagrees', () => { expect(bad('svctemple', 'temple', { noHirelingHeal: true })).toBeGreaterThan(0); });
  it('null control: everyone a guild member disagrees', () => { expect(bad('svcguild', 'guild', { guildAll: true })).toBeGreaterThan(0); });
  it('null control: list 2 without the calendar plus counts disagrees', () => { expect(bad('svcshop', 'shop', { flatStock: true })).toBeGreaterThan(0); });
});
