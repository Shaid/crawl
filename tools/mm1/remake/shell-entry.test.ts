/**
 * The MM1 shell entry's event log text (browser audit 2026-12-05): blank printed lines are not logged, and the main menu's wait is not described as the main menu
 * while one of its screens (creation's name line) waits. Synthetic events only.
 */
import { describe, expect, it } from 'vitest';
import { describeEvent, Mm1LogLines, logFor, mm1Entry } from './shell-entry';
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
  it('mm1-remake-title-intro: a new game starts at the title (no page flags here: `?intro=0` turns it off); its wait is described', () => {
    expect(mm1Entry.hints?.newGameOptions).toEqual({ menu: true, title: true });
    expect(describeEvent({ what: 'prompt', mode: 'event', kind: 'title' } as unknown as Mm1Event)).toMatch(/^title: .*Esc/);
  });
  it('the log groups pieces into the screen\'s lines and logs a key wait once (made-up text)', () => {
    const L = new Mm1LogLines();
    const T = (text: string, row: number, col: number) => ({ what: 'text', text, row, col, tick: 0 }) as unknown as Mm1Event;
    const W = (kind: string) => ({ what: 'prompt', mode: 'event', kind, tick: 0 }) as unknown as Mm1Event;
    const log: string[] = [];
    const feed = (e: Mm1Event) => { const t = L.describe(e); if (t) log.push(...t.split('\n')); };
    // a label, then its number further along the row, then a key wait: one line, then the wait
    feed(T('SCORE', 4, 2)); feed(T('+4', 4, 12)); feed(W('cell'));
    // the same wait after every key: logged once; the typed name's echo is one line, logged when the next row starts
    feed(T('NAME:', 10, 1)); feed(W('menu'));
    for (const ch of 'ZORP') { feed(T(ch, 10, 7 + 'ZORP'.indexOf(ch))); feed(W('menu')); }
    feed(T('SAVED', 12, 1)); feed(W('menu'));
    expect(log).toEqual(['SCORE  +4', describeEvent(W('cell'))!, 'NAME:', describeEvent(W('menu'))!, 'ZORP', 'SAVED']);
    // null controls: pieces on another row, or to the left on the same row (a redraw), are separate lines; another kind of wait is logged again
    const M = new Mm1LogLines();
    const out = [T('ONE', 3, 5), T('TWO', 3, 0), T('THREE', 5, 0)].map(e => M.describe(e)).concat(M.describe(W('pause')), M.describe(W('cell')));
    expect(out).toEqual([null, 'ONE', 'TWO', `THREE\n${describeEvent(W('pause'))}`, describeEvent(W('cell'))]);
    // a frame drawn a piece per row (borders, a rule) is no message
    const F = new Mm1LogLines();
    expect([T('!', 1, 0), T('!', 2, 0), T('-----', 3, 0), T('X', 4, 0)].map(e => F.describe(e))).toEqual([null, null, null, null]);
  });
  it('the shell entry keeps one log per game state (a new game starts a fresh one)', () => {
    const a = {}, b = {};
    expect(logFor(a)).toBe(logFor(a)); expect(logFor(a)).not.toBe(logFor(b));
    const e = { what: 'prompt', mode: 'event', kind: 'dead', tick: 9 } as unknown as Mm1Event;
    expect(mm1Entry.hints.describeEvent!(e, a)).toBe('9 death screen: Enter');
    expect(mm1Entry.hints.describeEvent!(e, a)).toBeNull();   // the same wait again
    expect(mm1Entry.hints.describeEvent!(e, b)).toBe('9 death screen: Enter');
  });
});
