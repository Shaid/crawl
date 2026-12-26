/**
 * The character maker's screens (`CHARGEN/CHGEN.EXE`): each routine gives the list of the program's own drawing calls,
 * compared with them under Unicorn (`../chargen_oracle/screens.py`). Words, places and tables are read at run time from
 * the user's program. The routines follow EOB2's (`../../eotb2/create-draw.ts`, the same unit in another program); the
 * addresses, the faces and the portraits differ, so this is its own copy. Page 0 is the screen; page 2 holds
 * CHARGENB.CPS with a copy of the empty panel in its corner. Copy places and widths are in cells of 8 pixels.
 */
import { C, DS, type Maker } from './chargen.ts';

/** `buttons`: 17 records of 9 bytes; `rects`: source rectangles of 4; `hits`: press boxes (x cells, y, w, h, key) */
export interface ScreenTables { buttons: number[][]; rects: number[][]; hits: number[][] }
export type Op =
  | ['copy', number, number, number, number, number, number, number, number]
  | ['shape', number, 'button' | 'anim', number, number, number]
  | ['face', number, number, number, number]
  | ['text', number, string, number, number, number, number]
  | ['plain', number, string, number, number, number, number]
  | ['fill', number, number, number, number, number]
  | ['font', number];
export interface Ctx { g: Maker; t: ScreenTables; ops: Op[]; /** where text goes (DS:1E97) */ page: number }
export const context = (g: Maker, t: ScreenTables): Ctx => ({ g, t, ops: [], page: 0 });

/** data segment addresses */
export const A = {
  nameX: 0x94, nameY: 0x9c, boxX: 0xa4, boxY: 0xac, male: 0xb4, female: 0xdb, clearX: 0x306, clearY: 0x30a, windows: 0x69c,
  labels: 0x866, races: 0x8b6, classes: 0x8e6, alignments: 0x949, menus: 0x7cc, fontWidth: 0x1e7a, fontHeight: 0x1e7b,
  colours: 0x1e7c, marks: 0x197a, keys: 0x258d, sex: 0x25fc, window: 0xaa70, maxHp: 0x6134, leastHp: 0x6154,
} as const;
const s16 = (v: number) => (v << 16) >> 16;

export function cstr(g: Maker, at: number): string {
  let s = '';
  for (let p = at; g.u8(p) && s.length < 90; p++) s += String.fromCharCode(g.u8(p));
  return s;
}
/** the few things the program's `sprintf` is asked for here */
export function format(f: string, ...args: (string | number)[]): string {
  let i = 0;
  return f.replace(/%(-?)(0?)(\d*)([sd])/g, (_, left: string, zero: string, width: string) => {
    const s = String(args[i++]);
    return left ? s.padEnd(Number(width || 0)) : s.padStart(Number(width || 0), zero ? '0' : ' ');
  });
}
const listed = (g: Maker, table: number, i: number) => cstr(g, g.u16(table + 4 * i));
export const named = (g: Maker, c: number) => g.u8(g.at(c) + C.name) !== 0;
const WIS = 0x13, DEX = 0x15, CHA = 0x19;

const copy = (c: Ctx, sx: number, sy: number, dx: number, dy: number, w: number, h: number, from: number, to: number) => { c.ops.push(['copy', sx, sy, dx, dy, w, h, from, to]); };
const text = (c: Ctx, s: string, x: number, y: number, fg: number, bg = 0) => { c.ops.push(['text', c.page, s, x, y, fg, bg]); };
const plain = (c: Ctx, s: string, x: number, y: number, fg: number, bg = 0) => { c.ops.push(['plain', c.page, s, x, y, fg, bg]); };
const panelBack = (c: Ctx) => copy(c, 0, 0, 0x14, 0, 0x14, 0x80, 2, 2);
const panelShow = (c: Ctx) => copy(c, 0x14, 0, 0x12, 0x40, 0x14, 0x80, 2, 0);

/** 6000:0191: a button's frame and label; `mode` 0 composed beside the panel and shown, 2 left in the panel */
export function button(c: Ctx, di: number, frame: number, mode: number): void {
  const b = c.t.buttons[di];
  if (di >= 17 || !b) return;
  const r = c.t.rects[b[6]! + frame] ?? [0, 0, 0, 0];
  const dx = mode === 0 ? 0x14 : b[7]! + 2, dy = mode === 0 ? 0 : s16(b[8]! - 0x40);
  copy(c, r[0]!, r[1]!, dx, dy, r[2]!, r[3]!, 2, 2);
  if (b[2]) c.ops.push(['shape', 2, 'button', di, b[4]! + dx * 8, s16(b[5]! + dy)]);
  if (mode !== 2) copy(c, 0x14, 0, b[7]!, b[8]!, r[2]!, r[3]!, 2, 0);
}
/** 6000:03e1 */
export function press(c: Ctx, di: number): void { button(c, di, 1, 0); button(c, di, 0, 0); }

/** 6000:0578: with four made the words and the button that begins */
export function slots(c: Ctx): void {
  const all = [0, 1, 2, 3].every(n => named(c.g, n));
  if (all) {
    c.page = 2;
    text(c, cstr(c.g, 0x362), 0xa8, 0x3d, 0xf);
    c.page = 0;
    copy(c, 0x15, 0x3d, 0x13, 0x7d, 0x11, 0x28, 2, 0);
  }
  button(c, all ? 0xf : 0xe, 0, 0);
}

/** 6000:0635: the name under a face box, in the small font */
export function slotName(c: Ctx, ch: number, length: number, colour: number): void {
  const g = c.g, x = g.s16(A.nameX + 2 * ch), y = g.s16(A.nameY + 2 * ch);
  c.ops.push(['font', 1]);
  const di = s16(0x3c - s16(g.s8(A.fontWidth) * length)) >> 1;
  plain(c, cstr(g, 0x3b1), x, y, 0xc, 0xc);
  plain(c, cstr(g, g.at(ch) + C.name), x + di, y, colour);
  c.ops.push(['font', 0]);
}

/** 1b519 */
export const abilityText = (g: Maker, str: number, pct: number) => (pct > 0 ? format(cstr(g, 0x1934), str, pct === 100 ? 0 : pct) : format(cstr(g, 0x193c), str));

/** 6000:06d9: a member's sheet in the panel; `mode` is the set of buttons under it (1 keep, 2 delete, 3 editing, 4 none) */
export function sheet(c: Ctx, ch: number, mode: number): void {
  const g = c.g, o = g.at(ch), v = (k: number) => g.s8(o + k);
  panelBack(c);
  c.page = 2;
  if (mode !== 4) c.ops.push(['face', 2, v(C.portrait), 0xe0, 2]);
  const centred = (s: string, y: number) => text(c, s, s16((0x14 - s.length) << 2) + 0xa0, y, 0xf);
  centred(cstr(g, o + C.name), 0x23);
  centred(listed(g, A.races, v(C.sexRace)), 0x2d);
  centred(listed(g, A.classes, v(C.cls)), 0x36);
  for (let i = 8; i < 14; i++) text(c, listed(g, A.labels, i), 0xa3, i * 8, 0xf);
  text(c, cstr(g, 0x3bc), 0xf8, 0x40, 0xf);
  text(c, format(cstr(g, 0x3c6), abilityText(g, v(C.str), v(C.strPercent)), v(C.int), v(WIS), v(DEX), v(C.con), v(CHA)), 0xc0, 0x40, 0xf);
  text(c, format(cstr(g, 0x3d8), v(C.ac), g.s16(o + C.hpMax)), 0x118, 0x40, 0xf);
  const l = [v(C.level), v(C.level + 1), v(C.level + 2)];
  text(c, format(cstr(g, l[2]! > 0 ? 0x3e7 : l[1]! > 0 ? 0x3e1 : 0x3de), l[0]!, l[1]!, l[2]!), 0x118, 0x50, 0xf);
  for (const di of mode === 1 ? [4, 7, 8, 6] : mode === 2 ? [0x10, 9] : mode === 3 ? [0xa, 0xb, 9] : []) button(c, di, 0, 2);
  panelShow(c);
  c.page = 0;
}

/** 6000:11a6: the turning stars over the box of the member being made */
export function spin(c: Ctx, ch: number, frame: number): void {
  const g = c.g, x = g.s16(A.boxX + 2 * ch), y = g.s16(A.boxY + 2 * ch);
  copy(c, ch * 4, 0x80, 0x24, 0x80, 4, 0x20, 2, 2);
  c.ops.push(['shape', 2, 'anim', frame, 0x120, 0x80]);
  copy(c, 0x24, 0x80, x >> 3, y + 1, 4, 0x20, 2, 0);
}

/** 6000:1065: the panel with the instruction, then the buttons under it */
export function prompt(c: Ctx): void {
  panelBack(c);
  c.page = 2;
  text(c, cstr(c.g, 0x3f0), 0xa8, 0x10, 0xf);
  c.page = 0;
  panelShow(c);
  slots(c);
}
/** 6000:113d: a button (from 0x31 up) or the face of the member at the cursor in its box */
export function slotPicture(c: Ctx, n: number): void {
  if (n > 0x30) { button(c, n - 0x32, 0, 0); return; }
  const g = c.g, ch = g.u16(DS.member);
  c.ops.push(['face', 0, g.s8(g.at(ch) + C.portrait), g.s16(A.boxX + 2 * ch), g.s16(A.boxY + 2 * ch) + 1]);
}

// ---------------------------------------------------------------- the three lists

export interface Menu { x: number; y: number; w: number; step: number; lines: string[]; values: number[] }
/** the list's record (16 bytes: x, y, width, lines, cursor, colour, mark colour), placed from text window 2 */
export function menuOf(g: Maker, n: number, strings: number, mask: number, count: number): Menu {
  const r = A.menus + 16 * n, w = A.window, values: number[] = [];
  for (let i = 0; values.length < count && i < 32; i++) if (mask === -1 || (mask >>> i) & 1) values.push(i);
  return { x: (g.u16(w) + g.u16(r)) << 3, y: g.u16(w + 2) + g.u16(r + 2), w: g.u16(r + 4) << 3, step: g.s8(A.fontHeight), values, lines: values.map(i => listed(g, strings, i)) };
}
/** 1b9ff: every line, the marked one over its shadow when the list is worked by keys */
export function drawMenu(c: Ctx, n: number, m: Menu, cursor: number): void {
  const g = c.g, r = A.menus + 16 * n, colour = g.u16(A.colours) === 0 ? 1 : g.u16(r + 10);
  const marked = g.u16(A.marks) === 0 && g.u8(A.keys) !== 0;
  m.lines.forEach((s, i) => {
    const y = m.y + m.step * i;
    text(c, s, m.x, y, colour);
    if (i === cursor && marked) plain(c, s, m.x, y, g.u16(r + 12));
  });
}
const countBits = (n: number, mask: number) => { let k = 0; for (let i = 0; i < n; i++) if (mask === -1 || (mask >>> i) & 1) k++; return k; };

/** 6000:1f0f: the race list; the member's box is wiped */
export function raceScreen(c: Ctx, ch: number): Menu {
  const g = c.g, x = g.u8(A.clearX + ch), y = g.u8(A.clearY + ch);
  c.page = 0;
  c.ops.push(['fill', x, y, x + 0x20, y + 0x21, 0xc]);
  copy(c, 0, 0, 0x12, 0x40, 0x14, 0x80, 2, 0);
  text(c, cstr(g, 0x444), 0x93, 0x43, 9);
  g.w16(A.menus + 16 + 8, 0);
  const m = menuOf(g, 1, A.races, -1, g.u16(A.menus + 16 + 6));
  drawMenu(c, 1, m, 0);
  return m;
}
function maskedScreen(c: Ctx, title: number, n: number, strings: number, count: number, mask: number): Menu {
  const g = c.g, lines = countBits(count, mask);
  g.w16(A.menus + 16 * n + 6, lines);
  g.w16(A.menus + 16 * n + 8, 0);
  copy(c, 0, 0, 0x12, 0x40, 0x14, 0x80, 2, 0);
  text(c, cstr(g, title), 0x93, 0x43, 9);
  button(c, 5, 0, 0);
  const m = menuOf(g, n, strings, mask, lines);
  drawMenu(c, n, m, 0);
  return m;
}
/** 6000:2037; the program writes the number of lines into the list's record */
export function classScreen(c: Ctx, sexRace: number): Menu {
  const g = c.g, evil = [0, 1, 2, 3].some(n => named(g, n) && g.s8(g.at(n) + C.alignment) >= 6);
  const mask = (g.u32(DS.raceMask + 4 * Math.trunc(sexRace / 2)) & (evil ? 0xfffffffb : 0xffffffff)) | 0;
  return maskedScreen(c, 0x451, 2, A.classes, 15, mask);
}
/** 6000:220e */
export function alignmentScreen(c: Ctx, cls: number): Menu {
  const g = c.g, paladin = [0, 1, 2, 3].some(n => named(g, n) && g.s8(g.at(n) + C.cls) === 2);
  const mask = (g.u32(DS.classMask + 4 * cls) & (paladin ? 0xfffffe3f : 0xffffffff)) | 0;
  return maskedScreen(c, 0x45f, 3, A.alignments, 9, mask);
}

// ---------------------------------------------------------------- the faces

/** the program's key numbers; a press box gives 0x8001 and up */
export const KEY = { left: 0x5c, right: 0x66, up: 0x60, down: 0x62, take: 0x2b, enter: 0x61, play: 0x6e } as const;
export interface Faces { ch: number; first: number; hl: number; shown: number[] }

/** 6000:0d83: one step through the faces of a sex (39 male, 26 female) */
export function nextFace(face: number, sex: number, dir: number): number {
  const last = sex === 0 ? 0x26 : 0x19, n = s16(face + dir);
  return n < 0 ? last : n > last ? 0 : n;
}
const faceList = (sex: number) => (sex === 0 ? A.male : A.female);
function showFaces(c: Ctx, s: Faces, sex: number): void {
  let at = s.first;
  for (let i = 0; i < 4; i++) {
    s.shown[i] = c.g.s8(faceList(sex) + at);
    c.ops.push(['face', 0, s.shown[i]!, i * 32 + 0xb0, 0x42]);
    at = nextFace(at, sex, 1);
  }
}
/** 6000:0ae7 up to its first press */
export function openFaces(c: Ctx, ch: number, sex: number): Faces {
  sheet(c, ch, 4);
  button(c, 0xc, 0, 0);
  button(c, 0xd, 0, 0);
  const s: Faces = { ch, first: 0, hl: 1, shown: [0, 0, 0, 0] };
  showFaces(c, s, sex);
  return s;
}
/** one press or key; true once a face is taken (the sheet with its buttons follows) */
export function facesInput(c: Ctx, s: Faces, sex: number, code: number): boolean {
  const g = c.g, keys = g.u8(A.keys) !== 0;
  const left = code === KEY.left || code === 0x8001, right = code === KEY.right || code === 0x8002;
  if (left || right) {
    press(c, left ? 0xc : 0xd);
    if (left ? s.hl === 0 || !keys : s.hl === 3 || !keys) s.first = nextFace(s.first, sex, left ? -1 : 1);
    else s.hl += left ? -1 : 1;
    showFaces(c, s, sex);
    return false;
  }
  if (code >= 0x8003 && code <= 0x8006) s.hl = code - 0x8003;
  else if (code !== KEY.enter && code !== KEY.take) { showFaces(c, s, sex); return false; }
  g.w8(g.at(s.ch) + C.portrait, s.shown[s.hl]!);
  sheet(c, s.ch, 1);
  return true;
}

// ---------------------------------------------------------------- changing the rolled numbers

/** 6000:12e0 and 1a83. `hp`: the value being changed when the field is the hit points (stored on leaving it) */
export interface Editor { ch: number; field: number; hp: number }
const at = (g: Maker, e: Editor) => g.at(e.ch) + [C.str, C.int, WIS, DEX, C.con, CHA, C.hp][e.field]!;
const read = (g: Maker, e: Editor) => (e.field === 6 ? e.hp : g.s8(at(g, e)));
/** the program's three pairs of formats: reaching a field, after a change, on leaving it */
const FORMATS = { enter: [0x42c, 0x42f], change: [0x432, 0x435], leave: [0x43e, 0x441] } as const;
function fieldText(g: Maker, e: Editor, when: keyof typeof FORMATS): string {
  const [str, num] = FORMATS[when], v = read(g, e);
  return e.field === 0 ? format(cstr(g, str), abilityText(g, v, g.s8(g.at(e.ch) + C.strPercent))) : format(cstr(g, num), v);
}
const row = (c: Ctx, e: Editor) => { const h = c.t.hits[0x1f + e.field]!; return { x: h[0]! * 8, y: h[1]!, h: h[3]! }; };
function drawValue(c: Ctx, e: Editor, s: string): void {
  const r = row(c, e), cell = (r.x + 0x20) >> 3;
  copy(c, cell - 0x12, r.y - 0x40, cell, r.y, 5, r.h, 2, 0);
  text(c, s, r.x + 0x20, r.y, 6);
}
function setHitLimits(g: Maker, ch: number): void {
  const o = g.at(ch), levels = [0, 1, 2].map(i => g.u8(o + C.level + i)), cls = g.s8(o + C.cls), con = g.u8(o + C.con);
  g.w16(A.maxHp, g.hitBounds(cls, con, levels, true));
  g.w16(A.leastHp, g.hitBounds(cls, con, levels, false));
}
function enterField(c: Ctx, e: Editor): void {
  sheet(c, e.ch, 3);
  if (e.field === 6) e.hp = c.g.s8(c.g.at(e.ch) + C.hp);
  drawValue(c, e, fieldText(c.g, e, 'enter'));
  if (e.field === 6) setHitLimits(c.g, e.ch);
}
export function openEditor(c: Ctx, ch: number): Editor {
  sheet(c, ch, 3);
  const e: Editor = { ch, field: 0, hp: 0 };
  enterField(c, e);
  return e;
}
/** one press or key in the editor; false when it is closed */
export function editorInput(c: Ctx, e: Editor, code: number): boolean {
  const g = c.g, o = g.at(e.ch), before = read(g, e);
  let value = before, pct = e.field === 0 ? g.s8(o + C.strPercent) : 0, moved: number | null = null, closed = false;
  // up from the first field: the program divides -1 without its sign, and lands on the second
  if (code === KEY.up || code === KEY.down) moved = ((e.field + (code === KEY.up ? -1 : 1)) & 0xffff) % 7;
  else if ([0x0d, KEY.right, 0x6a, 0x8008].includes(code)) { press(c, 0xa); value++; }
  else if ([0x0c, KEY.left, 0x69, 0x8009].includes(code)) { press(c, 0xb); value--; }
  else if ([KEY.enter, KEY.play, 0x800a].includes(code)) { press(c, 9); closed = true; }
  else if (code & 0x8000) {
    const n = (code & 0xff) - 1;
    if (n !== e.field) moved = n;
  }
  if (value !== before) {
    if (e.field === 0) {
      while (value > 0x12) { value--; pct++; }
      while (pct > 0 && value < 0x12) { value++; pct--; }
      value = Math.min(Math.max(value, g.s16(DS.min)), g.u8(DS.max));
      g.w8(at(g, e), value);
      if (value < 0x12 || g.s16(DS.max) < 0x13) pct = 0;
      if (pct > 0x64) pct = 0x64;
      g.w8(o + C.strPercent, pct);
    } else {
      const lo = g.s16(e.field === 6 ? A.leastHp : DS.min + 2 * e.field), hi = g.s16(e.field === 6 ? A.maxHp : DS.max + 2 * e.field);
      value = Math.min(Math.max(value, lo), hi);
      if (e.field === 6) { e.hp = (value << 24) >> 24; g.w16(o + C.hpMax, value); }
      else g.w8(at(g, e), value);
    }
    drawValue(c, e, fieldText(g, e, 'change'));
    if (e.field === 4) {                                         // a new constitution moves the hit points into their range
      const old = g.s16(o + C.hp);
      setHitLimits(g, e.ch);
      let n = Math.max(g.s16(o + C.hp), g.s16(A.leastHp));
      g.w16(o + C.hpMax, n); g.w16(o + C.hp, n);
      n = Math.min(g.s16(o + C.hp), g.s16(A.maxHp));
      g.w16(o + C.hpMax, n); g.w16(o + C.hp, n);
      if (g.s16(o + C.hp) !== old) {
        copy(c, 0x0f, 0x48, 0x21, 0x88, 5, 8, 2, 0);
        text(c, format(cstr(g, 0x438), g.s16(o + C.hp)), 0x108, 0x88, 0xf);
      }
    }
    if (e.field === 3) {
      const old = g.s8(o + C.ac);
      g.w8(o + C.ac, g.u8(DS.dexAc + 2 * value) + 10);
      if (g.s8(o + C.ac) !== old) {
        copy(c, 0x0f, 0x40, 0x21, 0x80, 5, 8, 2, 0);
        text(c, format(cstr(g, 0x43b), g.s8(o + C.ac)), 0x108, 0x80, 0xf);
      }
    }
    return true;
  }
  if (moved === null && !closed) return true;
  const r = row(c, e);
  c.page = 0;
  plain(c, fieldText(g, e, 'leave'), (r.x + 0x20) << 3, r.y, 0xf);
  if (e.field === 6) g.w16(o + C.hp, e.hp & 0xff);
  sheet(c, e.ch, 3);
  if (closed) { sheet(c, e.ch, 1); return false; }
  e.field = moved! % 7;
  enterField(c, e);
  return true;
}

// ---------------------------------------------------------------- viewing a made member

/** 6000:0ec6: the sheet with Delete and OK */
export function view(c: Ctx, ch: number): void { sheet(c, ch, 2); }
export function deleteMember(c: Ctx, ch: number): void {
  press(c, 0x10);
  c.g.w8(c.g.at(ch) + C.name, 0);
  slotName(c, ch, 1, 0xc);
  slotPicture(c, ch + 0x32);
}

// ---------------------------------------------------------------- the screens as they stand (for a redraw)

export function facesPicture(c: Ctx, s: Faces): void {
  sheet(c, s.ch, 4);
  button(c, 0xc, 0, 0);
  button(c, 0xd, 0, 0);
  s.shown.forEach((n, i) => c.ops.push(['face', 0, n, i * 32 + 0xb0, 0x42]));
}
export function editorPicture(c: Ctx, e: Editor): void {
  sheet(c, e.ch, 3);
  drawValue(c, e, fieldText(c.g, e, 'enter'));
}
