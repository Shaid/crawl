/**
 * What `START.EXE` draws for the party panel and the character page (0x29B09 and what it calls; the slot drawer
 * 0x1D586), as a list of its drawing calls. Positions, colours and words are read from the data segment. Checked
 * against the program under Unicorn (`rules_oracle/party.py`); nothing compares pixels.
 */
import type { Game } from '../eotb/rules.ts';
import { count } from './items.ts';
import { handUsable, memberAt, P, present, slotAt } from './party.ts';
import { B } from './remake/rules.ts';

/** a shape the program holds by a far pointer */
export type ShapeRef = { kind: 'portrait'; member: number } | { kind: 'skull' | 'down' | 'disabled' | 'splat' }
  | { kind: 'icon'; icon: number };
export type DrawCall =
  | { op: 'blit'; args: number[] }                      // source column, y; target column, y; width in columns, height; pages
  | { op: 'text'; text: string; x: number; y: number; color: number; bg: number; shadow?: boolean }
  | { op: 'num'; value: number; x: number; y: number; color: number; bg: number }
  | { op: 'shape'; shape: ShapeRef; x: number; y: number }
  | { op: 'tint'; which: 'magic' | 'poison' | 'stone' | 'detect' }
  | { op: 'frame'; x1: number; y1: number; x2: number; y2: number; top: number; bottom: number; fill: number }
  | { op: 'fill' | 'line' | 'box'; x1: number; y1: number; x2: number; y2: number; color: number };

const D = {
  white: 0xe606, dark: 0xeef0, light: 0xe5c2, barBg: 0x6d80, pageBg: 0x6d81, barMode: 0xe4c5, page: 0x62a5, detect: 0x6ddc, luck: 0x6e28,
  swapping: 0x5dcd, hp: 0x5d98, hpOf: 0x5d9b, hpColors: 0x5d62, foodColors: 0x5d6f, hpX: 0x5d6a, hpY: 0x5d6c, portraitX: 0x5d72,
  portraitY: 0x5d74, handX: 0x5d77, handY: 0x5d79, boxBlitX: 0x5d91, boxScreenX: 0x5d93, boxY: 0x5d95, fills: 0x5d7f,
  border: 0x5d65, slotX: 0x2127, slotY: 0x215d, slotType: 0x3702, slotSize: 0x371d, dead: 0x5dd6, unconscious: 0x5ddb, slow: 0x5de7,
  poisoned: 0x5df5, paralyzed: 0x5dfe, stone: 0x5e08, info: 0x5e12, armor: 0x5e21, exp: 0x5e2d, lvl: 0x5e31, classNames: 0x1f46,
  alignments: 0x1fa9, races: 0x1f16, abilities: 0x1efe, levelNames: 0x1f82, classList: 0x3262, strWith: 0x34f6, strPlain: 0x34fe,
} as const;

export function string(g: Game, at: number, max = 80): string {
  let t = '';
  for (let i = at; g.u8(i) && t.length < max; i++) t += String.fromCharCode(g.u8(i));
  return t;
}
/** a word of the program's table of far pointers: the text it points at (in the data segment) */
const listed = (g: Game, table: number, i: number) => string(g, g.u16(table + 4 * i));
const byte = (g: Game, a: number) => g.u8(a);

export class Painter {
  out: DrawCall[] = [];
  /** the program's current drawing page: 0 the screen, 2 the page things are composed on */
  private page = 0;
  private g: Game;
  constructor(g: Game) { this.g = g; this.page = g.u8(D.page); }

  private text(text: string, x: number, y: number, color: number, bg: number, shadow = false): void {
    this.out.push(shadow ? { op: 'text', text, x, y, color, bg, shadow } : { op: 'text', text, x, y, color, bg });
  }
  private num(value: number, x: number, y: number, color: number, bg: number): void { this.out.push({ op: 'num', value, x, y, color, bg }); }
  private shape(shape: ShapeRef, x: number, y: number): void { this.out.push({ op: 'shape', shape, x, y }); }
  private fill(x1: number, y1: number, x2: number, y2: number, color: number): void { this.out.push({ op: 'fill', x1, y1, x2, y2, color }); }
  private frame(x1: number, y1: number, x2: number, y2: number, top: number, bottom: number, fill: number): void {
    this.out.push({ op: 'frame', x1, y1, x2, y2, top, bottom, fill });
  }

  /** 0x29B09: one member's box, or, with a page open, the page of the current member */
  member(c: number): void {
    const g = this.g;
    if (!present(g, c)) return;
    const m = memberAt(c), disabled = g.u8(m + 1) & 0xe, nameColor = disabled ? 8 : 0xc, titleColor = disabled ? 6 : 0xf;
    const view = g.u8(P.view), name = string(g, m + 2, 10);
    if (view === 0) {
      const col = byte(g, D.boxBlitX + (c & 1)), y = byte(g, D.boxY + (c >> 1)), x = col * 8;
      this.out.push({ op: 'blit', args: [0x16, 0xa8, col, y, 8, 0x18, 2, 2] }, { op: 'blit', args: [0x1e, 0xa8, col, y + 0x18, 8, 0x1a, 2, 2] });
      const was = this.page;
      this.page = 2;
      if (g.s8(P.swap) === c) this.text(string(g, D.swapping), x + 2, y + 2, 8, g.u8(D.white));
      else this.text(name, x + 2, y + 2, nameColor, g.u8(D.white));
      this.portrait(c);
      this.hand(c, 0);
      this.hand(c, 1);
      this.hitPoints(c);
      if (present(g, c, 2)) this.border(c);
      const damage = g.u8(m + 0x14d);
      if (g.s8(m + 0x14d) > 0) {
        this.shape({ kind: 'splat' }, x + 0xd, y + 0x1e);
        this.text(String(damage), x + 0x22 - 3 * String(damage).length, y + 0x2a, 0xf, 0);
      }
      this.page = was;
      if (!was) this.out.push({ op: 'blit', args: [col, y, byte(g, D.boxScreenX + (c & 1)), y, 8, 0x32, 2, 0] });
      return;
    }
    if (view > 2 || g.u8(P.current) !== c) return;
    this.out.push({ op: 'blit', args: [0x16, 0, 0, 0, 0x12, 0xa8, 2, 2] });
    this.page = 2;
    this.portrait(c);
    this.text(name, 0xdb, 6, titleColor, g.u8(D.white), true);
    this.hitPoints(c);
    this.food(c);
    if (view === 1) this.carried(c);
    else this.figures(c);
    this.page = 0;
    this.out.push({ op: 'blit', args: [0x16, 0, 0x16, 0, 0x12, 0xa8, 2, 0] }, { op: 'blit', args: [0, 0, 0x16, 0, 0x12, 0xa8, 2, 2] });
  }

  /** 0x29C1C: the box's edge; spells on the member or the party colour it, two kinds of them in dashes */
  private border(c: number): void {
    const g = this.g, m = memberAt(c), party = g.u32(D.detect) >>> 0, first = party & 0x20000 ? 4 : 6;
    const x = byte(g, D.border + (c & 1)) + (this.page ? 0 : 0xb0), y = byte(g, D.border + 2 + (c >> 1));
    const a = !!(g.u16(m + 0x149) & 0x4818 || g.u8(m + 0x145) || g.u8(m + 0x146) || party & 0x20000);
    const b = !!(g.u16(m + 0x14b) & 1 || g.u16(m + 0x149) & 0x3000 || party & 0x8420);
    const line = (x1: number, y1: number, x2: number, y2: number, color: number) => this.out.push({ op: 'line', x1, y1, x2, y2, color });
    if (!a && !b) {
      line(x, y, x + 0x3e, y, g.u8(D.dark));
      line(x, y + 0x31, x + 0x3e, y + 0x31, g.u8(D.light));
      line(x - 1, y, x - 1, y + 0x32, 0xc);
      line(x + 0x3f, y, x + 0x3f, y + 0x32, 0xc);
      return;
    }
    if (!a || !b) { this.out.push({ op: 'box', x1: x, y1: y, x2: x + 0x3f, y2: y + 0x31, color: a ? first : 5 }); return; }
    for (let i = x; i < x + 0x40; i += 0x10) {
      line(i, y, i + 7, y, first);
      line(i + 8, y + 0x31, i + 0xf, y + 0x31, first);
      line(i + 8, y, i + 0xf, y, 5);
      line(i, y + 0x31, i + 7, y + 0x31, 5);
    }
    for (let j = y; j < y + 0x2f; j += 0xc) {
      line(x, j + 1, x, j + 6, 5);
      line(x + 0x3f, j + 7, x + 0x3f, j + 0xc, 5);
      line(x, j + 7, x, j + 0xc, first);
      line(x + 0x3f, j + 1, x + 0x3f, j + 6, first);
    }
  }

  private portrait(c: number): void {
    const g = this.g, m = memberAt(c), view = g.u8(P.view);
    let x = 0xb5, y = 3;
    if (!view) {
      x = byte(g, D.portraitX + (c & 1)) + (this.page ? 0 : 0xb0);
      y = byte(g, D.portraitY + (c >> 1));
    }
    const hp = g.s16(m + 0x1b), flags = g.u8(m + 1), magic = g.u16(m + 0x149) & 0x140;
    if (hp === -10) { this.shape({ kind: 'skull' }, x, y); return; }
    if (magic) this.out.push({ op: 'tint', which: 'magic' });
    if (flags & 2) this.out.push({ op: 'tint', which: 'poison' });
    if (flags & 8) this.out.push({ op: 'tint', which: 'stone' });
    this.shape({ kind: 'portrait', member: c }, x, y);
    if (hp < 1) this.shape({ kind: 'down' }, x, y);
  }

  private hand(c: number, h: number): void {
    const g = this.g, m = memberAt(c);
    const x = byte(g, D.handX + (c & 1)) + (this.page ? 0 : 0xb0), y = byte(g, D.handY + (c & 6) + h), item = g.u16(slotAt(c, h));
    this.frame(x, y, x + 0x1e, y + 0xf, g.u8(D.dark), g.u8(D.light), g.u8(D.white));
    const mark = g.u8(m + 0x14e + h);
    if (mark) g.call('skip:hit marks');                     // combat is not in the remake
    else if (item) this.icon(item, x + 8, y);
    else this.shape({ kind: 'icon', icon: h === 0 && g.u16(D.luck) & 0x8000 ? 103 : 85 + h }, x + 8, y);       // empty hands are icons too
    if (!(g.u8(m + 0x20) & (1 << h)) && handUsable(g, c, h) && g.s16(m + 0x1b) > 0 && !(g.u8(m + 1) & 0xc)) return;
    this.shape({ kind: 'disabled' }, x, y);
  }

  private icon(item: number, x: number, y: number): void {
    const g = this.g, r = B.items + 14 * item, detect = g.u16(D.detect) & 2 && g.u8(r + 2) & 0x80;
    if (detect) this.out.push({ op: 'tint', which: 'detect' });
    this.shape({ kind: 'icon', icon: g.u8(r + 3) }, x, y);
  }

  private bar(x: number, y: number, v: number, max: number, w: number, h: number, color: number, bg: number): void {
    if (max < 1) return;
    v = Math.min(Math.max(v, 0), max);
    let len = Math.trunc((w * v) / max);
    if (len <= 0 && v > 0) len = 1;
    h--;
    const g = this.g;
    this.frame(x - 1, y - 1, x + w + 1, y + h + 1, g.u8(D.light), g.u8(D.dark), 0xffff);
    if (len > 0) this.fill(x, y, x + len, y + h, color);
    if (len < w) this.fill(x + len, y, x + w, y + h, bg);
  }

  private hitPoints(c: number): void {
    const g = this.g, m = memberAt(c), view = g.u8(P.view);
    if (view && g.u8(P.current) !== c) return;
    let x = 0xfa, y = 0x10, w = 0x33, h = 5;
    if (!view) {
      x = byte(g, D.hpX + (c & 1)) + (this.page ? 0 : 0xb0);
      y = byte(g, D.hpY + (c >> 1));
      w = 0x26;
      h = 3;
    }
    const hp = g.s16(m + 0x1b), most = g.s16(m + 0x1d);
    if (g.u8(D.barMode)) {
      const v = hp + 10, max = most + 10;
      let k = Math.trunc(max / 3) > v ? 1 : 0;
      if (v <= 10) k = 2;
      if (!view) this.text(string(g, D.hp), x - 13, y - 1, 0xc, g.u8(D.white));
      this.bar(x, y, v, max, w, h, byte(g, D.hpColors + k), g.u8(D.barBg));
      return;
    }
    const s = format(string(g, D.hpOf), [hp, most]);
    this.text(s, view ? x : x - 13, view ? y : y - 1, 0xc, g.u8(D.white));
  }

  private food(c: number): void {
    const g = this.g, m = memberAt(c);
    if (!g.u8(P.view) || !(g.u8(m + 1) & 1) || g.u8(P.current) !== c) return;
    const food = g.u8(m + 0x25), k = food < 0x14 ? 2 : food < 0x21 ? 1 : 0;
    this.bar(0xfa, 0x19, food, 100, 0x33, 5, byte(g, D.foodColors + k), g.u8(D.barBg));
  }

  /** the carried things: a word about the member's state, the 27 places */
  private carried(c: number): void {
    const g = this.g, m = memberAt(c), hp = g.s16(m + 0x1b), flags = g.u8(m + 1), bg = g.u8(D.pageBg);
    const say = (at: number, x: number) => this.text(string(g, at), x, 0x9e, 6, bg, true);
    if (hp === -10) say(D.dead, 0xf7);
    else if (((hp + 9) & 0xffff) < 10) say(D.unconscious, 0xe2);
    else if (flags & 2 && g.u16(m + 0x149) & 0x2000) say(D.slow, 0xdc);
    else if (flags & 2) say(D.poisoned, 0xeb);
    else if (flags & 4) say(D.paralyzed, 0xe8);
    else if (flags & 8) say(D.stone, 0xe8);
    for (let s = 0; s < 27; s++) this.slot(s, false);
    this.slot(16, true);
    this.slot(g.u8(0xe5a4), true);                             // the keyboard's chosen place
  }

  /** 0x1D586: one place; `back` also paints its frame */
  private slot(s: number, back: boolean): void {
    const g = this.g, c = g.u8(P.current), item = g.u16(slotAt(c, s)), type = byte(g, D.slotType + s);
    const x = g.u16(D.slotX + 2 * s), y = byte(g, D.slotY + s);
    if (back) {
      const size = byte(g, D.slotSize + type);
      this.frame(x - 1, y - 1, x + size, y + size, g.u8(D.dark), g.u8(D.light), type === 1 ? 0xffff : g.u8(D.white));
      if (type === 1) {
        this.fill(0xe3, 0x41, 0xee, 0x45, 0xc);
        const n = count(g, slotAt(c, 16), 0xffff, 0xffff, 1, 1);
        this.num(n, n < 10 ? 0xe9 : 0xe3, 0x41, 0xf, 0);
      }
    }
    if (item && type !== 1) this.icon(item, type === 2 ? x - 4 : x, type === 2 ? y - 4 : y);
  }

  /** view 2 */
  private figures(c: number): void {
    const g = this.g, m = memberAt(c), bg = g.u8(D.pageBg);
    for (let i = 0; i < 3; i++) this.fill(g.u16(D.fills + 2 * i), byte(g, D.fills + 6 + i), g.u16(D.fills + 9 + 2 * i), byte(g, D.fills + 15 + i), bg);
    const line = (text: string, x: number, y: number, color = 0xc) => this.text(text, x, y, color, bg);
    this.text(string(g, D.info), 0xb7, 0x2a, 0xf, bg, true);
    line(listed(g, D.classNames, byte(g, m + 0x22)), 0xb7, 0x37);
    line(listed(g, D.alignments, byte(g, m + 0x23)), 0xb7, 0x3e);
    line(listed(g, D.races, byte(g, m + 0x21)), 0xb7, 0x45);
    for (let i = 0; i < 6; i++) line(listed(g, D.abilities, i), 0xb7, 0x52 + 7 * i);
    line(string(g, D.armor), 0xb7, 0x7c);
    line(string(g, D.exp), 0xef, 0x8a);
    line(string(g, D.lvl), 0x116, 0x8a);
    line(strength(g, g.s8(m + 0x0d), g.s8(m + 0x0f)), 0x113, 0x52, 0xf);
    [0x11, 0x13, 0x15, 0x17, 0x19, 0x1f].forEach((o, i) => this.num(g.s8(m + o), 0x113, 0x59 + 7 * i, 0xf, bg));
    const cls = g.s8(m + 0x22);
    for (let i = 0; i < 3; i++) {
      const one = g.s8(D.classList + 3 * cls + i);
      if (one === -1) continue;
      const y = 0x91 + 7 * i, xp = g.u32(m + 0x29 + 4 * i) >>> 0, level = g.s8(m + 0x26 + i);
      line(listed(g, D.levelNames, one), 0xb7, y);
      this.num(xp, 0xf7 - 3 * String(xp).length, y, 0xf, bg);
      this.num(level, 0x11e - 3 * String(level).length, y, 0xf, bg);
    }
  }
}

/** the program's `sprintf` for the few forms these formats use */
export function format(f: string, values: number[]): string {
  let i = 0;
  return f.replace(/%(-)?(0)?(\d*)(?:\.(\d+))?l?[diu]/g, (_, left, zero, width, digits) => {
    const v = values[i++] ?? 0;
    let s = String(Math.abs(v));
    if (digits) s = s.padStart(Number(digits), '0');
    if (v < 0) s = '-' + s;
    const w = Number(width || 0);
    return left ? s.padEnd(w, ' ') : s.padStart(w, zero ? '0' : ' ');
  });
}

/** 0x1B9FC (1B54:04C6): strength and its percent */
export function strength(g: Game, value: number, percent: number): string {
  if (percent > 0) return format(string(g, D.strWith), [value, percent === 100 ? 0 : percent]);
  return format(string(g, D.strPlain), [value]);
}
