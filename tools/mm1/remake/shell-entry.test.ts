/**
 * The MM1 shell entry's event log text (browser audit 2026-12-05): blank printed lines are not logged, and the main menu's wait is not described as the main menu
 * while one of its screens (creation's name line) waits. Synthetic events only.
 */
import { describe, expect, it } from 'vitest';
import { describeEvent } from './shell-entry';
import type { Mm1Event } from './engine';

describe('MM1 shell entry: event log text', () => {
  it('a blank printed line (the game clears rows with spaces) is not logged; a line with text is, trimmed', () => {
    expect(describeEvent({ what: 'text', text: '      ', row: 20, col: 0 } as unknown as Mm1Event)).toBeNull();
    expect(describeEvent({ what: 'text', text: '', row: 20, col: 0 } as unknown as Mm1Event)).toBeNull();
    // null control
    expect(describeEvent({ what: 'text', text: '   QWERTY!  ', row: 3, col: 0 } as unknown as Mm1Event)).toBe('QWERTY!');
    expect(describeEvent({ what: 'text', text: 'A\nB', row: 3, col: 0 } as unknown as Mm1Event)).toBe('A / B');
  });
  it('the menu kind does not claim the main menu\'s keys (creation runs inside the main menu\'s run)', () => {
    const t = describeEvent({ what: 'prompt', mode: 'event', kind: 'menu' } as unknown as Mm1Event)!;
    expect(t).not.toMatch(/C, V, 1-5/);
    expect(t).toMatch(/main menu/);
    expect(describeEvent({ what: 'prompt', mode: 'event', kind: 'dead' } as unknown as Mm1Event)).toBe('death screen: Enter');
  });
});
