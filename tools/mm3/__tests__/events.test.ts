/* eslint-disable @typescript-eslint/no-explicit-any -- harness vectors are untyped JSON */
import { describe, expect, it } from 'vitest';
import { load } from './vectors';
import { g, StrictMem } from '../rules-mem';
import { indexSquareData, runSquareEvents, type EventHost, type EventOpts } from '../events';
import { setField, takeGive, testField, type FieldHost, type FieldOpts, type TestOpts } from '../stats';

type Vec = { init: Record<string, number>; wpre: Record<string, number>; fin: Record<string, number>; calls: [string, number[]][]; ret?: number; meta: any };
const vectors = (name: string) => load(name) as Vec[];

/** a run on the footprint the game had; returns false when the port differs in any way */
function same(v: Vec, run: (m: StrictMem, h: FieldHost) => number | void): boolean {
  const m = new StrictMem(v.init, v.wpre);
  const calls: [string, number[]][] = [], rets: number[] = [...v.meta.rets];
  const answered = new Set(['yesno', 'skill', 'askNumber', 'fc382', 'fade6', 'fce8e', 'fad56', 'fac46', 'fd064', 'flagGet', 'pay', 'rand']);
  const h: FieldHost = { call: (name, args) => { calls.push([name, args]); return answered.has(name) ? rets.shift() ?? 0 : 0; } };
  let ret: number | void;
  try { ret = run(m, h); } catch { return false; }
  if (ret !== undefined && ret !== v.ret) return false;
  const got = m.changes();
  for (const k of new Set([...Object.keys(got), ...Object.keys(v.fin)])) if (got[k] !== v.fin[k]) return false;
  return JSON.stringify(calls) === JSON.stringify(v.calls);
}
const differs = (vs: Vec[], f: (v: Vec) => boolean) => vs.filter(v => !f(v)).length;

const tested = (o: TestOpts) => (v: Vec) => same(v, (m, h) => testField(m, h, v.meta.args[0], v.meta.args[1], v.meta.args[2], v.meta.args[3], v.meta.d4, o));
const taken = (o: FieldOpts) => (v: Vec) => same(v, (m, h) => takeGive(m, h, v.meta.args[0], v.meta.args[1], v.meta.args[2], v.meta.args[3], v.meta.args[4], o));
const set = (v: Vec) => same(v, (m, h) => { setField(m, h, v.meta.args[0], v.meta.args[1], v.meta.args[2]); });

describe('mm3 field routines against the program', () => {
  it('test a field', () => expect(differs(vectors('cond'), tested({}))).toBe(0));
  it('take and give', () => expect(differs(vectors('take'), taken({}))).toBe(0));
  it('set a field', () => expect(differs(vectors('set'), set)).toBe(0));
  it('null controls differ', () => {
    for (const o of [{ swapModes: true }, { noSkill: true }, { zeroUntouched: true }]) expect(differs(vectors('cond'), tested(o))).toBeGreaterThan(0);
    for (const o of [{ noSaturate: true }, { keepTyped: true }]) expect(differs(vectors('take'), taken(o))).toBeGreaterThan(0);
  });
});

const run = (o: EventOpts) => (v: Vec) => {
  const m = new StrictMem(v.init, v.wpre);
  const calls: [string, number[]][] = [], rets: number[] = [...v.meta.rets];
  const answered = new Set(['rand', 'svc3', 'talk', 'wall', 'answer', 'cond', 'take', 'lock', 'ebcc', 'pick']);
  const h: EventHost = {
    call: (name, args) => {
      calls.push([name, args]);
      const r = answered.has(name) ? rets.shift() ?? 0 : 0;
      if (name.startsWith('svc')) m.w16(g(0x334a), 0);        // as the harness: a service ends the script
      if (name === 'lock' && v.meta.lock70e2) m.w8(g(0x70e2), 0xff);
      return r;
    },
  };
  try {
    const r = runSquareEvents(m, h, o);
    if (r.ending !== !!v.meta.ending || (!r.ending && (r.ret & 0xffff) !== v.ret)) return false;
  } catch { return false; }
  const got = m.changes();
  for (const k of new Set([...Object.keys(got), ...Object.keys(v.fin)])) if (got[k] !== v.fin[k]) return false;
  return JSON.stringify(calls) === JSON.stringify(v.calls);
};

describe('mm3 square events against the program', () => {
  it('made-up scripts: same writes, calls and result', () => expect(differs(vectors('events'), run({}))).toBe(0));
  it('null controls differ', () => {
    const n = [{ noFacing: true }, { unsignedParams: true }, { noCallStack: true }].map(o => differs(vectors('events'), run(o)));
    for (const k of n) expect(k).toBeGreaterThan(0);
  });
});

describe('mm3 event and text index against the program', () => {
  it('same tables', () => expect(differs(vectors('index'), v => {
    const m = new StrictMem(v.init, v.wpre);
    try { indexSquareData(m); } catch { return false; }
    const got = m.changes();
    return [...new Set([...Object.keys(got), ...Object.keys(v.fin)])].every(k => got[k] === v.fin[k]);
  })).toBe(0));
});
