/** tools/eotb3/remake/events.ts against INTERP.EXE's own event natives (events.py). No data files are needed. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Events } from '../remake/events.ts';

type Op = [string, ...number[]];
interface Case { seed: number; ops: Op[]; scripts: Op[][]; expect: { sends: number[][]; queue: number[][] } }
const cases = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/events.json.gz', import.meta.url))).toString()) as Case[];

function play(c: Case, make = (): Events => new Events()): Case['expect'] {
  const ev = make();
  const sends: number[][] = [];
  const dispatch = (): void => {
    const d = ev.begin();
    if (!d) return;
    for (let m = ev.next(d); m; m = ev.next(d)) {
      const k = sends.length;
      sends.push([m.client, m.msg, ...m.args]);
      c.scripts[k]?.forEach(run);
      if (sends.length > 5000) throw new Error('runaway');
    }
  };
  const run = ([name, ...a]: Op): void => {
    const [w, x, y, z] = a as [number, number, number, number];
    if (name === 'notify') ev.notify(w, x, y, z);
    else if (name === 'cancel') ev.cancel(w, x, y, z);
    else if (name === 'post') ev.post(w, x, y);
    else if (name === 'flush') ev.flush(w, x, y);
    else if (name === 'flushin') ev.flushInput();
    else if (name === 'drop') ev.drop(w);
    else if (name === 'dispatch') dispatch();
    else while (ev.pending()) dispatch();
  };
  c.ops.forEach(run);
  return { sends, queue: ev.s.queue.map(e => [e.type, e.owner, e.param]) };
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

describe('AESOP/16 events', () => {
  it('delivers as the shipped natives do', () => {
    expect(cases.filter(c => !same(play(c), c.expect)).map(c => c.seed)).toEqual([]);
    expect(cases.reduce((n, c) => n + c.expect.sends.length, 0)).toBeGreaterThan(1000);
  });

  it.each([
    ['no deferral of the machine\'s events', () => { const e = new Events(); e.begin = () => { const q = e.s.queue.shift(); if (!q || !q.type) return null; e.s.current = { ...q }; const f = e.s.lists[q.type]?.[0]; return f ? { type: q.type, param: q.param, next: f.id } : null; }; return e; }],
    ['notify at the head of the list', () => { const e = new Events(); const n = e.notify.bind(e); e.notify = (c, m, t, p) => { n(c, m, t, p); const l = e.s.lists[t]!; l.unshift(l.pop()!); }; return e; }],
    ['cancel that does nothing', () => { const e = new Events(); e.cancel = () => {}; return e; }],
  ])('null control: %s is noticed', (_name, make) => {
    expect(cases.filter(c => !same(play(c, make), c.expect)).length).toBeGreaterThan(0);
  });
});
