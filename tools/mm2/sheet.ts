/**
 * Might & Magic II (Amiga): the character sheet of the explore commands as a TypeScript port (docs/remake-runtime-interpreter-inventory.md phase M3, game-rules
 * 24.3 / 27). The main loop's dispatch CODE+0x1482 calls CODE+0x907A for Q (the quick reference CODE+0x595C) and a member digit (the sheet CODE+0x8C8A with its
 * commands: C cast CODE+0x6E08, D drop 0xF004, E equip 0xED9C, G gather 0x8050, R remove 0xEACC, S share 0x7DCC, T trade 0xE61C with the typed amounts of the
 * reader CODE+0x3EE0, U use 0xE94A; the message line 0xE238). Each routine runs on the game's memory through the memory-faithful text layer `textlayer.ts`, so it
 * reads only what the game read, writes the same bytes, takes the same keys, logs the same host calls and draws the same cells on both pages at every key wait
 * (`__tests__/sheet.test.ts` against rules17 `expsheet`, rules19 `exptrade`). The state halves reuse the verified ports: rules9 `characterPage` / `condition` /
 * `clearArea`, rules15 `quickReference` / `bookFlags`, rules4 `canEquip` / `itemBoost`, rules3 `equipItem` / `unequipItem` / `recalcAc` and the cast gates, rules.ts
 * `spellSpCost` and its gem / SP gates, rules6 `removePackItem`, rules10 `mapCross`; item records through rules-mem `itemRecAt` with the flags byte the game's code
 * has at the read (cpu.ts `ITEM_SITES`: the remake-only item page of MM1 on MM2).
 *
 * Not ported here: the non-combat spell dispatcher CODE+0xCD90 and its 41 handlers with their own prompts and messages (spell 5 runs the M screen CODE+0x223A,
 * inventory M5). The sheet's cast (C) and an item's spell (U) hand the dispatcher call to the host (`Xp.sub`); without one they stop with an error.
 *
 * Key waits are named (`XIo.key`'s ctx): command, tradeWhat, tradeWith, tradeItem, use, castLevel, castSpell, share, gather, equip, remove, drop, amount.gold /
 * .gems / .food (the typed reader, its line in `Xp.line`), sheet (CODE+0x907A's own wait), book (the battle sheet's spell book). Retail text and tables are never
 * in this file: strings come from the user's executable (`FeText`) or the game's memory.
 */
import { g, itemRecAt } from './rules-mem.ts';
import { type Xp, ESC, keyRange, keyRangeCursor, keyWait, toupper, charOf, putsPea, tblStr, ptrStr, feOf, protectionPanel } from './explore.ts';
import { characterPage, condition, clearArea } from './rules9.ts';
import { quickReference, bookFlags } from './rules15.ts';
import type { Bc } from './rules11.ts';
import { canEquip, itemBoost } from './rules4.ts';
import { equipItem, unequipItem, recalcAc, spellCombatGate, spellLocationGate } from './rules3.ts';
import { spellSpCost, spellGemGate, spellSpGate } from './rules.ts';
import { removePackItem } from './rules6.ts';
import { mapCross, type MlIo } from './rules10.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const MODE = -31154, PSIZE = -31066, PARTY = -31082;
const GOLD = -10712, GEMS = -10722, FOOD = -10777, ROSTER = -10814;

/** the rules15 routines draw through a Bc; over this text layer only its FeTty half is used */
const bcOf = (X: Xp, ctx: string): Bc => ({ m: X.m, t: X.t as unknown as Bc['t'], s: X.s, io: { key: () => X.io.key(ctx), poll: () => 0, call: (n, a) => { X.io.call(n, a); return 0; } } });
/** the host call of a routine not ported (the spell dispatcher CODE+0xCD90): run by the host on the routine's memory and text layer */
function sub(X: Xp, off: number, args: number[]): number {
  if (!X.sub) throw new Error(`mm2 sheet: CODE+0x${off.toString(16)} is not ported (no host routine)`);
  return X.sub(off, args);
}

// ---- small routines -------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x0E238(n): the sheet's message n on the message line (row 20; the table A4-28714: below 19 framed by its strings 0 and 1), centred; then a timed wait
 * (CODE+0x6798, an OS-level wait: quiet) */
export function sheetMessage(X: Xp, n: number) {
  const { t } = X;
  const w = s16(n) < 0x13 ? 4 : 0;
  clearArea(feOf(X, 'msg'), 1);
  const s = tblStr(X, -28714, n);
  let len = 0; while (len < s.length && s[len]) len++;
  t.gotoxy(Math.trunc(s16(40 - w - len) / 2) & 0xffff, 0x14);
  if (w) t.puts(tblStr(X, -28714, 0));
  t.puts(s);
  if (w) t.puts(tblStr(X, -28714, 1));
}
/** CODE+0x064F8(n): the spell gates' message n on the message line (row 20, 15 in battle; the table A4-29636 framed by its strings 0 and 1); then a timed wait */
export function spellMessage(X: Xp, n: number) {
  const { m, t } = X;
  const r = m.r8(A(MODE)) === 2 ? 0x0f : 0x14;
  t.clear(1, r, 0x26, r + 2);
  const s = tblStr(X, -29636, n);
  let len = 0; while (len < s.length && s[len]) len++;
  t.gotoxy((16 - Math.trunc(len / 2)) & 0xffff, r + 1);
  t.puts(tblStr(X, -29636, 0)); t.puts(s); t.puts(tblStr(X, -29636, 1));
}
const gate = (X: Xp, r: { ok: number; calls: [string, number[]][] }): number => { for (const [n, a] of r.calls) if (n === 'msg') spellMessage(X, a[0]); return r.ok; };

/**
 * CODE+0x03EE0(maxlen): the typed-number reader (game-rules 27; value rule `numline.ts` `typedNumber`) as the game's code: the cursor key reader CODE+0x3D8C
 * (taken whole as the key reader, as in the oracle), a kept digit echoed (CODE+0x218EA), Backspace / 0xF0 rubs one out (CODE+0x2215E), Esc ends with nothing,
 * Enter ends; the digits read through the word powers A4-29840. The keys it has taken so far are `X.line` while it waits.
 */
export function typedNumberX(X: Xp, maxlen: number, ctx: string): number {
  const { m, t } = X;
  if (X.num) return X.num() & 0xffff;
  let n = 0, k6 = 0, val = 0, k: number;
  const buf: number[] = [];
  if (s16(maxlen) > 5) maxlen = 5;
  const line = { keys: [] as number[], max: maxlen };
  do {
    X.line = line;
    k = X.io.key(ctx) & 0xffff;
    line.keys.push(k);
    const ok = n === 0 && s16(maxlen) === 5 ? s16(k) >= 0x31 && s16(k) <= 0x35 : s16(k) >= 0x30 && s16(k) <= 0x39;
    if (ok) { if (n < s16(maxlen)) { buf[n++] = k & 0xff; t.putc(k); } }
    else if ((k === 8 || k === 0xf0) && n) { n--; t.backspace(1); }
    else if (k === ESC) { n = 0; k = 0x0d; }
  } while (k !== 0x0d);
  X.line = undefined;
  if (n) {
    while (--n) { val = (val + Math.imul(((buf[n] << 24) >> 24) - 0x30 & 0xffff, m.r16(A(-29840) + 2 * k6++))) & 0xffff; }
    if (buf[0] >= 0x30) val = (val + Math.imul((buf[0] - 0x30) & 0xffff, m.r16(A(-29840) + 2 * k6))) & 0xffff;
  }
  return val;
}

// ---- S: share CODE+0x7DCC and G: gather CODE+0x8050 ---------------------------------------------------------------------------------------------------------------
/** CODE+0x7BBE(member): share the gold of the party's characters (roster index below 24) evenly; the rest to the member. 0 for a hireling (nothing done) */
function shareGold(X: Xp, me: number): number {
  const { m } = X;
  const ok = s16(m.r16(A(PARTY) + 2 * me)) < 0x18 ? 1 : 0;
  if (!ok) return 0;
  let sum = 0;
  const who: number[] = [];
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) {
    if (s16(m.r16(A(PARTY) + 2 * i)) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; who.push(i);
  }
  if (who.length > 1) {
    const q = Math.floor(sum / who.length) >>> 0;
    for (const i of who) { m.w32(charOf(m, i) + 102, q); sum = (sum - q) >>> 0; }
    const c = charOf(m, me); m.w32(c + 102, (m.r32(c + 102) + sum) >>> 0);
  }
  return ok;
}
/** CODE+0x7CB0(member): share the gems (+0x5C) of the whole party evenly; the rest (the low word of what is left) to the member */
function shareGems(X: Xp, me: number): number {
  const { m } = X;
  let sum = 0;
  for (let i = 0; i < (m.r16(A(PSIZE)) & 0xffff); i++) sum = (sum + m.r16(charOf(m, i) + 92)) >>> 0;
  const q = Math.floor(sum / (s16(m.r16(A(PSIZE))) >>> 0)) & 0xffff;
  for (let i = 0; i < (m.r16(A(PSIZE)) & 0xffff); i++) { m.w16(charOf(m, i) + 92, q); sum = (sum - q) >>> 0; }
  const c = charOf(m, me); m.w16(c + 92, m.r16(c + 92) + (sum & 0xffff));
  return 1;
}
/** CODE+0x7D3E(member): share the food (+0x25) of the whole party evenly (DIVU: the quotient's low byte); the rest's low byte to the member */
function shareFood(X: Xp, me: number): number {
  const { m } = X;
  let sum = 0;
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) sum = (sum + m.r8(charOf(m, i) + 37)) & 0xffff;
  const q = Math.floor(sum / (m.r16(A(PSIZE)) & 0xffff)) & 0xff;
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) { m.w8(charOf(m, i) + 37, q); sum = (sum - q) & 0xffff; }
  const c = charOf(m, me); m.w8(c + 37, m.r8(c + 37) + (sum & 0xff));
  return 1;
}
/** CODE+0x7DCC(member): S, share gold (1), gems (2) or food (3) until one is done or Esc; the member's new amount on the right panel */
export function shareCmd(X: Xp, me: number) {
  const { m, t } = X;
  const ch = charOf(m, me);
  t.gotoxy(8, 0x14); putsPea(X, 0x7dec); t.puts(ptrStr(X, -28734)); t.puts(ptrStr(X, -28726));
  t.gotoxy(0x11, 0x15); t.puts(ptrStr(X, -28730));
  let k: number, done: number;
  do {
    k = keyRange(X, 0x31, 0x33, 'share');
    done = k === ESC ? 1 : 0;
    if (k === 0x31) done = shareGold(X, me);
    if (k === 0x32) done = shareGems(X, me);
    if (k === 0x33) done = shareFood(X, me);
  } while (!done);
  if (k === 0x31) { t.clear(0x1d, 6, 0x26, 6); t.gotoxy(0x1d, 6); t.number(m.r32(ch + 102), 1, 0x20); }
  if (k === 0x32) { t.clear(0x1d, 7, 0x26, 7); t.gotoxy(0x1d, 7); t.number(m.r16(ch + 92), 1, 0x20); }
  if (k === 0x33) { t.clear(0x1d, 8, 0x26, 8); t.gotoxy(0x1d, 8); t.number(m.r8(ch + 37), 1, 0x20); }
}
/** CODE+0x7F68(member): gather the gold of the party's characters to the member (a hireling: 0, nothing done) */
function gatherGold(X: Xp, me: number): number {
  const { m } = X;
  const ok = s16(m.r16(A(PARTY) + 2 * me)) < 0x18 ? 1 : 0;
  if (!ok) return 0;
  let sum = 0;
  for (let i = 0; i < s16(m.r16(A(PSIZE))); i++) {
    if (s16(m.r16(A(PARTY) + 2 * i)) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; m.w32(charOf(m, i) + 102, 0);
  }
  m.w32(charOf(m, me) + 102, sum);
  return ok;
}
/** CODE+0x7FF8(member): gather the whole party's gems to the member (a word) */
function gatherGems(X: Xp, me: number): number {
  const { m } = X;
  let sum = 0;
  for (let i = 0; i < (m.r16(A(PSIZE)) & 0xffff); i++) { sum = (sum + m.r16(charOf(m, i) + 92)) & 0xffff; m.w16(charOf(m, i) + 92, 0); }
  m.w16(charOf(m, me) + 92, sum);
  return 1;
}
/** CODE+0x8050(member): G, gather gold (1) or gems (2) until one is done or Esc; the member's new amount on the right panel */
export function gatherCmd(X: Xp, me: number) {
  const { m, t } = X;
  const ch = charOf(m, me);
  t.gotoxy(8, 0x14); putsPea(X, 0x8070); t.puts(ptrStr(X, -28734));
  t.gotoxy(0x11, 0x15); t.puts(ptrStr(X, -28730));
  let k: number, done: number;
  do {
    k = keyRange(X, 0x31, 0x32, 'gather');
    done = k === ESC ? 1 : 0;
    if (k === 0x31) done = gatherGold(X, me);
    if (k === 0x32) done = gatherGems(X, me);
  } while (!done);
  if (k === 0x31) { t.gotoxy(0x1d, 6); t.number(m.r32(ch + 102), 1, 0x20); }
  if (k === 0x32) { t.gotoxy(0x1d, 7); t.number(m.r16(ch + 92), 1, 0x20); }
}

// ---- T: trade CODE+0xE61C ---------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xE2D0(from, to): gold (roster indexes): the amount (4 digits); more than `from` has: message 20; else taken, and given unless `to` is a hireling
 * (message 19: the gold is lost) */
function tradeGold(X: Xp, from: number, to: number): number {
  const { m, t } = X;
  t.puts(ptrStr(X, -28718));
  const n = typedNumberX(X, 4, 'amount.gold') & 0xffff;
  const pf = A(GOLD) + Math.imul(s16(from), 130);
  if (m.r32(pf) < n) sheetMessage(X, 0x14);
  else if (n) {
    m.w32(pf, (m.r32(pf) - n) >>> 0);
    if (s16(to) > 0x17) sheetMessage(X, 0x13);
    else { const pt = A(GOLD) + Math.imul(s16(to), 130); m.w32(pt, (m.r32(pt) + n) >>> 0); }
  }
  return 1;
}
/** CODE+0xE35A(from, to): gems (a word, 4 digits) */
function tradeGems(X: Xp, from: number, to: number): number {
  const { m, t } = X;
  t.puts(ptrStr(X, -28718));
  const n = typedNumberX(X, 4, 'amount.gems') & 0xffff;
  const pf = A(GEMS) + Math.imul(s16(from), 130);
  if (m.r16(pf) < n) sheetMessage(X, 0x14);
  else { m.w16(pf, m.r16(pf) - n); const pt = A(GEMS) + Math.imul(s16(to), 130); m.w16(pt, m.r16(pt) + n); }
  return 1;
}
/** CODE+0xE3C6(from, to): food (2 digits, at most 40; the receiver ends at most 40) */
function tradeFood(X: Xp, from: number, to: number): number {
  const { m, t } = X;
  let err = 0;
  t.puts(ptrStr(X, -28718));
  const n = typedNumberX(X, 2, 'amount.food') & 0xffff;
  if (n > 0x28) err = 0x14;
  const nb = n & 0xff;
  const pf = A(FOOD) + Math.imul(s16(from), 130), pt = A(FOOD) + Math.imul(s16(to), 130);
  if (nb > m.r8(pf)) err = 0x14;
  const sum = (nb + m.r8(pt)) & 0xff;
  if (sum < m.r8(pt) || sum > 0x28) err = 0x14;
  if (err) sheetMessage(X, err);
  else { m.w8(pf, m.r8(pf) - nb); m.w8(pt, m.r8(pt) + nb); }
  return 1;
}
/** CODE+0xE492(from, to): an item of `from`'s pack (A-F, a slot holding one) to the first free slot of `to`'s pack (none: message 2); id, charges, flags move
 * and the pack closes up (CODE+0x46F0). 0 when Esc */
function tradeItem(X: Xp, from: number, to: number): number {
  const { m, t } = X;
  let r = 0;
  const pf = A(ROSTER) + Math.imul(s16(from), 130), pt = A(ROSTER) + Math.imul(s16(to), 130);
  t.puts(X.s.pea(0xe4be));
  let k: number;
  for (;;) {
    k = toupper(keyRange(X, 0x41, 0x66, 'tradeItem'));
    if (k === ESC) break;
    if (m.r8(pf + s16(k - 0x41) + 58)) break;
  }
  if (k === ESC) return r;
  r++;
  let j = 0;
  while (j < 6 && m.r8(pt + j + 58)) j++;
  if (j === 6) { sheetMessage(X, 2); return r; }
  const s = s16(k - 0x41);
  m.w8(pt + j + 58, m.r8(pf + s + 58)); m.w8(pt + j + 64, m.r8(pf + s + 64)); m.w8(pt + j + 70, m.r8(pf + s + 70));
  m.w8(pf + s + 58, 0); m.w8(pf + s + 64, 0); m.w8(pf + s + 70, 0);
  removePackItem(m, pf, s);
  return r;
}
/** CODE+0xE61C(member): T, trade gold (1, not a hireling's), gems (2), food (3) or an item (4) with a member, until a trade is made or Esc */
export function tradeCmd(X: Xp, me: number) {
  const { m, t } = X;
  let k: number, other = 0, done = 0;
  do {
    t.gotoxy(8, 0x14); putsPea(X, 0xe632); t.puts(ptrStr(X, -28734)); t.puts(ptrStr(X, -28726));
    t.gotoxy(0x11, 0x15); t.puts(ptrStr(X, -28730)); t.puts(ptrStr(X, -28722));
    let ok: number;
    do {
      ok = 1;
      k = keyRange(X, 0x31, 0x34, 'tradeWhat');
      if (k === 0x31 && s16(m.r16(A(PARTY) + 2 * me)) >= 0x18) ok = 0;
    } while (!ok);
    done = 0;
    if (k === ESC) other = ESC;
    if (k !== ESC) {
      t.clear(1, 0x14, 0x26, 0x15);
      t.gotoxy(0x0f, 0x14); putsPea(X, 0xe6f2); t.putc((m.r16(A(PSIZE)) + 0x30) & 0xffff); putsPea(X, 0xe70c);
      other = keyRange(X, 0x31, (m.r8(A(-31065)) + 0x30) & 0xffff, 'tradeWith');
      t.clear(0x0f, 0x14, 0x19, 0x14);
    }
    if (other !== ESC) {
      const to = m.r16(A(PARTY) + 2 * (other - 0x31)), from = m.r16(A(PARTY) + 2 * me);
      t.gotoxy(0x0f, 0x14);
      if (k === 0x31) done = tradeGold(X, from, to);
      else if (k === 0x32) done = tradeGems(X, from, to);
      else if (k === 0x33) done = tradeFood(X, from, to);
      else if (k === 0x34) done = tradeItem(X, from, to);
    }
    if (done) k = ESC;
  } while (k !== ESC);
}

// ---- D: drop CODE+0xF004, E: equip CODE+0xED9C, R: remove CODE+0xEACC ---------------------------------------------------------------------------------------------
/** CODE+0xF004(ch): D, drop a pack item (A-F holding one) */
export function dropCmd(X: Xp, ch: number) {
  const { m, t } = X;
  t.gotoxy(0x0c, 0x14); putsPea(X, 0xf01a);
  let k: number;
  for (;;) {
    k = toupper(keyRange(X, 0x41, 0x66, 'drop'));
    if (k !== ESC && s16(k) > 0x46) continue;
    if (k === ESC || m.r8(ch + s16(k - 0x41) + 58)) break;
  }
  if (k !== ESC) removePackItem(m, ch, k - 0x41);
}
/** CODE+0xE074(ch, slot): the equipped list closes up over `slot` (ids +0x28, charges +0x2E, flags +0x34; the last cleared) */
function closeEquipped(X: Xp, ch: number, slot: number) {
  const { m } = X;
  for (let s = s16(slot); s !== 5; s = s16(s + 1)) { m.w8(ch + s + 40, m.r8(ch + s + 41)); m.w8(ch + s + 46, m.r8(ch + s + 47)); m.w8(ch + s + 52, m.r8(ch + s + 53)); }
  m.w8(ch + 45, 0); m.w8(ch + 51, 0); m.w8(ch + 57, 0);
}
/** CODE+0xEACC(ch): R, remove an equipped item (1-6 holding one) to the first free pack slot (none: message 2): unequip_item (CODE+0xF270), the bytes move */
export function removeCmd(X: Xp, ch: number) {
  const { m, t } = X;
  t.gotoxy(0x0b, 0x14); putsPea(X, 0xeade);
  let k: number;
  for (;;) { k = keyRange(X, 0x31, 0x36, 'remove'); if (k === ESC || m.r8(ch + s16(k - 0x31) + 40)) break; }
  if (k === ESC) return;
  let j = 0;
  while (j < 6 && m.r8(ch + j + 58)) j++;
  if (j === 6) { sheetMessage(X, 2); return; }
  const s = k - 0x31;
  unequipItem(m, ch, s);
  m.w8(ch + j + 58, m.r8(ch + s + 40)); m.w8(ch + j + 70, m.r8(ch + s + 52)); m.w8(ch + j + 64, m.r8(ch + s + 46));
  closeEquipped(X, ch, s);
}
/** CODE+0xED9C(ch): E, equip a pack item (A-F holding one) into the first free equipped slot (none: message 2). A cursed item (flags 0xFF) curses the member
 * (condition bit 0, message 3, the condition on the right panel); else the class mask (4), the alignment tag (5), a 0xF0 bonus byte (14), then can_equip
 * CODE+0xEC02 (rules4 `canEquip`, messages 6-13); the bytes move, equip_item CODE+0xF36C, the pack closes up, AC recalculated (CODE+0x67E6) */
export function equipCmd(X: Xp, ch: number) {
  const { m, t } = X;
  let err = 0;
  t.gotoxy(0x0b, 0x14); putsPea(X, 0xedb2);
  let k: number;
  for (;;) { k = toupper(keyRange(X, 0x41, 0x66, 'equip')); if (k === ESC || m.r8(ch + s16(k - 0x41) + 58)) break; }
  if (k === ESC) return;
  k -= 0x41;
  let j = 0;
  while (j < 6 && m.r8(ch + j + 40)) j++;
  if (j === 6) { sheetMessage(X, 2); return; }
  const rec = itemRecAt(m, m.r8(ch + k + 58), ch + 0x46 + k);   // CODE+0xEE6A (cpu.ts ITEM_SITES)
  const tag = m.r8(ch + k + 70) >> 6;
  if (m.r8(ch + k + 70) === 0xff) {
    m.w8(ch + 38, m.r8(ch + 38) | 1);
    sheetMessage(X, 3);
    t.clear(0x1c, 0x0a, 0x26, 0x0a); t.gotoxy(0x1c, 0x0a);
    condition(feOf(X, 'equip'), m.r8(ch + 38));
    return;
  }
  if (m.r8(A(-28626) + m.r8(ch + 15)) & m.r8(rec + 13)) err = 4;
  if (tag && m.r8(A(-28630) + tag) !== m.r8(ch + 106)) err = 5;
  if (m.r8(rec + 14) === 0xf0) err = 0x0e;
  if (err) { sheetMessage(X, err); return; }
  const c = canEquip(m, ch, k);
  for (const [n, a] of c.calls) if (n === 'msg') sheetMessage(X, a[0]);
  if (!c.ok) return;
  m.w8(ch + j + 40, m.r8(ch + k + 58)); m.w8(ch + j + 46, m.r8(ch + k + 64)); m.w8(ch + j + 52, m.r8(ch + k + 70));
  equipItem(m, ch, j);
  removePackItem(m, ch, k);
  recalcAc(m);
}

// ---- U: use CODE+0xE94A ------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xF470(ch, power): an item's spell (power & 0x7F) - 1 through the combat and location gates (with their messages), then the non-combat dispatcher
 * CODE+0xCD90 with A4-16140 = A4-31209 = 1 (the host's: not ported) */
function itemSpell(X: Xp, ch: number, power: number) {
  const { m } = X;
  const sp = ((power & 0x7f) - 1) & 0xff;
  const rec = A(-11006) + 2 * sp;
  if (!gate(X, spellCombatGate(m, rec))) return;
  if (!gate(X, spellLocationGate(m, rec))) return;
  m.w32(A(-18380), ch); m.w8(A(-16140), 1); m.w8(A(-31209), 1);
  sub(X, 0xcd90, [sp]);
  m.w8(A(-16140), 0); m.w8(A(-31209), 0);
}
/** CODE+0xE94A(ch): U, use an item (A-F the pack, 1-6 the equipped ones, holding one): no use power (record +0x0F): message 15. A pack item spends a charge (none:
 * message 16; at the last the item turns to id 0xFF); an equipped one only needs one. A power >= 0x80 casts its spell, else the stat boost (rules4 `itemBoost`)
 * and message 17 */
export function useCmd(X: Xp, ch: number) {
  const { m, t } = X;
  t.gotoxy(9, 0x14); putsPea(X, 0xe95c);
  let k: number;
  for (;;) {
    k = toupper(keyRange(X, 0x31, 0x66, 'use'));
    let ok = k === ESC ? 1 : 0;
    if (s16(k) >= 0x31 && s16(k) <= 0x36) ok = m.r8(ch + s16(k - 0x31) + 40) ? 1 : 0;
    else if (s16(k) >= 0x41 && s16(k) <= 0x46) ok = m.r8(ch + s16(k - 0x41) + 58) ? 1 : 0;
    if (ok) break;
  }
  if (k === ESC) return;
  const pack = s16(k) >= 0x41 && s16(k) <= 0x46;
  const slot = pack ? k - 0x41 : k - 0x31;
  const id = m.r8(ch + slot + (pack ? 58 : 40));
  const rec = itemRecAt(m, id, ch + slot + (pack ? 0x46 : 0x34));   // CODE+0xEA52 (cpu.ts ITEM_SITES)
  if (!m.r8(rec + 15)) { sheetMessage(X, 0x0f); return; }
  if (pack) {   // CODE+0xE828
    if (!m.r8(ch + slot + 64)) { sheetMessage(X, 0x10); return; }
    m.w8(ch + slot + 64, m.r8(ch + slot + 64) - 1);
    if (!m.r8(ch + slot + 64)) { m.w8(ch + slot + 58, 0xff); m.w8(ch + slot + 70, 0); }
  } else if (!m.r8(ch + slot + 46)) { sheetMessage(X, 0x10); return; }   // CODE+0xE8D8
  const power = m.r8(rec + 15);
  if (power >= 0x80) { itemSpell(X, ch, power); return; }
  itemBoost(m, ch, power, pack ? slot + 6 : slot);   // CODE+0xF4DE
  sheetMessage(X, 0x11);
}

// ---- C: cast CODE+0x6E08 ----------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x65FA(ch): the spell book page in the current window: the pop-up box, the heading, the levels 1-9 and a mark (glyph 0x17) for every spell of each
 * level's range (A4-29662 bases, A4-29653 counts) the book holds (CODE+0x659A) */
function bookPage(X: Xp, ch: number) {
  const { m, t } = X;
  const book = bookFlags(bcOf(X, 'book'), ch);
  t.pen(m.r8(A(-31312))); t.box425A();
  t.gotoxy(5, 1); putsPea(X, 0x662a);
  t.gotoxy(1, 2); putsPea(X, 0x6642);
  for (let i = 1; i < 10; i++) { t.gotoxy(2, i + 2); t.putc(0x30 + i); }
  for (let lv = 0; lv < 9; lv++) {
    const base = m.r8(A(-29662) + lv), cnt = m.r8(A(-29653) + lv);
    for (let j = 0; j < cnt; j++) { if (!book[base + j]) continue; t.gotoxy(j * 2 + 5, lv + 3); t.putc(0x17); }
  }
}
/** the book's pop-up window (10, 7)-(29, 19) (its record A4-31298, a save-under; fill pen A4-31308) */
function bookWindow(X: Xp): number {
  const { m, t } = X;
  const w = t.open(0x0a, 7, 0x1d, 0x13);
  m.w32(A(-31298), w);
  m.w8(m.r32(A(-31298)) + 8, 1);
  m.w8(m.r32(A(-31298)) + 7, m.r8(A(-31308)));
  t.select(m.r32(A(-31298)));
  return w;
}
/** CODE+0x6732(ch): the spell book in its window until Esc */
export function spellBookX(X: Xp, ch: number) {
  bookWindow(X);
  bookPage(X, ch);
  keyWait(X, ESC, 'book');
  X.t.close(X.m.r32(A(-31298)));
}
/** CODE+0x079C6(ch): the spell picker (rules11 `spellPicker`): a level 1..(+0x72), a number among the level's spells the book holds; the cost (CODE+0x4BBC) and
 * the gates (combat, location, gems, SP) with their messages. The spell, or 0xFFFF */
export function spellPickerX(X: Xp, ch: number): number {
  const { m, t } = X;
  const row = m.r8(A(MODE)) === 2 ? 0x0f : 0x15;
  m.w8(A(-31064), 0);
  const known = bookFlags(bcOf(X, 'castLevel'), ch);
  t.gotoxy(2, row); putsPea(X, 0x79fe);
  const lk = keyRangeCursor(X, 0x31, (m.r8(ch + 114) + 0x30) & 0xffff, 'castLevel');
  if (lk === ESC) return 0xffff;
  t.putc(lk);
  const lv = lk - 0x31;
  t.gotoxy(0x0c, row + 1); putsPea(X, 0x7a5a);
  let n: number, idx = 0;
  for (;;) {
    n = keyRangeCursor(X, 0x31, 0x37, 'castSpell');
    if (n !== ESC && ((n - 0x31) & 0xff) >= m.r8(A(-29653) + lv)) continue;
    idx = (m.r8(A(-29662) + lv) + n - 0x31) & 0xffff;
    if (n === ESC || known[s16(idx)]) break;
  }
  if (n === ESC) return 0xffff;
  t.putc(n);
  let sp = idx;
  if (m.r8(ch + 15) !== 2 && m.r8(ch + 15) !== 4) sp = (sp + 0x30) & 0xffff;
  const rec = A(-11006) + 2 * s16(sp);
  spellSpCost(m, ch, rec);
  if (!gate(X, spellCombatGate(m, rec)) || !gate(X, spellLocationGate(m, rec)) || !gate(X, spellGemGate(m, ch, rec)) || !gate(X, spellSpGate(m, ch))) return 0xffff;
  return sp;
}
/** CODE+0xCBD2: the cast window closed (made current first; A4-31298 = 0), the main windows current again, the message area cleared (CODE+0x5312(0)) */
function closeCast(X: Xp) {
  const { m, t } = X;
  if (!m.r32(A(-31298))) return;
  m.w32(A(-24984), m.r32(A(-31298)));
  t.close(m.r32(A(-31298)));
  m.w32(A(-31298), 0);
  m.w32(A(-24984), m.r32(A(-31302)));
  m.w32(A(-24988), m.r32(A(-31294)));
  clearArea(feOf(X, 'cast'), 0);
}
/** after a routine that may have moved the party (CODE+0x6EBA.. / 0x9116..): a new screen goes through the map loader (host call `goto`, the page saved round
 * it), a new position through the screen-border test CODE+0x1D0A (rules10 `mapCross`) */
function afterMove(X: Xp, sc0: number, x0: number, y0: number, pages: boolean) {
  const { m, t } = X;
  if (sc0 !== m.r8(A(-31218))) {
    if (pages) t.copyPage(1, 0);
    const sc = m.r8(A(-31218));
    m.w8(A(-31218), 0xff);
    X.io.call('goto', [sc, m.r8(A(-31217)), m.r8(A(-31216))]);
    if (pages) t.copyPage(0, 1);
    m.w16(A(-20302), 1); m.w8(A(-30653), 0);
  } else if (x0 !== m.r8(A(-31217)) || y0 !== m.r8(A(-31216))) {
    if (m.r8(A(-31217)) === 0xff) { const e = m.r8(A(-22028)); m.w8(A(-31217), e & 0x0f); m.w8(A(-31216), e >> 4); }
    mapCross(m, { calls: [], key: () => X.io.key('sheet'), onCall: (n, a) => X.io.call(n, a) } as MlIo);
    m.w8(A(-31204), 1); m.w16(A(-20302), 1); m.w8(A(-30653), 0);
  }
}
/** CODE+0x6E08(ch): C, cast: the book in its window, the picker, the dispatcher CODE+0xCD90 (the host's) and the charge CODE+0x6DC6 when the spell was cast,
 * the window closed; then a moved party goes through the map loader / border test */
export function castCmd(X: Xp, ch: number) {
  const { m } = X;
  const sc0 = m.r8(A(-31218)), x0 = m.r8(A(-31217)), y0 = m.r8(A(-31216));
  bookWindow(X);
  bookPage(X, ch);
  m.w32(A(-24984), m.r32(A(-31302)));
  const sp = spellPickerX(X, ch);
  if (sp !== 0xffff) {
    m.w8(A(-31209), 1);
    m.w32(A(-18380), ch);
    sub(X, 0xcd90, [sp]);
    if (m.r8(A(-31064))) {   // CODE+0x6DC6: the gems and SP the picker priced
      const c = m.r32(A(-18380));
      m.w16(c + 92, m.r16(c + 92) - m.r16(A(-16136)));
      if (m.r16(c + 88) >= m.r16(A(-16138))) m.w16(c + 88, m.r16(c + 88) - m.r16(A(-16138)));
      m.w16(A(-16138), 0); m.w16(A(-16136), 0);
      if (!m.r8(A(-31210))) m.w8(A(-31208), 1);
      m.w8(A(-31064), 0); m.w8(A(-31209), 0);
    }
  }
  closeCast(X);
  if (sp === 0xffff) return;
  afterMove(X, sc0, x0, y0, true);
}

// ---- the sheet CODE+0x8C8A and CODE+0x907A ----------------------------------------------------------------------------------------------------------------------------
const SHEET_CMDS = new Set([0x43, 0x44, 0x45, 0x47, 0x52, 0x53, 0x54, 0x55]);
/** CODE+0x8C8A(member): the character page (CODE+0x398C) when A4-31208 is set, then the commands until Esc, Q or a member digit (returned). A member cursed
 * (condition bit 0, alive) can only cast. In battle (A4-31154 = 2) only V, the spell book */
export function sheetCmd(X: Xp, me: number): number {
  const { m, t } = X;
  m.w8(A(-31210), 0); m.w8(A(-31208), 1);
  const ch = charOf(m, me);
  let k = 0, done = 0;
  do {
    const keyc = ((me & 0xff) + 0x31) & 0xff;
    const slot = m.r16(A(PARTY) + 2 * me);
    if (m.r8(A(-31208))) { characterPage(feOf(X, 'sheet'), keyc, slot); m.w8(A(-31208), 0); }
    const cond = m.r8(ch + 38);
    if (m.r8(A(MODE)) === 2) {
      do {
        t.gotoxy(0x0a, 0x15); putsPea(X, 0x8f42);
        k = toupper(keyRange(X, 0x31, 0x76, 'command'));
        done = k === ESC || k === 0x51 ? 1 : 0;
        if (!done) done = s16(k) >= 0x31 && s16(k) <= s16(m.r16(A(PSIZE)) + 0x30) ? 1 : 0;
        if (k === 0x56) { t.clear(0x0a, 0x15, 0x1d, 0x15); spellBookX(X, ch); }
      } while (!done);
      return k;
    }
    t.gotoxy(1, 0x14); putsPea(X, 0x8d0e);
    t.gotoxy(1, 0x15); putsPea(X, 0x8d26);
    t.gotoxy(1, 0x16); putsPea(X, 0x8d3e);
    k = toupper(keyRange(X, 0x31, 0x7a, 'command'));
    if (cond < 0x80 && cond & 1 && k !== 0x43) k |= 0x80;
    if (SHEET_CMDS.has(k)) clearArea(feOf(X, 'command'), 1);
    switch (k) {
      case 0x43:
        if (m.r8(ch + 35) && cond < 0x80 && !(cond & 0x70)) {
          castCmd(X, ch);
          if (m.r8(A(-31210))) k = ESC;
          m.w8(A(-31209), 0); m.w8(A(-31064), 0);
        }
        break;
      case 0x44: dropCmd(X, ch); m.w8(A(-31208), 1); break;
      case 0x45: equipCmd(X, ch); m.w8(A(-31208), 1); break;
      case 0x47: gatherCmd(X, me); break;
      case 0x52: removeCmd(X, ch); m.w8(A(-31208), 1); break;
      case 0x53: shareCmd(X, me); break;
      case 0x54: tradeCmd(X, me); m.w8(A(-31208), 1); break;
      case 0x55: useCmd(X, ch); m.w8(A(-31208), 1); if (m.r8(A(-31210))) k = ESC; break;
    }
    k &= 0x7f;
    done = k === ESC || k === 0x51 ? 1 : 0;
    if (!done) done = s16(k) >= 0x31 && s16(k) <= s16(m.r16(A(PSIZE)) + 0x30) ? 1 : 0;
  } while (!done);
  return k;
}
/** CODE+0x907A(key): Q the quick reference, a member digit that member's sheet (whose ending key comes back), else a key (1..q) until Esc; page 0 kept on page 1
 * meanwhile. Then a moved party through the map loader / border test, page 1; outside battle the right panel (CODE+0x5E28) when a protection runs, the event flag
 * A4-31058 on a re-entered special square; page 1 shown. D0: the last copy's */
export function viewCmd(X: Xp, key: number): number {
  const { m, t } = X;
  let flag = 1;
  t.copyPage(0, 1);
  m.w8(A(-31204), 0);
  const x0 = m.r8(A(-31217)), y0 = m.r8(A(-31216)), sc0 = m.r8(A(-31218));
  t.page(0);
  key &= 0xffff;
  do {
    if (key === 0x51) quickReference(bcOf(X, 'sheet'));
    else if (s16(key) >= 0x31 && s16(key) <= s16(m.r16(A(PSIZE)) + 0x30)) { key = sheetCmd(X, s16(key) - 0x31); flag = 0; }
    if (flag) key = keyRange(X, 0x31, 0x71, 'sheet');
    flag = 1;
  } while (key !== ESC);
  afterMove(X, sc0, x0, y0, true);
  t.page(1);
  if (m.r8(A(MODE)) !== 2) {
    const p = m.r8(A(-31202)) === 1 ? -31136 : -31135;
    if (m.r8(A(p)) || m.r8(A(-31142)) || m.r8(A(-31144)) || m.r8(A(-31143)) || m.r8(A(-31147)) || m.r8(A(-31146)) || m.r8(A(-31145))) {
      m.w8(A(MODE), 0); protectionPanel(X);
    }
    if (m.r8(A(-31204)) && m.r8(A(-21974)) >= 0x80) m.w8(A(-31058), 1);
  }
  t.copyPage(1, 0);
  return 1;
}
