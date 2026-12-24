/**
 * Wizardry 6 (Amiga): the spell pick LAB_0B92 (CODE+0x1bba8) and the item pick LAB_0BE4 (CODE+0x1cb96) of the party's combat order menu
 * (game-rules section 19, pass 14). LAB_0C05 (combat-menu.ts) calls them for options 3 (spell) and 4 (use); they are their only callers.
 * Checked against the game under the Unicorn harness (oracle/screen5.py, __tests__/screen5.test.ts): the display and the click regions at
 * every input wait, the return value, the pseudo-records, the table A4-10534, the blink state A4-10596..-10535, the generator.
 *
 * Callees ported here: the realm panel LAB_0B83 with its frame LAB_0B7A / LAB_0B79, the icon and digit helpers LAB_0B72 / LAB_0B71, the icon
 * restore LAB_0B73, the list frame LAB_0B76, the realm's known spells LAB_0B89, the spell list LAB_0B8C, the item list LAB_0BDB, the number
 * printer LAB_0038 (LAB_0031 / LAB_002C) and the blank row LAB_0020 (combat-screen.ts `blankLine`). The blink LAB_0AFA is in combat-menu.ts
 * (`Run.blinkStep`), called from the input wait LAB_0B09.
 *
 * Tables the picks read, at the game's addresses: the spell table A4-31698 (82 x 6: realm, level, SP per power, flags, target kind, casters),
 * the realm pens A4-31916 (6 words), the realm panel's frame A4-31206 (49 x 4), the stackable-kind table A4-31716; the item records come from
 * `MenuCtx.item` (LoadRecord section 1, 74 bytes).
 */
import type { W6Win } from './screen';
import { printMessage } from './screen';
import { blankLine } from './combat-screen';
import type { MenuInput, MenuWait, Run } from './combat-menu';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;

/** A4 displacements of the picks' state and tables */
export const PD = {
  blink: -10596, blinkWin: -10594, blinkX: -10590, blinkY: -10588, blinkPen: -10586, blinkStr: -10582,
  spells: -31698, pens: -31916, frame: -31206, stack: -31716,
} as const;
/** message ids: realm names 0xf6e + realm, the panel's cancel line 0xf74, COST 0xf75, spell names 0xfa0 + spell, the item window's title / cancel, the target headers */
export const PICK_MSG = { realm: 0xf6e, none: 0xf74, cost: 0xf75, spell: 0xfa0, itemTitle: 0xdb0, itemCancel: 0xdb1, spellGroup: 0xe13, itemGroup: 0xe14, spellMember: 0xe19, itemMember: 0xe1a } as const;

type Gen<T> = Generator<MenuWait, T, MenuInput>;

/** LAB_0038 (CODE+0x688): a signed number right-aligned in `width` cells (the last `width` characters when longer); pen >= 16 = tiles of font pen - 15 */
export function putNumber(r: Run, win: W6Win, n: number, width: number, pen: number): void {
  const s = r.c.s, v = s16(n), p = s16(pen);
  const str = Uint8Array.from(`${v < 0 ? '-' : ''}${Math.abs(v)}`, ch => ch.charCodeAt(0));
  let w = s16(width);
  while (str.length - w < 0) { if (p >= 16) s.putTile(win, 0x20, p - 15); else s.putText(win, 0x20, p); w--; }
  const tail = str.subarray(str.length - w);
  if (p >= 16) s.putsTile(win, tail, p - 15); else s.putsText(win, tail, p);
}

/** LAB_0B72: a tile of font 2 at (x, y) */
const tile = (r: Run, win: W6Win, x: number, y: number, ch: number) => { r.c.s.gotoxy(win, x, y); r.c.s.putTile(win, ch & 0xff, 2); };
/** LAB_0B71: a WFONT0 character in colour 5 at (x, y) */
const glyph = (r: Run, win: W6Win, x: number, y: number, ch: number) => { r.c.s.gotoxy(win, x, y); r.c.s.putText(win, ch & 0xff, 5); };
/** LAB_0B73: realm k's icon back (k = -1: the cancel cell) */
function restoreIcon(r: Run, win: W6Win, k: number): void {
  if (k === -1) tile(r, win, 0xd, 3, 0x22);
  else tile(r, win, trunc(k / 3) * 6 + 1, (k % 3) * 2 + 1, k + 0x23);
}
/** LAB_0B76: the list window's frame (blank, the scroll column); redrawn when asked */
function listFrame(r: Run, win: W6Win, show: number): void {
  const s = r.c.s;
  s.fill(win, 0x20, 3, 0); s.begin(win);
  tile(r, win, 1, 0, 0x45);
  for (let y = 1; y < 4; y++) tile(r, win, 1, y, 0x47);
  tile(r, win, 1, 4, 0x46);
  s.end(win);
  if (show) s.redraw(win);
}
/** LAB_0B7A with LAB_0B79: the panel's frame from the table A4-31206 (x, y, character, end | direction << 7), straight into the cells */
function panelFrame(r: Run, win: W6Win): void {
  const m = r.m, T = r.g(PD.frame);
  const cell = (x: number, y: number, ch: number) => { const k = (((win.w * y) & 0xffff) + x) & 0xffff; if (2 * k < win.cells.length) win.cells[2 * k] = ch & 0xff; };
  for (let e = 0; e < 49; e++) {
    const x = m.u8(T + 4 * e), y = m.u8(T + 4 * e + 1), ch = m.u8(T + 4 * e + 2), b = m.u8(T + 4 * e + 3), end = b & 0x7f;
    if (!end) cell(x, y, ch);
    else if (!(b >> 7)) for (let k = x; k < end; k++) cell(k, y, ch);
    else for (let k = y; k < end; k++) cell(x, k, ch);
  }
}
const pen = (r: Run, realm: number) => s16(r.m.u16(r.g(PD.pens) + 2 * realm));
const sp = (r: Run, p: number, realm: number) => s16(r.m.u16(r.R(p) + 40 + 4 * realm));
const row = (r: Run, spell: number) => r.g(PD.spells) + 6 * spell;

/** LAB_0B83: the realm panel: frame, the six realm icons and the cancel cell, each realm's spell points, the power digits 1..6, COST */
function realmPanel(r: Run, win: W6Win, p: number): void {
  const s = r.c.s;
  s.begin(win); s.fill(win, 0, 1, 0);
  panelFrame(r, win);
  for (let k = 0; k < 6; k++) restoreIcon(r, win, k);
  tile(r, win, 0xd, 3, 0x22);
  for (let d = 0; d < 6; d++) { s.gotoxy(win, d < 3 ? 3 : 9, (d % 3) * 2 + 1); putNumber(r, win, sp(r, p, d), 3, pen(r, d)); }
  for (let d = 0; d < 6; d++) glyph(r, win, d + 0xf, 3, d + 0x18);
  s.gotoxy(win, 0xd, 5); printMessage(s, PICK_MSG.cost, win, 0x12, r.c.msg);
  s.gotoxy(win, 0xd, 6);
  for (let k = 0; k < 4; k++) s.putTile(win, 0x20, 3);
  s.end(win); s.redraw(win);
}
/** LAB_0B89: the spells of `realm` member p knows (record +392 bits), in table order */
function spellsOf(r: Run, p: number, realm: number): number[] {
  const out: number[] = [], bits = r.R(p) + 392;
  for (let k = 0; k < 82; k++) if (r.m.u8(row(r, k)) === realm && ((r.m.u8(bits + (k >> 3)) >> (k & 7)) & 1) === 1) out.push(k);
  return out;
}
/** LAB_0B8C: five rows of the list around `sel`; with `hi` the middle one in the realm's pen, padded to column 17 */
function spellList(r: Run, win: W6Win, realm: number, sel: number, hi: number, count: number, list: number[]): void {
  const s = r.c.s;
  listFrame(r, win, 0); s.begin(win);
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= count) continue;
    s.gotoxy(win, 2, d + 2);
    const on = hi === 1 && d === 0;
    printMessage(s, (list[i]! + PICK_MSG.spell) & 0xffff, win, on ? pen(r, realm) : 18, r.c.msg);
    if (on) while (win.cx < 0x11) s.putText(win, 0x20, pen(r, realm));
  }
  s.end(win); s.redraw(win);
}
/** a string into game memory (as strcpy / GetMessage leave it) */
function poke(r: Run, d: number, b: ArrayLike<number>): void { for (let k = 0; k < b.length; k++) r.m.w8(r.g(d) + k, b[k]!); r.m.w8(r.g(d) + b.length, 0); }
const textOf = (r: Run, id: number) => r.text(id);

/** the target prompt after a pick (target kind in the spell table's byte 4): 1 = a party member (LAB_0B45), 2 = a monster group (LAB_0B22); -1 = cancelled */
function* aim(r: Run, win: W6Win, p: number, spell: number, memberMsg: number, groupMsg: number): Gen<number> {
  const kind = r.m.u8(row(r, spell) + 4), A = r.A(p);
  if (kind === 1) {
    r.c.s.fill(win, 0x20, 3, 0); r.c.s.flush();
    r.m.w8(A + 31, 0);
    const v = yield* r.moveTo(memberMsg);
    if (v === -1) return -1;
    r.m.w8(A + 32, v);
  } else if (kind === 2) {
    const v = yield* r.target(win, groupMsg, 3, 0);
    if (v === -1) return -1;
    r.m.w8(A + 31, v);
  }
  return 0;
}

/**
 * LAB_0B92 (CODE+0x1bba8): member p's spell. Three stages in two windows (the realm panel (0, 18, 23 x 7) and the list (22, 19, 18 x 6)): the
 * realm (its icons, or the cancel cell), the spell from the realm's known spells (a click on a realm icon goes back), the power 1..max with
 * max = level - spell level + 1 in 1..6 (power 0 = cancel); a spell is taken only when its cost (SP per power x power) is within the realm's
 * points. Then its target. Returns (power << 8) + spell, or -1.
 * `after` replaces the target step: the NPC meeting's copy LAB_1908 (npc-magic.ts) is this routine with a member pick LAB_17D9 instead.
 */
export function* spellPick(r: Run, win: W6Win, p: number, after?: (spell: number) => Gen<number>): Gen<number> {
  const { s } = r.c, m = r.m;
  const w1 = s.create(0, 0x12, 0x17, 7, 0x19, -1, 0, 0);
  const w2 = s.create(0x16, 0x13, 0x12, 6, 0x1a, -5, 0, 0);
  realmPanel(r, w1, p);
  listFrame(r, w2, 1);
  let realm = 0, count = 0, list: number[] = [], sel = 0;
  for (let k = 0; k < 6; k++) { const x = trunc(k / 3) * 6 + 1, y = (k % 3) * 2 + 1; r.region(k, w1.x + x, w1.y + y, w1.x + x, w1.y + y); }
  r.region(6, w1.x + 0xd, w1.y + 3, w1.x + 0xd, w1.y + 3);
  const W = (d: number, v: number) => m.w16(r.g(d), v);
  const cancelLine = () => { blankLine(s, w1, 0xd, 1, 0x14, 1); s.gotoxy(w1, 0xd, 1); printMessage(s, PICK_MSG.none, w1, 9, r.c.msg); };
  const realmLine = () => { blankLine(s, w1, 0xd, 1, 0x14, 1); s.gotoxy(w1, 0xd, 1); printMessage(s, (realm + PICK_MSG.realm) & 0xffff, w1, pen(r, realm), r.c.msg); };
  const costAt = (cost: number) => { s.gotoxy(w1, 0x12, 5); if (s16(cost) > sp(r, p, realm)) s.putsText(w1, '***', pen(r, realm)); else putNumber(r, w1, cost, 3, pen(r, realm)); };
  for (;;) {
    // LAB_0B94: the realm
    r.region(7, 0xff, 0, 0, 0);
    let redraw = 1, k = 0;
    r.blinkWin = w1;
    do {
      if (redraw === 1) {
        W(PD.blink, 1);
        if (realm === -1) {
          W(PD.blinkX, 0xd); W(PD.blinkY, 3);
          cancelLine(); blankLine(s, w1, 0x12, 5, 0x14, 5);
          count = -1;
          listFrame(r, w2, 1);
        } else {
          W(PD.blinkX, trunc(realm / 3) * 6 + 1); W(PD.blinkY, (realm % 3) * 2 + 1);
          realmLine(); blankLine(s, w1, 0x12, 5, 0x14, 5);
          list = spellsOf(r, p, realm); count = list.length;
          spellList(r, w2, realm, 0, 0, count, list);
        }
        poke(r, PD.blinkStr + 24, [0x63]); W(PD.blinkPen + 2, 5); poke(r, PD.blinkStr, [(realm + 0x23) & 0xff]); W(PD.blinkPen, 0x11);
        redraw = 0;
      }
      const inp = yield* r.input('realm', { realm, list: realm === -1 ? [] : list });
      k = inp.v;
      if (inp.click) {
        if (k === realm) k = 5;
        else {
          restoreIcon(r, w1, realm);
          if (k < 6) { realm = k; k = 0; } else { realm = -1; k = 5; count = -1; }
        }
        redraw = 1;
      } else if (k === 1) {
        if (realm === -1) { restoreIcon(r, w1, realm); realm = 4; redraw = 1; } else if (realm - 3 >= 0) { restoreIcon(r, w1, realm); realm -= 3; redraw = 1; }
      } else if (k === 2) {
        if (realm !== -1 && realm % 3 > 0) { restoreIcon(r, w1, realm); realm--; redraw = 1; }
      } else if (k === 3) {
        if (realm !== -1) { restoreIcon(r, w1, realm); redraw = 1; realm = realm + 3 < 6 ? realm + 3 : -1; }
      } else if (k === 4) {
        if (realm !== -1 && (realm % 3) + 1 < 3) { restoreIcon(r, w1, realm); realm++; redraw = 1; }
      }
    } while (k !== 5 || count === 0);
    if (realm === -1) { W(PD.blink, 0xffff); s.destroy(w1, 0); s.destroy(w2, 0); return -1; }
    // LAB_0BA8: the spell
    restoreIcon(r, w1, realm);
    sel = 0;
    let back = 0;
    r.blinkWin = w2;
    W(PD.blinkX, 2); W(PD.blinkY, 2);
    poke(r, PD.blinkStr, new Array<number>(15).fill(0x20)); W(PD.blinkPen, 0);
    r.region(7, w2.x + 1, w2.y, w2.x + 1, w2.y);
    r.region(8, w2.x + 1, w2.y + 4, w2.x + 1, w2.y + 4);
    r.region(9, w2.x + 2, w2.y + 2, w2.x + 0x13, w2.y + 2);
    r.region(10, 0xff, 0, 0, 0);
    do {
      W(PD.blink, 1);
      poke(r, PD.blinkStr + 24, textOf(r, (list[sel]! + PICK_MSG.spell) & 0xffff));
      W(PD.blinkPen + 2, pen(r, realm));
      spellList(r, w2, realm, sel, 1, count, list);
      costAt(m.u8(row(r, list[sel]!) + 2));
      const inp = yield* r.input('list', { realm, list, sel });
      k = inp.v;
      if (inp.click) {
        if (k < 6) { realm = k; k = 1; }
        else if (k === 6) { W(PD.blink, 0xffff); s.destroy(w1, 0); s.destroy(w2, 0); return -1; }
        else if (k === 7) k = 2;
        else if (k === 8) k = 4;
        else if (k === 9) k = 5;
      }
      if (k === 1) back = 1;
      else if (k === 2) { if (sel > 0) sel--; }
      else if (k === 4) { if (sel + 1 < count) sel++; }
    } while (k !== 5 && back !== 1);
    if (back === 1) continue;
    break;
  }
  // LAB_0BB7: the power
  const spell = list[sel]!;
  listFrame(r, w2, 0); s.begin(w2); s.gotoxy(w2, 2, 2); printMessage(s, (spell + PICK_MSG.spell) & 0xffff, w2, 0x12, r.c.msg); s.end(w2); s.redraw(w2);
  r.blinkWin = w1;
  let power = 1, maxp = s16(m.u16(r.R(p) + 36)) - m.u8(row(r, spell) + 1) + 1;
  maxp = maxp < 1 ? 1 : maxp > 6 ? 6 : maxp;
  for (let k = 0; k < maxp; k++) r.region(k, w1.x + k + 0xf, w1.y + 3, w1.x + k + 0xf, w1.y + 3);
  r.region(maxp, w1.x + 0xd, w1.y + 3, w1.x + 0xd, w1.y + 3);
  r.region(maxp + 1, 0xff, 0, 0, 0);
  let redraw = 1, k = 0, cost = 0;
  const lowlight = () => { s.gotoxy(w1, power + 0xe, 3); s.putText(w1, (power + 0x17) & 0xff, 5); };
  do {
    cost = (m.u8(row(r, spell) + 2) * power) & 0xffff;
    if (redraw === 1) {
      redraw = 0;
      W(PD.blink, 1);
      if (power === 0) {
        W(PD.blinkX, 0xd); W(PD.blinkY, 3); poke(r, PD.blinkStr + 24, [0x63]); W(PD.blinkPen + 2, 5); poke(r, PD.blinkStr, [0x22]); W(PD.blinkPen, 0x11);
        cancelLine(); blankLine(s, w1, 0x12, 5, 0x14, 5);
      } else {
        W(PD.blinkX, power + 0xe); W(PD.blinkY, 3); poke(r, PD.blinkStr + 24, [(power + 0x17) & 0xff]); W(PD.blinkPen + 2, 7); poke(r, PD.blinkStr, [0x20]); W(PD.blinkPen, 0);
        costAt(cost);
      }
    }
    const inp = yield* r.input('power', { realm, spell, power, max: maxp });
    k = inp.v;
    if (inp.click) {
      if (k + 1 === power) k = 5;
      else { lowlight(); power = k < maxp ? k + 1 : 0; k = power === 0 ? 5 : 0; }
      redraw = 1;
    } else if (k === 1) {
      if (power > 0) { lowlight(); power--; redraw = 1; }
    } else if (k === 3) {
      if (power === 0) { restoreIcon(r, w1, -1); realmLine(); power = 1; redraw = 1; }
      else if (power < maxp) { lowlight(); power++; redraw = 1; }
    }
  } while (k !== 5 || s16(cost) > sp(r, p, realm));
  W(PD.blink, 0xffff); s.destroy(w1, 0); s.destroy(w2, 0);
  if (power === 0) return -1;
  if (after) { if ((yield* after(spell)) === -1) return -1; }
  else if ((yield* aim(r, win, p, spell, PICK_MSG.spellMember, PICK_MSG.spellGroup)) === -1) return -1;
  return s16((power << 8) + spell);
}

/** LAB_0BDB: five rows of the item list around `sel` (name, a count for stackable kinds, the slot's mark tile); with `hi` the middle one in colour 3 */
function itemList(r: Run, win: W6Win, p: number, sel: number, hi: number, names: (i: number) => Uint8Array, counts: (i: number) => number): void {
  const s = r.c.s, R = r.R(p), n = r.m.u8(R + 428);
  listFrame(r, win, 0); s.begin(win);
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= n) continue;
    s.gotoxy(win, 2, d + 2);
    if (hi === 1 && d === 0) {
      s.putsText(win, names(i), 3);
      if (s16(counts(i)) > 0) { while (win.cx < 0xf) s.putText(win, 0x20, 3); putNumber(r, win, counts(i), 3, 1); }
      else while (win.cx < 0x12) s.putText(win, 0x20, 3);
    } else {
      s.putsTile(win, names(i), 3);
      if (s16(counts(i)) > 0) { s.gotoxy(win, 0xf, d + 2); putNumber(r, win, counts(i), 3, 0x12); }
    }
    s.gotoxy(win, 0x12, d + 2); s.putTile(win, (r.m.u8(R + 69 + 8 * i) + 1) & 0xff, 4);
  }
  s.end(win); s.redraw(win);
}

/**
 * LAB_0BE4 (CODE+0x1cb96): member p's item to use, from the slots 0..(record +428) - 1: a title window (0, 19, 19 x 5) with the cancel entry
 * and the list (20, 19, 20 x 5) of the items' names (their records' first bytes) with the count of stackable kinds. Then the target by the
 * item's spell word (record +28: spell = word mod 256). Returns the slot, or -1.
 */
export function* itemPick(r: Run, win: W6Win, p: number): Gen<number> {
  const { s } = r.c, m = r.m, R = r.R(p);
  const w1 = s.create(0, 0x13, 0x13, 5, 0xc, -4, 0, 0); s.fill(w1, 0x20, 3, 0);
  const w2 = s.create(0x14, 0x13, 0x14, 5, 0x14, -5, 0, 0); s.fill(w2, 0x20, 3, 0);
  s.begin(w1); s.gotoxy(w1, 2, 1); printMessage(s, PICK_MSG.itemTitle, w1, 0x12, r.c.msg); s.end(w1);
  listFrame(r, w2, 0); s.flush();
  // the routine's frame -278..-121: cancel text (10 bytes), counts (8 words), names (8 x 16 bytes, strcpy'd in slot order)
  const F = new Uint8Array(158), CANCEL = 0, COUNTS = 10, NAMES = 30;
  const rec = (slot: number) => r.c.item?.(m.u16(R + 64 + 8 * slot)) ?? new Uint8Array(74);
  const n = m.u8(R + 428);
  for (let k = 0; k < n; k++) {
    const b = rec(k);
    let j = 0;
    for (; j < 74 && b[j]; j++) if (NAMES + 16 * k + j < F.length) F[NAMES + 16 * k + j] = b[j]!;
    if (NAMES + 16 * k + j < F.length) F[NAMES + 16 * k + j] = 0;
    const c = m.u8(r.g(PD.stack) + m.u8(R + 68 + 8 * k)) === 1 ? m.u8(R + 70 + 8 * k) : 0;
    F[COUNTS + 2 * k] = c >> 8; F[COUNTS + 2 * k + 1] = c & 0xff;
  }
  const ct = textOf(r, PICK_MSG.itemCancel);
  F.set(ct.subarray(0, F.length - CANCEL - 1), CANCEL); F[CANCEL + Math.min(ct.length, F.length - 1)] = 0;
  const str = (o: number) => { let e = o; while (e < F.length && F[e]) e++; return F.slice(o, e); };
  const names = (i: number) => str(NAMES + 16 * i), counts = (i: number) => (F[COUNTS + 2 * i]! << 8) | F[COUNTS + 2 * i + 1]!;
  const cancel = str(CANCEL);
  let sel = 0, onCancel = 0, k = 0;
  r.region(0, w2.x + 2, w2.y + 2, w2.x + 0x13, w2.y + 2);
  r.region(1, w2.x + 1, w2.y, w2.x + 1, w2.y);
  r.region(2, w2.x + 1, w2.y + 4, w2.x + 1, w2.y + 4);
  r.region(3, w1.x + 7, w1.y + 3, cancel.length + w1.x + 6, w1.y + 3);
  r.region(4, 0xff, 0, 0, 0);
  do {
    s.gotoxy(w1, 7, 3);
    if (onCancel === 1) { s.putsText(w1, cancel, -3); itemList(r, w2, p, sel, 0, names, counts); }
    else { s.putsTile(w1, cancel, 3); itemList(r, w2, p, sel, 1, names, counts); }
    const inp = yield* r.input('item', { list: Array.from({ length: n }, (_, i) => i), sel, off: onCancel === 1 });
    k = inp.v;
    if (inp.click) {
      if (k === 0) k = 5; else if (k === 1) k = 2; else if (k === 2) k = 4; else if (k === 3) { onCancel = 1; k = 5; }
    }
    if (k === 1) { if (onCancel !== 1) onCancel = 1; }
    else if (k === 2) { if (onCancel === 1) onCancel = 0; else if (sel > 0) sel--; }
    else if (k === 3) { if (onCancel === 1) onCancel = 0; }
    else if (k === 4) { if (onCancel === 1) onCancel = 0; else if (sel + 1 < n) sel++; }
  } while (k !== 5);
  s.destroy(w1, 0); s.destroy(w2, 0);
  if (onCancel === 1) return -1;
  const b = rec(sel), w = s16((b[28]! << 8) | b[29]!);
  if (w !== 0) {
    const spell = w % 256;   // DIVS: the remainder takes the dividend's sign
    if ((yield* aim(r, win, p, spell, PICK_MSG.itemMember, PICK_MSG.itemGroup)) === -1) return -1;
  }
  return sel;
}
