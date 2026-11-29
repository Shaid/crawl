import { describe, it, expect } from 'vitest';
import { banner, plaqueLines, plaqueOps, inDialogBox, MESSAGE_TTL_TICKS, type MessageText } from './messages';
import type { BcView } from './engine';

// Synthetic text only: the real strings are the user's data (asset pipeline `messages.json`).
const T: MessageText = { strings: { 100: 'AB', 103: 'CDE', 107: 'F', 200: ' NAME TEXT' }, ink: [[1, 2, 3, 4, 5, 6, 7, 8], [9, 9, 9, 9, 9, 9, 9, 9]] };
const view = (o: Partial<BcView>) => ({ tick: 50, party: [{ name: 'ZED' }], messages: [], plaque: null, ...o }) as unknown as BcView;
describe('message area and plaque dialog layout', () => {
  it('plaque lines are consecutive NUL-terminated strings', () => { expect(plaqueLines(T, 100, 3)).toEqual(['AB', 'CDE', 'F']); });
  it('plaque ops follow the dialog code: x = 265 - 2 len, y from 55 - (3n + n/2), 7 apart, shadow in 0x15 then ink 0x18', () => {
    const ops = plaqueOps(view({ plaque: { index: 0, count: 3, off: 100 } }), T);
    expect(ops.length).toBe(9);
    expect(ops[0]).toEqual({ k: 'text', text: 'AB', x: 262, y: 0x37 - 10 - 1, colour: 0x15 });
    expect(ops[2]).toEqual({ k: 'text', text: 'AB', x: 261, y: 0x37 - 10, colour: 0x18 });
    expect(ops[8]).toMatchObject({ text: 'F', y: 0x37 - 10 + 14, colour: 0x18 });
    expect(plaqueOps(view({}), T)).toEqual([]);                               // null control: no dialog
    expect(ops.filter(o => inDialogBox(o)).length).toBe(9);
  });
  it('the banner shows the newest line while it is young, with the speaker name first, centred; null control: expired / unknown text', () => {
    const m = [{ tick: 48, off: 200, colour: 1, ch: 0 }];
    const b = banner(view({ messages: m }), T)!;
    expect(b.text).toBe('ZED NAME TEXT'); expect(b.x).toBe(Math.floor((40 - 13) / 2) * 8); expect(b.ink).toEqual(T.ink[1]); expect(b.y).toBe(192);
    expect(banner(view({ messages: m, tick: 48 + MESSAGE_TTL_TICKS + 1 }), T)).toBeNull();
    expect(banner(view({ messages: [{ tick: 49, off: 999, colour: 0 }] }), T)).toBeNull();
    expect(banner(view({}), T)).toBeNull();
  });
});
