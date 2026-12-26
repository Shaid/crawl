/**
 * The camp's windows as `START.EXE` draws them (overlay units 0x65020 and 0x67680): each routine gives the program's
 * own drawing calls in order. Compared with the program under Unicorn (`rules_oracle/camp_draw.py`); game-rules.md
 * section 24. Menus and window places are read from the user's data segment, buttons and words from the program's
 * own far data.
 */
import { spellKey, type SpellWindow } from './camp-spells.ts';
import type { Game2 } from './remake/rules.ts';

export type Op =
  | ['panel', number, number, number, number, number, number]
  | ['text' | 'plain', string, number, number, number, number]
  | ['fill', number, number, number, number, number]
  | ['copy', number, number, number, number, number, number]
  | ['shape', number, number]
  | ['clear'];
export type Far = (segment: number, offset: number) => number;

/** far segments: the button table (10 bytes each) and the block of the program's words */
const BUTTONS = 0x243e, WORDS = 0x28f7;
const A = { window: 0x1cfc, menus: 0x0b98, face: 0xe606, ink: 0x628a, names: { mage: 0x1fe1, priest: 0x2065 }, line: 0x0e6d, left: 0x0e77,
  hours: 0x0f53, list: 0x6c9a, used: 0x6cf2, counts: 0x6cf8, blockedX: 0x0bf9, blockedY: 0x0bff, prefs: [0x0e9f, 0x0eae, 0x0ebe, 0x0ed2] } as const;

export interface Button { index: number; text: number; x: number; y: number; w: number; h: number; flags: number }
export const buttonAt = (far: Far, index: number): Button => {
  const b = (o: number) => far(BUTTONS, 10 * index + o);
  return { index, text: b(0), x: b(1) | (b(2) << 8), y: b(3), w: b(4), h: b(5), flags: b(8) | (b(9) << 8) };
};
export function word(far: Far, id: number): string {
  let at = 0, s = '';
  for (let n = id; n > 0; n--) while (far(WORDS, at++)) { /* skip */ }
  for (let c; (c = far(WORDS, at++)) && s.length < 80;) s += String.fromCharCode(c);
  return s;
}
const cstr = (g: Game2, at: number) => { let s = ''; for (let c; (c = g.u8(at++)) && s.length < 80;) s += String.fromCharCode(c); return s; };
/** `%s`, `%d`, `%-18s`, `%1d`, `%-4d`: all the camp's lines use */
export const format = (f: string, ...args: (string | number)[]) => f.replace(/%(-?)(\d*)[sd]/g, (_, left: string, width: string) => {
  const s = String(args.shift() ?? '');
  return left ? s.padEnd(Number(width || 0)) : s.padStart(Number(width || 0));
});
const s8 = (v: number) => (v << 24) >> 24;

export class Draw {
  ops: Op[] = [];
  win = { x: 0, y: 0, w: 0, h: 0 };
  readonly g: Game2; readonly far: Far;
  /** the preference lines are written over the program's words 17-20 before that menu is drawn */
  readonly said = new Map<number, string>();
  constructor(g: Game2, far: Far) { this.g = g; this.far = far; }

  word(id: number): string { return this.said.get(id) ?? word(this.far, id); }
  private get ink() { return this.g.u16(A.ink) ? 15 : 1; }
  select(n: number): void {
    const v = (o: number) => this.g.u16(A.window + 16 * n + o);
    this.win = { x: v(0), y: v(2), w: v(4), h: v(6) };
  }
  private panel(): void { const w = this.win; this.ops.push(['panel', w.x * 8, w.y, w.w * 8, w.h, 0, 0]); }
  private copyWindow(): void { const w = this.win; this.ops.push(['copy', w.x, w.y, w.x, w.y, w.w, w.h]); }

  /** +0x1627: a button with its words */
  button(index: number, pressed: boolean, marked: boolean, quiet: boolean): void {
    const b = buttonAt(this.far, index);
    if (b.flags & 1) this.ops.push(['panel', b.x, b.y, b.w, b.h, pressed ? 1 : 0, quiet ? 1 : 0]);
    if (!b.text) return;
    const s = this.word(b.text), centred = (b.flags & 4) !== 0;
    const x = b.x + (centred ? (((b.w - 8 * s.length) & 0xffff) >>> 1) + 1 : 4), y = b.y + (centred ? ((b.h - 7) & 0xffff) >>> 1 : 3);
    this.ops.push([quiet || pressed ? 'plain' : 'text', s, x & 0xffff, y & 0xffff, marked ? 6 : this.ink, 0]);
  }

  /** +0x1228: menu `n` (five bytes at DS:0B98: title, window, first button, how many, title colour) */
  menu(n: number): number[] {
    const r = A.menus + 5 * n, win = this.g.u8(r + 1);
    if (win) { this.select(win); this.panel(); }
    this.ops.push(['text', this.word(this.g.u8(r)), 5, 5, this.g.u8(r + 4), 0]);
    const buttons = Array.from({ length: this.g.u8(r + 3) }, (_, i) => this.g.u8(r + 2) + i);
    for (const b of buttons) this.button(b, false, false, false);
    this.copyWindow();
    return buttons;
  }

  /** +0x14C2: a message in its own window */
  message(id: number): void {
    this.select(11);
    this.panel();
    this.ops.push(['text', this.word(id), this.win.x * 8 + 5, this.win.y + 5, 15, 0]);
    this.copyWindow();
  }

  /** +0x23F9 up to its first key: the question and the two answers (buttons 32 and 33), the first one marked */
  ask(id: number, answer = 0): number[] {
    const buttons = this.menu(5);
    this.ops.push(['text', this.word(id), (this.win.x + 1) * 8, this.win.y + 4, 15, 0]);
    this.button(32 + answer, false, true, true);
    return buttons;
  }
  askMove(from: number, to: number): void { this.button(32 + from, false, false, true); this.button(32 + to, false, true, true); }

  private spellName(spell: number, priest: boolean): string { return cstr(this.g, this.g.u16(((priest ? A.names.priest : A.names.mage) + 4 * spell) & 0xffff)); }
  listed(level: number, row: number): number { return s8(this.g.u8(A.list + 11 * level + 1 + row)); }
  /** +0x8DE: one line of the spell list */
  line(spell: number, row: number, priest: boolean, over: boolean, marked: boolean): void {
    if (row < 0) return;
    const y = row * 9 + 0x32, colour = marked ? 6 : this.ink;
    if (spell) {
      const s = format(cstr(this.g, A.line), this.spellName(spell, priest), s8(this.g.u8((A.counts + 2 * spell) & 0xffff)));
      this.ops.push(over ? ['plain', s, 8, y, colour, 0] : ['text', s, 8, y, colour, this.g.u8(A.face)]);
    } else if (!over) this.ops.push(['fill', 6, y, 0xa8, y + 8, this.g.u8(A.face)]);
  }
  private remaining(w: SpellWindow): void {
    const slots = s8(w.slots[w.level]!), used = s8(this.g.u8(A.used + w.level));
    this.ops.push(['text', format(cstr(this.g, A.left), slots - used, slots), 8, 0x26, 9, this.g.u8(A.face)]);
  }

  /** the window's loop between two keys: the level's tab (buttons 25 up), its lines, the count and the marked line */
  spells(w: SpellWindow, shown: Shown): void {
    if (shown.level !== w.level) {
      if (shown.level >= 0) this.windowButton(25 + shown.level, false, false, true);
      this.windowButton(25 + w.level, false, true, true);
      shown.level = w.level;
      shown.lines = shown.count = true;
    }
    if (shown.lines) {
      shown.lines = false;
      for (let row = 0; row < 8; row++) this.line(this.listed(w.level, row), row, w.priest, false, false);
      this.ops.push(['copy', 0, 0x32, 0, 0x32, 0x16, 0x48]);
      shown.row = -1;
    }
    if (shown.count) { shown.count = false; this.remaining(w); }
    if (shown.row !== w.cursor) {
      this.line(shown.row >= 0 ? this.listed(w.level, shown.row) : 0, shown.row, w.priest, true, false);
      this.line(this.listed(w.level, w.cursor), w.cursor, w.priest, true, true);
      shown.row = w.cursor;
    }
  }
  /** a button of the spell window: menu 4 has 22-30, so the seventh level's tab (31) is not among them */
  windowButton(index: number, pressed: boolean, marked: boolean, quiet: boolean): void {
    const r = A.menus + 5 * 4, first = this.g.u8(r + 2);
    if (index >= first && index < first + this.g.u8(r + 3)) this.button(index, pressed, marked, quiet);
  }
  /** a key that stands for a button shows it pressed for a moment */
  flash(index: number): void { this.windowButton(index, true, true, true); this.windowButton(index, false, false, true); }

  /** +0x3E4 before its wait: the program's shape over each member who cannot, then menu 3 */
  chooser(title: number, blocked: number[]): number[] {
    for (const c of blocked) for (let k = 0; k < 4; k++) this.ops.push(['shape', this.g.u8(A.blockedX + c) * 8 + 16 * k, this.g.u8(A.blockedY + c)]);
    this.g.w8(A.menus + 15, title);
    return this.menu(3);
  }

  /** +0x176C's list: menu 6 and the spells' names, the marked one in colour 6 */
  scrolls(spells: number[], cursor: number): number[] {
    const buttons = this.menu(6);
    spells.forEach((s, i) => this.ops.push(['text', this.spellName(s + 1, false), 8, i * 9 + 0x32, 15, 0]));
    this.ops.push(['plain', this.spellName(spells[cursor]! + 1, false), 8, cursor * 9 + 0x32, 6, 0]);
    return buttons;
  }

  /** the preference lines: on is word 21, off 22 */
  preferences(values: [boolean, boolean, boolean, boolean]): void {
    values.forEach((on, i) => this.said.set(17 + i, format(cstr(this.g, A.prefs[i]!), word(this.far, on ? 21 : 22))));
  }

  /** 0x6800E: the hours of a rest; `full` draws the window first */
  hours(n: number, full: boolean): void {
    const at = () => (this.win.x + 1) * 8;
    if (full) {
      this.ops.push(['clear']);
      this.panel();
      this.copyWindow();
      this.ops.push(['text', this.word(0x2a), at(), this.win.y + 5, 9, 0]);
    }
    this.ops.push(['text', format(cstr(this.g, A.hours), n), at(), this.win.y + 0x14, 15, this.g.u8(A.face)]);
    this.ops.push(['copy', this.win.x + 1, this.win.y + 0x14, this.win.x + 1, this.win.y + 0x14, 0x12, 8]);
  }
}

export interface Shown { level: number; row: number; lines: boolean; count: boolean }
export const nothingShown = (): Shown => ({ level: -1, row: -1, lines: false, count: false });

/** one key of the spell window with what the program draws for it; false when the window closes */
export function windowKey(d: Draw, w: SpellWindow, shown: Shown, key: number): boolean {
  // left, right and close are turned into their buttons' codes, and a button's code shows it pressed
  const code = key === 0x5c ? (w.level ? 0x8019 + w.level : 0x8020) : key === 0x66 ? 0x801a + ((w.level + 1) % 8) : key === 0x6e ? 0x8018 : key;
  if (code & 0x8000) d.flash((code & 0x7fff) - 1);
  if (code === 0x801a + w.level) d.windowButton((code & 0x7fff) - 1, false, true, true);   // the tab it stands on stays lit
  const lv = w.level, row = w.cursor, used = d.g.u8(0x6cf2 + lv), lines = used !== 0;
  if (!spellKey(d.g, w, key)) return false;
  if (code === 0x8017) { if (lines) shown.lines = shown.count = true; }
  else if (d.g.u8(0x6cf2 + lv) !== used) { d.line(d.listed(lv, row), row, w.priest, false, true); shown.count = true; }
  d.spells(w, shown);
  return true;
}
