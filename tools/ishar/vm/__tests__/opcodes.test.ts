/**
 * The VM's opcodes against single-instruction recordings of the original interpreter (synthetic states only, so
 * no game data is needed). Null control: the same recordings replayed with each handler swapped for its
 * neighbour's must mostly fail.
 */
import { describe, expect, it } from 'vitest';
import { Vm } from '../index.ts';
import { load, replay, type Vector } from './replay.ts';

const vectors = load();
const describeAll = (list: Vector[]) => list.map(v => [v, replay(v)] as const).filter(([, d]) => d)
  .map(([v, d]) => `${v.op === 'frame' ? 'frame' : v.op.toString(16)} seed ${v.seed}: ${d}`);

describe('ALIS VM against the original interpreter', () => {
  it('reproduces every recorded instruction', () => {
    expect(describeAll(vectors.filter(v => v.op !== 'frame')).slice(0, 10)).toEqual([]);
  }, 60_000);

  it('reproduces the frame redraw', () => {
    const frames = vectors.filter(v => v.op === 'frame');
    expect(frames.length).toBeGreaterThan(300);
    expect(describeAll(frames).slice(0, 10)).toEqual([]);
  }, 60_000);

  it('covers the opcode table but for the listed ones', () => {
    const seen = new Set(vectors.map(v => v.op));
    const missing = [...Array(230).keys()].filter(o => !seen.has(o)).map(o => o.toString(16));
    // cload and the file open / create / delete calls; the three film effects are not implemented
    expect(missing).toEqual(['45', '70', '72', '73', 'e3', 'e4', 'e5']);
  });

  it('null control: a neighbouring handler does not pass', () => {
    const original = Vm.ops.slice();
    // vectors that leave a trace: something written, called or a register changed
    const telling = vectors.filter(v => v.op !== 'frame' && (v.wr.length > 0 || v.calls.length > 0));
    let failed = 0;
    try {
      for (let i = 0; i < 230; i++) Vm.ops[i] = original[(i + 1) % 230];
      for (const v of telling) if (replay(v)) failed++;
    } finally {
      Vm.ops.splice(0, Vm.ops.length, ...original);
    }
    expect(telling.length).toBeGreaterThan(1000);
    expect(failed / telling.length).toBeGreaterThan(0.95);
  }, 60_000);
});
