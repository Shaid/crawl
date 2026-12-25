/** A press on each of the game's button records ends where that record's own routine would (the user's EOB.EXE). */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Game } from '../rules.ts';
import { readDataSegment } from '../remake/exe.ts';
import { bookAt, buttonRect, pressAt, targetAt } from '../remake/play.ts';

const exe = resolve(__dirname, '../../../data/eotb/dosvga/EOB.EXE');
const have = existsSync(exe);

describe.skipIf(!have)('EOB1 button records', () => {
  const g = new Game({ call: () => 0 }, have ? readDataSegment(new Uint8Array(readFileSync(exe))) : new Uint8Array(0x10000));
  /** the record's routine, segment as linked (1acd and 1ef3 are listed 0x1000 higher) */
  const routine = (i: number) => `${g.u16(0x3a62 + 0x3c * i + 0x32).toString(16)}:${g.u16(0x3a62 + 0x3c * i + 0x30).toString(16)}`;
  const centre = (i: number) => { const r = buttonRect(g, i); return [r.x + (r.w >> 1), r.y + (r.h >> 1), r.arg] as const; };
  const all = (name: string) => Array.from({ length: 90 }, (_, i) => i).filter(i => routine(i) === name && buttonRect(g, i).w);

  it('the play screen: faces, hands, floor, view', () => {
    g.w16(0xfbce, 0);
    for (const i of all('acd:34')) { const [x, y, a] = centre(i); if (a < 4) expect(pressAt(g, x, y, false)).toEqual({ kind: 'open', char: a }); }
    for (const i of all('acd:415')) {
      const [x, , a] = centre(i), r = buttonRect(g, i);
      if (a > 3) continue;
      expect(pressAt(g, x, r.y + 1, false)).toEqual({ kind: 'hand', char: a, slot: 0 });
      expect(pressAt(g, x, r.y + r.h - 1, false, true)).toEqual({ kind: 'use', char: a, hand: 1 });
    }
    expect(all('acd:644').length).toBe(4);
    for (const i of all('acd:644')) { const [x, y, a] = centre(i); if (a < 2) expect(pressAt(g, x, y, false)).toEqual({ kind: 'floor', sub: a }); }
    for (const i of all('122e:933')) { const [x, y] = centre(i); expect(pressAt(g, x, y, false)).toEqual({ kind: 'click' }); }
  });

  it('a held item is thrown from the upper half of the view', () => {
    expect(all('acd:494').length).toBe(2);
    g.w16(0xfbce, 1);
    for (const i of all('acd:494')) { const r = buttonRect(g, i); expect(pressAt(g, r.x + 2, r.y + 2, false)).toEqual({ kind: 'throw', side: r.arg }); }
    g.w16(0xfbce, 0);
  });

  it('the inventory page: every slot, the closing, the plate, the neighbours', () => {
    const slots = all('acd:1c0');
    expect(slots.length).toBe(27);
    for (const i of slots) { const [x, y, a] = centre(i); expect(pressAt(g, x, y, true)).toEqual({ kind: 'slot', slot: a }); }
    for (const [name, want] of [['acd:1e3', { kind: 'close' }], ['acd:8d1', { kind: 'eat' }], ['acd:8c', { kind: 'other-char', delta: -1 }], ['acd:eb', { kind: 'other-char', delta: 1 }]] as const) {
      const [i] = all(name), [x, y] = centre(i!);
      expect(pressAt(g, x, y, true)).toEqual(want);
    }
  });

  it('the spell book and the target of a spell', () => {
    for (const i of all('ef3:25bd')) { const [x, y, a] = centre(i); expect(bookAt(g, x, y)).toEqual({ level: a }); }
    for (const i of all('ef3:2929')) { const [x, y, a] = centre(i); if (a < 6 && x < 320 && y < 200) expect(bookAt(g, x, y)).toEqual({ line: a }); }
    const [c] = all('ef3:2541'), [cx, cy] = centre(c!);
    expect(bookAt(g, cx, cy)).toBe('close');
    for (const i of all('ef3:8cf')) { const [x, y, a] = centre(i); if (a < 4) expect(targetAt(g, x, y)).toBe(a); }
  });
});
