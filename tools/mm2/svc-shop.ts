/**
 * Might & Magic II (Amiga): the blacksmith (selector 6, CODE+0x1C54A, unit `picshop`) as a TypeScript port with its screens (inventory phase M4; harness
 * `rules_oracle/rules17.py` `pic*`, game-rules 24; see `services.ts`). Item records go through rules-mem `itemRecAt` with the flags byte of cpu.ts `ITEM_SITES`
 * (CODE+0x1B6C4 the buyer's pack mirrored, CODE+0x1C114 stock lists 1 and 3), so the MM1-on-MM2 item page stays equivalent. Retail text and tables are never in
 * this file.
 */
import { g, itemRecAt } from './rules-mem.ts';
import { type Xp, codeStr, putsPea, cleanup, charOf, feOf } from './explore.ts';
import { clearArea, rule44E0 } from './rules9.ts';
import { ESC, toupper, door, joints43A8, back6DA6, money, strBlock, nextStr } from './svc-common.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
const word = (X: Xp, i: number) => s16(X.m.r16(A(-31082) + 2 * s16(i)));
const buyer = (X: Xp) => X.m.r32(A(-23102));
const mode = (X: Xp) => s16(X.m.r16(A(-23248)));
const ptrS = (X: Xp, a: number) => codeStr(X, X.m.r32(a));
const ID = -23052, CHG = -23064, PLUS = -23070, REC = -23046, PRICE = -23094, CLS = -23058, MSG = -23246;

/** CODE+0x07F68(member): gather the gold of the party's characters to the member (a hireling: nothing done) */
function gatherGold(X: Xp, me: number) {
  const { m } = X;
  if (word(X, me) >= 0x18) return;
  let sum = 0;
  for (let i = 0; i < s16(m.r16(A(-31066))); i++) {
    if (word(X, i) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; m.w32(charOf(m, i) + 102, 0);
  }
  m.w32(charOf(m, me) + 102, sum);
}
/** CODE+0x1BDD6(cost): the buyer pays when its gold (+0x66) is enough: the gold line (7, 19) redrawn; 1 when paid */
function pay(X: Xp, cost: number): number {
  const { m, t } = X;
  const ch = buyer(X);
  const ok = m.r32(ch + 102) >= (cost >>> 0) ? 1 : 0;
  if (ok) {
    t.clear(7, 0x13, 0x0e, 0x13);
    t.gotoxy(7, 0x13);
    m.w32(ch + 102, (m.r32(ch + 102) - cost) >>> 0);
    t.number(m.r32(ch + 102), 1, 0x20);
  }
  return ok;
}
/** CODE+0x1B62A(amount): the buyer is paid (gold + amount, the gold line redrawn) */
function receive(X: Xp, v: number) {
  const ch = buyer(X);
  X.m.w32(ch + 102, (X.m.r32(ch + 102) + v) >>> 0);
  pay(X, 0);
}
/** CODE+0x1C432(n): messages n and n + 1 of the shop's text (A4-23246) at (18, 19) / (18, 20), then a key */
function msg(X: Xp, n: number) {
  const { m, t } = X;
  clearArea(feOf(X, 'shop.message'), 7);
  t.gotoxy(0x12, 0x13); t.puts(ptrS(X, A(MSG) + 4 * n));
  t.gotoxy(0x12, 0x14); t.puts(ptrS(X, A(MSG) + 4 * (n + 1)));
  X.io.key('shop.message');
  void m;
}
/** CODE+0x1C39C(key): a member digit other than the buyer's, in the party and a character (roster index below 24) */
function otherMember(X: Xp, k: number): number {
  const n = s16(k - 0x31);
  return n !== s16(X.m.r16(A(-23098))) && n >= 0 && n < s16(X.m.r16(A(-31066))) && word(X, n) < 0x18 ? 1 : 0;
}
/** CODE+0x1C3DE: the buyer (A4-23098) to A4-23102, its digit and name at (2, 18), its gold; A4-23096 = 0 */
function buyerLine(X: Xp) {
  const { m, t } = X;
  m.w32(A(-23102), charOf(m, m.r16(A(-23098))));
  t.gotoxy(2, 0x12); t.putc((m.r16(A(-23098)) + 0x31) & 0xffff); t.putc(0x29);
  t.puts(codeStr(X, buyer(X)));
  pay(X, 0);
  m.w16(A(-23096), 0);
}
/** CODE+0x1C494: the shop's left panel (the Esc line, the heading in inverse, three lines) */
function panel(X: Xp) {
  const { t } = X;
  clearArea(feOf(X, 'shop'), 2);
  back6DA6(X);
  t.inverse(1); t.gotoxy(2, 0x11); putsPea(X, 0x1c4be);
  t.inverse(0);
  t.gotoxy(2, 0x13); putsPea(X, 0x1c4de);
  t.gotoxy(2, 0x14); putsPea(X, 0x1c4f6);
  t.gotoxy(2, 0x15); putsPea(X, 0x1c50e);
}
/** CODE+0x1BF16(i): the price of list entry i: examine (mode 6) 100 per plus (10 without); else the record's price word, doubled for a plus and 1000 more for each
 * further one; selling (mode 5) halves it, and halves it again for a buyer without the trading skill (10 in a nibble of +0x50); buying halves it for one with */
function price(X: Xp, i: number): number {
  const { m } = X;
  let v = 0;
  if (!m.r8(A(ID) + i)) return 0;
  let pl = m.r8(A(PLUS) + i) & 0x3f;
  if (mode(X) === 6) return pl ? Math.imul(pl, 100) >>> 0 : 10;
  v = m.r16(m.r32(A(REC) + 4 * i) + 18);
  if (pl) { v = (v * 2) >>> 0; pl--; }
  while (pl) { v = (v + 1000) >>> 0; pl--; }
  const b = m.r8(buyer(X) + 80);
  const skill = ((b & 0x0f) === 10 ? 1 : 0) + (((b >> 4) & 0x0f) === 10 ? 1 : 0);
  if (mode(X) === 5) { v = Math.floor(v / 2); if (!skill) v = Math.floor(v / 2); }
  else if (skill) v = Math.floor(v / 2);
  return v >>> 0;
}
/** CODE+0x1B646: the list mirrors the buyer's pack (ids, charges, flags, records) */
function mirror(X: Xp) {
  const { m } = X;
  for (let i = 0; i < 6; i++) {
    const ch = buyer(X);
    m.w8(A(ID) + i, m.r8(ch + 58 + i));
    m.w8(A(CHG) + i, m.r8(buyer(X) + 64 + i));
    m.w8(A(PLUS) + i, m.r8(buyer(X) + 70 + i));
    m.w32(A(REC) + 4 * i, itemRecAt(m, m.r8(buyer(X) + 58 + i), buyer(X) + 0x46 + i));   // CODE+0x1B6C4 (cpu.ts ITEM_SITES)
  }
}
/** CODE+0x1C00E: the list for the mode: sell / examine mirror the pack; buy 1..4 the town's stock (ids and plus tables by mode, six per town; list 2's plus
 * counts follow the calendar day, list 4's tables are charges instead, town 1 with two fixed ones); then each entry's price and class mask (record +13) */
function stock(X: Xp) {
  const { m } = X;
  for (let i = 0; i < 6; i++) { m.w8(A(PLUS) + i, 0); m.w8(A(CHG) + i, 0); }
  const md = mode(X);
  if (md === 5 || md === 6) mirror(X);
  else {
    const T: Record<number, [number, number]> = { 1: [-26862, -26832], 2: [-26682, -26682], 3: [-26802, -26772], 4: [-26742, -26712] };
    if (!T[md]) throw new Error(`mm2 services: blacksmith stock list ${md} (the game's frame pointers are not set)`);
    const off = Math.imul(m.r8(A(-31218)), 6) & 0xffff;
    let p1 = A(T[md][0]) + off, p2 = A(T[md][1]) + off;
    for (let i = 0; i < 6; i++) {
      m.w8(A(ID) + i, m.r8(p1));
      m.w32(A(REC) + 4 * i, itemRecAt(m, m.r8(p1), md === 1 || md === 3 ? p2 : undefined));   // CODE+0x1C114 (cpu.ts ITEM_SITES)
      p1++;
      m.w8(A(PLUS) + i, m.r8(p2)); p2++;
    }
    if (md === 2) {
      const day = s16(m.r16(A(-31198) + 2 * s16(m.r16(A(-31158)))));
      const rem = s16(day % 30), q = s16(Math.trunc(day / 30));
      const b = rem === 0x1d ? m.r8(A(-26652) + q) : m.r8(A(-26646) + rem);
      for (let i = 0; i < 6; i++) m.w8(A(PLUS) + i, b);
    }
    if (md === 4) {
      for (let i = 0; i < 6; i++) { m.w8(A(CHG) + i, m.r8(A(PLUS) + i)); m.w8(A(PLUS) + i, 0); }
      if (m.r8(A(-31218)) === 1) { m.w8(A(-23068), 5); m.w8(A(-23066), 2); }
    }
  }
  for (let i = 0; i < 6; i++) {
    m.w32(A(PRICE) + 4 * i, price(X, i));
    m.w8(A(CLS) + i, m.r8(m.r32(A(REC) + 4 * i) + 13));
  }
}
/** CODE+0x1BC8A: the list A-F at (15, 17..22): '-' for an item the buyer's class may not use, the name, a plus count, the price */
function list(X: Xp) {
  const { m, t } = X;
  clearArea(feOf(X, 'shop.list'), 7);
  for (let i = 0; i < 6; i++) {
    let c = 0x20;
    t.gotoxy(0x0f, i + 0x11);
    if (m.r8(A(CLS) + i) && (m.r8(A(-26617) + m.r8(buyer(X) + 15)) & m.r8(A(CLS) + i))) c = 0x2d;
    t.putc(c); t.putc(i + 0x41); t.putc(0x29); t.putc(0x20);
    if (!m.r8(A(ID) + i)) continue;
    t.puts(codeStr(X, m.r32(A(REC) + 4 * i)));
    const pl = m.r8(A(PLUS) + i) & 0x3f;
    if (pl) { t.gotoxy(0x1f, i + 0x11); t.putc(0x2b); t.number(pl, 1, 0x20); }
    t.gotoxy(0x22, i + 0x11); t.putc(0x2d);
    money(X, m.r32(A(PRICE) + 4 * i));
  }
}
/** CODE+0x1BE44(i): buy entry i into the first free pack slot (a buyer with a condition: message 8; a full pack: 2; short of gold: 4; bought: 0) */
function buy(X: Xp, i: number) {
  const { m } = X;
  if (m.r8(buyer(X) + 38)) { msg(X, 8); return; }
  let k = 0;
  while (k < 6 && m.r8(buyer(X) + k + 58)) k++;
  if (k === 6) { msg(X, 2); return; }
  if (!pay(X, m.r32(A(PRICE) + 4 * i))) { msg(X, 4); return; }
  m.w8(buyer(X) + k + 58, m.r8(A(ID) + i));
  m.w8(buyer(X) + k + 64, m.r8(A(CHG) + i));
  m.w8(buyer(X) + k + 70, m.r8(A(PLUS) + i));
  msg(X, 0);
}
/** CODE+0x046F0(ch, slot): pack slots above `slot` move down one (ids, charges, flags), the last cleared */
function removePack(X: Xp, ch: number, slot: number) {
  const { m } = X;
  for (let k = slot; k !== 5; k = s16(k + 1)) {
    m.w8(ch + k + 58, m.r8(ch + k + 1 + 58));
    m.w8(ch + k + 64, m.r8(ch + k + 1 + 64));
    m.w8(ch + k + 70, m.r8(ch + k + 1 + 70));
  }
  m.w8(ch + 63, 0); m.w8(ch + 69, 0); m.w8(ch + 75, 0);
}
/** CODE+0x1BC26(i): sell pack entry i (condition: message 8; empty: 6; else paid, message 0, the pack closes up) */
function sell(X: Xp, i: number) {
  const { m } = X;
  if (m.r8(buyer(X) + 38)) { msg(X, 8); return; }
  if (!m.r8(A(ID) + i)) { msg(X, 6); return; }
  receive(X, m.r32(A(PRICE) + 4 * i));
  msg(X, 0);
  removePack(X, buyer(X), i);
}
/** CODE+0x06484(sp): a spell's level (the first l of 1..8 with sp below A4-29662[l], else 9) */
function spellLevel(X: Xp, sp: number): number {
  let l = 1;
  do { if ((sp & 0xff) < X.m.r8(A(-29662) + l)) break; l++; } while (l < 9);
  return l;
}
/** CODE+0x064BA(sp): its number within the level (1-based, a byte) */
function spellNumber(X: Xp, sp: number): number {
  const l = spellLevel(X, sp);
  return (((sp - X.m.r8(A(-29662) + ((l - 1) & 0xffff))) & 0xff) + 1) & 0xff;
}
/** CODE+0x1B6E0(i): examine pack entry i for a fee (condition: message 8; empty: 6; short: 4): the item's page (labels A4-26608, name and plus, the alignment tag,
 * the classes that may use it, the bonus and use lines, charges, damage or armour), until Esc; then the panel and the buyer line again */
function examine(X: Xp, i: number) {
  const { m, t } = X;
  let comma = 0;
  if (m.r8(buyer(X) + 38)) { msg(X, 8); return; }
  if (!m.r8(A(ID) + i)) { msg(X, 6); return; }
  if (!pay(X, m.r32(A(PRICE) + 4 * i))) { msg(X, 4); return; }
  clearArea(feOf(X, 'shop.examine'), 2);
  for (let j = 0; j < 5; j++) { t.gotoxy(2, j + 0x11); t.puts(ptrS(X, A(-26608) + 4 * j)); }
  const rec = () => m.r32(A(REC) + 4 * i);
  t.gotoxy(0x0d, 0x11); t.puts(codeStr(X, rec()));
  let b = m.r8(A(PLUS) + i) & 0x3f;
  if (b) { t.putc(0x2b); t.number(b, 1, 0x20); }
  b = (m.r8(A(PLUS) + i) >> 6) & 0xff;
  if (b) { t.gotoxy(0x14, 0x14); t.puts(ptrS(X, A(-26588) + 4 * (b - 1))); }
  b = m.r8(A(CLS) + i);
  t.gotoxy(0x14, 0x12);
  if (!b) putsPea(X, 0x1b84a);
  else for (let j = 0; j < 8; j++) {
    if (b & m.r8(A(-26617) + j)) continue;
    if (comma) t.putc(0x2c);
    t.putc(s8(m.r8(A(-26576) + j)) & 0xffff);
    comma = 1;
  }
  b = m.r8(rec() + 14);
  t.gotoxy(0x0e, 0x13);
  if (b === 0xf0) t.puts(ptrS(X, A(-26568)));
  else {
    t.puts(ptrS(X, A(-26564)));
    const pl = m.r8(A(PLUS) + i) & 0x3f;
    if (b & 0x0f) {
      t.gotoxy(0x14, 0x13); t.puts(ptrS(X, A(-26560) + 4 * (b >> 4)));
      t.putc(0x2b); t.number(((b & 0x0f) + pl) & 0xffff, 1, 0x20);
    }
  }
  b = m.r8(rec() + 15);
  t.gotoxy(0x0d, 0x14);
  if (!b) t.puts(ptrS(X, A(-26568)));
  else {
    t.puts(ptrS(X, A(-26564)));
    if (b > 0x7f) {
      t.gotoxy(0x14, 0x15); putsPea(X, 0x1b9b8);
      b &= 0x7f;
      let c = 0x53;
      if (b >= 0x31) { c = 0x43; b = (b - 0x30) & 0xff; }
      t.putc(c); t.putc(0x20);
      b = (b - 1) & 0xff;
      t.putc((spellLevel(X, b) & 0xff) + 0x30);
      t.putc(0x2d);
      t.putc((spellNumber(X, b) & 0xff) + 0x30);
    } else {
      const pl = m.r8(A(PLUS) + i) & 0x3f;
      if (pl || (b & 0x0f)) {
        t.gotoxy(0x14, 0x15); t.puts(ptrS(X, A(-26496) + 4 * ((b & 0x70) >> 4)));
        t.putc(0x2b); t.number(((b & 0x0f) + pl) & 0xffff, 1, 0x20);
      }
    }
  }
  t.gotoxy(0x0c, 0x15); t.number(m.r8(A(CHG) + i), 1, 0x20);
  t.gotoxy(2, 0x16);
  let pl = m.r8(A(PLUS) + i) & 0x3f;
  const id = m.r8(A(ID) + i);
  if (id < 0x6f) {
    putsPea(X, 0x1bb22); t.number(m.r8(rec() + 16), 1, 0x20);
    if (pl) { t.putc(0x2b); t.number(pl, 1, 0x20); }
  } else if (id < 0xa0 && id > 0x72) {
    putsPea(X, 0x1bb9e);
    pl = (pl + m.r8(rec() + 16)) & 0xff;
    t.number(pl, 1, 0x20);
  }
  while ((X.io.key('shop.examine') & 0xffff) !== ESC) { /* again */ }
  panel(X);
  buyerLine(X);
}
/** CODE+0x1C25A(mode): a list screen (1..4 buy, 5 sell, 6 examine): A-F an entry, G gather gold, a member digit another buyer, until Esc */
function listLoop(X: Xp, md: number) {
  const { m, t } = X;
  let redraw = 1, k: number;
  m.w16(A(-23248), md);
  do {
    if (redraw) {
      t.gotoxy(2, 0x16);
      putsPea(X, md === 6 ? 0x1c286 : md === 5 ? 0x1c29a : 0x1c2a6);
      clearArea(feOf(X, 'shop.list'), 7);
      stock(X);
      list(X);
    }
    redraw = 1;
    k = toupper(X.io.key('shop.list'));
    if (k >= 0x41 && k <= 0x46) {
      const i = k - 0x41;
      if (mode(X) === 5) sell(X, i); else if (mode(X) === 6) examine(X, i); else buy(X, i);
    } else if (k === 0x47) { gatherGold(X, m.r16(A(-23098))); pay(X, 0); redraw = 0; }
    else if (otherMember(X, k)) { m.w16(A(-23098), k - 0x31); buyerLine(X); }
    else redraw = 0;
  } while (k !== ESC);
}

/** CODE+0x1C54A: the blacksmith: its text (str.dat block 2: messages A4-23246, sign lines A4-23206, menu lines A4-23126), the first character of the party as
 * the buyer, the sign and the door prompt; inside, the menu: A-D buy from the four lists, E sell, F examine, G gather gold, a member digit another buyer, Esc */
export function shopSvc(X: Xp): number {
  const { m, t } = X;
  let menu = 1;
  strBlock(X, 2);
  for (let i = 0; i < 10; i++) m.w32(A(MSG) + 4 * i, nextStr(X));
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) m.w32(A(-23206) + i * 16 + j * 4, nextStr(X));
  for (let i = 0; i < 6; i++) m.w32(A(-23126) + 4 * i, nextStr(X));
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  m.w16(A(-23098), 0);
  while (s16(m.r16(A(-23098))) < s16(m.r16(A(-31066)))) {
    if (word(X, m.r16(A(-23098))) < 0x18) break;
    m.w16(A(-23098), m.r16(A(-23098)) + 1);
  }
  clearArea(feOf(X, 'shop'), 0);
  for (let i = 0; i < 4; i++) {
    t.gotoxy(1, i + 0x13);
    t.puts(ptrS(X, A(-23206) + ((m.r8(A(-31218)) << 4) + i * 4)));
  }
  door(X, 'shop.door');
  if (m.r8(A(-31057))) {
    m.w8(A(-31056), m.r8(A(-31056)) | 1);
    joints43A8(X);
    panel(X);
    m.w16(A(-23096), 1);
    let k: number;
    do {
      m.w16(A(-23248), 0);
      if (m.r16(A(-23096))) buyerLine(X);
      if (menu) {
        clearArea(feOf(X, 'shop'), 7);
        t.gotoxy(2, 0x16); putsPea(X, 0x1c6b0);
        for (let i = 0; i < 6; i++) { t.gotoxy(0x10, i + 0x11); t.puts(ptrS(X, A(-23126) + 4 * i)); }
      }
      menu = 1;
      k = toupper(X.io.key('shop.menu'));
      if (k >= 0x41 && k <= 0x46) listLoop(X, k - 0x40);
      else if (k === 0x47) { gatherGold(X, m.r16(A(-23098))); pay(X, 0); menu = 0; }
      else {
        const v = otherMember(X, k);
        m.w16(A(-23096), v);
        if (v) m.w16(A(-23098), k - 0x31); else menu = 0;
      }
    } while (k !== ESC);
    rule44E0(feOf(X, 'shop'));
  }
  return cleanup(X);
}

/** the ported units of this file (oracle unit -> port; the argument is the selector's argument) */
export const SHOP_PORT: Record<string, (X: Xp, arg: number) => number> = { picshop: X => shopSvc(X) };
