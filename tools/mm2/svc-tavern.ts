/**
 * Might & Magic II (Amiga): the tavern (CODE+0x1D208, `pictavern`), the joke service (CODE+0x18204, `picjoke`) and the control service (CODE+0x1493C, `picctl`)
 * as TypeScript ports with their screens (inventory phase M4; harness `rules_oracle/rules17.py` `pic*`, game-rules 24; see `services.ts`). Retail text and tables
 * are never in this file.
 */
import { g } from './rules-mem.ts';
import { type Xp, codeStr, cleanup, feOf, charOf, putsPea } from './explore.ts';
import { randRange, statBonus, syncStats } from './rules.ts';
import { clearArea, rule44E0 } from './rules9.ts';
import { nextStr, strBlock, bottom6D86, back6DA6, joints43A8, door, encOff, battle, toupper } from './svc-common.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
/** the string a table entry points at; a null pointer (an entry the str.dat block left unset: a negative day's joke index) reads the zero low memory: nothing */
const strAt = (X: Xp, d: number) => { const p = X.m.r32(d); return p === 0 ? [] : codeStr(X, p); };

// ---- the control service CODE+0x1493C ---------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1493C: str.dat block 3 into the string tables A4-24102 [4], -24086 [4], -24070 [14], -24014 [4], -23998 [11], -23954 [10]; page 0, the message area
 * cleared, the four lines of A4-24102 on rows 19..22, a key; then the guardians' battle (A4-4574 group bytes, A4-31083 = 0x83): won = the encounter picture off
 * and the control room CODE+0x14EA4 (a host call); lost: A4-31210 = 1 */
export function ctlSvc(X: Xp): number {
  const { m, t } = X;
  strBlock(X, 3);
  for (const [d, n] of [[-24102, 4], [-24086, 4], [-24070, 14], [-24014, 4], [-23998, 11], [-23954, 10]]) for (let i = 0; i < n; i++) m.w32(A(d) + 4 * i, nextStr(X));
  m.w8(A(-29148), 0xfd);
  t.page(0);
  clearArea(feOf(X, 'control'), 0);
  for (let i = 0; i < 11; i++) m.w8(A(-4574) + i, 0);
  for (let i = 0; i < 4; i++) { t.gotoxy(1, i + 0x13); t.puts(strAt(X, A(-24102) + 4 * i)); }
  X.io.key('control.intro');
  m.w8(A(-4574), 0xff); m.w8(A(-4573), 0xe1); m.w8(A(-4572), 0xc2); m.w8(A(-4571), 0xc1); m.w8(A(-4570), 0xe0);
  m.w8(A(-31083), 0x83);
  for (let i = 5; i < 11; i++) m.w8(A(-4574) + i, 0);
  battle(X);
  if (m.r8(A(-30653))) { encOff(X); X.io.call('control', []); }
  else m.w8(A(-31210), 1);
  return 0;
}

// ---- the joke service CODE+0x18204 ------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x18204: str.dat block 0 into A4-23618 [22][4]; A4-31056 |= 6; joke = calendar day A4-31198[A4-31158] mod 22 (signed); the message area cleared, its
 * four lines on rows 19..22, the bottom line (CODE+0x6D86), keys until Space, the bottom rule and the cleanup */
export function jokeSvc(X: Xp): number {
  const { m, t } = X;
  strBlock(X, 0);
  for (let i = 0; i < 22; i++) for (let j = 0; j < 4; j++) m.w32(A(-23618) + i * 16 + j * 4, nextStr(X));
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  const day = s16(m.r16(A(-31198) + 2 * s16(m.r16(A(-31158)))));
  const n = s16(day % 22);
  clearArea(feOf(X, 'joke'), 0);
  for (let j = 0; j < 4; j++) { t.gotoxy(1, j + 0x13); t.puts(strAt(X, A(-23618) + n * 16 + j * 4)); }
  bottom6D86(X);
  while ((X.io.key('joke.space') & 0xffff) !== 0x20) { /* again */ }
  rule44E0(feOf(X, 'joke'));
  return cleanup(X);
}


// ---- the tavern CODE+0x1D208 -------------------------------------------------------------------------------------------------------------------------------------
const PARTY = -31082, PSIZE = -31066, TOWN = -31218, ESC = 0x1b;
const town = (X: Xp) => X.m.r8(A(TOWN));
const pword = (X: Xp, i: number) => s16(X.m.r16(A(PARTY) + 2 * s16(i)));
/** CODE+0x7F68(member): gather the gold of the party's characters to the member (a hireling: nothing; as sheet.ts's, which is not exported) */
function gatherGold(X: Xp, me: number) {
  const { m } = X;
  if (pword(X, me) >= 0x18) return;
  let sum = 0;
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) {
    if (pword(X, i) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; m.w32(charOf(m, i) + 102, 0);
  }
  m.w32(charOf(m, me) + 102, sum);
}
/** CODE+0x1C7EC(stat, ch): a drink's stat boost: the working stat (+0x6B, +0x6F, +0x6D, +0x6C, +0x71, +0x72, +0x6E by `stat`) plus A4-26400[stat], kept when
 * below A4-26394[stat] and not wrapped */
function drinkBoost(X: Xp, stat: number, ch: number) {
  const { m } = X;
  const off = [0x6b, 0x6f, 0x6d, 0x6c, 0x71, 0x72, 0x6e][stat];
  if (off === undefined) throw new Error('mm2 tavern: CODE+0x1C7EC with a stat past the jump table');
  const p = ch + off;
  const v = (m.r8(p) + m.r8(A(-26400) + s16(stat))) & 0xff;
  if (v < m.r8(A(-26394) + s16(stat)) && v >= m.r8(A(-26400) + s16(stat))) m.w8(p, v);
}
/** CODE+0x1C8D4(ch, n): a food's protection bit, A4-30828[town * 3 + n] into the word +0x76 */
function foodBit(X: Xp, ch: number, n: number) {
  const { m } = X;
  m.w16(ch + 118, m.r16(ch + 118) | m.r16(A(-30828) + town(X) * 6 + 2 * s16(n)));
}
/** CODE+0x1C902(n): the tavern's message n (two lines of A4-22918 at (18, 19) / (18, 20) in the cleared box), a key */
function tavMsg(X: Xp, n: number) {
  const { m, t } = X;
  clearArea(feOf(X, 'tavern'), 7);
  t.gotoxy(0x12, 0x13); t.puts(strAt(X, A(-22918) + 4 * s16(n)));
  t.gotoxy(0x12, 0x14); t.puts(strAt(X, A(-22918) + 4 * s16(n + 1)));
  void m;
  X.io.key('tavern.message');
}
/** CODE+0x1C962: the rumour of the day: day 180 -> 3; a day divisible by 30 -> day / 30; else the day's parity flipped */
function rumour(X: Xp): number {
  const { m } = X;
  const d = s16(m.r16(A(-31198) + 2 * s16(m.r16(A(-31158)))));
  if (d === 0xb4) return 3;
  if (s16(d % 30) === 0) return s16(Math.trunc(d / 30));
  return (d & 1) ^ 1;
}
/** CODE+0x1C9C0(ch, cost): pay `cost` from the member's gold (+0x66, unsigned); paid: the gold shown again at (7, 19). 1 = paid */
function tavPay(X: Xp, ch: number, cost: number): number {
  const { m, t } = X;
  const ok = m.r32(ch + 102) >= (cost >>> 0) ? 1 : 0;
  if (ok) {
    m.w32(ch + 102, (m.r32(ch + 102) - cost) >>> 0);
    t.clear(7, 0x13, 0x0f, 0x13);
    t.gotoxy(7, 0x13); t.number(m.r32(ch + 102), 1, 0x20);
  }
  return ok;
}
/** CODE+0x1CA2E(ch): A, buy food for the party (the town's price A4-26434[town]): every member's food (+0x25) made at least 40 */
function buyFood(X: Xp, ch: number) {
  const { m } = X;
  if (!tavPay(X, ch, s16(m.r16(A(-26434) + 2 * town(X))))) { tavMsg(X, 2); return; }
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) {
    const a = (A(-10777) + Math.imul(pword(X, i), 130)) >>> 0;
    if (m.r8(a) < 0x28) m.w8(a, 0x28);
  }
  tavMsg(X, 0);
}
/** CODE+0x1D148(member): the member line (row 18: digit, ')', name; row 19: the gold label and the gold); the record */
function memberLine(X: Xp, idx: number): number {
  const { m, t } = X;
  const ch = charOf(m, idx);
  t.gotoxy(2, 0x12); t.putc(idx + 0x31); t.putc(0x29); t.puts(codeStr(X, ch));
  t.gotoxy(2, 0x13); putsPea(X, 0x1d19a);
  t.gotoxy(7, 0x13); t.number(m.r32(ch + 102), 1, 0x20);
  return ch;
}
/** CODE+0x1D1E0: the drinks' counters A4-22398[0..5] cleared */
function clearDrinks(X: Xp) { for (let i = 0; i < 6; i++) X.m.w16(A(-22398) + 2 * i, 0); }
/** the member pick both menus share: a digit of another real member (party word below 24) */
function pickOther(X: Xp, k: number, idx: number): number {
  const n = s16(k - 0x31);
  if (n < 0 || n >= s16(X.m.r16(A(PSIZE))) || n === idx || pword(X, n) >= 0x18) return -1;
  return n;
}
/** CODE+0x1CAC4(&ch, &member): B, the drinks: A-F (price A4-26424[i]); a member with a condition: message 4; unpaid: 2; past the drink's count A4-26412 the
 * stat boost (and speed -2), else the count + 1; then rand(1, bonus(+0x73) + 10) == 2 makes the member drunk (stats synced, condition bit 3, message 8), else 6.
 * G gathers the gold, a digit picks another member, Esc leaves */
function drinks(X: Xp, st: { ch: number; idx: number }) {
  const { m, t } = X;
  let redraw = 1, ch = st.ch, idx = st.idx, k: number;
  t.gotoxy(2, 0x16); putsPea(X, 0x1caec);
  do {
    if (redraw) {
      clearArea(feOf(X, 'tavern'), 7);
      for (let j = 0; j < 6; j++) { t.gotoxy(0x10, j + 0x11); t.puts(strAt(X, A(-22542) + 4 * j)); t.number(m.r16(A(-26424) + 2 * j), 1, 0x20); }
    }
    redraw = 1;
    k = toupper(X.io.key('tavern.drink'));
    if (k >= 0x41 && k <= 0x46) {
      if (m.r8(ch + 38)) tavMsg(X, 4);
      else {
        const j = k - 0x41;
        if (!tavPay(X, ch, s16(m.r16(A(-26424) + 2 * j)))) tavMsg(X, 2);
        else {
          if (s16(m.r16(A(-22398) + 2 * j)) >= s16(m.r16(A(-26412) + 2 * j))) {
            drinkBoost(X, j, ch);
            if (m.r8(ch + 110) >= 2) m.w8(ch + 110, m.r8(ch + 110) - 2);
          } else m.w16(A(-22398) + 2 * j, m.r16(A(-22398) + 2 * j) + 1);
          if (randRange(m, 1, statBonus(m, m.r8(ch + 115)) + 10) === 2) { syncStats(m, ch); m.w8(ch + 38, m.r8(ch + 38) | 8); tavMsg(X, 8); }
          else tavMsg(X, 6);
        }
      }
    } else {
      redraw = 0;
      if (k === 0x47) { gatherGold(X, idx); tavPay(X, ch, 0); }
      else if (k !== ESC) { const n = pickOther(X, k, idx); if (n >= 0) { idx = n; clearDrinks(X); ch = memberLine(X, n); } }
    }
  } while (k !== ESC);
  st.idx = idx; st.ch = ch;
}
/** CODE+0x1CD2E(&ch, &member): C, the food menu: A-C (the town's dishes A4-22518, prices A4-26464[town * 3 + i]); a condition: message 4; unpaid: 2;
 * rand(1, bonus(+0x73) + 5) == 1 poisons (condition bit 2, message 10), else the dish's protection bit (message 12). G, a digit, Esc as the drinks */
function food(X: Xp, st: { ch: number; idx: number }) {
  const { m, t } = X;
  let redraw = 1, ch = st.ch, idx = st.idx, k: number;
  const tw = town(X);
  t.gotoxy(2, 0x16); putsPea(X, 0x1cd56);
  do {
    if (redraw) {
      clearArea(feOf(X, 'tavern'), 7);
      for (let j = 0; j < 6; j += 2) {
        t.gotoxy(0x10, j + 0x11); t.puts(strAt(X, A(-22518) + tw * 24 + 4 * j));
        t.gotoxy(0x11, j + 0x12); t.puts(strAt(X, A(-22518) + tw * 24 + 4 * (j + 1)));
      }
      for (let j = 0; j < 3; j++) { t.gotoxy(0x23, j * 2 + 0x11); t.number(m.r16(A(-26464) + tw * 6 + 2 * j), 1, 0x20); }
    }
    redraw = 1;
    k = toupper(X.io.key('tavern.food'));
    if (k >= 0x41 && k <= 0x43) {
      if (m.r8(ch + 38)) tavMsg(X, 4);
      else {
        const j = k - 0x41;
        if (!tavPay(X, ch, s16(m.r16(A(-26464) + tw * 6 + 2 * j)))) tavMsg(X, 2);
        else if (randRange(m, 1, statBonus(m, m.r8(ch + 115)) + 5) === 1) { m.w8(ch + 38, m.r8(ch + 38) | 4); tavMsg(X, 10); }
        else { foodBit(X, ch, j); tavMsg(X, 12); }
      }
    } else {
      redraw = 0;
      if (k === 0x47) { gatherGold(X, idx); tavPay(X, ch, 0); }
      else if (k !== ESC) { const n = pickOther(X, k, idx); if (n >= 0) { idx = n; ch = memberLine(X, n); } }
    }
  } while (k !== ESC);
  st.idx = idx; st.ch = ch;
}
/** CODE+0x1CFCA(ch): D, tip the barkeeper 1 gold: a condition: message 4; unpaid: 2; rand(1, bonus(+0x73) + 5) != 1: message 0; else the day's tip (two lines
 * of A4-22702[town][rumour * 2]) and a key */
function tip(X: Xp, ch: number) {
  const { m, t } = X;
  if (m.r8(ch + 38)) { tavMsg(X, 4); return; }
  if (!tavPay(X, ch, 1)) { tavMsg(X, 2); return; }
  if (randRange(m, 1, statBonus(m, m.r8(ch + 115)) + 5) !== 1) { tavMsg(X, 0); return; }
  const i = s16(rumour(X) << 1);
  clearArea(feOf(X, 'tavern'), 7);
  t.gotoxy(0x12, 0x13); t.puts(strAt(X, A(-22702) + town(X) * 32 + 4 * i));
  t.gotoxy(0x12, 0x14); t.puts(strAt(X, A(-22702) + town(X) * 32 + 4 * (i + 1)));
  X.io.key('tavern.tip');
}
/** CODE+0x1D0B4(ch): E, listen for rumours: a condition: message 4; else the day's rumour (A4-22862[town][rumour * 2]) and a key */
function rumours(X: Xp, ch: number) {
  const { m, t } = X;
  if (m.r8(ch + 38)) { tavMsg(X, 4); return; }
  const i = s16(rumour(X) << 1);
  clearArea(feOf(X, 'tavern'), 7);
  t.gotoxy(0x11, 0x13); t.puts(strAt(X, A(-22862) + town(X) * 32 + 4 * i));
  t.gotoxy(0x11, 0x14); t.puts(strAt(X, A(-22862) + town(X) * 32 + 4 * (i + 1)));
  X.io.key('tavern.rumour');
}
/** CODE+0x1D208: the tavern. str.dat block 1 into A4-23022 [5][4], -22942 [6], -22918 [14], -22862 [5][8], -22702 [5][8], -22542 [6], -22518 [5][6]; the drinks'
 * counters cleared; page 0, the message area cleared; the first real member; the town's sign (three lines, a fourth outside town 1), the door; yes: the menu
 * (A food, B drinks, C dishes, D tip, E rumours, G gather, F / a digit) until Esc and the bottom rule; then the cleanup */
export function tavernSvc(X: Xp): number {
  const { m, t } = X;
  let first = 1, info = 1;
  strBlock(X, 1);
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) m.w32(A(-23022) + i * 16 + j * 4, nextStr(X));
  for (let i = 0; i < 6; i++) m.w32(A(-22942) + 4 * i, nextStr(X));
  for (let i = 0; i < 14; i++) m.w32(A(-22918) + 4 * i, nextStr(X));
  for (let i = 0; i < 5; i++) for (let j = 0; j < 8; j++) m.w32(A(-22862) + i * 32 + j * 4, nextStr(X));
  for (let i = 0; i < 5; i++) for (let j = 0; j < 8; j++) m.w32(A(-22702) + i * 32 + j * 4, nextStr(X));
  for (let i = 0; i < 6; i++) m.w32(A(-22542) + 4 * i, nextStr(X));
  for (let i = 0; i < 5; i++) for (let j = 0; j < 6; j++) m.w32(A(-22518) + i * 24 + j * 4, nextStr(X));
  clearDrinks(X);
  m.w8(A(-29148), 0xfd);
  t.page(0);
  clearArea(feOf(X, 'tavern'), 0);
  const st = { ch: 0, idx: 0 };
  while (st.idx < s16(m.r16(A(PSIZE))) && pword(X, st.idx) >= 0x18) st.idx++;
  for (let j = 0; j < 3; j++) { t.gotoxy(1, j + 0x13); t.puts(strAt(X, A(-23022) + town(X) * 16 + j * 4)); }
  if (town(X) !== 1) { t.gotoxy(1, 0x16); t.puts(strAt(X, A(-23010) + town(X) * 16)); }
  door(X, 'tavern.door');
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  if (m.r8(A(-31057))) {
    m.w8(A(-31056), m.r8(A(-31056)) | 1);
    joints43A8(X);
    back6DA6(X);
    clearArea(feOf(X, 'tavern'), 2);
    t.inverse(1); t.gotoxy(2, 0x11); putsPea(X, 0x1d47a); t.inverse(0);
    t.gotoxy(2, 0x14); putsPea(X, 0x1d49a);
    t.gotoxy(2, 0x15); putsPea(X, 0x1d4b2);
    let k: number;
    do {
      if (first) { st.ch = memberLine(X, st.idx); first = 0; }
      if (info) {
        t.gotoxy(2, 0x16); putsPea(X, 0x1d4ea);
        clearArea(feOf(X, 'tavern'), 7);
        for (let j = 0; j < 6; j++) { t.gotoxy(0x10, j + 0x11); t.puts(strAt(X, A(-22942) + 4 * j)); }
        t.gotoxy(0x21, 0x12); t.number(m.r16(A(-26434) + 2 * town(X)), 1, 0x20); t.putc(0x29);
      }
      info = 1;
      k = toupper(X.io.key('tavern.menu'));
      const c = (k - 0x41) >>> 0;
      if (c === 0) buyFood(X, st.ch);
      else if (c === 1) drinks(X, st);
      else if (c === 2) food(X, st);
      else if (c === 3) tip(X, st.ch);
      else if (c === 4) rumours(X, st.ch);
      else if (c === 6) { gatherGold(X, st.idx); tavPay(X, st.ch, 0); info = 0; }
      else {
        info = 0;
        if (k !== ESC) { const n = pickOther(X, k, st.idx); if (n >= 0) { clearDrinks(X); st.idx = n; first = 1; } }
      }
    } while (k !== ESC);
    rule44E0(feOf(X, 'tavern'));
  }
  return cleanup(X);
}

/** the ported units of this file (oracle unit -> port; the argument is the selector's argument) */
export const TAVERN_PORT: Record<string, (X: Xp, arg: number) => number> = {
  picctl: X => ctlSvc(X),
  picjoke: X => jokeSvc(X),
  pictavern: X => tavernSvc(X),
};
