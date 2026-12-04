/**
 * The main loop and the world round (game-rules section 20): each routine run WHOLE in the oracle (`rules_oracle/rules12.py`) with a scripted key
 * stream; the port must read only what the game read, write the same bytes, consume exactly the same keys and log the same host calls.
 */
import { describe, expect, it } from 'vitest';
import { StrictMem } from '../rules-mem.ts';
import { load } from './vectors.ts';
import { passability, viewCells, loadPages, restCommand, searchCommand, mainLoop, MlStop, type MlIo, type MlOpts } from '../rules10.ts';

type Unit = 'mlpass' | 'mlcells' | 'mlpages' | 'mlrest' | 'mlchest' | 'mainloop';

function play(unit: Unit, v: any, o: MlOpts = {}) {
  const m = new StrictMem(v.init, v.wpre);
  const keys: number[] = [...(v.keys ?? [])];
  const io: MlIo = { calls: [], key: () => { if (!keys.length) { if (unit === 'mainloop') throw new MlStop(); throw new Error('key script exhausted'); } return keys.shift()!; } };
  let ret: number | undefined;
  if (unit === 'mlpass') ret = passability(m, o);
  else if (unit === 'mlcells') viewCells(m);
  else if (unit === 'mlpages') loadPages(m);
  else if (unit === 'mlrest') restCommand(m, io, o);
  else if (unit === 'mlchest') searchCommand(m, io, o);
  else { try { mainLoop(m, io, o); } catch (e) { if (!(e instanceof MlStop)) throw e; } }
  return { m, left: keys.length, calls: io.calls, ret };
}
function agrees(unit: Unit, v: any, o: MlOpts = {}): boolean {
  try {
    const r = play(unit, v, o);
    if (unit === 'mlpass' && r.ret !== v.ret) return false;
    return JSON.stringify(r.m.changes()) === JSON.stringify(v.fin) && r.left === 0 && JSON.stringify(r.calls) === JSON.stringify(v.calls);
  } catch { return false; }
}

describe('main loop and world round: whole routines against the game', () => {
  for (const unit of ['mlpass', 'mlcells', 'mlpages', 'mlrest', 'mlchest', 'mainloop'] as Unit[]) {
    it(`${unit} matches: footprint, keys consumed, host calls`, () => {
      const V = load(unit);
      expect(V.length).toBeGreaterThan(5);
      for (const v of V) {
        const r = play(unit, v);
        if (unit === 'mlpass') expect(r.ret).toBe(v.ret);
        expect(r.m.changes()).toEqual(v.fin);
        expect(r.left).toBe(0);
        expect(r.calls).toEqual(v.calls);
      }
    });
  }
  it('the vectors reach the interesting branches', () => {
    const rets = new Set(load('mlpass').map((v: any) => v.ret));
    for (const r of [0xffff, 1, 5, 6]) expect(rets.has(r)).toBe(true);
    const ml = load('mainloop');
    expect(ml.some((v: any) => v.calls.some((c: any) => c[0] === 'battle'))).toBe(true);
    expect(ml.some((v: any) => v.calls.some((c: any) => c[0] === 'goto'))).toBe(true);
    expect(ml.some((v: any) => v.calls.some((c: any) => c[0] === 'events'))).toBe(true);
    const ch = load('mlchest');
    expect(ch.some((v: any) => v.calls.some((c: any) => c[0] === 'pic'))).toBe(true);
    expect(ch.some((v: any) => v.calls.filter((c: any) => c[0] === 'sound' && c[1][0] === 1).length > 0)).toBe(true);   // a sprung trap
    const rs = load('mlrest');
    expect(rs.some((v: any) => v.calls.some((c: any) => c[0] === 'battle'))).toBe(true);   // the ambush
  });
  const bad = (unit: Unit, o: MlOpts) => load(unit).filter((v: any) => !agrees(unit, v, o)).length;
  it('null control: the wandering roll counted after a move disagrees', () => { expect(bad('mainloop', { rollWhileMoving: true })).toBeGreaterThan(0); });
  it('null control: one skilled member enough for mountains / forest disagrees', () => { expect(bad('mlpass', { noSkillGate: true })).toBeGreaterThan(0); });
  it('null control: a rest that takes no time disagrees', () => { expect(bad('mlrest', { restNoClock: true })).toBeGreaterThan(0); });
  it('null control: a chest trap level without the low-richness roll disagrees', () => { expect(bad('mlchest', { plainChest: true })).toBeGreaterThan(0); });
});
