/**
 * The character creation screens of EOB1 as the game draws them (overlay unit 6000): every routine gives the list of
 * the game's own calls (page copies, shapes, lines of text) in order, checked against the program in
 * `__tests__/create-draw.test.ts` (`rules_oracle/create_screen.py`). Coordinates, rectangles and words are read at run
 * time from the user's EOB.EXE (`Game` for the data segment, `CreateTables` for the three tables outside it).
 *
 * Page 0 is the screen; page 2 starts as CHARGENB with a copy of the empty panel in its corner and is where a panel is
 * put together. Horizontal copy positions and widths are in cells of 8 pixels, as the game gives them.
 */
import type { Game } from './rules.ts';
import { C } from './create.ts';
import * as create from './create.ts';

/** `button`: 17 records of 9 bytes; `rects`: source rectangles of 4; `hits`: press boxes of 8 (x cells, y, w, h, key) */
export interface CreateTables { buttons: number[][]; rects: number[][]; hits: number[][] }
export type ShapeKind = 'button' | 'face' | 'anim' | 'member';
export type Op =
  | ['copy', number, number, number, number, number, number, number, number]
  | ['shape', number, ShapeKind, number, number, number]
  | ['text', number, string, number, number, number, number]
  | ['plain', number, string, number, number, number, number]
  | ['fill', number, number, number, number, number]
  | ['font', number];

export interface Ctx { g: Game; t: CreateTables; ops: Op[]; /** where text goes (DS:8115) */ page: number }
export const context = (g: Game, t: CreateTables): Ctx => ({ g, t, ops: [], page: 0 });

const A = {
  slotX: 0x5e44, slotY: 0x5e4c, boxX: 0x5e54, boxY: 0x5e5c, clearX: 0x6079, clearY: 0x607d, cursor: 0xdcb0,
  menus: 0x17f, races: 0x11ad, classes: 0x11dd, alignments: 0x1240, labels: 0x115d, faces: 0x5eac,
} as const;
const chr = (ch: number) => 0xf580 + 0xf3 * ch;
const s16 = (v: number) => (v << 16) >> 16;

export function cstr(g: Game, at: number): string {
  let s = '';
  for (let p = at; g.u8(p) && s.length < 80; p++) s += String.fromCharCode(g.u8(p));
  return s;
}
/** the few things the game's `sprintf` is asked for here */
export function format(f: string, ...args: (string | number)[]): string {
  let i = 0;
  return f.replace(/%(-?)(0?)(\d*)([sd])/g, (_, left: string, zero: string, width: string) => {
    const s = String(args[i++]);
    return left ? s.padEnd(Number(width || 0)) : s.padStart(Number(width || 0), zero ? '0' : ' ');
  });
}
const listed = (g: Game, table: number, i: number) => cstr(g, g.u16(table + 4 * i));

const copy = (c: Ctx, sx: number, sy: number, dx: number, dy: number, w: number, h: number, from: number, to: number) => c.ops.push(['copy', sx, sy, dx, dy, w, h, from, to]);
const text = (c: Ctx, s: string, x: number, y: number, fg: number, bg = 0) => c.ops.push(['text', c.page, s, x, y, fg, bg]);
const plain = (c: Ctx, s: string, x: number, y: number, fg: number, bg = 0) => c.ops.push(['plain', c.page, s, x, y, fg, bg]);
/** the panel at the right: cells 18..38, lines 64..192 */
const panelOut = (c: Ctx, sx: number, sy: number) => copy(c, sx, sy, 0x12, 0x40, 0x14, 0x80, 2, 0);
const panelBack = (c: Ctx) => copy(c, 0, 0, 0x14, 0, 0x14, 0x80, 2, 2);

/** 6000:0128: a button's frame and label, composed beside the panel and shown (`mode` 0), or left in the panel (2) */
export function button(c: Ctx, di: number, frame: number, mode: number): void {
  const b = c.t.buttons[di];
  if (!b) return;
  const r = c.t.rects[b[6]! + frame] ?? [0, 0, 0, 0];
  const dx = mode === 0 ? 0x14 : b[7]! + 2, dy = mode === 0 ? 0 : s16(b[8]! - 0x40);
  copy(c, r[0]!, r[1]!, dx, dy, r[2]!, r[3]!, 2, 2);
  if (b[2]) c.ops.push(['shape', 2, 'button', di, b[4]! + dx * 8, s16(b[5]! + dy)]);
  if (mode !== 2) copy(c, 0x14, 0, b[7]!, b[8]!, r[2]!, r[3]!, 2, 0);
}
/** 6000:037a: a button seen to go in and out */
export function press(c: Ctx, di: number): void { button(c, di, 1, 0); button(c, di, 0, 0); }

/** 6000:0504: with four made the words and the PLAY button */
export function slots(c: Ctx): void {
  const all = [0, 1, 2, 3].every(n => c.g.u8(chr(n) + C.name));
  if (all) {
    c.page = 2;
    text(c, cstr(c.g, 0x613d), 0xa8, 0x3d, 0xf);
    c.page = 0;
    copy(c, 0x15, 0x3d, 0x13, 0x7d, 0x11, 0x28, 2, 0);
  }
  button(c, all ? 0xf : 0xe, 0, 0);
}

/** 6000:05ba: the face box's name line, in the small font */
export function slotName(c: Ctx, ch: number, length: number, colour: number): void {
  const g = c.g, x = g.s16(A.slotX + 2 * ch), y = g.s16(A.slotY + 2 * ch);
  c.ops.push(['font', 1]);
  const di = (0x3c - s16(6 * length)) >> 1;
  plain(c, cstr(g, 0x618c), x, y, 0xc, 0xc);
  plain(c, cstr(g, chr(ch) + C.name), x + di, y, colour);
  c.ops.push(['font', 0]);
}

export const abilityText = (str: number, pct: number) => pct > 0 ? `${str}/${String(pct % 100).padStart(2, '0')}` : `${str}`;

/** 6000:065b: a member's sheet in the panel; `mode` is the set of buttons under it (1 keep, 2 delete, 3 editing, 4 none) */
export function sheet(c: Ctx, ch: number, mode: number): void {
  const g = c.g, o = chr(ch), v = (k: number) => g.s8(o + k);
  panelBack(c);
  c.page = 2;
  if (mode !== 4) c.ops.push(['shape', 2, 'member', ch, 0xe0, 2]);
  const centred = (s: string, y: number) => text(c, s, ((0x14 - s.length) << 2) + 0xa0, y, 0xf);
  centred(cstr(g, o + C.name), 0x23);
  centred(listed(g, A.races, v(C.sexRace)), 0x2d);
  centred(listed(g, A.classes, v(C.cls)), 0x36);
  for (let i = 8; i < 14; i++) text(c, listed(g, A.labels, i), 0xa3, i * 8, 0xf);
  text(c, cstr(g, 0x6197), 0xf8, 0x40, 0xf);
  text(c, format(cstr(g, 0x61a1), abilityText(v(0xd), v(0xf)), v(0x11), v(0x13), v(0x15), v(0x17), v(0x19)), 0xc0, 0x40, 0xf);
  text(c, format(cstr(g, 0x61b3), v(C.ac), v(C.max)), 0x118, 0x40, 0xf);
  const l = [v(C.level), v(C.level + 1), v(C.level + 2)];
  const levels = l[2]! > 0 ? 0x61c2 : l[1]! > 0 ? 0x61bc : 0x61b9;
  text(c, format(cstr(g, levels), l[0]!, l[1]!, l[2]!), 0x118, 0x50, 0xf);
  for (const di of mode === 1 ? [4, 7, 8, 6] : mode === 2 ? [0x10, 9] : mode === 3 ? [0xa, 0xb, 9] : []) button(c, di, 0, 2);
  copy(c, 0x14, 0, 0x12, 0x40, 0x14, 0x80, 2, 0);
  c.page = 0;
}

/** 6000:1224: the turning stars over the box of the member being made (10 pictures) */
export function spin(c: Ctx, ch: number, frame: number): void {
  const g = c.g, x = g.s16(A.boxX + 2 * ch), y = g.s16(A.boxY + 2 * ch);
  copy(c, ch * 4, 0x80, 0x24, 0x80, 4, 0x20, 2, 2);
  c.ops.push(['shape', 2, 'anim', frame, 0x120, 0x80]);
  copy(c, 0x24, 0x80, x >> 3, y + 1, 4, 0x20, 2, 0);
}

/** 6000:1071: the empty screen with its words */
export function prompt(c: Ctx): void {
  panelBack(c);
  c.page = 2;
  text(c, cstr(c.g, 0x61cb), 0xa8, 0x10, 0xf);
  c.page = 0;
  panelOut(c, 0x14, 0);
  slots(c);
}
/** 6000:10f6: the party is on its way */
export function entering(c: Ctx): void {
  panelBack(c);
  c.page = 2;
  text(c, cstr(c.g, 0x6207), 0xa8, 0x20, 0xf);
  c.page = 0;
  panelOut(c, 0x14, 0);
}
/** 6000:11ba: a button (from 0x31 up) or the cursor member's face in its box */
export function slotPicture(c: Ctx, n: number): void {
  if (n > 0x30) { button(c, n - 0x32, 0, 0); return; }
  const ch = c.g.u16(A.cursor);
  c.ops.push(['shape', 0, 'member', ch, c.g.s16(A.boxX + 2 * ch), c.g.s16(A.boxY + 2 * ch) + 1]);
}

// ---------------------------------------------------------------- the three lists

export interface Menu { x: number; y: number; w: number; step: number; lines: string[]; values: number[] }
/** 24ef:0154: the list's record (DS:17F + 16n), the lines a mask lets through, the highlighted one over its shadow */
export function menuOf(g: Game, n: number, strings: number, mask: number, count: number): Menu {
  const r = A.menus + 16 * n, values: number[] = [];
  for (let i = 0; values.length < count && i < 32; i++) if (mask === -1 || (mask >>> i) & 1) values.push(i);
  return {
    x: (g.u16(0xfe64) + g.u16(r)) << 3, y: g.u16(0xfe66) + g.u16(r + 2), w: g.u16(r + 4) << 3, step: g.u8(0x8101),
    lines: values.map(i => listed(g, strings, i)), values,
  };
}
export function drawMenu(c: Ctx, n: number, m: Menu, cursor: number, highlight: boolean): void {
  const g = c.g, r = A.menus + 16 * n;
  const colour = g.u16(0x8102) === 0 ? 1 : g.u16(r + 10);
  m.lines.forEach((s, i) => {
    const y = m.y + m.step * i;
    text(c, s, m.x, y, colour);
    if (i === cursor && highlight) plain(c, s, m.x, y, g.u16(r + 12));
  });
}

export function raceScreen(c: Ctx, ch: number, cursor: number, highlight: boolean): Menu {
  const g = c.g, x = g.u8(A.clearX + ch), y = g.u8(A.clearY + ch);
  c.page = 0;
  c.ops.push(['fill', x, y, x + 0x20, y + 0x21, 0xc]);
  copy(c, 0, 0, 0x12, 0x40, 0x14, 0x80, 2, 0);
  text(c, cstr(g, 0x623f), 0x93, 0x43, 9);
  const m = menuOf(g, 1, A.races, -1, g.u16(A.menus + 16 + 6));
  drawMenu(c, 1, m, cursor, highlight);
  return m;
}
/** 24ef:0107: how many of the first `n` the mask lets through */
const countBits = (n: number, mask: number) => { if (mask === -1) return n; let k = 0; for (let i = 0; i < n; i++) if ((mask >>> i) & 1) k++; return k; };
function maskedScreen(c: Ctx, title: number, n: number, strings: number, total: number, mask: number, cursor: number, highlight: boolean): Menu {
  const count = countBits(total, mask);
  copy(c, 0, 0, 0x12, 0x40, 0x14, 0x80, 2, 0);
  text(c, cstr(c.g, title), 0x93, 0x43, 9);
  button(c, 5, 0, 0);
  const m = menuOf(c.g, n, strings, mask, count);
  drawMenu(c, n, m, cursor, highlight);
  return m;
}
/** 6000:207a; the game also writes the number of lines into the list's record */
export function classScreen(c: Ctx, sexRace: number, cursor: number, highlight: boolean): Menu {
  const g = c.g, evil = [0, 1, 2, 3].some(n => g.u8(chr(n) + C.name) && g.s8(chr(n) + C.alignment) >= 6);
  const race = Math.trunc(sexRace / 2);
  const mask = (g.u32(create.MENUS.classMask + 4 * race) & (evil ? 0xfffffffb : 0xffffffff)) | 0;
  return maskedScreen(c, 0x624c, 2, A.classes, 15, mask, cursor, highlight);
}
export function alignmentScreen(c: Ctx, cls: number, cursor: number, highlight: boolean): Menu {
  const g = c.g, paladin = [0, 1, 2, 3].some(n => g.u8(chr(n) + C.name) && g.s8(chr(n) + C.cls) === 2);
  const mask = (g.u32(create.MENUS.alignmentMask + 4 * cls) & (paladin ? 0xfffffe3f : 0xffffffff)) | 0;
  return maskedScreen(c, 0x625a, 3, A.alignments, 9, mask, cursor, highlight);
}

// ---------------------------------------------------------------- the faces

/** codes the game's press routine gives: a box is 0x8000 with its number from 1; keys by the game's numbers */
export const KEY = { left: 0x5c, right: 0x66, up: 0x60, down: 0x62, box: (i: number) => 0x8001 + i } as const;
export interface Faces { ch: number; first: number; hl: number; shown: number[] }
export const FACE_COUNT = 0x2c;
/** 6000:0d5b: the next face from `face` that suits the sex and is nobody's */
export function nextFace(g: Game, face: number, sex: number, dir: number): number {
  let si = face < 0 ? FACE_COUNT - 1 : face;
  si %= FACE_COUNT;
  for (let guard = 0; guard < 2 * FACE_COUNT; guard++) {
    const taken = [0, 1, 2, 3].some(n => g.u8(chr(n) + C.name) && g.s8(A.faces + n) === si) || (sex !== 0 && si < 0x1a) || (sex === 0 && si > 0x1c);
    if (!taken) break;
    si += dir;
    if (si < 0) si = FACE_COUNT - 1;
    si %= FACE_COUNT;
  }
  return si;
}
function showFaces(c: Ctx, s: Faces, sex: number): void {
  let al = s.first;
  for (let i = 0; i < 4; i++) {
    s.shown[i] = al;
    c.ops.push(['shape', 0, 'face', al, i * 32 + 0xb0, 0x42]);
    al = nextFace(c.g, al + 1, sex, 1);
  }
}
/** 6000:0a5e up to its first press; `sex` is DS:FC8A */
export function openFaces(c: Ctx, ch: number, sex: number): Faces {
  sheet(c, ch, 4);
  button(c, 0xc, 0, 0);
  button(c, 0xd, 0, 0);
  const s: Faces = { ch, first: nextFace(c.g, sex ? 0x1a : 0, sex, 1), hl: 1, shown: [0, 0, 0, 0] };
  showFaces(c, s, sex);
  return s;
}
/**
 * One press or key. `keys` is the game's highlight mode (DS:814A): an arrow then moves the mark before it moves the
 * row. True once a face is taken (the sheet with its buttons follows).
 */
export function facesInput(c: Ctx, s: Faces, sex: number, code: number, keys: boolean): boolean {
  const g = c.g;
  const left = code === KEY.left || code === 0x8001, right = code === KEY.right || code === 0x8002;
  if (left || right) {
    press(c, left ? 0xc : 0xd);
    if (left ? s.hl === 0 || !keys : s.hl === 3 || !keys) {
      s.first = nextFace(g, s.first + (left ? -1 : 1), sex, left ? -1 : 1);
    } else s.hl += left ? -1 : 1;
    showFaces(c, s, sex);
    return false;
  }
  if (code < 0x8003 || code > 0x8006) return false;
  const face = s.shown[code - 0x8003]!;
  g.w8(A.faces + g.u16(A.cursor), face);
  g.w8(chr(g.u16(A.cursor)) + C.portrait, face);
  sheet(c, s.ch, 1);
  return true;
}

// ---------------------------------------------------------------- changing the rolled numbers

/** 6000:135d and its caller 6000:1add */
export interface Editor { ch: number; field: number }
const fieldAt = (ch: number, field: number) => chr(ch) + (field === 0 ? 0xd : field === 6 ? C.hp : 0x11 + 2 * (field - 1));
const PCT = 0xf;
/** 6000:135d, entering the hit points: their limits take the seventh words of the two ability tables */
function setHitLimits(g: Game, ch: number): void {
  const o = chr(ch), v = (k: number) => g.s8(o + k);
  const l = create.hitLimits(g, v(C.cls), v(0x17), [v(C.level), v(C.level + 1), v(C.level + 2)]);
  g.w16(0xdca4, l.max);
  g.w16(0xdd10, l.min);
}
/** the three ways the value is written: on reaching a field, after a change, on leaving it */
const FORMATS = { enter: [0x6227, 0x622a], change: [0x622d, 0x6230], leave: [0x6239, 0x623c] } as const;
const fieldText = (c: Ctx, e: Editor, when: keyof typeof FORMATS) => {
  const g = c.g, v = g.s8(fieldAt(e.ch, e.field)), [str, num] = FORMATS[when];
  return e.field === 0 ? format(cstr(g, str), abilityText(v, g.s8(chr(e.ch) + PCT))) : format(cstr(g, num), v);
};
const row = (c: Ctx, e: Editor) => { const h = c.t.hits[0x1f + e.field]!; return { x: h[0]! * 8, y: h[1]!, h: h[3]! }; };
function drawValue(c: Ctx, e: Editor, s: string): void {
  const r = row(c, e), cell = (r.x + 0x20) >> 3;
  copy(c, cell - 0x12, r.y - 0x40, cell, r.y, 5, r.h, 2, 0);
  text(c, s, r.x + 0x20, r.y, 6);
}
function enterField(c: Ctx, e: Editor): void {
  sheet(c, e.ch, 3);
  if (e.field === 6) setHitLimits(c.g, e.ch);
  drawValue(c, e, fieldText(c, e, 'enter'));
}
/** 6000:1add: the sheet with +, - and OK, the first ability marked */
export function openEditor(c: Ctx, ch: number): Editor {
  sheet(c, ch, 3);
  const e: Editor = { ch, field: 0 };
  enterField(c, e);
  return e;
}
/** a press in the editor (6000:135d); false when it is closed */
export function editorInput(c: Ctx, e: Editor, code: number): boolean {
  const g = c.g, o = chr(e.ch), at = fieldAt(e.ch, e.field);
  let moved: number | null = null, closed = false, value = g.s8(at), pct = e.field === 0 ? g.s8(o + PCT) : 0;
  if (code === KEY.up || code === KEY.down) moved = (e.field + (code === KEY.up ? -1 : 1)) % 7;
  else if ([0x66, 0x0d, 0x6a, 0x8008].includes(code)) { press(c, 0xa); value++; }
  else if ([0x0c, 0x5c, 0x69, 0x8009].includes(code)) { press(c, 0xb); value--; }
  else if ([0x61, 0x6e, 0x800a].includes(code)) { press(c, 9); closed = true; }
  else if (code & 0x8000) {                                    // only a press names a field
    const n = (code & 0xff) - 1;
    if (n !== e.field) moved = n;
  }
  if (value !== g.s8(at)) {
    const MIN = 0xdd04, MAX = 0xdc98;
    const clamp = (v: number, lo: number, hi: number) => { const up = lo >= v ? lo : v; return hi <= up ? hi : up; };
    if (e.field === 0) {
      while (value > 18) { value--; pct++; }
      while (pct > 0 && value < 18) { value++; pct--; }
      value = clamp(value, g.s16(MIN), g.u8(MAX));
      g.w8(at, value);
      if (value < 18 || g.s16(MAX) < 19) pct = 0;
      if (pct > 100) pct = 100;
      g.w8(o + PCT, pct);
    } else {
      value = clamp(value, g.s16(MIN + 2 * e.field), g.s16(MAX + 2 * e.field));
      g.w8(at, value);
      if (e.field === 6) g.w8(o + C.max, value);
    }
    drawValue(c, e, fieldText(c, e, 'change'));
    if (e.field === 4) {                                       // a new constitution moves the hit points into their range
      const old = g.s8(o + C.hp);
      setHitLimits(g, e.ch);
      let n = Math.max(old, g.s16(0xdd10));
      g.w8(o + C.max, n); g.w8(o + C.hp, n);
      n = Math.min(g.s8(o + C.hp), g.s16(0xdca4));
      g.w8(o + C.max, n); g.w8(o + C.hp, n);
      if (g.s8(o + C.hp) !== old) {
        copy(c, 0x0f, 0x48, 0x21, 0x88, 5, 8, 2, 0);
        text(c, format(cstr(g, 0x6233), g.s8(o + C.hp)), 0x108, 0x88, 0xf);
      }
    }
    if (e.field === 3) {
      const old = g.s8(o + C.ac);
      g.w8(o + C.ac, g.u8(0x349e + 2 * value) + 10);
      if (g.s8(o + C.ac) !== old) {
        copy(c, 0x0f, 0x40, 0x21, 0x80, 5, 8, 2, 0);
        text(c, format(cstr(g, 0x6236), g.s8(o + C.ac)), 0x108, 0x80, 0xf);
      }
    }
    return true;
  }
  if (moved === null && !closed) return true;
  const r = row(c, e);
  c.page = 0;
  plain(c, fieldText(c, e, 'leave'), (r.x + 0x20) << 3, r.y, 0xf);
  sheet(c, e.ch, 3);
  if (closed) { sheet(c, e.ch, 1); return false; }
  e.field = moved! < 0 ? 6 : moved! % 7;
  enterField(c, e);
  return true;
}

// ---------------------------------------------------------------- the screens as they stand (for a redraw)

export function facesPicture(c: Ctx, s: Faces): void {
  sheet(c, s.ch, 4);
  button(c, 0xc, 0, 0);
  button(c, 0xd, 0, 0);
  s.shown.forEach((n, i) => c.ops.push(['shape', 0, 'face', n, i * 32 + 0xb0, 0x42]));
}
export function editorPicture(c: Ctx, e: Editor): void {
  sheet(c, e.ch, 3);
  drawValue(c, e, fieldText(c, e, 'enter'));
}
