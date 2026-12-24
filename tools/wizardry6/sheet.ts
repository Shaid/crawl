/**
 * Wizardry 6 (Amiga): the character sheet, the options menu's REVIEW (game-rules section 32, pass 27). Original TypeScript derived from the disassembly
 * only, diffed against the game under Unicorn (oracle/sheet.py -> oracle/sheet-vectors.json, __tests__/sheet.test.ts).
 *
 *  - `reviewState`: LAB_1294 (CODE+0x30b50): state 0x11 runs `characterSheet`; its other case (state 0x16, LAB_1705: the level-up screens after a
 *    fight or a meeting) is not part of REVIEW and is not ported.
 *  - `characterSheet`: LAB_14FE (CODE+0x3892a): three windows (the sheet, the command window under it, a deferred panel for lists), redrawn by
 *    LAB_1446 before every command, and the command list LAB_1298. Items in the game's order (`SHEET`): EQUIP LAB_15F5, spell LAB_13F0, trade
 *    LAB_1453, examine LAB_1538, bag LAB_1331, merge LAB_1479, use LAB_142C (both sheet-magic.ts, game-rules section 33), drop LAB_1305, skills LAB_143E
 *    (sheet-skill.ts), edit LAB_14F6 (sheet-edit.ts; both game-rules section 34), another member LAB_1402, exit.
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import { blankLine } from './combat-screen';
import type { W6Screen, W6Win, W6PlayWindows, W6StatusTables } from './screen';
import { memberBoxAt, printMessage } from './screen';
import { MD, regionsOf, hitRegion, type MenuInput, type PickNote } from './combat-menu';
import { load } from './options-menu';
import { deriveStats, equipClear, equipCandidates, equipRow, equipReorder, equipPower, dropRow, type EquipCtx, type EquipTables } from './equip';
import type { W6Rng } from './rules';
import { sheetSpell, sheetUse } from './sheet-magic';
import { skillView } from './sheet-skill';
import { editMenu, type SheetClassTables } from './sheet-edit';

/** the command list's items as LAB_14FE's jump table runs them */
export const SHEET = { equip: 0, spell: 1, trade: 2, examine: 3, bag: 4, merge: 5, use: 6, drop: 7, skill: 8, edit: 9, review: 10, exit: 11 } as const;
/** message ids */
export const SHEET_MSG = {
  keys: 300, items: 301, equipTitle: 350, category: 351, none: 359, yesNo: 381, invoke: 380, pickNone: 401, gold: 404, qty: 405, mergeA: 406, mergeB: 407,
  tradeWho: 501, reviewWho: 500, whoNone: 503, examinePick: 450, use: 400, drop: 402, trade: 403, press: 609, bagTitle: 750, bagItems: 751,
  bagAdd: 760, bagRemove: 761, bagDrop: 762,
} as const;

const REC = -17922, RS = 432;
/** A4 displacements */
export const SD = { party: -15306, orderB: -15318, state: -18610, state2: -18608, member: -15304, row: -15302, named: -9066, blink: -10596,
  delayWord: -18604, keys: -9840, stack: -31716, pens: -31916, recipes: -30570 } as const;

export interface SheetWait {
  /** `input`: LAB_13F7 (keys or a click on a region); `line`: the typed line LAB_1447 (keys only: a number, or the new name); `press`: a click anywhere or CR (examine, a text page) */
  kind: 'input' | 'line' | 'press';
  prompt: 'menu' | 'who' | 'item' | 'equip' | 'power' | 'bag' | 'number' | 'name' | 'examine' | 'realm' | 'list' | 'page' | 'portrait' | 'spend';
  regions: [number, number, number, number][];
  /** for a screen that offers the answers itself (view only, nothing of the game reads it): what each region stands for (an item of the list, a row, a member; -1 = none),
   *  the message the question is, and the entry the keyboard's cursor is on (absent while the pointer is used) */
  items?: readonly number[]; ask?: number; at?: number;
  /** what a pick shows (combat-menu.ts) */
  pick?: PickNote;
  /** a line being typed: what stands there */
  typed?: string;
}
export type WaitNote = Pick<SheetWait, 'items' | 'ask' | 'at' | 'pick'>;
export type SheetGen<T> = Generator<SheetWait, T, MenuInput>;

export interface SheetCtx {
  s: W6Screen; ws: W6PlayWindows; m: W6Bytes; a4: number; rng: W6Rng;
  msg(id: number): string | undefined;
  /** ReadSection(1, id): the 74-byte item record */
  item(id: number): ArrayLike<number>;
  tables: W6StatusTables;
  /** the class tables LAB_15BC reads (equip.ts `readEquipTables`) */
  equip: () => EquipTables;
  /** the string the armour class is opened with (CODE+0x393f2, read from the user's Bane) */
  acOpen: Uint8Array;
  fx: Effect[];
  /** the class tables of the skill pages and the profession change (sheet-edit.ts `readSheetClassTables`) */
  classes: () => SheetClassTables;
  /** the portrait files WPORT1..3, for the portrait change (absent headless: nothing is installed) */
  wport?: readonly Uint8Array[];
  /** the deferred panel window of the running sheet (A4-9064), set by `characterSheet` */
  panel?: W6Win;
  /** the window the running pick blinks in (the game's pointer A4-10594) */
  blinkWin?: W6Win;
}

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const trunc = Math.trunc;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');
const ascii = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);

const G = (c: SheetCtx, d: number) => c.a4 + d;
const W = (c: SheetCtx, d: number) => s16(c.m.u16(G(c, d)));
const P = (c: SheetCtx, i: number) => c.a4 + REC + s16(i) * RS;
const u8 = (c: SheetCtx, i: number, o: number) => c.m.u8(P(c, i) + o);
const u16 = (c: SheetCtx, i: number, o: number) => c.m.u16(P(c, i) + o);
const w16s = (c: SheetCtx, i: number, o: number) => s16(u16(c, i, o));
const u32 = (c: SheetCtx, i: number, o: number) => c.m.u32(P(c, i) + o);
const w8 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w8(P(c, i) + o, v & 0xff);
const w16 = (c: SheetCtx, i: number, o: number, v: number) => c.m.w16(P(c, i) + o, v & 0xffff);
const w32 = (c: SheetCtx, i: number, o: number, v: number) => { w16(c, i, o, v >>> 16); w16(c, i, o + 2, v); };
const row = (r: number) => 64 + 8 * r;
const eq = (c: SheetCtx): EquipCtx => ({ m: c.m as EquipCtx['m'], a4: c.a4, rng: c.rng });
const stackable = (c: SheetCtx, kind: number) => c.m.u8(G(c, SD.stack) + kind) === 1;
const sound = (c: SheetCtx, n: number) => c.fx.push(['jt-32634', hex16(n)]);

function cz(c: SheetCtx, a: number, max: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = c.m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
const memberName = (c: SheetCtx, i: number) => cz(c, P(c, i), 432);
function itemName(c: SheetCtx, id: number): Uint8Array {
  const it = c.item(id);
  const out: number[] = [];
  for (let i = 0; i < 16 && it[i]; i++) out.push(it[i]!);
  return Uint8Array.from(out);
}
/** the name cached for carried row `r` (A4-9758 + 16r) and bag row `r` (A4-9278 + 16r) */
const rowName = (c: SheetCtx, ch: number, r: number) => itemName(c, u16(c, ch, row(r)));
const bagName = (c: SheetCtx, ch: number, r: number) => itemName(c, u16(c, ch, row(10 + r)));

function region(c: SheetCtx, k: number, x0: number, y0: number, x1: number, y1: number): void {
  const a = G(c, MD.regions) + 4 * s16(k);
  c.m.w8(a, x0); c.m.w8(a + 1, y0); c.m.w8(a + 2, x1); c.m.w8(a + 3, y1);
}

/** LAB_0038 / LAB_0031: a number right-aligned in `width` cells; pen >= 16 = tiles of font pen - 15 */
export function num(c: SheetCtx, win: W6Win, n: number, width: number, pen: number): void {
  const { s } = c, p = s16(pen);
  const str = ascii(String(n));
  let w = s16(width);
  while (str.length - w < 0) { if (p >= 16) s.putTile(win, 0x20, p - 15); else s.putText(win, 0x20, p); w--; }
  const tail = str.subarray(str.length - w);
  if (p >= 16) s.putsTile(win, tail, p - 15); else s.putsText(win, tail, p);
}
/** LAB_0023: blanks up to column `col` */
function padTo(c: SheetCtx, win: W6Win, col: number, pen: number): void {
  if (s16(pen) >= 16) while (win.cx < col) c.s.putTile(win, 0x20, pen - 15);
  else while (win.cx < col) c.s.putText(win, 0x20, 1);
}
const at = (c: SheetCtx, win: W6Win, x: number, y: number) => c.s.gotoxy(win, x, y);
const bump = (win: W6Win, n = 1) => { win.cx = (win.cx + n) & 0xff; };
/** LAB_12CB: message `id` (79 characters at most) at (x, y) in WFONT0 */
function say(c: SheetCtx, win: W6Win, id: number, x: number, y: number, colour: number): void {
  at(c, win, x, y); c.s.putsText(win, load(c, id), colour);
}
/** LAB_018D(ptr, bit): bit `bit` of the byte string at `a` */
const testBit = (c: SheetCtx, a: number, bit: number) => (c.m.u8(a + (bit >> 3)) >> (bit & 7)) & 1;

// ---- input ---------------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_13F4: the blinking text of the spell pick: phase A4-10596 of the two strings A4-10582 (24 bytes apart) in their pens A4-10586 */
function blink(c: SheetCtx): void {
  const { s, m } = c, win = c.blinkWin, phase = W(c, SD.blink);
  if (!win) return;
  s.gotoxy(win, m.u16(G(c, -10590)), m.u16(G(c, -10588)));
  const colour = W(c, -10586 + 2 * phase), text = cz(c, G(c, -10582) + 24 * phase, 24);
  if (colour >= 16) s.putsTile(win, text, colour - 15); else s.putsText(win, text, colour);
  m.w16(G(c, SD.blink), (phase + 1) % 2);
}

/** LAB_13F7 (CODE+0x35d78): the index of a key in A4-9840, or (mouse mode) of the region clicked (A4-18596 = 1). A click that misses is ignored here. */
export function* input(c: SheetCtx, prompt: SheetWait['prompt'], note?: WaitNote): SheetGen<number> {
  const { m } = c;
  if (W(c, SD.blink) !== -1) blink(c);
  m.w16(G(c, MD.clicked), 0);
  for (;;) {
    const inp = yield { kind: 'input', prompt, regions: regionsOf(m, c.a4), ...note, ...(note && W(c, MD.mouse) !== 0 ? { at: undefined } : {}) };
    if ('key' in inp) {
      const k = inp.key & 0xff;
      for (let j = 0; j < 256; j++) { const b = m.u8(G(c, SD.keys) + j); if (!b) break; if (b === k) return j; }
    } else if ('click' in inp) {
      m.w16(G(c, MD.click), 0);
      if (W(c, MD.mouse) === 1) {
        const k = hitRegion(m, c.a4, inp.click[0], inp.click[1]);
        if (k >= 0) { m.w16(G(c, MD.click), 1); m.w16(G(c, MD.clicked), 1); return k; }
      }
    }
  }
}

/** LAB_1447 (CODE+0x36cc2): a line typed at the window's cursor: Return ends, Backspace erases, `digits` (mode 1) takes 0..9, else 0x20..0x7f */
export function* lineInput(c: SheetCtx, win: W6Win, width: number, digits: boolean, ask?: number): SheetGen<number[]> {
  const { s } = c;
  let x = win.cx; const y = win.cy;
  const buf: number[] = [];
  s.putText(win, 0x61, 1);
  for (;;) {
    const inp = yield { kind: 'line', prompt: digits ? 'number' : 'name', regions: [], ask, typed: String.fromCharCode(...buf) };
    if (!('key' in inp)) continue;
    const k = inp.key & 0xff;
    if (k === 13) break;
    at(c, win, x, y); s.putText(win, 0x20, 1); at(c, win, x, y);
    if (k === 8) {
      if (buf.length > 0) { buf.pop(); x--; at(c, win, x, y); s.putText(win, 0x20, 1); at(c, win, x, y); }
      else sound(c, 0);
    } else if (buf.length >= width) sound(c, 0);
    else if (digits ? k >= 0x30 && k <= 0x39 : k >= 0x20 && k <= 0x7f) { buf.push(k); s.putText(win, k, 5); x++; }
    s.putText(win, 0x61, 1);
  }
  at(c, win, x, y); s.putText(win, 0x20, 1);
  return buf;
}

/** LAB_1451: a number typed on the panel under the prompt `id`, `width` digits; 0 when empty */
function* typed(c: SheetCtx, win: W6Win, id: number, width: number): SheetGen<number> {
  const { s } = c;
  s.fill(win, 0x20, 3, 0);
  s.begin(win);
  at(c, win, 2, 1);
  printMessage(s, id, win, 0x12, c.msg);
  const x = win.cx, y = win.cy;
  s.putsText(win, ' '.repeat(width + 1), 1);
  s.end(win);
  s.flush();
  at(c, win, x, y);
  const buf = yield* lineInput(c, win, width, true, id);
  return buf.length ? Number(String.fromCharCode(...buf)) : 0;
}

/** LAB_1298 (CODE+0x30bca): the items of `flags` (1 = shown, -1 = end) from message `base`, `rows` to a column; returns the item's index */
export function* menu(c: SheetCtx, win: W6Win, base: number, flags: readonly number[], x0: number, y0: number, colStep: number, rows: number, colour: number,
  sel: number, prompt: SheetWait['prompt'], pick?: PickNote): SheetGen<number> {
  const { s } = c;
  const pos = (n: number) => ({ x: trunc(n / rows) * colStep + x0, y: (n % rows) + y0 });
  const bufs: Uint8Array[] = [], map: number[] = [];
  let n = 0;
  for (let i = 0; i < flags.length && flags[i] !== -1; i++) {
    if (flags[i] !== 1) continue;
    const { x, y } = pos(n);
    at(c, win, x, y);
    bufs[n] = load(c, base + i);
    if (W(c, MD.mouse) === 0 && sel === n) s.putsText(win, bufs[n]!, -colour); else s.putsTile(win, bufs[n]!, 3);
    map[n] = i;
    region(c, n, win.x + x, win.y + y, bufs[n]!.length + win.x + x - 1, win.y + y);
    n++;
  }
  region(c, n, 0xff, 0, 0, 0);
  const normal = (k: number) => { const { x, y } = pos(k); at(c, win, x, y); s.putsTile(win, bufs[k]!, 3); };
  let k = 0;
  do {
    if (W(c, MD.mouse) === 0) { const { x, y } = pos(sel); at(c, win, x, y); s.putsText(win, bufs[sel]!, -colour); }
    k = yield* input(c, prompt, { items: map, ask: base, at: map[sel], ...(pick ? { pick } : {}) });
    if (W(c, MD.clicked) === 1) { sel = k; k = 5; continue; }
    if (k === 1) { if (sel - rows >= 0) { normal(sel); sel -= rows; } }
    else if (k === 2) { if (sel % rows > 0) { normal(sel); sel--; } }
    else if (k === 3) { if (sel + rows < n) { normal(sel); sel += rows; } }
    else if (k === 4) { if (sel % rows < rows - 1 && sel + 1 < n) { normal(sel); sel++; } }
  } while (k !== 5);
  return map[sel]!;
}
/** LAB_12F9: the position of item `k` among the shown ones */
export function positionOf(flags: readonly number[], k: number): number {
  let n = 0;
  for (let i = 0; i !== k; i++) { if (flags[i] === -1) break; if (flags[i] === 1) n++; }
  return n;
}

// ---- drawing -------------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_1315 / LAB_1515: a frame tile written straight into the window's cell (the window is deferred) */
export function cell(win: W6Win, x: number, y: number, t: number): void { win.cells[2 * (win.w * y + x)] = t; }

/** LAB_12C1 (CODE+0x313f2): the sheet's frame */
function frame(win: W6Win): void {
  const t = (x: number, y: number, v: number) => cell(win, x, y, v);
  const h = (x0: number, x1: number, y: number, v: number) => { for (let x = x0; x < x1; x++) t(x, y, v); };
  const v = (x: number, y0: number, y1: number, ch: number) => { for (let y = y0; y < y1; y++) t(x, y, ch); };
  t(0, 0, 1); t(39, 0, 3); t(0, 19, 6); t(39, 19, 8);
  for (let x = 1; x < 39; x++) { t(x, 0, 2); t(x, 19, 7); }
  for (let y = 1; y < 19; y++) { t(0, y, 4); t(39, y, 5); }
  for (const y of [4, 13, 15, 17]) t(0, y, 9);
  t(39, 4, 10); t(2, 19, 11); t(10, 19, 11); t(12, 19, 11); t(20, 19, 11); t(39, 8, 10); t(37, 19, 11);
  h(1, 39, 4, 12); h(21, 39, 8, 12);
  t(20, 4, 14); v(20, 5, 19, 13); v(37, 8, 19, 13);
  t(20, 8, 33);
  for (const y of [13, 15, 17]) t(20, y, 15);
  t(37, 8, 14);
  for (let x = 1; x < 20; x++) { t(x, 13, 12); t(x, 15, 12); t(x, 17, 12); }
  for (const x of [2, 10, 12]) { t(x, 13, 14); v(x, 14, 19, 13); t(x, 15, 16); t(x, 17, 16); }
}

/** LAB_1485 (CODE+0x377fa): the panel window's frame */
export function panelFrame(c: SheetCtx, win: W6Win): void {
  const t = (x: number, y: number, ch: number) => { at(c, win, x, y); c.s.putTile(win, ch, 1); };
  t(0, 0, 0x14); t(19, 0, 8);
  for (let x = 1; x < 19; x++) t(x, 0, 7);
  for (let y = 1; y < 15; y++) t(0, y, 5);
  t(0, 9, 10); t(0, 11, 10); t(0, 13, 10); t(0, 15, 8);
}

/** LAB_12D9: the weight of record row `i` */
function rowWeight(c: SheetCtx, ch: number, i: number): number {
  let n = 1;
  if (stackable(c, u8(c, ch, row(i) + 4))) { n = u8(c, ch, row(i) + 6); if (n < 1) n = 1; }
  return (s16(u16(c, ch, row(i) + 2)) * n) & 0xffff;
}
/** LAB_12DB: the load carried (+32) from the carried rows and the bag */
function carried(c: SheetCtx, ch: number): void {
  let v = 0;
  for (let i = 0; i < u8(c, ch, 428); i++) v = (v + rowWeight(c, ch, i)) & 0xffff;
  for (let i = 0; i < u8(c, ch, 429); i++) v = (v + rowWeight(c, ch, i + 10)) & 0xffff;
  w16(c, ch, 32, v);
}

/** LAB_12CF: what the load does: armour class penalty, stamina penalty, the colour of the carrying line */
function loadEffect(c: SheetCtx, ch: number): { ac: number; stamina: number; colour: number } {
  const pct = trunc(w16s(c, ch, 32) * 100 / w16s(c, ch, 34));
  if (pct <= 66) return { ac: 0, stamina: 0, colour: 9 };
  if (pct <= 75) return { ac: 1, stamina: s16(trunc(w16s(c, ch, 30) / 100)), colour: -7 };
  if (pct <= 90) return { ac: 2, stamina: s16(trunc(w16s(c, ch, 30) / 50)), colour: -5 };
  return { ac: 4, stamina: s16(trunc(w16s(c, ch, 30) / 25)), colour: -4 };
}

/** LAB_12E0 (CODE+0x31c72): the six spell point pools */
export function spellPoints(c: SheetCtx, win: W6Win, ch: number): void {
  for (let i = 0; i < 6; i++) {
    const pen = W(c, SD.pens + 2 * i);
    at(c, win, i < 3 ? 3 : 13, (i % 3) * 2 + 14);
    num(c, win, w16s(c, ch, 40 + 4 * i), 3, pen);
    c.s.putText(win, 0x2f, 9);
    num(c, win, w16s(c, ch, 42 + 4 * i), 3, pen);
  }
}

/** LAB_1519 (CODE+0x38e96): the right-hand column: armour class by part and the carried items. Keeps each row's colour in `colours`. */
function itemColumn(c: SheetCtx, win: W6Win, ch: number, colours: number[]): void {
  const { s } = c;
  const base = loadEffect(c, ch).ac;
  const hands = s16(s8(u8(c, ch, 353)) + base);
  at(c, win, 21, 5);
  s.putsText(win, load(c, 217), 15);
  bump(win);
  num(c, win, s16(s8(u8(c, ch, 352)) + hands), 2, 4);
  s.putsText(win, c.acOpen, 15);
  if (hands >= 0) { const pen = hands === 0 ? 9 : 4; s.putText(win, 0x2b, pen); num(c, win, hands, 1, pen); }
  else num(c, win, hands, 2, 6);
  s.putText(win, 0x29, 15);
  at(c, win, 21, 6);
  for (let i = 0; i < 6; i++) {
    s.putTile(win, 0x20, 3);
    const slot = u8(c, ch, 272 + i + 2);
    const glyph = slot !== 0xff ? u8(c, ch, row(slot) + 5) : i + 120;
    s.putTile(win, (glyph + 1) & 0xff, 4);
    if (i < 5) s.putTile(win, 28, 1); else s.putTile(win, 0x20, 3);
  }
  let pen = 11;
  for (let i = 0; i < 6; i++) {
    const extra = i === 0 ? 0 : s16(s8(u8(c, ch, 354)) + hands);
    at(c, win, i * 3 + 21, 7);
    num(c, win, s16(s8(u8(c, ch, 352 + i + 2)) + extra), 3, (pen + 8) % 16);
    pen = 15;
  }
  let n = 0;
  for (; n < u8(c, ch, 428); n++) {
    let mark = 0x20, colour = 9;
    for (let k = 0; k < 8; k++) if (u8(c, ch, 272 + k) === n) { mark = 0x17; colour = k < 2 ? 6 : k === 2 ? 3 : 7; }
    at(c, win, 21, n + 9);
    s.putText(win, mark, 4);
    colours[n] = colour;
    s.putsText(win, rowName(c, ch, n), colour);
    padTo(c, win, 34, 0);
    if (stackable(c, u8(c, ch, row(n) + 4))) { at(c, win, 34, n + 9); num(c, win, u8(c, ch, row(n) + 6), 3, 1); }
    else padTo(c, win, 37, 0);
    at(c, win, 38, n + 9);
    s.putTile(win, (u8(c, ch, row(n) + 5) + 1) & 0xff, 4);
  }
  if (u8(c, ch, 428) < 10) blankLine(s, win, 21, u8(c, ch, 428) + 9, 36, 18);
  for (let i = u8(c, ch, 428); i < 10; i++) { at(c, win, 38, i + 9); s.putTile(win, 0x20, 3); }
  c.m.w16(G(c, SD.named), 1);
}

/** LAB_12E4 (CODE+0x31d40): the sheet's left side */
function leftSide(c: SheetCtx, win: W6Win, ch: number): void {
  const { s, m } = c;
  const base = W(c, SD.orderB + 2 * ch) * 9 + 72;
  for (let r = 0; r < 3; r++) { at(c, win, 1, r + 1); for (let k = 0; k < 3; k++) s.putTile(win, (r * 3 + base + k) & 0xff, 2); }
  at(c, win, 4, 1); s.putsText(win, memberName(c, ch), 5);
  at(c, win, 13, 1);
  const race = load(c, u8(c, ch, 414) + 140);
  s.putText(win, race[0] ?? 0, 1);
  s.putText(win, 0x2d, 1);
  s.putsText(win, load(c, u8(c, ch, 413) + 100), 1);
  at(c, win, 4, 2);
  s.putText(win, 30, 5);
  num(c, win, s16(trunc((u32(c, ch, 8) | 0) / 365)), 3, 14);
  bump(win);
  if (testBit(c, P(c, ch) + 408, 0) || testBit(c, P(c, ch) + 408, 1) || testBit(c, P(c, ch) + 408, 2)) s.putText(win, 10, 5);
  say(c, win, u8(c, ch, 415) + 120, 13, 2, 1);
  at(c, win, 4, 3);
  s.putText(win, 31, 5);
  num(c, win, w16s(c, ch, 38), 3, 12);
  say(c, win, 200, 13, 3, 8); bump(win);
  num(c, win, w16s(c, ch, 36), 3, 9);
  say(c, win, 201, 25, 1, 11);
  const rank = load(c, u8(c, ch, 415) * 10 + u8(c, ch, 416) + 800);
  at(c, win, 39 - rank.length, 1);
  s.putsText(win, rank, 3);
  say(c, win, 202, 25, 2, 14); bump(win);
  num(c, win, u32(c, ch, 12) | 0, 10, 6);
  say(c, win, 203, 25, 3, 14); bump(win);
  num(c, win, u32(c, ch, 16) | 0, 10, 6);
  for (let i = 0; i < 8; i++) { say(c, win, 204 + i, 1, 5 + i, 5); bump(win); num(c, win, u8(c, ch, 300 + i), 2, 1); }
  say(c, win, 212, 10, 5, 4); bump(win);
  num(c, win, w16s(c, ch, 24), 4, 6);
  s.putText(win, 0x2f, 8);
  at(c, win, 14, 6);
  num(c, win, w16s(c, ch, 26), 4, 6);
  say(c, win, 213, 10, 8, 4); bump(win, 2);
  let pct = s16(trunc(w16s(c, ch, 28) * 100 / w16s(c, ch, 30)));
  if (pct < 1 && w16s(c, ch, 28) > 0) pct = 1;
  num(c, win, pct, 3, 6);
  s.putText(win, 0x25, 4);
  say(c, win, 214, 10, 9, 4); bump(win);
  const x0 = win.cx;
  let d = c.tables.cond(u8(c, ch, 417));
  if (d === 0 && u8(c, ch, 292)) d = 1;
  if (d < 2 && u8(c, ch, 293)) d = 2;
  if (d !== 0) s.putTile(win, (d + 0x2f) & 0xff, 1);
  if (u8(c, ch, 299)) s.putTile(win, (c.tables.timer(9) + 0x2f) & 0xff, 1);
  if (u8(c, ch, 294)) s.putTile(win, (c.tables.timer(4) + 0x2f) & 0xff, 1);
  if (u8(c, ch, 295) || u8(c, ch, 296) || u8(c, ch, 298)) s.putTile(win, (c.tables.timer(5) + 0x2f) & 0xff, 1);
  if (win.cx === x0) s.putTile(win, (c.tables.cond(0) + 0x2f) & 0xff, 1);
  say(c, win, 215, 10, 11, 13); bump(win);
  num(c, win, u32(c, ch, 20) | 0, 7, 5);
  carried(c, ch);
  const e = loadEffect(c, ch);
  m.w8(P(c, ch) + 421, e.stamina & 0xff);
  const pen = e.colour === 9 ? 8 : e.colour;
  say(c, win, 216, 10, 12, pen);
  num(c, win, s16(trunc(w16s(c, ch, 32) / 10)), 3, e.colour);
  s.putText(win, 0x2f, pen);
  num(c, win, s16(trunc(w16s(c, ch, 34) / 10)), 3, e.colour);
  ([[1, 14, 35], [1, 16, 36], [1, 18, 37], [11, 14, 38], [11, 16, 39], [11, 18, 40]] as const)
    .forEach(([x, y, t]) => { at(c, win, x, y); s.putTile(win, t, 2); });
  spellPoints(c, win, ch);
}

/** LAB_1446 (CODE+0x36aaa): the whole sheet redrawn, the command window blanked */
export function drawSheet(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): void {
  const { s } = c;
  s.fill(win, 0, 1, 0);
  s.fill(low, 0x20, 3, 0);
  s.begin(win);
  frame(win);
  leftSide(c, win, ch);
  itemColumn(c, win, ch, colours);
  s.end(win);
  s.flush();
}

// ---- picks ---------------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_1402 (CODE+0x35e9a): another member, or -1. 0 at once for a party of one. */
export function* whoPick(c: SheetCtx, box: W6Win, low: W6Win, prompt: number, sel: number): SheetGen<number> {
  const { s } = c;
  const np = W(c, SD.party);
  if (np < 2) return 0;
  s.begin(box);
  for (let i = 0; i < np; i++) {
    const x = (i % 2) * 9 + 2, y = trunc(i / 2) * 4 + 2;
    memberBoxAt(s, box, x, y, rec(c, i), W(c, SD.orderB + 2 * i), c.tables);
  }
  s.end(box);
  s.fill(low, 0x20, 3, 0);
  s.flush();
  const title = load(c, prompt);
  at(c, low, 10 - trunc((title.length + 1) / 2), 1);
  s.putsTile(low, title, 3);
  const nx = 8, ny = 3;
  const none = load(c, SHEET_MSG.whoNone);
  at(c, low, nx, ny);
  if (W(c, MD.mouse) === 0 && sel === -1) s.putsText(low, none, -5); else s.putsTile(low, none, 3);
  const pos = (i: number) => ({ x: (i % 2) * 9 + 22, y: trunc(i / 2) + 1 });
  for (let i = 0; i < np; i++) {
    const { x, y } = pos(i);
    at(c, low, x, y);
    if (W(c, MD.mouse) === 0 && i === sel) s.putsText(low, memberName(c, i), -5); else s.putsTile(low, memberName(c, i), 3);
    region(c, i, low.x + x, low.y + y, memberName(c, i).length + low.x + x - 1, low.y + y);
  }
  region(c, np, low.x + nx, low.y + ny, none.length + low.x + nx - 1, low.y + ny);
  region(c, np + 1, 0xff, 0, 0, 0);
  const normal = (i: number) => { const { x, y } = pos(i); at(c, low, x, y); s.putsTile(low, memberName(c, i), 3); };
  let k = 0;
  do {
    if (W(c, MD.mouse) === 0) {
      if (sel === -1) { at(c, low, nx, ny); s.putsText(low, none, -5); }
      else { const { x, y } = pos(sel); at(c, low, x, y); s.putsText(low, memberName(c, sel), -5); }
    }
    k = yield* input(c, 'who', { items: [...Array.from({ length: np }, (_, i) => i), -1], ask: prompt, at: sel });
    if (W(c, MD.clicked) === 1) { sel = k < np ? k : -1; k = 5; continue; }
    if (k === 1) { if (sel !== -1) { normal(sel); if (sel % 2 > 0) sel--; else sel = -1; } }
    else if (k === 2) { if (sel !== -1 && sel - 2 >= 0) { normal(sel); sel -= 2; } }
    else if (k === 3) {
      if (sel === -1) { at(c, low, nx, ny); s.putsTile(low, none, 3); sel = 0; }
      else if (sel % 2 < 1 && sel + 1 < np) { normal(sel); sel++; }
    } else if (k === 4) { if (sel !== -1 && sel + 2 < np) { normal(sel); sel += 2; } }
  } while (k !== 5);
  s.fill(low, 0x20, 3, 0);
  s.begin(box);
  return sel;
}
const rec = (c: SheetCtx, i: number) => Uint8Array.from({ length: RS }, (_, k) => c.m.u8(P(c, i) + k));

/** LAB_1316 (CODE+0x32b86): a carried row (`bag` 0, listed on the sheet) or a bag row (`bag` 1, listed on the bag), or -1 */
export function* rowPick(c: SheetCtx, list: W6Win, low: W6Win, prompt: number, ch: number, bag: number, colours: number[]): SheetGen<number> {
  const { s } = c;
  if (!bag) itemColumn(c, list, ch, colours);
  const n = u8(c, ch, bag ? 429 : 428);
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  const title = load(c, prompt), none = load(c, SHEET_MSG.pickNone);
  at(c, low, 2, 1);
  s.putsTile(low, title, 3);
  bump(low);
  const nx = low.cx, ny = low.cy;
  if (W(c, MD.mouse) === 1) s.putsTile(low, none, 3); else s.putsText(low, none, -5);
  const lx = bag ? 2 : 22, ly = bag ? 3 : 9, lw = 15;
  for (let i = 0; i < n; i++) region(c, i, list.x + lx, list.y + i + ly, list.x + lx + lw, list.y + i + ly);
  region(c, n, low.x + nx, low.y + ny, none.length + low.x + nx - 1, low.y + ny);
  region(c, n + 1, 0xff, 0, 0, 0);
  const name = (i: number) => (bag ? bagName(c, ch, i) : rowName(c, ch, i));
  const unmark = (i: number) => { at(c, list, lx, i + ly); s.putsText(list, name(i), bag ? 9 : colours[i]!); };
  let sel = -1, k = 0;
  do {
    if (W(c, MD.mouse) === 0) {
      if (sel === -1) { at(c, low, nx, ny); s.putsText(low, none, -5); }
      else { at(c, list, lx, sel + ly); s.putsText(list, name(sel), -5); }
    }
    k = yield* input(c, 'item', { items: [...Array.from({ length: n }, (_, i) => i), -1], ask: prompt, at: sel });
    if (W(c, MD.clicked) === 1) { sel = k < n ? k : -1; k = 5; continue; }
    if (k === 2 || k === 4) {
      if (sel === -1) { at(c, low, nx, ny); s.putsTile(low, none, 3); sel = 0; }
      else {
        unmark(sel);
        if (k === 2) sel = sel - 1 >= 0 ? sel - 1 : -1;
        else sel = sel + 1 < n ? sel + 1 : -1;
      }
    }
  } while (k !== 5);
  if (!bag) itemColumn(c, list, ch, colours);
  return sel;
}

// ---- the commands ----------------------------------------------------------------------------------------------------------------------------------------------

/** LAB_1305 as the sheet calls it: drop carried row `r` (equip.ts) */
const drop = (c: SheetCtx, ch: number, r: number) => dropRow(eq(c), ch, r);

/** LAB_1453 (CODE+0x36dba): TRADE: gold, then items one at a time, to another member */
function* trade(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  const who = yield* whoPick(c, c.panel!, low, SHEET_MSG.tradeWho, -1);
  if (who === -1 || who === ch) return;
  const gold = () => u32(c, ch, 20) | 0;
  if (gold() > 0) {
    let v: number;
    do {
      v = yield* typed(c, low, SHEET_MSG.gold, 8);
      if (v >= 0 && v <= gold()) { w32(c, ch, 20, gold() - v); w32(c, who, 20, (u32(c, who, 20) + v) >>> 0); }
      else { v = -1; sound(c, 0); }
    } while (v === -1);
  }
  drawSheet(c, win, low, ch, colours);
  while (u8(c, who, 428) + u8(c, who, 429) < 22 && u8(c, ch, 428) > 0) {
    const pick = yield* rowPick(c, win, low, SHEET_MSG.trade, ch, 0, colours);
    c.m.w16(G(c, SD.row), pick);
    if (pick === -1) return;
    let whole = 0, go = 0, qty = 0;
    const R = row(pick);
    if (u8(c, ch, R + 7) & 3) sound(c, 0);
    else {
      whole = 1; go = 1;
      qty = u8(c, ch, R + 6);
      if (stackable(c, u8(c, ch, R + 4))) {
        do {
          qty = s16(yield* typed(c, low, SHEET_MSG.qty, 3));
          if ((qty & 0xffff) > u8(c, ch, R + 6)) { qty = -1; sound(c, 0); }
        } while (qty === -1);
        if (qty < u8(c, ch, R + 6)) whole = 0;
        if (qty === 0) go = 0;
      }
    }
    if (!go) continue;
    let fresh = 1, at_ = u8(c, who, 428);
    const merges = (k: number) => u16(c, who, row(k)) === u16(c, ch, R) && stackable(c, u8(c, who, row(k) + 4)) && u8(c, who, row(k) + 6) + qty <= 250;
    for (let k = u8(c, who, 428) - 1; k >= 0; k--) if (merges(k)) { at_ = k; fresh = 0; }
    if (at_ >= 10) {
      fresh = 2; at_ = u8(c, who, 429) + 10;
      for (let k = u8(c, who, 429) - 1; k >= 0; k--) if (merges(k + 10)) { at_ = k + 10; fresh = 0; }
    }
    if (fresh > 0) {
      for (let b = 0; b < 8; b++) w8(c, who, row(at_) + b, u8(c, ch, R + b));
      w8(c, who, row(at_) + 6, qty);
      w8(c, who, row(at_) + 7, u8(c, who, row(at_) + 7) & 0xfe);
      const cnt = fresh === 1 ? 428 : 429;
      w8(c, who, cnt, u8(c, who, cnt) + 1);
    } else w8(c, who, row(at_) + 6, u8(c, who, row(at_) + 6) + qty);
    if (whole) drop(c, ch, pick);
    else w8(c, ch, R + 6, u8(c, ch, R + 6) - qty);
    drawSheet(c, win, low, ch, colours);
  }
}

/** LAB_134E: `base` plus `count` rolls of 1..sides */
const dice = (c: SheetCtx, it: ArrayLike<number>, o: number): number => {
  let v = (it[o]! << 8) | it[o + 1]!;
  for (let n = it[o + 2]!; n > 0; n--) v = (v + s16(c.rng.random(it[o + 3]!)) + 1) & 0xffff;
  return v;
};

/** LAB_1471: rows `a` and `b` become the item `id` in row `a` */
function combine(c: SheetCtx, win: W6Win, ch: number, id: number, a: number, b: number, colours: number[]): void {
  const { s } = c, it = c.item(id), R = row(a);
  const name = itemName(c, id);
  w16(c, ch, R, id);
  w8(c, ch, R + 5, it[61]!);
  w8(c, ch, R + 4, it[60]!);
  w16(c, ch, R + 2, (it[30]! << 8) | it[31]!);
  w8(c, ch, R + 6, dice(c, it, 20));
  drop(c, ch, b);
  s.begin(win);
  itemColumn(c, win, ch, colours);
  s.end(win);
  s.flush();
  const y = (a > b ? a - 1 : a) + 9;
  at(c, win, 22, y); s.putsText(win, name, -5);
  padTo(c, win, 37, 0);
  at(c, win, 38, y); s.putTile(win, (u8(c, ch, row(a) + 5) + 1) & 0xff, 4);
  sound(c, 0);
  c.fx.push(['LAB_005E', hex16(c.m.u16(G(c, SD.delayWord)))]);
}

/** LAB_1479 (CODE+0x375a4): COMBINE two carried rows: a stack, or one of the nine recipes A4-30570 (item a, item b, result) */
function* merge(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  if (u8(c, ch, 428) < 2) return;
  let a = yield* rowPick(c, win, low, SHEET_MSG.mergeA, ch, 0, colours);
  c.m.w16(G(c, SD.row), a);
  if (a === -1) return;
  let b = yield* rowPick(c, win, low, SHEET_MSG.mergeB, ch, 0, colours);
  if (b === -1) return;
  if (a === b) { sound(c, 0); return; }
  if (u8(c, ch, row(b) + 7) & 1) {
    [a, b] = [b, a];
    c.m.w16(G(c, SD.row), a);
    if (u8(c, ch, row(b) + 7) & 1) { sound(c, 0); return; }
  }
  const ida = u16(c, ch, row(a)), idb = u16(c, ch, row(b));
  if (ida === idb && stackable(c, u8(c, ch, row(a) + 4))) {
    const sum = u8(c, ch, row(a) + 6) + u8(c, ch, row(b) + 6);
    if (sum <= 250) { w8(c, ch, row(a) + 6, sum); drop(c, ch, b); }
    else { w8(c, ch, row(a) + 6, 250); w8(c, ch, row(b) + 6, sum - 250); }
  } else {
    let done = 0;
    for (let k = 0; k < 9 && !done; k++) {
      const A = G(c, SD.recipes) + 6 * k, x = c.m.u16(A), y = c.m.u16(A + 2);
      if ((ida === x && idb === y) || (ida === y && idb === x)) { combine(c, win, ch, c.m.u16(A + 4), a, b, colours); done = 1; }
    }
    if (!done) sound(c, 0);
  }
  drawSheet(c, win, low, ch, colours);
}

/** LAB_1310: bag row `i` removed, the rows after it closed up */
function bagRemove(c: SheetCtx, ch: number, i: number): void {
  w8(c, ch, 429, u8(c, ch, 429) - 1);
  for (let k = i; k < u8(c, ch, 429); k++) for (let b = 0; b < 8; b++) w8(c, ch, row(10 + k) + b, u8(c, ch, row(11 + k) + b));
}

/** LAB_1331 (CODE+0x32fc4): the bag: put a carried item in, take one out, throw one away */
function* bagScreen(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  const { s } = c;
  const bag = s.create(0x14, 4, 0x14, 0x10, 0x19, -1, 0, 0);
  for (;;) {
    s.fill(bag, 0, 1, 0);
    cell(bag, 0, 0, 0x0e); cell(bag, 19, 0, 10); cell(bag, 0, 15, 11); cell(bag, 19, 15, 8);
    for (let x = 1; x < 19; x++) { cell(bag, x, 0, 12); cell(bag, x, 2, 12); cell(bag, x, 15, 7); }
    for (let y = 1; y < 15; y++) { cell(bag, 0, y, 13); cell(bag, 19, y, 5); }
    cell(bag, 0, 2, 0x21); cell(bag, 0, 9, 15); cell(bag, 0, 11, 15); cell(bag, 0, 13, 15); cell(bag, 19, 2, 10); cell(bag, 17, 2, 14); cell(bag, 17, 15, 11);
    for (let y = 3; y < 15; y++) cell(bag, 17, y, 13);
    s.begin(bag);
    at(c, bag, 1, 1);
    printMessage(s, SHEET_MSG.bagTitle, bag, 0x12, c.msg);
    at(c, bag, 2, 1); s.putTile(bag, 100, 4);
    at(c, bag, 17, 1); s.putTile(bag, 100, 4);
    const n = u8(c, ch, 429);
    for (let i = 0; i < n; i++) {
      const R = row(10 + i);
      at(c, bag, 2, i + 3); s.putsText(bag, bagName(c, ch, i), 9);
      padTo(c, bag, 14, 0);
      if (stackable(c, u8(c, ch, R + 4))) { at(c, bag, 14, i + 3); num(c, bag, u8(c, ch, R + 6), 3, 1); }
      else padTo(c, bag, 17, 0);
      at(c, bag, 18, i + 3); s.putTile(bag, (u8(c, ch, R + 5) + 1) & 0xff, 4);
    }
    if (n < 12) blankLine(s, bag, 1, n + 3, 16, 14);
    for (let i = n; i < 12; i++) { at(c, bag, 18, i + 3); s.putTile(bag, 0x20, 3); }
    s.end(bag);
    s.fill(low, 0x20, 3, 0);
    s.redraw(bag);
    s.redraw(low);
    const flags = [1, 1, 1, 1, -1];
    if (u8(c, ch, 429) >= 12 || u8(c, ch, 428) === 0) flags[0] = 0;
    if (u8(c, ch, 429) === 0 || u8(c, ch, 428) >= 10) flags[1] = 0;
    if (u8(c, ch, 429) === 0) flags[2] = 0;
    s.fill(low, 0x20, 3, 0);
    s.redraw(low);
    const sel = yield* menu(c, low, SHEET_MSG.bagItems, flags, 2, 1, 8, 2, 5, positionOf(flags, 3), 'bag');
    if (sel === 0) {
      s.begin(bag);
      s.fill(low, 0x20, 3, 0);
      s.flush();
      const pick = yield* rowPick(c, win, low, SHEET_MSG.bagAdd, ch, 0, colours);
      c.m.w16(G(c, SD.row), pick);
      if (pick !== -1) {
        if (u8(c, ch, row(pick) + 7) & 1) sound(c, 0);
        else {
          const to = row(u8(c, ch, 429) + 10);
          for (let b = 0; b < 8; b++) w8(c, ch, to + b, u8(c, ch, row(pick) + b));
          w8(c, ch, 429, u8(c, ch, 429) + 1);
          drop(c, ch, pick);
          s.begin(win); itemColumn(c, win, ch, colours); s.end(win);
        }
      }
      s.end(bag);
    } else if (sel === 1) {
      const i = yield* rowPick(c, bag, low, SHEET_MSG.bagRemove, ch, 1, colours);
      if (i !== -1) {
        const to = row(u8(c, ch, 428));
        for (let b = 0; b < 8; b++) w8(c, ch, to + b, u8(c, ch, row(10 + i) + b));
        w8(c, ch, 428, u8(c, ch, 428) + 1);
        bagRemove(c, ch, i);
        itemColumn(c, win, ch, colours);
      }
    } else if (sel === 2) {
      const i = yield* rowPick(c, bag, low, SHEET_MSG.bagDrop, ch, 1, colours);
      if (i !== -1) {
        if (u8(c, ch, row(10 + i) + 7) & 0x40) sound(c, 0);
        else bagRemove(c, ch, i);
      }
    } else {
      s.fill(low, 0x20, 3, 0);
      s.destroy(bag, 1);
      return;
    }
  }
}

/** LAB_1538 (CODE+0x39478): EXAMINE: a window of what anyone can see of carried row `r`; with `level` above 0 (the identify spell's power)
 * what the item does, when 3 x level is above its byte +62 */
export function* examine(c: SheetCtx, low: W6Win, ch: number, r: number, level = 0): SheetGen<void> {
  const { s } = c;
  const id = u16(c, ch, row(r)), it = c.item(id);
  const win = s.create(0x14, 8, 0x14, 0x0c, 0x19, -1, 0, 0);
  s.fill(win, 0, 1, 0);
  cell(win, 0, 0, 0x15); cell(win, 19, 0, 8); cell(win, 0, 11, 11); cell(win, 19, 11, 8);
  for (let x = 1; x < 19; x++) { cell(win, x, 0, 7); cell(win, x, 2, 0x12); cell(win, x, 11, 7); }
  for (let y = 2; y < 11; y++) { cell(win, 0, y, 13); cell(win, 19, y, 5); }
  cell(win, 0, 2, 0x24); cell(win, 19, 2, 0x13); cell(win, 0, 5, 15); cell(win, 0, 7, 15); cell(win, 0, 9, 15); cell(win, 0, 1, 5);
  s.begin(win);
  at(c, win, 1, 1);
  for (let i = 1; i < 20; i++) s.putTile(win, 0x20, 3);
  const icon = (x: number) => { at(c, win, x, 1); s.putTile(win, (it[61]! + 1) & 0xff, 4); };
  icon(1); icon(18);
  const name = itemName(c, id);
  at(c, win, 10 - trunc((name.length + 1) / 2), 1);
  s.putsTile(win, name, 3);
  const kind = it[60]!;
  // the switch on the kind (byte +60): which of the lines below this item gets
  const hands = kind <= 3 || kind === 12 || kind === 16;
  const both = kind === 4 || kind === 13 || kind === 14 || kind === 15;
  const ac = kind >= 5 && kind <= 11;
  const type = kind >= 6 && kind <= 10;
  const acPen = kind === 5 ? 3 : 7;
  const spell = kind === 12 || kind === 13 || kind === 16;
  const classes = kind <= 3 || kind === 12 || kind === 14 || kind === 15 || kind === 16;
  const usable = (o: number, v: number) => ((it[o + (v >> 3)] ?? 0) >> (v & 7)) & 1;
  const centre = (t: Uint8Array, y: number, pen: number) => { at(c, win, 10 - trunc((t.length + 1) / 2), y); s.putsText(win, t, pen); };
  if (level !== 0) identify(c, win, ch, r, it, level);
  else {
  centre(load(c, kind + 1550), 3, 1);
  if (!spell) {
    const list = (msgId: number, n: number, off: number) => {
      const t = load(c, msgId);
      for (let i = 0; i < n; i++) s.putText(win, t[i] ?? 0, usable(off, i) ? 6 : 11);
    };
    at(c, win, 3, 4);
    list(454, 11, 56);
    bump(win);
    list(455, 2, 58);
    at(c, win, 3, 5);
    list(456, 14, 54);
  } else if ((it[28]! << 8) | it[29]!) centre(load(c, (s16((it[28]! << 8) | it[29]!) % 256) + 4000), 5, 4);
  if (kind <= 3) {
    const can = usable(54, u8(c, ch, 415)) && usable(56, u8(c, ch, 413)) && usable(58, u8(c, ch, 414));
    centre(load(c, can ? placeMessage(it[61]!) + 5500 : 1567), 6, can ? 2 : 9);
  }
  if (classes) {
    if (kind === 3) { at(c, win, 3, 7); s.putsText(win, load(c, 0xbf2), 5); }
    else {
      let n = 0;
      for (let k = 0; k < 8; k++) {
        if (!((it[72]! >> k) & 1)) continue;
        at(c, win, trunc(n / 3) * 8 + 3, (n % 3) + 7);
        s.putsText(win, load(c, k + 0xbea), 5);
        n++;
      }
    }
  }
  at(c, win, 1, 10);
  if (hands || both) {
    const t = load(c, 451);
    s.putText(win, t[0] ?? 0, hands ? 6 : 14);
    s.putText(win, 0x2f, 14);
    s.putText(win, t[1] ?? 0, it[59]! & 8 ? 6 : 14);
  } else if (ac) {
    s.putsText(win, load(c, 452), acPen + 8);
    bump(win);
    s.putsText(win, ascii(String(-s8(it[70]!))), acPen);
  }
  if (kind <= 3) { at(c, win, 8, 10); s.putsText(win, load(c, it[59]! & 4 ? 458 : 457), 4); }
  else if (type) { at(c, win, 8, 10); s.putsText(win, load(c, kind + 454), 4); }
  at(c, win, 14, 10);
  const wt = s16((it[30]! << 8) | it[31]!);
  num(c, win, s16(trunc(wt / 10)), 3, 9);
  s.putText(win, 0x2e, 9);
  num(c, win, s16(wt % 10), 1, 9);
  }
  s.end(win);
  s.fill(low, 0x20, 3, 0);
  s.begin(low);
  const press = load(c, SHEET_MSG.press);
  at(c, low, 20 - trunc((press.length + 1) / 2), 1);
  s.putsTile(low, press, 3);
  s.end(low);
  s.redraw(win);
  s.redraw(low);
  yield* anyKey(c, 'examine');
  s.destroy(win, 0);
}
/** the wait of LAB_1538 and LAB_141D: a click anywhere (mouse mode) or CR */
export function* anyKey(c: SheetCtx, prompt: SheetWait['prompt']): SheetGen<void> {
  const { m } = c;
  for (;;) {
    // LAB_008A: in mouse mode one region over the whole screen
    if (W(c, MD.mouse) === 1) { region(c, 0, 0, 0, 0x27, 0x18); region(c, 1, 0xff, 0, 0, 0); }
    m.w16(G(c, MD.clicked), 0);
    const inp = yield { kind: 'press', prompt, regions: regionsOf(m, c.a4) };
    if ('click' in inp && W(c, MD.mouse) === 1) {
      m.w16(G(c, MD.click), 1);
      break;
    }
    if ('key' in inp && (inp.key & 0xff) === 13) break;
  }
}
/** LAB_1536: a byte of the item as four glyphs of message 479 */
function glyphs(c: SheetCtx, win: W6Win, value: number, colour: number): void {
  const t = load(c, 479);
  let n = value;
  for (let j = 0; j < 4; j++) {
    let d = n % 10;
    d = s16(s16(j * d) + d) % 10;
    c.s.putText(win, t[d] ?? 0, colour);
    n = trunc(n / 10) - d + 10;
  }
}

/** LAB_1538 from LAB_1569: the identified item's lines */
function identify(c: SheetCtx, win: W6Win, ch: number, r: number, it: ArrayLike<number>, level: number): void {
  const { s } = c;
  const text = (x: number, y: number, t: Uint8Array, colour: number) => { at(c, win, x, y); s.putsText(win, t, colour); };
  if (((level * 3) & 0xffff) <= it[62]!) {
    const t = load(c, 482);
    text(10 - trunc((t.length + 1) / 2), 4, t, 1);
    return;
  }
  const kind = it[60]!;
  const wearable = kind <= 4, bonuses = kind <= 3 || (kind >= 5 && kind <= 11) || kind === 14 || kind === 15, armour = kind >= 5 && kind <= 11;
  const word = (o: number) => s16((it[o]! << 8) | it[o + 1]!);
  let y = 3;
  if (wearable) {
    text(1, 3, load(c, 466), 14);
    const a = ascii(String(it[26]!)), b = ascii(String(it[27]!)), n = ascii(String(word(24)));
    text(19 - (a.length + b.length + n.length + 2), 3, a, 5);
    s.putsText(win, load(c, 478), 5);
    s.putsText(win, b, 5);
    s.putText(win, 0x2b, 5);
    s.putsText(win, n, 5);
    if (it[71]) {
      text(1, 4, load(c, 467), 14);
      at(c, win, 7, 4);
      if (s8(it[71]!) >= 0) s.putText(win, 0x2b, 5);
      s.putsText(win, ascii(String(s8(it[71]!))), 5);
    }
    y = 5;
  }
  if (bonuses && it[66] !== it[67]) {
    y = wearable ? 4 : 3;
    text(11, y, load(c, 468), 14);
    at(c, win, 17, y);
    s.putText(win, 0x2b, 5);   // the sign is written whatever the difference is (the game's test cannot take its branch)
    s.putsText(win, ascii(String(it[66]! - it[67]!)), 5);
    y = 5;
  }
  if (it[63]) {
    text(1, y, load(c, 465), 3);
    at(c, win, 15, y);
    glyphs(c, win, it[63]!, 1);
    y++;
  }
  const sw = word(28);
  if (sw !== 0) {
    text(1, y, load(c, (sw % 256) + 4000), 4);
    at(c, win, 16, y);
    const charges = u8(c, ch, row(r) + 6);
    if (charges === 0) s.putsText(win, load(c, 480), 1);
    else num(c, win, charges, 3, 1);
    y++;
  }
  if (y > 3 && y < 8) y++;
  if (it[68]) {
    text(1, y, load(c, 469), 7);
    at(c, win, 15, y);
    glyphs(c, win, it[68]!, 1);
    y++;
  }
  if (wearable) {
    let n = 0;
    for (let k = 0; k < 8; k++) {
      if (!it[46 + k]) continue;
      text(trunc(n / 3) * 8 + 3, (n % 3) + y, load(c, k + 470), 5);
      n++;
    }
  } else if (armour) {
    for (let k = 0; k < 6; k++) {
      const v = Math.min(99, (it[33 + 2 * k]! + it[34 + 2 * k]!) >> 1), colour = W(c, SD.pens + 2 * k);
      text(trunc(k / 3) * 9 + 1, (k % 3) + y, load(c, k + 3950), colour);
      at(c, win, trunc(k / 3) * 9 + 7, (k % 3) + y);
      num(c, win, v, 2, 1);
      s.putText(win, 0x25, colour);
    }
  }
}

/**
 * the switch LAB_1554 (CODE+0x39ab4) on a weapon's byte +61: the place message 5500 + n. Exact cases only; any other value leaves the game's local unset
 * (taken as 0 here).
 */
function placeMessage(b: number): number {
  const cases: readonly (readonly number[])[] = [[0, 18, 89], [1, 14, 15, 16, 51, 53, 55, 58, 59], [2, 3], [4, 5, 6, 52, 54, 56, 98], [7, 8, 9, 10, 17, 19, 57, 90],
    [20, 21], [13], [11, 12], [24, 38]];
  const n = cases.findIndex((l) => l.includes(b));
  return n < 0 ? 0 : n;
}

/** LAB_0039 (CODE+0x6ac): the first `mark` of `text` replaced by `by` */
export function substitute(text: Uint8Array, by: Uint8Array, mark: number): Uint8Array {
  const i = text.indexOf(mark);
  return i < 0 ? text : Uint8Array.from([...text.subarray(0, i), ...by, ...text.subarray(i + 1)]);
}

/** LAB_15F5 (CODE+0x3b966): the EQUIP screen: each category's candidates listed and picked, then the power questions */
export function* equipScreen(c: SheetCtx, win: W6Win, low: W6Win, ch: number, colours: number[]): SheetGen<void> {
  const { s } = c, E = eq(c);
  const powers = new Array<number>(8).fill(0);
  const hand = ch % 2 === 0 ? c.ws.left : c.ws.right;
  const hy = trunc(ch / 2) * 4 + 1;
  equipClear(E, ch);
  at(c, hand, 3, hy); s.putTile(hand, 0x25, 4); s.putTile(hand, 0x26, 4);
  deriveStats(E, ch, c.equip());
  itemColumn(c, win, ch, colours);
  const none = load(c, SHEET_MSG.none);
  const F = new Int16Array(16);
  for (let k = 0; k < 8; k++) {
    const n = equipCandidates(E, ch, k, F, c.item);
    if (n <= 0) continue;
    const cand = Array.from(F.subarray(0, n));
    s.fill(low, 0x20, 3, 0);
    s.redraw(low);
    const title = load(c, SHEET_MSG.equipTitle), cat = load(c, SHEET_MSG.category + k);
    at(c, low, 2, 1);
    s.putsTile(low, substitute(title, cat, 0x24), 3);
    bump(low);
    const nx = low.cx, ny = low.cy;
    if (W(c, MD.mouse) === 1) s.putsTile(low, none, 3); else s.putsText(low, none, -5);
    cand.forEach((r, i) => {
      at(c, win, 21, r + 9);
      s.putText(win, 100, 5);
      s.putsText(win, rowName(c, ch, r), 4);
      region(c, i, win.x + 21, r + win.y + 9, win.x + 36, r + win.y + 9);
    });
    region(c, n, low.x + nx, low.y + ny, none.length + low.x + nx - 1, low.y + ny);
    region(c, n + 1, 0xff, 0, 0, 0);
    let sel = -1, key = 0;
    do {
      if (W(c, MD.mouse) === 0) {
        if (sel === -1) { at(c, low, nx, ny); s.putsText(low, none, -5); }
        else { at(c, win, 22, cand[sel]! + 9); s.putsText(win, rowName(c, ch, cand[sel]!), -5); }
      }
      key = yield* input(c, 'equip', { items: [...cand, -1], ask: SHEET_MSG.category + k, at: sel === -1 ? -1 : cand[sel] });
      if (W(c, MD.clicked) === 1) { sel = key < n ? key : -1; key = 5; continue; }
      if (key === 2 || key === 4) {
        if (sel === -1) { at(c, low, nx, ny); s.putsTile(low, none, 3); sel = 0; }
        else {
          at(c, win, 22, cand[sel]! + 9); s.putsText(win, rowName(c, ch, cand[sel]!), 4);
          if (key === 2) sel = sel - 1 >= 0 ? sel - 1 : -1;
          else sel = sel + 1 < n ? sel + 1 : -1;
        }
      }
    } while (key !== 5);
    if (sel !== -1) {
      const r = cand[sel]!;
      const a = equipRow(E, ch, k, r, c.item);
      powers[k] = a.power;
      if (k === 0 || k === 1) { at(c, hand, k + 3, hy); s.putTile(hand, (u8(c, ch, row(r) + 5) + 1) & 0xff, 4); }
      if (a.twoHanded) k++;
      equipReorder(E, ch);
    }
    itemColumn(c, win, ch, colours);
  }
  for (let k = 0; k < 8; k++) {
    if (powers[k]! <= 0) continue;
    s.fill(low, 0x20, 3, 0);
    s.redraw(low);
    const q = load(c, SHEET_MSG.invoke);
    at(c, low, 20 - trunc((q.length + 1) / 2), 1);
    s.putsTile(low, q, 3);
    const nm = rowName(c, ch, u8(c, ch, 272 + k));
    at(c, low, 20 - trunc((nm.length + 11) / 2), 2);
    s.putsTile(low, nm, 3);
    bump(low);
    s.putTile(low, 63, 3);
    bump(low, 2);
    const yes = yield* menu(c, low, SHEET_MSG.yesNo, [1, 1, -1], low.cx, 2, 3, 1, 5, 0, 'power');
    if (yes !== 1) continue;
    equipPower(E, ch, k, powers[k]!);
    drawSheet(c, win, low, ch, colours);
  }
}

/** LAB_14FE (CODE+0x3892a): the character sheet of member `ch` */
export function* characterSheet(c: SheetCtx, ch: number): SheetGen<void> {
  const { s, m, ws } = c;
  const state2 = W(c, SD.state2);
  m.w16(G(c, SD.state), state2);
  load(c, SHEET_MSG.keys).forEach((b, i) => m.w8(G(c, SD.keys) + i, b));
  m.w8(G(c, SD.keys) + load(c, SHEET_MSG.keys).length, 0);
  const panel = s.create(0x14, 4, 0x14, 0x10, 0x1a, -1, 0, 0);
  c.panel = panel;
  s.fill(panel, 0x20, 3, 0);
  s.begin(panel);
  panelFrame(c, panel);
  const win = s.create(0, 0, 0x28, 0x14, 0x14, -1, 0, 0);
  const low = s.create(0, 0x14, 0x28, 4, 0x0f, -1, 0, 0);
  s.end(ws.row24);
  s.fillDivider(ws.row24, ws.row18);
  m.w16(G(c, SD.named), 0);
  const colours: number[] = [];
  let sel: number;
  do {
    drawSheet(c, win, low, ch, colours);
    const flags = new Array<number>(12).fill(1);
    let castable = 1;
    if (state2 === 4 || state2 === 13) {
      for (let i = 0; i < 11; i++) flags[i] = 0;
      for (const i of state2 === 4 ? [0, 3, 8, 10, 1, 4] : [0, 7, 3, 8, 1, 4]) flags[i] = 1;
      castable = 0;
    }
    flags.push(-1);
    if (W(c, SD.party) < 2) { flags[10] = 0; flags[2] = 0; }
    const n = u8(c, ch, 428);
    if (n === 0) { flags[3] = 0; flags[7] = 0; flags[6] = 0; }
    if (n < 2) flags[5] = 0;
    if ((u32(c, ch, 20) | 0) === 0 && n === 0) flags[2] = 0;
    if (!(u8(c, ch, 417) === 0 && u8(c, ch, 292) === 0 && u8(c, ch, 293) === 0)) { flags[1] = 0; flags[6] = 0; }
    sel = yield* menu(c, low, SHEET_MSG.items, flags, 2, 1, 6, 2, 5, positionOf(flags, 11), 'menu');
    switch (sel) {
      case SHEET.equip: yield* equipScreen(c, win, low, ch, colours); break;
      case SHEET.spell: yield* sheetSpell(c, win, low, ch, castable, colours); break;
      case SHEET.trade: yield* trade(c, win, low, ch, colours); break;
      case SHEET.examine: {
        const r = yield* rowPick(c, win, low, SHEET_MSG.examinePick, ch, 0, colours);
        m.w16(G(c, SD.row), r);
        if (r !== -1) yield* examine(c, low, ch, r);
        break;
      }
      case SHEET.bag: yield* bagScreen(c, win, low, ch, colours); break;
      case SHEET.merge: yield* merge(c, win, low, ch, colours); break;
      case SHEET.use: {
        const r = yield* rowPick(c, win, low, SHEET_MSG.use, ch, 0, colours);
        m.w16(G(c, SD.row), r);
        if (r !== -1) yield* sheetUse(c, win, low, ch, r, colours);
        break;
      }
      case SHEET.drop: {
        const r = yield* rowPick(c, win, low, SHEET_MSG.drop, ch, 0, colours);
        m.w16(G(c, SD.row), r);
        if (r !== -1) {
          if (u8(c, ch, row(r) + 7) & 0x43) sound(c, 0);
          else drop(c, ch, r);
        }
        break;
      }
      case SHEET.skill: yield* skillView(c, low, ch); break;
      case SHEET.edit: yield* editMenu(c, win, low, ch, colours); break;
      case SHEET.review: {
        const next = yield* whoPick(c, panel, low, SHEET_MSG.reviewWho, ch);
        if (next !== -1) { m.w16(G(c, SD.member), next); ch = next; m.w16(G(c, SD.named), 0); }
        else m.w16(G(c, SD.member), ch);
        break;
      }
      default: break;
    }
  } while (sel !== SHEET.exit);
  s.destroy(panel, 0);
  s.destroy(low, 0);
  s.destroy(win, 0);
  if (state2 === 4) s.fillDivider(ws.row24, ws.row18);
  else if (state2 === 5 || state2 === 13) { s.dividerMark(ws.row24, ws.row18); if (state2 === 13) s.begin(ws.row24); }
  c.panel = undefined;
}

/** LAB_1294 (CODE+0x30b50) for state 0x11: the sheet of the member in A4-15304 */
export function* reviewState(c: SheetCtx): SheetGen<void> {
  c.m.w16(G(c, SD.blink), 0xffff);
  if (W(c, SD.state) === 0x11) yield* characterSheet(c, W(c, SD.member));
}
