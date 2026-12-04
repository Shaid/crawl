/**
 * Might & Magic II (Amiga): the battle menu's two sub-screens, ported from the retail `mm2` (game-rules section 23.4, harness units `bcsheet` / `bcopts` in
 * `rules_oracle/rules16.py`). The party command menu CODE+0x119C2 (rules11) opens them for Q / V (the character sheet CODE+0x907A) and D (the options screen
 * CODE+0x13CCE). Both were run WHOLE in the oracle in the battle mode (A4-31154 = 2) with a scripted key stream and the text screen recorded on the game's two
 * drawing pages; the port must read only what the game read, write the same bytes, consume the same keys and show the same picture at every key wait and at the
 * end on both pages (`__tests__/rules15.test.ts`).
 *
 * - CODE+0x907A(key): page 0 saved to page 1; Q the quick reference CODE+0x595C (the party's hit points, spell points, levels, AC, age, speed, condition) and a
 *   key (1..q); a member digit the character sheet CODE+0x8C8A, whose key comes back; until Esc. Then (outside battle) the screen / position checks with the
 *   map loader, the right panel; page 1 put back on page 0.
 * - CODE+0x8C8A(member), the battle branch: the character page CODE+0x398C (rules9 `characterPage`) once, then a prompt on row 21 and a key (1..v, upper-cased):
 *   Esc / Q / a member digit end the sheet (the key is returned); V opens the spell book CODE+0x6732 (a save-under window (10, 7)-(29, 19) with the book
 *   CODE+0x65FA: the levels 1..9 and a mark for every spell of the level's range (A4-29662 bases, A4-29653 counts) the member's book holds (CODE+0x659A:
 *   the bits +0x51.. against the masks A4-29644), until Esc). The sheet's other commands (outside battle) are not ported here.
 * - CODE+0x13CCE the options screen: a save-under window (9, 3)-(30, 20); 1 the sounds switch A4-31152, 2 the step sound A4-31151 (rules14: they gate the sound
 *   ids), 3 the encounter difficulty A4-31150 (0..3, game-rules 10.1), 4 the delay A4-31149 (0..9), each shown inverse when chosen; Esc closes; page 1 is selected after.
 *
 * Retail text and tables are never in this file: strings come from the user's executable through `FeText`.
 */
import { g } from './rules-mem.ts';
import { charPtr } from './rules.ts';
import { type Fe, selectPage, copyPage, keyRange, keyWait, clearArea, characterPage, condition } from './rules9.ts';
import { type Bc, winOpen, winSelect, winClose, winAddr } from './rules11.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const ESC = 0x1b;
const toupper = (c: number) => { c &= 0xff; return c > 0x60 && c <= 0x7a ? c - 0x20 : c; };
const MODE = -31154, PSIZE = -31066, PARTY = -31082;

export interface ScrOpts { /** null controls */ noWrap?: boolean; sheetIgnoresQ?: boolean; noBookMarks?: boolean }
const fe = (B: Bc): Fe => ({ m: B.m, t: B.t, s: B.s, io: { key: () => B.io.key('sheet'), call: B.io.call } });
const feCtx = (B: Bc, ctx: string): Fe => ({ m: B.m, t: B.t, s: B.s, io: { key: () => B.io.key(ctx), call: B.io.call } });
const putsPea = (B: Bc, site: number) => B.t.puts(B.s.pea(site));
const codeStrAt = (B: Bc, p: number): ArrayLike<number> => {
  if (p >= 0x100000 && p < 0x100000 + 0x2593c) return B.s.code(p) ?? [];
  const out: number[] = []; for (let q = p; ; q++) { const b = B.m.r8(q); if (b === 0) break; out.push(b); } return out;
};
const ptrStr = (B: Bc, d: number) => codeStrAt(B, B.m.r32(A(d)));
const tblStr = (B: Bc, d: number, i: number) => codeStrAt(B, B.m.r32(A(d) + 4 * i));
/** CODE+0x6DA6: the bottom row's Esc line */
const back6DA6 = (B: Bc) => { B.t.gotoxy(0x0b, 0x17); B.t.puts(ptrStr(B, -0x7874)); };
/** CODE+0x425A: the pop-up box (glyphs 0x10..0x15) */
const popupBox = (B: Bc) => B.t.box(0x10, 0x11, 0x12, 0x13, 0x0e, 0x0f, 0x14, 0x15);

/** CODE+0x595C: the quick reference (every member: hit points / max, spell points / max, level, spell level, AC, age, speed, gems' line, condition) */
export function quickReference(B: Bc) {
  const { m, t } = B;
  clearArea(fe(B), 4);
  t.pen(m.r8(A(-31313))); t.box(1, 2, 3, 4, 5, 5, 0x0b, 0x0b); t.hline(0, 0x27, 0x0b);
  t.pen(m.r8(A(-31314)));
  t.gotoxy(1, 1); putsPea(B, 0x59ac);
  t.gotoxy(1, 0x0c); putsPea(B, 0x59c4);
  for (let i = 0; ; i++) {
    if (m.r16(A(PARTY) + 2 * i) === 0xffff || i >= 8) break;
    const ch = charPtr(m, i);
    t.gotoxy(1, i + 3); t.putc(i + 0x31); t.putc(0x29); t.putc(0x20); t.puts(codeStrAt(B, ch)); t.putc(0x20);
    t.number(m.r16(ch + 94), 1, 0x20);
    t.gotoxy(0x14, i + 3); t.putc(0x2f); t.number(m.r16(ch + 116), 1, 0x20);
    t.gotoxy(0x1b, i + 3); t.number(m.r16(ch + 88), 1, 0x20);
    t.gotoxy(0x20, i + 3); t.putc(0x2f); t.number(m.r16(ch + 90), 1, 0x20);
    t.gotoxy(1, i + 14); t.putc(i + 0x31); t.putc(0x29); t.putc(0x20); t.number(m.r8(ch + 113), 1, 0x20);
    t.gotoxy(8, i + 14); t.number(m.r8(ch + 114), 1, 0x20);
    t.gotoxy(0x0a, i + 14); t.number(m.r8(ch + 36), 1, 0x20);
    t.gotoxy(0x0e, i + 14); t.number(m.r8(ch + 33), 1, 0x20);
    t.gotoxy(0x12, i + 14); t.number(m.r16(ch + 92), 1, 0x20);
    t.gotoxy(0x18, i + 14); t.number(m.r8(ch + 37), 1, 0x20);
    t.gotoxy(0x1c, i + 14); condition(fe(B), m.r8(ch + 38));
  }
  back6DA6(B);
}
/** CODE+0x659A: the 48 book flags of record `ch` (+0x51.. bytes against the eight masks A4-29644) */
export function bookFlags(B: Bc, ch: number): number[] {
  const out: number[] = [];
  for (let b = 0; b < 6; b++) { const v = B.m.r8(ch + 81 + b); for (let j = 0; j < 8; j++) out.push(v & B.m.r8(A(-29644) + j) ? 1 : 0); }
  return out;
}
/** CODE+0x65FA: the spell book page of record `ch` in the current window */
function bookPage(B: Bc, ch: number, o: ScrOpts) {
  const { m, t } = B;
  const book = bookFlags(B, ch);
  t.pen(m.r8(A(-31312))); popupBox(B);
  t.gotoxy(5, 1); putsPea(B, 0x662a);
  t.gotoxy(1, 2); putsPea(B, 0x6642);
  for (let i = 1; i < 10; i++) { t.gotoxy(2, i + 2); t.putc(0x30 + i); }
  for (let lv = 0; lv < 9; lv++) {
    const base = m.r8(A(-29662) + lv), cnt = m.r8(A(-29653) + lv);
    for (let j = 0; j < cnt; j++) {
      if (!book[base + j] || o.noBookMarks) continue;
      t.gotoxy(j * 2 + 5, lv + 3); t.putc(0x17);
    }
  }
}
/** CODE+0x6732: the spell book of record `ch` in a save-under window until Esc (the window's record address is kept at A4-31298) */
export function spellBook(B: Bc, ch: number, o: ScrOpts = {}) {
  const { m } = B;
  const w = winOpen(B, 0x0a, 7, 0x1d, 0x13);
  m.w32(A(-31298), winAddr(B, w));
  w.type = 1;
  w.w.bpen = m.r8(A(-31308));
  winSelect(B, w);
  bookPage(B, ch, o);
  keyWait(feCtx(B, 'book'), ESC);
  winClose(B, w);
}
/** CODE+0x8C8A(member) in battle: the character page, then the prompt until Esc / Q / a member digit (returned, upper-cased); V the spell book */
export function battleSheet(B: Bc, member: number, o: ScrOpts = {}): number {
  const { m, t } = B;
  m.w8(A(-31210), 0); m.w8(A(-31208), 1);
  const ch = charPtr(m, member);
  const keyc = ((member & 0xff) + 0x31) & 0xff;
  const slot = m.r16(A(PARTY) + 2 * member);
  if (m.r8(A(-31208))) { characterPage(fe(B), keyc, slot); m.w8(A(-31208), 0); }
  m.r8(ch + 38);
  if (m.r8(A(MODE)) !== 2) throw new Error('mm2: the character sheet outside battle is not ported (rules15 battleSheet)');
  for (;;) {
    t.gotoxy(0x0a, 0x15); putsPea(B, 0x8f42);
    const k = toupper(keyRange(feCtx(B, 'sheet'), 0x31, 0x76));
    let done = k === ESC || (k === 0x51 && !o.sheetIgnoresQ) ? 1 : 0;
    if (!done) done = k >= 0x31 && k <= s16(m.r16(A(PSIZE)) + 0x30) ? 1 : 0;
    if (k === 0x56) { t.clear(0x0a, 0x15, 0x1d, 0x15); spellBook(B, ch, o); }
    if (done) return k;
  }
}
/** CODE+0x907A(key): the character sheet as the battle menu opens it (Q the quick reference, a member digit that member's sheet) */
export function characterSheet(B: Bc, key: number, o: ScrOpts = {}) {
  const { m } = B;
  const F = fe(B);
  let flag = 1;
  copyPage(F, 0, 1);
  m.w8(A(-31204), 0);
  const x0 = m.r8(A(-31217)), y0 = m.r8(A(-31216)), sc0 = m.r8(A(-31218));
  selectPage(F, 0);
  key &= 0xffff;
  do {
    if (key === 0x51) quickReference(B);
    else if (s16(key) >= 0x31 && s16(key) <= s16(m.r16(A(PSIZE)) + 0x30)) { key = battleSheet(B, s16(key) - 0x31, o); flag = 0; }
    if (flag) key = keyRange(feCtx(B, 'sheet'), 0x31, 0x71);
    flag = 1;
  } while (key !== ESC);
  if (sc0 !== m.r8(A(-31218))) {
    copyPage(F, 1, 0);
    const sc = m.r8(A(-31218));
    m.w8(A(-31218), 0xff);
    B.io.call('goto', [sc, m.r8(A(-31217)), m.r8(A(-31216))]);
    copyPage(F, 0, 1);
    m.w16(A(-20302), 1); m.w8(A(-30653), 0);
  } else if (x0 !== m.r8(A(-31217)) || y0 !== m.r8(A(-31216))) {
    if (m.r8(A(-31217)) === 0xff) { const e = m.r8(A(-22028)); m.w8(A(-31217), e & 0x0f); m.w8(A(-31216), e >> 4); }
    B.io.call('reenter', []);
    m.w8(A(-31204), 1); m.w16(A(-20302), 1); m.w8(A(-30653), 0);
  }
  selectPage(F, 1);
  if (m.r8(A(MODE)) !== 2) {
    const p = m.r8(A(-31202)) === 1 ? -31136 : -31135;
    if (m.r8(A(p)) || m.r8(A(-31142)) || m.r8(A(-31144)) || m.r8(A(-31143)) || m.r8(A(-31147)) || m.r8(A(-31146)) || m.r8(A(-31145))) {
      m.w8(A(MODE), 0); B.io.call('panel1', []);
    }
    if (m.r8(A(-31204)) && m.r8(A(-21974)) >= 0x80) m.w8(A(-31058), 1);
  }
  copyPage(F, 1, 0);
}

/** CODE+0x13CCE: the options screen */
export function optionsScreen(B: Bc, o: ScrOpts = {}) {
  const { m, t } = B;
  let f1 = 1, f2 = 1, f3 = 1, f4 = 1;
  const F = fe(B);
  selectPage(F, 0);
  const w = winOpen(B, 9, 3, 0x1e, 0x14);
  w.type = 1;
  w.w.bpen = m.r8(A(-31308));
  winSelect(B, w);
  t.pen(m.r8(A(-31312))); popupBox(B);
  t.gotoxy(7, 1); putsPea(B, 0x13d52);
  t.gotoxy(1, 3); putsPea(B, 0x13d6a);
  t.gotoxy(1, 4); putsPea(B, 0x13d82);
  t.gotoxy(1, 6); putsPea(B, 0x13d9a);
  t.gotoxy(1, 0x0c); putsPea(B, 0x13db2);
  t.gotoxy(1, 0x0e); putsPea(B, 0x13dca);
  t.gotoxy(2, 0x10); t.puts(ptrStr(B, -30836));
  let k: number;
  do {
    if (f1) {
      t.gotoxy(0x0f, 3); t.inverse(m.r8(A(-31152)) !== 0); putsPea(B, 0x13e0e);
      t.gotoxy(0x12, 3); t.inverse((m.r8(A(-31152)) ^ 1) !== 0); putsPea(B, 0x13e38);
    }
    if (f2) {
      t.gotoxy(0x0f, 4); t.inverse(m.r8(A(-31151)) !== 0); putsPea(B, 0x13e64);
      t.gotoxy(0x12, 4); t.inverse((m.r8(A(-31151)) ^ 1) !== 0); putsPea(B, 0x13e8e);
    }
    if (f3) for (let i = 0; i <= 3; i++) { t.gotoxy(6, i + 7); t.inverse(m.r8(A(-31150)) === i); t.puts(tblStr(B, -28016, i)); }
    if (f4) { t.gotoxy(0x0a, 0x0c); for (let i = 0; i < 10; i++) { t.inverse(m.r8(A(-31149)) === i); t.putc(i + 0x30); } }
    f1 = f2 = f3 = f4 = 0;
    k = keyRange(feCtx(B, 'options'), 0x31, 0x34) & 0xff;
    if (k === 0x31) { m.w8(A(-31152), m.r8(A(-31152)) ^ 1); f1++; }
    else if (k === 0x32) { m.w8(A(-31151), m.r8(A(-31151)) ^ 1); f2++; }
    else if (k === 0x33) { m.w8(A(-31150), m.r8(A(-31150)) + 1); if (m.r8(A(-31150)) > 3 && !o.noWrap) m.w8(A(-31150), 0); f3++; }
    else if (k === 0x34) { m.w8(A(-31149), m.r8(A(-31149)) + 1); if (m.r8(A(-31149)) > 9 && !o.noWrap) m.w8(A(-31149), 0); f4++; }
  } while (k !== ESC);
  winClose(B, w);
  selectPage(F, 1);
}
