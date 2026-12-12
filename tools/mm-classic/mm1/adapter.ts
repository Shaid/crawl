/**
 * The MM1 adapter (docs/mm-classic-ui-design.md section 2): `Mm1View` -> `MmClassicView`, plus the action list legal now, each with the exact engine command a key
 * and a click both send (`apply(id)` is the one dispatch path, as in the MM2 adapter).
 *
 * MM1's engine replays the game's own key reads (round 2/3: the greeting, the battle and every event run the game's code or its harness-verified ports with the
 * keys the player gives), so most actions are "this key, as the game reads it": arrows walk and turn while exploring and become the game's arrow codes
 * (0xC8 / 0xD0 / 0xCB / 0xCD) inside an event; letters, digits, Esc, Enter and Space are the game's keys. While exploring, R / S / B are the engine's verified
 * rest / search / bash and every other key goes to the game's own command dispatch `inwait` (round 3), so the command list the game draws on the right
 * (`pcomand`, rows 0-15 at column 30) is clickable: a row's key is the first character the game prints there, read from the running image (no strings here).
 */
import type { Mm1Cmd, Mm1View, Mm1Member } from '../../mm1/remake/engine';
import type { MmAction, MmClassicView, MmMember, Mode } from '../model';

const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
/** DOM key code -> the byte the game's key reader returns (upper case; digits; Esc, Enter, Space, Backspace) */
export function gameKey(code: string): number | null {
  if (/^Key[A-Z]$/.test(code)) return code.charCodeAt(3);
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return 0x30 + Number(code.slice(-1));
  return ({ Escape: 0x1b, Enter: 0x0d, NumpadEnter: 0x0d, Space: 0x20, Backspace: 0x08 } as Record<string, number>)[code] ?? null;
}
/** pass 6: the punctuation the game's text lines store (creation's name line keeps 0x20..0x7A, game-rules 13.5), by DOM code on a US layout:
 *  [code, byte unshifted, byte with Shift] (0 = the line would ignore it: not offered). Shifted codes are matched as `Shift+<code>`. */
export const PUNCT: [string, number, number][] = [
  ['Minus', 0x2d, 0x5f], ['Equal', 0x3d, 0x2b], ['BracketLeft', 0x5b, 0], ['BracketRight', 0x5d, 0], ['Backslash', 0x5c, 0], ['Semicolon', 0x3b, 0x3a],
  ['Quote', 0x27, 0x22], ['Comma', 0x2c, 0x3c], ['Period', 0x2e, 0x3e], ['Slash', 0x2f, 0x3f], ['Backquote', 0x60, 0],
  ...([[1, 0x21], [2, 0x40], [3, 0x23], [4, 0x24], [5, 0x25], [6, 0x5e], [7, 0x26], [8, 0x2a], [9, 0x28], [0, 0x29]] as const).map(([d, b]) => [`Digit${d}`, 0, b] as [string, number, number]),
];
/** a DOM key code with the Shift state as the adapter's action keys spell it */
export const shiftCode = (code: string, shift: boolean) => (shift ? `Shift+${code}` : code);
/**
 * The action key for a punctuation character the user's layout typed (the DOM `key`), spelt as the PUNCT actions are (`Minus`, `Shift+Digit1`), or null. Browser audit
 * 2026-12-05: the view mapped `code` + Shift on a US layout only, so a '!' sent without the Shift flag (automation, some layouts) or a '?' on another layout reached the
 * name line as '1' / '/'. Letters, digits and Space stay positional (`code`); any other character is the one typed (as a DOS keyboard driver would deliver it: AZERTY's '&' key is '&').
 */
export function punctCode(key: string | undefined): string | null {
  if (!key || key.length !== 1 || /[A-Za-z0-9 ]/.test(key)) return null;
  const c = key.charCodeAt(0);
  for (const [k, lo, hi] of PUNCT) { if (lo === c) return k; if (hi === c) return `Shift+${k}`; }
  return null;
}
const keyCode = (k: number): string[] => k >= 0x41 && k <= 0x5a ? [`Key${String.fromCharCode(k)}`] : k >= 0x30 && k <= 0x39 ? [`Digit${k - 0x30}`, `Numpad${k - 0x30}`]
  : k === 0x1b ? ['Escape'] : k === 0x0d ? ['Enter', 'NumpadEnter'] : k === 0x20 ? ['Space'] : k === 0x08 ? ['Backspace'] : [];

/** one row of the game's command list: the row (0-15), the key it stands for (from the printed text) and the text (for the remaster's labels / a tooltip) */
export interface CommandRow { row: number; key: number | 'forward' | 'back' | 'left' | 'right'; text: string }

export interface Mm1Ui { selected: number }

export class Mm1Classic {
  ui: Mm1Ui = { selected: 0 };
  /** the command list as the game prints it (`commandRows` reads it from the image; empty when not known) */
  commands: CommandRow[] = [];

  actions(v: Mm1View): MmAction[] {
    if (this.ui.selected >= v.party.length) this.ui.selected = 0;
    const out: MmAction[] = [];
    const add = (id: string, cmd: Mm1Cmd | null, keys: string[], label: string, extra: Partial<MmAction> = {}) => out.push({ id, cmd, keys, label, ...extra });
    if (v.mode === 'over') return out;
    if (v.mode === 'explore' || v.mode === 'event') {
      add('move.forward', { kind: 'move', dir: 'forward' }, ['ArrowUp', 'Numpad8'], 'forward');
      add('move.back', { kind: 'move', dir: 'back' }, ['ArrowDown', 'Numpad2'], 'back');
      add('turn.left', { kind: 'turn', dir: 'left' }, ['ArrowLeft', 'Numpad4'], 'turn left');
      add('turn.right', { kind: 'turn', dir: 'right' }, ['ArrowRight', 'Numpad6'], 'turn right');
    }
    if (v.mode === 'explore') {
      for (const c of this.commands) {
        const cmd: Mm1Cmd = typeof c.key === 'number' ? { kind: 'key', key: c.key } : c.key === 'forward' || c.key === 'back' ? { kind: 'move', dir: c.key } : { kind: 'turn', dir: c.key };
        add(`cmd.${c.row}`, cmd, [], c.text);
      }
      add('debug.encounter', { kind: 'encounter' }, ['F1'], 'meet monsters (debug)');
      add('debug.inn', { kind: 'inn' }, ['F2'], 'go to the inn (debug)');
    }
    // the game's own keys: letters, digits, Esc, Enter, Space (the engine refuses what no prompt reads)
    const keys: [string, number][] = [...LETTERS.map(l => [l, l.charCodeAt(0)] as [string, number]), ...Array.from({ length: 10 }, (_, d) => [String(d), 0x30 + d] as [string, number]),
      ['Esc', 0x1b], ['Enter', 0x0d], ['Space', 0x20], ['Backspace', 0x08]];
    for (const [name, k] of keys) add(`key.${name}`, { kind: 'key', key: k }, keyCode(k), name, /^[1-6]$/.test(name) ? { member: Number(name) - 1 } : {});
    // browser check 2026-12-12: Ctrl+letter as the game's control code (letter - 0x40): view all's Ctrl+N / Ctrl+D, the battle's Ctrl+A, the inn's Ctrl+letter lines.
    // Not while exploring (the main loop's dispatch is the game's command list there); the game ignores a code its prompt does not read
    if (v.mode !== 'explore') for (const l of LETTERS) add(`key.Ctrl+${l}`, { kind: 'key', key: l.charCodeAt(0) - 0x40 }, [`Ctrl+Key${l}`], `Ctrl+${l}`);
    // pass 6: punctuation for the game's text lines (a name); the engine's run gives any key to the game, which ignores what its prompt does not read
    for (const [code, lo, hi] of PUNCT) {
      if (lo) add(`key.${code}`, { kind: 'key', key: lo }, [code], String.fromCharCode(lo));
      if (hi) add(`key.Shift+${code}`, { kind: 'key', key: hi }, [`Shift+${code}`], String.fromCharCode(hi));
    }
    return out;
  }

  keyAction(v: Mm1View, code: string): MmAction | null { return this.actions(v).find(a => a.keys.includes(code)) ?? null; }

  /** run an action by id (a key or a click): UI state, then the engine command (null = UI only, or not legal now) */
  apply(v: Mm1View, id: string): Mm1Cmd | null {
    const a = this.actions(v).find(x => x.id === id);
    if (!a) return null;
    if (a.member !== undefined && a.member < v.party.length) this.ui.selected = a.member;
    return (a.cmd as Mm1Cmd | null) ?? null;
  }

  view(v: Mm1View, itemName: (id: number) => string = id => `#${id}`, tick = 0): MmClassicView {
    const actions = this.actions(v);
    const mode: Mode = v.mode === 'over' ? 'over' : v.mode === 'greeting' ? 'prompt' : v.mode === 'event' ? (v.kind === 'inn' || v.kind === 'menu' ? 'service' : v.kind === 'chest' ? 'chest' : 'message') : v.mode;
    const ref = (ids: number[], ch: number[]) => ids.map((id, i) => ({ id, name: itemName(id), charges: ch[i] })).filter(x => x.id);
    // the layer's stat order is might, intellect, personality, endurance, speed, accuracy, luck; the record's is intellect, might, ...
    const reorder = (s: number[]) => [s[1], s[0], s[2], s[3], s[4], s[5], s[6]];
    const member = (p: Mm1Member, slot: number): MmMember => ({
      slot, name: p.name, cls: p.cls, race: p.race, sex: p.sex, align: p.align, level: p.level, xp: p.xp, age: p.age,
      stats: { cur: reorder(p.stats), base: reorder(p.base) }, hp: p.hp, maxHp: p.maxHp, sp: p.sp, maxSp: p.maxSp, spellLevel: p.spellLevel,
      gold: p.gold, gems: p.gems, food: p.food, ac: p.ac, cond: { raw: p.cond, flags: condFlags(p.cond) },
      equipped: ref(p.equipped, p.eqCharges), pack: ref(p.pack, p.packCharges), spells: [],
    });
    return {
      title: 'mm1', tick, mode,
      pose: { screen: v.pose.screen, x: v.pose.x, y: v.pose.y, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3 },
      area: { outdoor: /^area/i.test(v.pose.slug) }, ahead: { code: 0, blocked: false, locked: false }, clock: { day: 0 },
      party: v.party.map(member), selected: this.ui.selected,
      prompt: v.mode === 'greeting' ? { kind: 'encounter', text: v.lines.slice(-3), encounter: { surprise: 0, count: v.monsters.length, monsters: [] } }
        : v.mode === 'event' ? { kind: 'key', text: v.lines.slice(-3) } : null,
      battle: v.mode === 'battle' ? { round: 0, queued: 0, actor: null, orders: [],
        monsters: v.monsters.map((q, i) => ({ id: q.slot, name: String.fromCharCode(65 + i), slot: q.slot, hp: q.hp, status: q.cond, art: { title: 'mm1', picture: -1 } })) } : null,
      service: v.mode === 'event' && v.kind === 'inn' ? { kind: 'inn', screen: 'inn', member: null, message: v.lines[v.lines.length - 1] ?? null } : null,
      loot: [], messages: v.lines.map(text => ({ tick, text })), actions, gameOver: v.mode === 'over',
    };
  }
}

/** condition byte +0x3F (game-rules 1): 0x80 dead / eradicated range, 0x40 unconscious; other bits are the lesser conditions */
export function condFlags(c: number): string[] {
  if (!c) return [];
  const f: string[] = [];
  if (c & 0x80) f.push('dead');
  if (c & 0x40) f.push('down');
  if (c & 0x3f) f.push(`0x${(c & 0x3f).toString(16)}`);
  return f;
}

/**
 * The game's command list (`pcomand` CODE+0x4200 prints the 16 strings of the pointer table DS:0x1DD2 at rows 0-15, column 30, each after a 0x60 rule glyph):
 * a row's key is the character after the rule. The font draws 0x5B-0x5E as the four arrows (forward, back, turn left, turn right, in that order in the game's
 * table), '#' stands for the digit of a member (view a character); a row that starts with a blank continues the row above (a two-line label). Read from the
 * running image at run time; returns [] when the table does not look like one.
 */
export function commandRows(r8: (a: number) => number, r16: (a: number) => number, selected = 0): CommandRow[] {
  const rows: CommandRow[] = [];
  const arrows: Record<number, CommandRow['key']> = { 0x5b: 'forward', 0x5c: 'back', 0x5d: 'left', 0x5e: 'right' };
  let last: CommandRow | null = null;
  for (let i = 0; i < 16; i++) {
    const p = r16(0x1dd2 + 2 * i);
    const b: number[] = [];
    for (let k = 0; k < 12; k++) { const c = r8((p + k) & 0xffff) & 0x7f; if (!c) break; b.push(c); }
    if (b[0] !== 0x60 || b.length < 2) { last = null; continue; }
    const k = b[1], text = String.fromCharCode(...b.slice(1).map(c => (c >= 0x20 && c < 0x5b ? c : 0x20))).trim();
    let key: CommandRow['key'] | null = arrows[k] ?? (k >= 0x41 && k <= 0x5a ? k : k === 0x23 ? 0x31 + selected : null);
    if (k === 0x20 && last && b.length > 2) key = last.key;
    if (key === null) { last = null; continue; }
    const row: CommandRow = { row: i, key, text };
    rows.push(row); last = row;
  }
  return rows.length >= 4 ? rows : [];
}
