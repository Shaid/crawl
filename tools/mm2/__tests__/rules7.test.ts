/**
 * The event.dat script interpreter (game-rules section 16): `rules7.ts cellEvents` against the retail routine CODE+0x175E2 run in Unicorn
 * (`rules_oracle/rules8.py evcell`): read footprint, every written byte, the order and arguments of the host calls (keys, sign pictures,
 * sound, map transition, battle, services). The committed subset uses synthetic event files only; the full set (gitignored `generated/`)
 * adds every triplet of the user's own event.dat.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { cellEvents, resumeAfterBattle, BattleSuspend, type EventIo, type EventOpts } from '../rules7.ts';

vi.setConfig({ testTimeout: 120000 });
const V = load('evcell');

function run(v: any, o: EventOpts = {}) {
  const m = new StrictMem(v.init, v.wpre);
  const keys = v.calls.filter((c: any) => c[0] === 'key').map((c: any) => c[1][1]);
  const lines = v.calls.filter((c: any) => c[0] === 'line').map((c: any) => c[1]);
  const io: EventIo = {
    calls: [],
    key: () => { if (!keys.length) throw new Error('more keys than the game read'); return keys.shift(); },
    line: () => { if (!lines.length) throw new Error('more lines than the game read'); return lines.shift(); },
    battle: () => ({ victory: v.victory, w20302: v.w20302 }),
    abort253: () => v.abort253,
  };
  cellEvents(m, io, o);
  return { calls: io.calls, fin: m.changes() };
}
const same = (v: any, o: EventOpts) => {
  try { const r = run(v, o); return JSON.stringify(r.calls) === JSON.stringify(v.calls) && JSON.stringify(r.fin) === JSON.stringify(v.fin); } catch { return false; }
};

describe('event.dat interpreter: cell events (CODE+0x175E2) with every opcode', () => {
  it('matches the game: writes and host calls', () => {
    for (const v of V) {
      const r = run(v);
      expect(r.calls).toEqual(v.calls);
      expect(r.fin).toEqual(v.fin);
    }
  });
  it('the vectors exercise all 51 opcodes, the deferred 60..70 records, services, battles and the transition', () => {
    const ops = new Set<number>(V.flatMap((v: any) => v.ops));
    for (let op = 0; op <= 0x32; op++) expect(ops.has(op), `opcode ${op}`).toBe(true);
    const names = new Set<string>(V.flatMap((v: any) => v.calls.map((c: any) => c[0])));
    for (const n of ['key', 'sign', 'signpic', 'goto', 'battle', 'sound', 'tune', 'line']) expect(names.has(n), n).toBe(true);
    expect([...names].some(n => n.startsWith('svc'))).toBe(true);
  });
  it('null controls: ignoring the facing bit, the era gate or the token length table disagree', () => {
    for (const o of [{ noFacing: true }, { noEraGate: true }, { noSkipTable: true }] as EventOpts[]) {
      expect(V.filter((v: any) => !same(v, o)).length, JSON.stringify(o)).toBeGreaterThan(0);
    }
  });
});

describe('event.dat interpreter: stopping at the battle and resuming after it (the engine\'s turn-based fight)', () => {
  const B = V.filter((v: any) => v.calls.some((c: any) => c[0] === 'battle'));
  const resume = (v: any, skip = false) => {
    const m = new StrictMem(v.init, v.wpre);
    const keys = v.calls.filter((c: any) => c[0] === 'key').map((c: any) => c[1][1]);
    const lines = v.calls.filter((c: any) => c[0] === 'line').map((c: any) => c[1]);
    const io: EventIo = { calls: [], key: () => keys.shift(), line: () => lines.shift(), battle: () => null, abort253: () => v.abort253 };
    try { cellEvents(m, io); } catch (e) {
      if (!(e instanceof BattleSuspend)) throw e;
      if (!skip) resumeAfterBattle(m, e.tag, { victory: v.victory, w20302: v.w20302 });
    }
    return { calls: io.calls, fin: m.changes() };
  };
  it('suspend + resumeAfterBattle equals the uninterrupted routine', () => {
    expect(B.length).toBeGreaterThan(5);
    for (const v of B) { const r = resume(v); expect(r.calls).toEqual(v.calls); expect(r.fin).toEqual(v.fin); }
  });
  it('null control: without the continuation the bytes differ', () => {
    expect(B.filter((v: any) => JSON.stringify(resume(v, true).fin) !== JSON.stringify(v.fin)).length).toBeGreaterThan(0);
  });
});

const RETAIL = resolve('tools/mm2/rules_oracle/generated/evretail.json');
describe.skipIf(!existsSync(RETAIL))('event.dat interpreter: every triplet of the user\'s event.dat (generated/ only)', () => {
  it('matches the game on all of them', () => {
    const R = JSON.parse(readFileSync(RETAIL, 'utf8'));
    let bad = 0;
    for (const v of R) if (!same(v, {})) bad++;
    expect(bad).toBe(0);
    expect(R.length).toBeGreaterThan(2000);
  });
});
