/**
 * Wizardry 6 (Amiga): the character sheet's SPELL and USE commands (game-rules section 33, pass 28). Original TypeScript derived from the
 * disassembly only, diffed against the game under Unicorn (oracle/sheet.py -> oracle/sheet-magic-vectors.json, __tests__/sheet.test.ts).
 *
 *  - `sheetSpell`: LAB_13F0 (CODE+0x35590): the sheet's own spell pick, the points and the stamina (both paid before the effect), the effect.
 *    With `castable` 0 the pick only browses.
 *  - `sheetSpellPick`: LAB_139E: the realm (the sheet's six point pools, or the panel's cancel cell), the spell (a 7-row list), the power and
 *    the target. The routine is the combat pick's (combat-picks.ts) shape with other windows and another frame, not the same code.
 *  - `sheetEffect`: LAB_1359: the sheet's copy of the effects. The party spells are camp-magic.ts `campEffect`'s; this copy redraws the changed
 *    member's box in the panel, has no 39 / 60, and adds 54 (identify: the examine window with a level) and 73 (rows with flag bit 1 dropped).
 *  - `sheetUse`: LAB_142C: a carried item by its byte +69 (pages of text, a spell to learn, a level key, kind 5, or its spell word).
 *  - `pages`: LAB_1424: consecutive messages as pages of a window, with the key wait LAB_141D between pages.
 */
import { blankLine } from './combat-screen';
import { memberBoxAt, printMessage, type W6Win } from './screen';
import { MD } from './combat-menu';
import { centred } from './msgwin';
import { load } from './options-menu';
import { dropRow } from './equip';
import { campEffect, type CampCtx } from './camp-magic';
import { setBit } from './scripted';
import type { Ctx } from './planner';
import { SD, input, num, whoPick, rowPick, anyKey, examine, type SheetCtx, type SheetGen } from './sheet';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');

/** A4 displacements */
export const SMD = {
  spells: -31698, target: -9760, row: -15302, pagePen: -31918, level: -18340, levitate: -18136, flags: -18290, pers: -30310,
  blink: -10596, blinkX: -10590, blinkY: -10588, blinkPen: -10586, blinkStr: -10582,
} as const;
/** message ids */
export const SHEET_MAGIC_MSG = {
  title: 701, panel: 700, realm: 0xf6e, none: 0xf74, cost: 0xf75, spell: 0xfa0, castOn: 502, useOn: 504, usePage: 408, page: 409, identify: 481,
  learned: 0x2d0, tooLow: 0x2d5, wrongClass: 0x2da,
} as const;
/** the item ids LAB_142C's two page cases test on the row picked inside them, and the first message of each page run */
const PAGE_ITEMS: readonly (readonly [number, readonly (readonly [number, number])[]])[] = [
  [1, [[0x18b, 0x2c56], [0x193, 0x2fa8]]],
  [6, [[0x184, 0x4858]]],
];

const G = (c: SheetCtx, d: number) => c.a4 + d;
const W = (c: SheetCtx, d: number) => s16(c.m.u16(G(c, d)));
const P = (c: SheetCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const row = (r: number) => 64 + 8 * r;
const spellRow = (c: SheetCtx, s: number) => G(c, SMD.spells) + 6 * s;
const pen = (c: SheetCtx, realm: number) => s16(c.m.u16(G(c, SD.pens) + 2 * realm));
const points = (c: SheetCtx, ch: number, realm: number) => s16(c.m.u16(P(c, ch) + 40 + 4 * realm));
const region = (c: SheetCtx, k: number, x0: number, y0: number, x1: number, y1: number) => {
  const a = G(c, MD.regions) + 4 * k;
  c.m.w8(a, x0); c.m.w8(a + 1, y0); c.m.w8(a + 2, x1); c.m.w8(a + 3, y1);
};
function poke(c: SheetCtx, a: number, b: ArrayLike<number>): void { for (let k = 0; k < b.length; k++) c.m.w8(a + k, b[k]!); c.m.w8(a + b.length, 0); }
/** LAB_1315 / LAB_1515: a frame tile written straight into the window's cell */
const cell = (win: W6Win, tile: number, y: number, x: number) => { win.cells[2 * (win.w * y + x)] = tile; };
/** LAB_12CD / LAB_12CE / LAB_1384: a tile of font 2 / 4, a WFONT0 character in colour 5, at (x, y) */
const tileAt = (c: SheetCtx, win: W6Win, x: number, y: number, ch: number, font = 2) => { c.s.gotoxy(win, x, y); c.s.putTile(win, ch & 0xff, font); };
const glyphAt = (c: SheetCtx, win: W6Win, x: number, y: number, ch: number) => { c.s.gotoxy(win, x, y); c.s.putText(win, ch & 0xff, 5); };
const blanks = (c: SheetCtx, win: W6Win, x: number, y: number, n: number) => { c.s.gotoxy(win, x, y); for (let k = 0; k < n; k++) c.s.putTile(win, 0x20, 3); };

/** LAB_138B: the pick's panel: the frame, the cancel cell, the power digits and COST */
export function pickPanelFrame(c: SheetCtx, win: W6Win): void {
  const { s } = c;
  s.begin(win);
  s.fill(win, 0, 1, 0);
  cell(win, 0x0e, 0, 0); cell(win, 0x0a, 0, 19); cell(win, 0x15, 2, 0); cell(win, 8, 2, 19);
  for (let x = 1; x < 19; x++) { cell(win, 0x0c, 0, x); cell(win, 7, 2, x); }
  cell(win, 0x0d, 1, 0); cell(win, 5, 1, 19);
  s.gotoxy(win, 1, 1); printMessage(s, SHEET_MAGIC_MSG.panel, win, 0x12, c.msg);
  tileAt(c, win, 2, 1, 0x22, 4); tileAt(c, win, 0x11, 1, 0x22, 4);
  for (let y = 3; y < 9; y++) cell(win, 5, y, 0);
  for (const [t, y] of [[0x0a, 9], [5, 10], [0x16, 11], [0x0d, 12], [0x17, 13], [5, 14], [8, 15]] as const) cell(win, t, y, 0);
  for (const [t, y, x] of [[0x12, 11, 1], [7, 13, 1], [0x22, 11, 2], [0x0d, 12, 2], [0x0b, 13, 2]] as const) cell(win, t, y, x);
  for (let x = 3; x < 6; x++) { cell(win, 0x12, 11, x); cell(win, 7, 13, x); }
  for (let x = 6; x < 9; x++) { cell(win, 0x12, 11, x); cell(win, 0x0c, 13, x); cell(win, 7, 15, x); }
  for (let x = 11; x < 19; x++) { cell(win, 0x12, 11, x); cell(win, 7, 13, x); }
  for (const [t, y, x] of [[0x18, 13, 5], [4, 14, 5], [6, 15, 5], [0x13, 11, 9], [5, 12, 9], [0x0a, 13, 9], [5, 14, 9], [8, 15, 9],
    [0x11, 11, 10], [4, 12, 10], [6, 13, 10], [0x13, 11, 19], [5, 12, 19], [8, 13, 19]] as const) cell(win, t, y, x);
  tileAt(c, win, 1, 12, 0x22);
  for (let k = 0; k < 6; k++) glyphAt(c, win, k + 3, 12, k + 0x18);
  s.gotoxy(win, 1, 14); printMessage(s, SHEET_MAGIC_MSG.cost, win, 0x12, c.msg);
  blanks(c, win, 10, 14, 10); blanks(c, win, 1, 15, 4); blanks(c, win, 10, 15, 10);
  s.end(win); s.redraw(win);
}
/** LAB_1388: the spell list's frame (blank, the scroll column); redrawn when asked */
export function listFrame(c: SheetCtx, win: W6Win, show: number): void {
  const { s } = c;
  s.fill(win, 0x20, 3, 0); s.begin(win);
  tileAt(c, win, 0, 0, 0x45);
  for (let y = 1; y < 6; y++) tileAt(c, win, 0, y, 0x47);
  tileAt(c, win, 0, 6, 0x46);
  s.end(win);
  if (show) s.redraw(win);
}
/** LAB_1395: the spells of `realm` member `ch` knows (record +392 bits), in table order */
function spellsOf(c: SheetCtx, ch: number, realm: number): number[] {
  const out: number[] = [], bits = P(c, ch) + 392;
  for (let k = 0; k < 82; k++) if (c.m.u8(spellRow(c, k)) === realm && ((c.m.u8(bits + (k >> 3)) >> (k & 7)) & 1) === 1) out.push(k);
  return out;
}
/** LAB_1398: seven rows of the list around `sel`; with `hi` the middle one in the realm's pen, padded to column 18 */
export function spellList(c: SheetCtx, win: W6Win, realm: number, sel: number, hi: number, count: number, list: readonly number[]): void {
  const { s } = c;
  listFrame(c, win, 0); s.begin(win);
  for (let d = -3; d <= 3; d++) {
    const i = sel + d;
    if (i < 0 || i >= count) continue;
    s.gotoxy(win, 1, d + 3);
    const on = hi === 1 && d === 0;
    printMessage(s, (list[i]! + SHEET_MAGIC_MSG.spell) & 0xffff, win, on ? pen(c, realm) : 18, c.msg);
    if (on) while (win.cx < 0x12) s.putText(win, 0x20, pen(c, realm));
  }
  s.end(win); s.redraw(win);
}

/** LAB_139E(sheet, low, member, castable): (power << 8) + spell, -1 when left; with `castable` 0 the spell picked, at once */
export function* sheetSpellPick(c: SheetCtx, sheet: W6Win, low: W6Win, ch: number, castable: number): SheetGen<number> {
  const { s, m } = c;
  const panel = s.create(0x14, 4, 0x14, 0x10, 0x16, -1, 0, 0);
  const lw = s.create(0x15, 7, 0x13, 8, 0x17, -1, 0, 0);
  s.fill(lw, 0x20, 3, 0);
  pickPanelFrame(c, panel);
  listFrame(c, lw, 1);
  s.redraw(low);
  const cellOf = (k: number) => ({ x: trunc(k / 3) * 10 + 1, y: (k % 3) * 2 + 14 });
  for (let k = 0; k < 6; k++) { const { x, y } = cellOf(k); region(c, k, sheet.x + x, sheet.y + y, sheet.x + x, sheet.y + y); }
  region(c, 6, panel.x + 1, panel.y + 12, panel.x + 1, panel.y + 12);
  const word = (d: number, v: number) => m.w16(G(c, d), v & 0xffff);
  const blink = (first: ArrayLike<number> | null, p1: number, second: ArrayLike<number> | null, p2: number) => {
    if (second) poke(c, G(c, SMD.blinkStr) + 24, second);
    word(SMD.blinkPen + 2, p2);
    if (first) poke(c, G(c, SMD.blinkStr), first);
    word(SMD.blinkPen, p1);
  };
  /** LAB_1385: a realm's pool icon back (on the sheet), or the panel's cancel cell */
  const restore = (k: number) => { if (k === -1) tileAt(c, panel, 1, 12, 0x22); else { const { x, y } = cellOf(k); tileAt(c, sheet, x, y, k + 0x23); } };
  const line = (id: number, colour: number) => { blankLine(s, panel, 11, 12, 18, 12); s.gotoxy(panel, 11, 12); printMessage(s, id & 0xffff, panel, colour, c.msg); };
  const noCost = () => blankLine(s, panel, 6, 14, 8, 14);
  const gone = () => { word(SMD.blink, 0xffff); s.destroy(panel, 0); s.destroy(lw, 0); };
  const costAt = (cost: number, realm: number) => {
    s.gotoxy(panel, 6, 14);
    if (s16(cost) > points(c, ch, realm)) s.putsText(panel, '***', pen(c, realm)); else num(c, panel, cost, 3, pen(c, realm));
  };
  let realm = 0, count = 0, list: number[] = [], sel = 0;
  for (;;) {
    // LAB_13A0: the realm
    region(c, 7, 0xff, 0, 0, 0);
    let redraw = 1, k = 0;
    do {
      if (redraw === 1) {
        word(SMD.blink, 1);
        if (realm === -1) {
          c.blinkWin = panel; word(SMD.blinkX, 1); word(SMD.blinkY, 12);
          line(SHEET_MAGIC_MSG.none, 9); noCost();
          count = -1;
          listFrame(c, lw, 1);
        } else {
          c.blinkWin = sheet; const { x, y } = cellOf(realm); word(SMD.blinkX, x); word(SMD.blinkY, y);
          line(realm + SHEET_MAGIC_MSG.realm, pen(c, realm)); noCost();
          list = spellsOf(c, ch, realm); count = list.length;
          spellList(c, lw, realm, 0, 0, count, list);
        }
        blink([(realm + 0x23) & 0xff], 0x11, [0x63], 5);
        redraw = 0;
      }
      k = yield* input(c, 'realm', { pick: { realm, list: realm === -1 ? [] : list } });
      if (W(c, MD.clicked) === 1) {
        if (k === realm) k = 5;
        else {
          restore(realm);
          if (k < 6) { realm = k; k = 0; } else { realm = -1; k = 5; count = -1; }
        }
        redraw = 1;
      } else if (k === 1) {
        if (realm === -1) { restore(realm); realm = 4; redraw = 1; } else if (realm - 3 >= 0) { restore(realm); realm -= 3; redraw = 1; }
      } else if (k === 2) {
        if (realm !== -1 && realm % 3 > 0) { restore(realm); realm--; redraw = 1; }
      } else if (k === 3) {
        if (realm !== -1) { restore(realm); redraw = 1; realm = realm + 3 < 6 ? realm + 3 : -1; }
      } else if (k === 4) {
        if (realm !== -1 && (realm % 3) + 1 < 3) { restore(realm); realm++; redraw = 1; }
      }
    } while (k !== 5 || count === 0);
    if (realm === -1) { gone(); return -1; }
    // LAB_13B4: the spell
    restore(realm);
    sel = 0;
    let back = 0;
    c.blinkWin = lw; word(SMD.blinkX, 1); word(SMD.blinkY, 3);
    poke(c, G(c, SMD.blinkStr), new Array<number>(15).fill(0x20)); word(SMD.blinkPen, 0);
    region(c, 7, lw.x, lw.y, lw.x, lw.y);
    region(c, 8, lw.x, lw.y + 6, lw.x, lw.y + 6);
    region(c, 9, lw.x + 1, lw.y + 3, lw.x + 0x12, lw.y + 3);
    region(c, 10, 0xff, 0, 0, 0);
    do {
      word(SMD.blink, 1);
      blink(null, m.u16(G(c, SMD.blinkPen)), load(c, (list[sel]! + SHEET_MAGIC_MSG.spell) & 0xffff), pen(c, realm));
      spellList(c, lw, realm, sel, 1, count, list);
      costAt(m.u8(spellRow(c, list[sel]!) + 2), realm);
      k = yield* input(c, 'list', { pick: { realm, list, sel } });
      if (W(c, MD.clicked) === 1) {
        if (k < 6) { realm = k; k = 1; }
        else if (k === 6) { gone(); return -1; }
        else if (k === 7) k = 2;
        else if (k === 8) k = 4;
        else if (k === 9) k = 5;
      }
      if (k === 1) back = 1;
      else if (k === 2) { if (sel > 0) sel--; }
      else if (k === 4) { if (sel + 1 < count) sel++; }
    } while (k !== 5 && back !== 1);
    if (back !== 1) break;
  }
  const spell = list[sel]!;
  if (!castable) { gone(); return spell; }
  // LAB_13C4: the power
  listFrame(c, lw, 0); s.begin(lw); s.gotoxy(lw, 1, 3); printMessage(s, (spell + SHEET_MAGIC_MSG.spell) & 0xffff, lw, 0x12, c.msg); s.end(lw); s.redraw(lw);
  let power = 1, maxp = s16(s16(m.u16(P(c, ch) + 36)) - m.u8(spellRow(c, spell) + 1) + 1);
  maxp = maxp < 1 ? 1 : maxp > 6 ? 6 : maxp;
  for (let k = 0; k < maxp; k++) region(c, k, panel.x + 3 + k, panel.y + 12, panel.x + 3 + k, panel.y + 12);
  region(c, maxp, panel.x + 1, panel.y + 12, panel.x + 1, panel.y + 12);
  region(c, maxp + 1, 0xff, 0, 0, 0);
  c.blinkWin = panel;
  let redraw = 1, k = 0, cost = 0;
  const lowlight = () => { s.gotoxy(panel, power + 2, 12); s.putText(panel, (power + 0x17) & 0xff, 5); };
  do {
    cost = (m.u8(spellRow(c, spell) + 2) * power) & 0xffff;
    if (redraw === 1) {
      redraw = 0;
      word(SMD.blink, 1);
      if (power === 0) {
        word(SMD.blinkX, 1); word(SMD.blinkY, 12); blink([0x22], 0x11, [0x63], 5);
        line(SHEET_MAGIC_MSG.none, 9); noCost();
      } else {
        word(SMD.blinkX, power + 2); word(SMD.blinkY, 12); blink([0x20], 0, [(power + 0x17) & 0xff], 7);
        costAt(cost, realm);
      }
    }
    k = yield* input(c, 'power', { pick: { realm, spell, power, max: maxp } });
    if (W(c, MD.clicked) === 1) {
      if (k + 1 === power) k = 5;
      else { lowlight(); power = k < maxp ? k + 1 : 0; k = power === 0 ? 5 : 0; }
      redraw = 1;
    } else if (k === 1) {
      if (power > 0) { lowlight(); power--; redraw = 1; }
    } else if (k === 3) {
      if (power === 0) { restore(-1); blankLine(s, panel, 11, 12, 18, 12); s.gotoxy(panel, 11, 12); printMessage(s, (realm + SHEET_MAGIC_MSG.realm) & 0xffff, panel, pen(c, realm), c.msg); power = 1; redraw = 1; }
      else if (power < maxp) { lowlight(); power++; redraw = 1; }
    }
  } while (k !== 5 || s16(cost) > points(c, ch, realm));
  gone();
  if (power === 0) return -1;
  if (m.u8(spellRow(c, spell) + 4) === 1) {
    const v = yield* whoPick(c, c.panel!, low, SHEET_MAGIC_MSG.castOn, -1);
    word(SMD.target, v);
    if (v === -1) return -1;
  }
  return s16((power << 8) + spell);
}

/** LAB_1352(panel, member): the member's box drawn in the panel, shown for the pause LAB_005E(4) */
function memberLine(c: SheetCtx, ch: number): void {
  const panel = c.panel!;
  c.s.end(panel);
  const rec = Uint8Array.from({ length: 0x1b0 }, (_, k) => c.m.u8(P(c, ch) + k));
  memberBoxAt(c.s, panel, (ch % 2) * 9 + 2, trunc(ch / 2) * 4 + 2, rec, W(c, SD.orderB + 2 * ch), c.tables);
  c.fx.push(['LAB_005E', hex16(4)]);
  c.s.begin(panel);
}

/** the spells whose effect is `campEffect`'s (the sheet's copy and the camp's are the same arithmetic) */
const SHARED: ReadonlySet<number> = new Set([10, 15, 26, 30, 38, 41, 46, 51, 53, 57, 64, 68, 70, 77, 80, 81]);
/** those that redraw the target's box afterwards (46 and 77 only when their condition held) */
const BOXED: ReadonlySet<number> = new Set([10, 15, 26, 51, 57, 64]);

/** LAB_1359(member, spell, power, target, sheet, low) */
export function* sheetEffect(c: SheetCtx, sheet: W6Win, low: W6Win, caster: number, spell: number, power: number, target: number, colours: number[]): SheetGen<void> {
  const { m, s } = c, k = s16(spell);
  if (SHARED.has(k)) {
    const tp = P(c, target), p = s16(power);
    const held = (k === 46 && m.u8(tp + 417) === 2 && ((3 * p) & 0xffff) > ((21 - m.u8(tp + 303)) & 0xffff))
      || (k === 77 && m.u8(tp + 417) === 3 && ((3 * p) & 0xffff) > ((18 - m.u8(tp + 303)) & 0xffff));
    const cc = { m, a4: c.a4, random: (n: number) => c.rng.random(n), fx: c.fx } as unknown as CampCtx;
    campEffect(cc, caster, k, p, target).next();
    if (BOXED.has(k) || held) memberLine(c, target);
  } else if (k === 54) {
    if (m.u8(P(c, caster) + 428) === 0) return;
    s.flush();
    const r = yield* rowPick(c, sheet, low, SHEET_MAGIC_MSG.identify, caster, 0, colours);
    m.w16(G(c, SMD.row), r & 0xffff);
    if (r !== -1) yield* examine(c, low, caster, r, power);
  } else if (k === 73) {
    // the rows after a dropped one move up and the count goes on, as the game's loop does
    for (let i = 0; i < m.u8(P(c, caster) + 428); i++) if (m.u8(P(c, caster) + row(i) + 7) & 2) dropRow({ m: m as never, a4: c.a4, rng: c.rng }, caster, i);
  }
}

/** LAB_13F0(sheet, low, member, castable): SPELL */
export function* sheetSpell(c: SheetCtx, sheet: W6Win, low: W6Win, ch: number, castable: number, colours: number[]): SheetGen<void> {
  const { s, m } = c;
  s.fill(low, 0x20, 3, 0);
  s.begin(low);
  s.gotoxy(low, 8, 1);
  printMessage(s, SHEET_MAGIC_MSG.title, low, 0x12, c.msg);
  s.end(low);
  const v = yield* sheetSpellPick(c, sheet, low, ch, castable);
  if (!castable) { m.w16(G(c, SMD.blink), 0xffff); return; }
  if (v === -1) return;
  m.w16(G(c, SMD.blink), 0xffff);
  const power = trunc(v / 256), spell = v % 256;
  const sr = spellRow(c, spell), sp = P(c, ch) + 40 + 4 * m.u8(sr);
  m.w16(sp, (m.u16(sp) - Math.imul(m.u8(sr + 2), power & 0xffff)) & 0xffff);
  const st = P(c, ch) + 28;
  m.w16(st, (m.u16(st) - ((c.rng.random(power) + m.u8(sr + 1) + power) & 0xffff)) & 0xffff);
  if (s16(m.u16(st)) < 0) { m.w16(st, 0); m.w8(P(c, ch) + 292, (c.rng.random(6) + 6) & 0xff); }
  yield* sheetEffect(c, sheet, low, ch, spell, power, s16(m.u16(G(c, SMD.target))), colours);
}

/** LAB_1421: the page window's frame */
function pageFrame(c: SheetCtx, win: W6Win): void {
  c.s.fill(win, 0, 1, 0);
  cell(win, 9, 0, 0); cell(win, 10, 0, 39); cell(win, 6, 15, 0); cell(win, 8, 15, 39);
  for (let x = 1; x < 39; x++) { cell(win, 12, 0, x); cell(win, 7, 15, x); }
  for (let y = 1; y < 15; y++) { cell(win, 4, y, 0); cell(win, 5, y, 39); }
  c.s.redraw(win);
}
/** LAB_141D: "press" on the low window until a click or Return */
function* pageWait(c: SheetCtx, low: W6Win): SheetGen<void> {
  const { s } = c;
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
  centred(s, low, load(c, SHEET_MAGIC_MSG.page), 2, 0x12);
  yield* anyKey(c, 'page');
  s.fill(low, 0x20, 3, 0);
  s.redraw(low);
}
/** LAB_1424(low, id): messages `id`, `id` + 1, ... up to the first missing one. A leading '!' skips a row, '@' starts a new page, '$' is column 1,
 * '^' the column of the line before */
export function* pages(c: SheetCtx, low: W6Win, first: number): SheetGen<void> {
  const { s } = c;
  const win = s.create(0, 4, 0x28, 0x10, 0x1f, -1, 0, 0);
  pageFrame(c, win);
  let line = 1, col = 1, last = 1;
  for (let id = first & 0xffff; c.msg(id) !== undefined; id = (id + 1) & 0xffff) {
    let t = load(c, id);
    if (t[0] === 0x21) { t = t.subarray(1); line++; }
    if (t[0] === 0x40) { t = t.subarray(1); line = 13; }
    if (line === 13) { yield* pageWait(c, low); pageFrame(c, win); line = 1; }
    line++;
    col = 20 - trunc((t.length + 1) / 2);
    if (t[0] === 0x24) { t = t.subarray(1); col = 1; }
    else if (t[0] === 0x5e) { t = t.subarray(1); col = last; }
    s.gotoxy(win, col, line);
    s.putsText(win, t, W(c, SMD.pagePen));
    last = col;
  }
  yield* pageWait(c, low);
  s.destroy(win, 0);
}

/** LAB_1313: one charge of carried row `r` used; the row goes with the last one */
function useCharge(c: SheetCtx, ch: number, r: number): void {
  const a = P(c, ch) + row(r) + 6, n = c.m.u8(a);
  if (n === 0) return;
  c.m.w8(a, n - 1);
  if (n === 1) dropRow({ m: c.m as never, a4: c.a4, rng: c.rng }, ch, r);
}

/** LAB_142C(sheet, low, member, row): USE of the carried row picked on the sheet */
export function* sheetUse(c: SheetCtx, sheet: W6Win, low: W6Win, ch: number, r: number, colours: number[]): SheetGen<void> {
  const { m } = c, p = P(c, ch);
  const it = c.item(m.u16(p + row(r)));
  const word = (o: number) => s16((it[o]! << 8) | it[o + 1]!);
  const kind = it[69]!;
  if (kind === 0) {
    const sw = word(28);
    if (sw === 0) return;
    const power = trunc(sw / 256), spell = sw % 256;
    if (m.u8(spellRow(c, spell) + 4) === 1) {
      const v = yield* whoPick(c, c.panel!, low, SHEET_MAGIC_MSG.useOn, -1);
      m.w16(G(c, SMD.target), v & 0xffff);
      if (v === -1) return;
    }
    yield* sheetEffect(c, sheet, low, ch, spell, power, s16(m.u16(G(c, SMD.target))), colours);
    useCharge(c, ch, r);
    return;
  }
  const paged = PAGE_ITEMS.find(([k]) => k === kind);
  if (paged) {
    // the game asks for a row again here and reads the item id of that answer (-1 included)
    const again = yield* rowPick(c, sheet, low, SHEET_MAGIC_MSG.usePage, ch, 0, colours);
    const id = m.u16(p + row(again));
    for (const [item, first] of paged[1]) if (id === item) { yield* pages(c, low, first); break; }
  } else if (kind === 2) {
    yield* pages(c, low, (it[18]! << 8) | it[19]!);
  } else if (kind === 3) {
    const cls = m.u8(p + 415);
    if (((it[54 + (cls >> 3)]! >> (cls & 7)) & 1) !== 1) { yield* pages(c, low, SHEET_MAGIC_MSG.wrongClass); return; }
    const spell = word(28) % 256;
    if (((2 * m.u8(spellRow(c, spell) + 1)) & 0xffff) > m.u16(p + 36)) { yield* pages(c, low, SHEET_MAGIC_MSG.tooLow); return; }
    setBit({ m: c.m, a4: c.a4 } as unknown as Ctx, p + 392, spell, 1);
    yield* pages(c, low, SHEET_MAGIC_MSG.learned);
    dropRow({ m: m as never, a4: c.a4, rng: c.rng }, ch, r);
  } else if (kind === 4) {
    const lv = word(24);
    if (W(c, SMD.level) !== lv) return;
    const X = { m: c.m, a4: c.a4 } as unknown as Ctx, trans = G(c, SMD.flags) + lv * 10, pers = G(c, SMD.pers) + lv * 10;
    setBit(X, trans, it[26]!, 0); setBit(X, pers, it[26]!, 0);
    setBit(X, trans, it[27]!, 1); setBit(X, pers, it[27]!, 1);
    useCharge(c, ch, r);
  } else if (kind === 5) {
    if (W(c, SMD.level) === 8) m.w16(G(c, SMD.levitate), 1);
  }
}
