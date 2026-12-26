/** input.ts against INTERP.EXE's mouse, button and timer handlers (input.py): made-up data, no files needed. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Events } from '../remake/events.ts';
import type { Gfx } from '../remake/gfx.ts';
import { moveMouse, setButton, tick, type Mouse } from '../remake/input.ts';

interface Case { seed: number; panes: [number, number[]][]; notes: number[][]; steps: [string, number?, number?][]; queue: number[][] }
const cases = JSON.parse(gunzipSync(readFileSync(new URL('./vectors/input.json.gz', import.meta.url))).toString()) as Case[];

function queue(c: Case, shift = 0): number[][] {
  const panes = new Map(c.panes.map(([i, [x0, y0, x1, y1]]) => [i, { x0: x0! + shift, y0: y0!, x1: x1! + shift, y1: y1! }]));
  const gfx = { edge: (i: number, e: 'x0' | 'y0' | 'x1' | 'y1') => panes.get(i)?.[e] ?? 0 } as unknown as Gfx;
  const ev = new Events(), mouse: Mouse = { x: 160, y: 100, left: false, right: false };
  for (const [client, msg, type, param] of c.notes) ev.notify(client!, msg!, type!, param!);
  let ticks = 0;
  for (const [kind, a, b] of c.steps) {
    if (kind === 'move') moveMouse(ev, gfx, mouse, a!, b!);
    else if (kind === 'timer') tick(ev, ++ticks);
    else { setButton(ev, gfx, mouse, 'left', !!a); setButton(ev, gfx, mouse, 'right', !!b); }
  }
  return ev.s.queue.map(e => [e.type, e.owner, e.param]);
}

describe('AESOP/32 input handlers', () => {
  it('posts what the program posts', () => {
    expect(cases.filter(c => JSON.stringify(queue(c)) !== JSON.stringify(c.queue)).map(c => c.seed)).toEqual([]);
  });

  it('notices a change (null control)', () => {
    expect(cases.filter(c => JSON.stringify(queue(c, 1)) !== JSON.stringify(c.queue)).length).toBeGreaterThan(0);
  });
});
