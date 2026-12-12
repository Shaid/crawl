/**
 * The MM1 adapter on synthetic views (no retail data): the action list per mode, one dispatch path for keys and clicks, the game's key bytes, and the
 * command-list parser on a synthetic table laid out as the game's (rule glyph 0x60, then the key character).
 */
import { describe, expect, it } from 'vitest';
import { Mm1Classic, gameKey, commandRows, PUNCT, shiftCode, punctCode } from './adapter';
import { frontKey } from '../mm2/front-keys';
import { actionForKey } from '../dispatch';
import type { Mm1View, Mm1Member } from '../../mm1/remake/engine';

const member = (name: string): Mm1Member => ({ name, level: 1, hp: 10, maxHp: 12, sp: 0, maxSp: 0, cond: 0, speed: 10, sex: 1, align: 1, race: 1, cls: 1, age: 18, xp: 0, spellLevel: 0,
  stats: [1, 2, 3, 4, 5, 6, 7], base: [1, 2, 3, 4, 5, 6, 7], gold: 5, gems: 0, food: 10, ac: 2, equipped: [3, 0, 0, 0, 0, 0], pack: [0, 0, 0, 0, 0, 0], eqCharges: [0, 0, 0, 0, 0, 0], packCharges: [0, 0, 0, 0, 0, 0] });
const view = (mode: Mm1View['mode'], extra: Partial<Mm1View> = {}): Mm1View => ({ mode, lines: ['L1', 'L2'], pose: { screen: 0, slug: 'sorpigal', x: 8, y: 3, facing: 0 }, party: [member('AA'), member('BB')], monsters: [], ...extra });

/** a synthetic command table: 16 pointers at DS:0x1DD2 to strings `0x60, key, ' ', letters` */
function table(keys: number[]): { r8: (a: number) => number; r16: (a: number) => number } {
  const mem = new Map<number, number>();
  keys.forEach((k, i) => {
    const p = 0x9000 + 16 * i; mem.set(0x1dd2 + 2 * i, p & 255); mem.set(0x1dd3 + 2 * i, p >> 8);
    [0x60, k, 0x20, 0x58, 0x58, 0].forEach((b, j) => mem.set(p + j, b));
  });
  return { r8: a => mem.get(a) ?? 0, r16: a => (mem.get(a) ?? 0) | ((mem.get(a + 1) ?? 0) << 8) };
}

describe('MM1 adapter (mm-classic)', () => {
  it('game keys: letters upper case, digits from both rows, Esc / Enter / Space', () => {
    expect(gameKey('KeyQ')).toBe(0x51); expect(gameKey('Digit3')).toBe(0x33); expect(gameKey('Numpad3')).toBe(0x33);
    expect(gameKey('Escape')).toBe(0x1b); expect(gameKey('Enter')).toBe(0x0d); expect(gameKey('Space')).toBe(0x20); expect(gameKey('F5')).toBeNull();
  });

  it('browser check 2026-12-12: Ctrl+letter reaches the game as its control code at every wait (view all\'s Ctrl+N / Ctrl+D, the battle\'s Ctrl+A), not while exploring', () => {
    const a = new Mm1Classic();
    for (const mode of ['event', 'battle', 'greeting'] as const) {
      const acts = a.actions(view(mode, { kind: 'menu' } as Partial<Mm1View>));
      expect(actionForKey(acts, 'Ctrl+KeyN')?.cmd).toEqual({ kind: 'key', key: 0x0e });
      expect(actionForKey(acts, 'Ctrl+KeyD')?.cmd).toEqual({ kind: 'key', key: 0x04 });
      expect(actionForKey(acts, 'Ctrl+KeyA')?.cmd).toEqual({ kind: 'key', key: 0x01 });
      // null control: the plain letter is still the letter
      expect(actionForKey(acts, 'KeyN')?.cmd).toEqual({ kind: 'key', key: 0x4e });
    }
    expect(actionForKey(a.actions(view('explore')), 'Ctrl+KeyN')).toBeNull();
  });
  it('pass 6: punctuation the game\'s name line stores (0x20..0x7A) reaches the game, shifted codes as Shift+<code>; nothing it ignores is offered', () => {
    const a = new Mm1Classic(), acts = a.actions(view('event', { kind: 'create' } as Partial<Mm1View>));
    expect(actionForKey(acts, 'Minus')?.cmd).toEqual({ kind: 'key', key: 0x2d });
    expect(actionForKey(acts, shiftCode('Digit1', true))?.cmd).toEqual({ kind: 'key', key: 0x21 });
    expect(actionForKey(acts, shiftCode('Quote', true))?.cmd).toEqual({ kind: 'key', key: 0x22 });
    expect(actionForKey(acts, 'Digit1')?.cmd).toEqual({ kind: 'key', key: 0x31 });
    for (const [, lo, hi] of PUNCT) for (const b of [lo, hi]) if (b) expect(b >= 0x20 && b <= 0x7a).toBe(true);
    // the ids are unique
    const ids = acts.map(x => x.id); expect(new Set(ids).size).toBe(ids.length);
  });

  it('explore: arrows walk and turn, every letter is the game\'s key, F1 / F2 are the debug commands', () => {
    const a = new Mm1Classic();
    const v = view('explore');
    expect(actionForKey(a.actions(v), 'ArrowUp')?.cmd).toEqual({ kind: 'move', dir: 'forward' });
    expect(actionForKey(a.actions(v), 'ArrowLeft')?.cmd).toEqual({ kind: 'turn', dir: 'left' });
    expect(actionForKey(a.actions(v), 'KeyQ')?.cmd).toEqual({ kind: 'key', key: 0x51 });
    expect(actionForKey(a.actions(v), 'F1')?.cmd).toEqual({ kind: 'encounter' });
    expect(a.apply(v, 'key.2')).toEqual({ kind: 'key', key: 0x32 });
    expect(a.ui.selected).toBe(1);
  });

  it('battle and greeting take the game\'s keys only (no movement); game over takes nothing', () => {
    const a = new Mm1Classic();
    for (const mode of ['battle', 'greeting'] as const) {
      const acts = a.actions(view(mode));
      expect(actionForKey(acts, 'ArrowUp')).toBeNull();
      expect(actionForKey(acts, 'KeyF')?.cmd).toEqual({ kind: 'key', key: 0x46 });
      expect(actionForKey(acts, 'Escape')?.cmd).toEqual({ kind: 'key', key: 0x1b });
    }
    expect(a.actions(view('over'))).toEqual([]);
  });

  it('an event reads arrows (the engine turns them into the game\'s arrow codes) and keys', () => {
    const a = new Mm1Classic();
    expect(actionForKey(a.actions(view('event', { kind: 'cell' })), 'ArrowDown')?.cmd).toEqual({ kind: 'move', dir: 'back' });
    expect(actionForKey(a.actions(view('event', { kind: 'cell' })), 'KeyY')?.cmd).toEqual({ kind: 'key', key: 0x59 });
  });

  it('the command list: arrows, two-line labels, letters, # = the selected member\'s digit; rows become click actions', () => {
    const t = table([0x20, 0, 0x5b, 0x5c, 0x5d, 0x20, 0x5e, 0x20, 0x4f, 0x50, 0x52, 0x53, 0x42, 0x55, 0x51, 0x23]);
    const rows = commandRows(t.r8, t.r16, 2);
    expect(rows.map(r => r.key)).toEqual(['forward', 'back', 'left', 'left', 'right', 'right', 0x4f, 0x50, 0x52, 0x53, 0x42, 0x55, 0x51, 0x33]);
    const a = new Mm1Classic(); a.commands = rows;
    const v = view('explore');
    expect(a.apply(v, 'cmd.4')).toEqual({ kind: 'turn', dir: 'left' });
    expect(a.apply(v, 'cmd.8')).toEqual({ kind: 'key', key: 0x4f });
    expect(a.apply(view('battle'), 'cmd.8')).toBeNull();
    expect(commandRows(() => 0, () => 0)).toEqual([]);
  });

  it('the layer view: modes, members in the layer\'s stat order, items by name', () => {
    const a = new Mm1Classic();
    const cv = a.view(view('explore'), id => `item${id}`);
    expect(cv.title).toBe('mm1'); expect(cv.mode).toBe('explore');
    expect(cv.party[0].stats.cur).toEqual([2, 1, 3, 4, 5, 6, 7]);
    expect(cv.party[0].equipped).toEqual([{ id: 3, name: 'item3', charges: 0 }]);
    expect(a.view(view('greeting')).mode).toBe('prompt');
    expect(a.view(view('event', { kind: 'inn' })).mode).toBe('service');
    expect(a.view(view('battle', { monsters: [{ slot: 2, hp: 5, cond: 0, level: 1 }] })).battle?.monsters[0].hp).toBe(5);
  });
});

describe('typed characters by the layout\'s key (browser audit 2026-12-05)', () => {
  it('MM1: a punctuation character reaches the name line as typed, with or without the Shift flag; letters, digits and Space stay positional', () => {
    const a = new Mm1Classic(), acts = a.actions(view('event', { kind: 'create' } as Partial<Mm1View>));
    const byChar = (key: string, code: string, shift: boolean) => { const pc = punctCode(key); return actionForKey(acts, pc ?? (shift ? shiftCode(code, true) : code))?.cmd; };
    // a '!' and a '?' as an automation tool (and some layouts) send them: the character, no Shift flag; before the fix these were '1' and '/'
    expect(byChar('!', 'Digit1', false)).toEqual({ kind: 'key', key: 0x21 });
    expect(byChar('?', 'Slash', false)).toEqual({ kind: 'key', key: 0x3f });
    expect(byChar('?', 'Minus', true)).toEqual({ kind: 'key', key: 0x3f });   // a German layout's '?' is Shift + the key right of 0
    expect(byChar("'", 'Quote', false)).toEqual({ kind: 'key', key: 0x27 });
    // an AZERTY digit key's unshifted '&' is '&', as typed
    expect(byChar('&', 'Digit1', false)).toEqual({ kind: 'key', key: 0x26 });
    // null controls: the plain digit, a letter, Space keep their positional meaning; names of keys and bytes the name line does not store map to nothing
    expect(byChar('1', 'Digit1', false)).toEqual({ kind: 'key', key: 0x31 });
    expect(punctCode('a')).toBeNull();
    expect(punctCode(' ')).toBeNull();
    expect(punctCode('Enter')).toBeNull();
    expect(punctCode('~')).toBeNull();   // not a byte the name line stores (PUNCT has no '~')
  });
  it('MM2 front end: the reader gets the byte as typed; Ctrl-letters stay control codes; keys without a character use the code', () => {
    const m = { ctrl: false, shift: false };
    expect(frontKey('Digit1', m, '!')).toBe(0x21);
    expect(frontKey('Slash', m, '?')).toBe(0x3f);
    expect(frontKey('Quote', m, "'")).toBe(0x27);
    expect(frontKey('KeyA', { ctrl: true, shift: false }, 'a')).toBe(1);
    expect(frontKey('Digit1', m, '&')).toBe(0x26);
    expect(frontKey('Digit3', m, '3')).toBe(0x33);
    expect(frontKey('Escape', m, 'Escape')).toBe(0x1b);
    expect(frontKey('Backspace', m, 'Backspace')).toBe(0x08);
    // null controls: without a key the old code path
    expect(frontKey('KeyA', { ctrl: false, shift: true })).toBe(0x41);
    expect(frontKey('Quote', m)).toBeNull();
  });
});
