/**
 * Might & Magic II (Amiga): the temple (selector 4, CODE+0x1E2A6, `pictemple`) and the mage guild (5, CODE+0x1E3E6, `picguild`) as TypeScript ports with their
 * screens (inventory phase M4; harness `rules_oracle/rules17.py` `pic*`, game-rules 24; see `services.ts`). The state is rules8's (temple / guild); here every
 * routine is followed instruction by instruction with its drawing, so the read / write footprint is the game's. Retail text and tables are never in this file.
 */
import { g } from './rules-mem.ts';
import { type Xp, codeStr, cleanup, charOf, putsPea, wCode, feOf, protectionPanel } from './explore.ts';
import { clearArea, rule44E0 } from './rules9.ts';
import { randRange } from './rules.ts';
import { svcText, money, back6DA6, joints43A8, door, toupper, ESC } from './svc-common.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const mul = (a: number, b: number) => Math.imul(a, b) >>> 0;
const PARTY = -31082, PSIZE = -31066, TOWN = -31218, SHOWN = -22386, COST = -22206;
const party = (X: Xp, i: number) => s16(X.m.r16(A(PARTY) + 2 * s16(i)));
const size = (X: Xp) => s16(X.m.r16(A(PSIZE)));
const town = (X: Xp) => X.m.r8(A(TOWN));
const ptrAt = (X: Xp, d: number, i: number) => codeStr(X, X.m.r32(A(d) + 4 * i));

/** CODE+0x1D6C2(n): a service message: the message area (CODE+0x5312(7)) and the four strings A4-22182[n..n+3] at (16, 18..21), then a key */
function svcMsg(X: Xp, n: number, ctx: string) {
  const { t } = X;
  clearArea(feOf(X, ctx), 7);
  for (let i = 0; i < 4; i++) { t.gotoxy(0x10, i + 0x12); t.puts(ptrAt(X, -22182, s16(n + i))); }
  X.io.key(ctx);
}
/** CODE+0x1D90C(ch, cost): gold (+0x66) >= cost (unsigned) pays it and shows the gold left at (7, 19); 1 when paid */
function pay(X: Xp, ch: number, cost: number): number {
  const { m, t } = X;
  const ok = m.r32(ch + 102) >= (cost >>> 0) ? 1 : 0;
  if (ok) {
    m.w32(ch + 102, (m.r32(ch + 102) - cost) >>> 0);
    t.clear(7, 0x13, 0x10, 0x13);
    t.gotoxy(7, 0x13);
    t.number(m.r32(ch + 102), 1, 0x20);
  }
  return ok;
}
/** CODE+0x1DD48(ch): HP back to the base (+0x60) when below it (+0x5E and the maximum +0x74); 1 when restored */
function hpBack(X: Xp, ch: number): number {
  const { m } = X;
  const base = m.r16(ch + 96);
  const f = m.r16(ch + 94) < base ? 1 : 0;
  if (f) { m.w16(ch + 94, base); m.w16(ch + 116, base); }
  return f;
}
/** CODE+0x0658A(ch, spell): the spell book bit (CODE+0x659A unpacks the six bytes +0x51 by the bit table A4-29644; a spell of 48 and up counts from 48) */
function knows(X: Xp, ch: number, sp: number): boolean {
  const { m } = X;
  const bits: number[] = [];
  for (let i = 0; i < 6; i++) { const b = m.r8(ch + 81 + i); for (let j = 0; j < 8; j++) bits.push(b & m.r8(A(-29644) + j) ? 1 : 0); }
  let s = sp & 0xff;
  if (s >= 0x30) s -= 0x30;
  if (s >= 48) throw new Error('mm2 services: CODE+0x458A reads past its spell buffer (a spell id of 96 or more)');
  return bits[s] !== 0;
}
/** CODE+0x06484(spell): its level (the first l of 1..8 with spell < A4-29662[l], else 9) */
function levelOf(X: Xp, sp: number): number {
  let l = 1;
  while (l < 9) { if ((sp & 0xff) < X.m.r8(A(-29662) + l)) break; l++; }
  return l;
}
/** CODE+0x064BA(spell): its number within its level (spell - A4-29662[level - 1] + 1, a byte) */
function numberOf(X: Xp, sp: number): number {
  const l = levelOf(X, sp);
  return ((sp - X.m.r8(A(-29662) + ((l - 1) & 0xffff))) + 1) & 0xff;
}
const priceOf = (_X: Xp, code: number) => {
  let v = code & 0x1f;
  if (code & 0x20) v = mul(v, 10);
  if (code & 0x40) v = mul(v, 100);
  if (code & 0x80) v = mul(v, 1000);
  return v;
};
/** CODE+0x1D97A (guild: A4-26338 / -26318, classes 4 / 2, row 18 + i) and CODE+0x1DAC6 (temple: A4-26378 - 0x30 / -26358, classes 3 / 1, row 20 + i):
 * spell i of the town's list into `out`, its level-number at (31, row), its price (0 unless the class may learn it, the level cap +0x23 reaches it and the book
 * lacks it) */
function offer(X: Xp, ch: number, i: number, guild: boolean): { spell: number; cost: number } {
  const { m, t } = X;
  let cost = 0;
  const o = town(X) * 4 + s16(i);
  const sp = guild ? m.r8(A(-26338) + o) : (m.r8(A(-26378) + o) - 0x30) & 0xff;
  const code = m.r8(A(guild ? -26318 : -26358) + o);
  const lvl = levelOf(X, sp), num = numberOf(X, sp);
  t.gotoxy(0x1f, s16(i) + (guild ? 0x12 : 0x14));
  t.putc(lvl + 0x30); t.putc(0x2d); t.putc(num + 0x30);
  const cls = m.r8(ch + 15);
  const okCls = guild ? cls === 4 || cls === 2 : cls === 3 || cls === 1;
  if (okCls && m.r8(ch + 35) >= lvl && !knows(X, ch, sp)) cost = priceOf(X, code);
  return { spell: sp, cost };
}
/** CODE+0x1D872(ch, spell, idx): buy the spell at the price A4-22206[idx]: none = message 0x18, a condition = 8, too poor = 12, else the book bit (A4-26289) and 4 */
function buySpell(X: Xp, ch: number, sp: number, idx: number, ctx: string) {
  const { m } = X;
  if (!m.r32(A(COST) + 4 * idx)) return svcMsg(X, 0x18, ctx);
  if (m.r8(ch + 38)) return svcMsg(X, 8, ctx);
  if (!pay(X, ch, m.r32(A(COST) + 4 * idx))) return svcMsg(X, 0x0c, ctx);
  const b = ch + 81 + ((sp & 0xff) >> 3);
  m.w8(b, m.r8(b) | m.r8(A(-26289) + (sp & 7)));
  svcMsg(X, 4, ctx);
}
/** CODE+0x7F68(member): gather the gold of the party's characters to the member (a hireling: nothing) */
function gatherGold(X: Xp, me: number) {
  const { m } = X;
  if (party(X, me) >= 0x18) return;
  let sum = 0;
  for (let i = 0; i < size(X); i++) {
    if (party(X, i) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; m.w32(charOf(m, i) + 102, 0);
  }
  m.w32(charOf(m, me) + 102, sum);
}
/** the first party place whose roster index is below 24 (a character, not a hireling), else the party size */
function firstChar(X: Xp): number { let i = 0; while (i < size(X) && party(X, i) >= 0x18) i++; return i; }

// ---- temple ---------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1DCA2(ch): the heal price: eradicated 1000, dead / stone 100, another condition or HP below the base 10, else 0; times the level byte +0x71 and the rate */
function healCost(X: Xp, ch: number): number {
  const { m } = X;
  let v = 0;
  const c = m.r8(ch + 38);
  if (c === 0xff) v = 1000;
  else if (c >= 0x80) v = 100;
  else if (c !== 0 || m.r16(ch + 96) !== m.r16(ch + 94)) v = 10;
  if (m.r8(ch + 113)) v = mul(v, m.r8(ch + 113));
  return mul(v, m.r16(A(-26388) + 2 * town(X)));
}
/** CODE+0x1DC3A(ch): restore alignment: 0 when +0x0D = +0x6A, else 100 times the level byte and the rate */
function alignCost(X: Xp, ch: number): number {
  const { m } = X;
  if (m.r8(ch + 13) === m.r8(ch + 106)) return 0;
  let v = 100;
  if (m.r8(ch + 113)) v = mul(v, m.r8(ch + 113));
  return mul(v, m.r16(A(-26388) + 2 * town(X)));
}
/** CODE+0x1DC1A: the donation: the rate times 100, a word */
const donateCost = (X: Xp) => (X.m.r16(A(-26388) + 2 * town(X)) * 100) & 0xffff;

/** CODE+0x1D716(ch): heal (pay A4-22206: HP back, condition cleared, message 0x10; too poor 12) */
function heal(X: Xp, ch: number) {
  if (pay(X, ch, X.m.r32(A(COST)))) { hpBack(X, ch); X.m.w8(ch + 38, 0); svcMsg(X, 0x10, 'temple.msg'); }
  else svcMsg(X, 0x0c, 'temple.msg');
}
/** CODE+0x1D758(ch): restore alignment (pay A4-22202: +0x6A = +0x0D, message 0x14) */
function align(X: Xp, ch: number) {
  if (pay(X, ch, X.m.r32(A(-22202)))) { X.m.w8(ch + 106, X.m.r8(ch + 13)); svcMsg(X, 0x14, 'temple.msg'); }
  else svcMsg(X, 0x0c, 'temple.msg');
}
/** CODE+0x1D796(ch): donate (pay A4-22198): the town's bit into A4-31134 (all five: A4-31052 = 0xFE, A4-16156 = 0xD4, cleared); rand(1, 100) > 90 blesses the
 * party (message 0, the protections, A4-22384 + 1), else message 4 */
function donate(X: Xp, ch: number) {
  const { m } = X;
  if (!pay(X, ch, m.r32(A(-22198)))) { svcMsg(X, 0x0c, 'temple.msg'); return; }
  m.w8(A(-31134), m.r8(A(-31134)) | m.r8(A(-26289) + town(X)));
  const blessed = s16(randRange(m, 1, 0x64)) > 0x5a;
  if (m.r8(A(-31134)) === 0x1f) { m.w8(A(-31052), 0xfe); m.w8(A(-16156), 0xd4); m.w8(A(-31134), 0); }
  if (blessed) {
    svcMsg(X, 0, 'temple.msg');
    m.w8(A(-31147), 0xc8); m.w8(A(-31146), 0x3c); m.w8(A(-31145), 0x3c);
    m.w8(A(-31144), 1); m.w8(A(-31143), 1); m.w8(A(-31142), 1); m.w8(A(-31141), 0);
    m.w8(A(-31137), 1); m.w8(A(-31138), 1); m.w8(A(-31139), 1); m.w8(A(-31140), 1);
    m.w8(A(-31136), 0xc8); m.w8(A(-31135), 0xc8);
    m.w16(A(-22384), m.r16(A(-22384)) + 1);
  } else svcMsg(X, 4, 'temple.msg');
}
/** CODE+0x1DD8E(member): the temple's page of a character: the heading (when the last shown was a hireling or none), the six price lines, the member, the gold,
 * the prices (heal, alignment, donation, three spells; 0 shown as a string); keys A heal, B alignment, C donate, D-F a spell, G gather gold, a member digit (not
 * this one) or Esc. Returns the next member (this one after a service) or Esc */
function templePage(X: Xp, me: number): number {
  const { m, t } = X;
  const ch = charOf(m, me);
  const sp: number[] = [0, 0, 0];
  if (s16(m.r16(A(SHOWN))) !== s16(me)) {
    if (party(X, m.r16(A(SHOWN))) > 0x17 || m.r16(A(SHOWN)) === 0xffff) {
      clearArea(feOf(X, 'temple.menu'), 2);
      t.gotoxy(2, 0x11); t.inverse(1); putsPea(X, 0x1ddea); t.inverse(0);
      for (let i = 0; i < 4; i++) { t.gotoxy(2, i + 0x13); t.puts(ptrAt(X, -22262, i)); }
    }
  }
  clearArea(feOf(X, 'temple.menu'), 7);
  for (let i = 0; i < 6; i++) { t.gotoxy(0x13, i + 0x11); t.puts(ptrAt(X, -22246, i)); }
  m.w16(A(SHOWN), me);
  t.gotoxy(2, 0x12); t.putc(me + 0x31); t.putc(0x29); t.puts(codeStr(X, ch));
  pay(X, ch, 0);
  m.w32(A(COST), healCost(X, ch));
  m.w32(A(-22202), alignCost(X, ch));
  m.w32(A(-22198), donateCost(X));
  for (let i = 0; i < 3; i++) { const o = offer(X, ch, i, false); sp[i] = o.spell; m.w32(A(COST) + 4 * (i + 3), o.cost); }
  for (let i = 0; i < 6; i++) {
    t.gotoxy(0x23, i + 0x11);
    if (!m.r32(A(COST) + 4 * i)) putsPea(X, 0x1df4c); else money(X, m.r32(A(COST) + 4 * i));
  }
  let k: number, done = 0;
  do {
    k = toupper(X.io.key('temple.menu'));
    done = 0;
    if (k === ESC) done = 1;
    else if (k === 0x41) { if (m.r32(A(COST))) { heal(X, ch); m.w16(A(SHOWN), 0xffff); done = 1; } }
    else if (k === 0x42) { if (m.r32(A(-22202))) { align(X, ch); m.w16(A(SHOWN), 0xffff); done = 1; } }
    else if (k === 0x43) { if (m.r32(A(-22198))) { donate(X, ch); m.w16(A(SHOWN), 0xffff); done = 1; } }
    else if (k >= 0x44 && k <= 0x46) { buySpell(X, ch, sp[k - 0x44], k - 0x41, 'temple.msg'); m.w16(A(SHOWN), 0xffff); done = 1; }
    else if (k === 0x47) { gatherGold(X, me); pay(X, ch, 0); }
    else { k = (k - 0x31) & 0xffff; done = s16(k) >= 0 && s16(k) < size(X) && s16(k) !== s16(me) ? 1 : 0; }
  } while (!done);
  if (m.r16(A(SHOWN)) === 0xffff) { k = me; m.w16(A(SHOWN), me); }
  return k;
}
/** CODE+0x1E116(member): a hireling at the temple, healed for free: condition cleared, HP back, alignment restored; one of two lines and a closing line; keys until
 * Esc or a member digit */
function templeHireling(X: Xp, me: number): number {
  const { m, t } = X;
  let cond = 0, al = 0;
  m.w16(A(SHOWN), me);
  const ch = charOf(m, me);
  clearArea(feOf(X, 'temple.hireling'), 2);
  t.gotoxy(0x0d, 0x12); t.putc(me + 0x31); t.putc(0x29); t.putc(0x20); t.puts(codeStr(X, ch));
  if (m.r8(ch + 38)) { cond++; m.w8(ch + 38, 0); }
  const hp = hpBack(X, ch);
  if (m.r8(ch + 106) !== m.r8(ch + 13)) { al++; m.w8(ch + 106, m.r8(ch + 13)); }
  t.gotoxy(5, 0x13);
  putsPea(X, al || hp || cond ? 0x1e1e4 : 0x1e1f0);
  putsPea(X, 0x1e1fa);
  t.gotoxy(0x11, 0x14); putsPea(X, 0x1e212);
  for (;;) {
    let k = X.io.key('temple.hireling');
    if ((k & 0xffff) === ESC) return k;
    k = (k - 0x31) & 0xffff;
    if (s16(k) >= 0 && s16(k) < size(X)) return k;
  }
}
/** CODE+0x1E2A6: the temple: the text set-up, the three menu strings get their letters, the town's three sign lines, the door; yes: the frame joints, the Esc line
 * and the members' pages (hirelings by CODE+0x1E116) until Esc, the bottom rule; the cleanup; after a blessing the right panel on page 0 */
export function templeSvc(X: Xp): number {
  const { m, t } = X;
  svcText(X);
  for (const d of [-22234, -22230, -22226]) wCode(X, m.r32(A(d)) + 9, 0x43);
  for (const [d, c] of [[-22234, 0x44], [-22230, 0x45], [-22226, 0x46]] as const) wCode(X, m.r32(A(d)), c);
  m.w16(A(SHOWN), 0xffff);
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  m.w16(A(-22384), 0);
  clearArea(feOf(X, 'temple.door'), 0);
  for (let i = 0; i < 3; i++) { t.gotoxy(1, i + 0x13); t.puts(codeStr(X, m.r32(A(-22322) + town(X) * 12 + 4 * i))); }
  door(X, 'temple.door');
  if (m.r8(A(-31057))) {
    m.w8(A(-31056), m.r8(A(-31056)) | 1);
    let i = firstChar(X);
    joints43A8(X);
    back6DA6(X);
    do i = party(X, i) >= 0x18 ? templeHireling(X, i) : templePage(X, i); while ((i & 0xffff) !== ESC);
    rule44E0(feOf(X, 'temple.menu'));
  }
  let d0 = cleanup(X);
  if (m.r16(A(-22384))) { t.page(0); m.w8(A(-31154), 0); d0 = protectionPanel(X); }
  return d0;
}

// ---- mage guild -----------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1E3E6: the mage guild: members only (a party member whose byte +0x79 has the town's bit A4-26281); the text set-up, the menu strings' letters, the sign
 * lines, the door; yes: the heading, for members the four spells with their prices (else three lines), keys A-D buy, G gather gold, a member digit; the cleanup */
export function guildSvc(X: Xp): number {
  const { m, t } = X;
  let member = 0, redraw = 0;
  svcText(X);
  m.w16(A(SHOWN), 0xffff);
  for (let i = 0; i < size(X); ) {
    const ch = charOf(m, i);
    if (m.r8(ch + 121) & m.r8(A(-26281) + town(X))) member++;
    if (member) break;
    i++;
  }
  for (const d of [-22234, -22230, -22226]) wCode(X, m.r32(A(d)) + 9, 0x53);
  for (const [d, c] of [[-22234, 0x41], [-22230, 0x42], [-22226, 0x43]] as const) wCode(X, m.r32(A(d)), c);
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  clearArea(feOf(X, 'guild.door'), 0);
  for (let i = 0; i < 3; i++) { t.gotoxy(1, i + 0x13); t.puts(codeStr(X, m.r32(A(-22382) + town(X) * 12 + 4 * i))); }
  door(X, 'guild.door');
  if (!m.r8(A(-31057))) return cleanup(X);
  redraw = m.r16(A(SHOWN)) === 0xffff ? 1 : 0;
  m.w8(A(-31056), m.r8(A(-31056)) | 1);
  let me = firstChar(X);
  joints43A8(X);
  back6DA6(X);
  clearArea(feOf(X, 'guild.menu'), 2);
  t.gotoxy(2, 0x11); t.inverse(1); putsPea(X, 0x1e542); t.inverse(0);
  for (let i = 0; i < 3; i++) { t.gotoxy(2, i + 0x13); t.puts(ptrAt(X, -22262, i)); }
  if (member) { t.gotoxy(2, 0x16); putsPea(X, 0x1e5a2); }
  const sp = [0, 0, 0, 0];
  let k: number;
  do {
    const ch = charOf(m, me);
    if (redraw) {
      redraw = 0;
      clearArea(feOf(X, 'guild.menu'), 7);
      if (member) {
        for (let i = 3; i < 7; i++) { t.gotoxy(0x14, i + 0x0f); t.puts(ptrAt(X, -22246, i)); }
        for (let i = 0; i < 4; i++) { const o = offer(X, ch, i, true); sp[i] = o.spell; m.w32(A(COST) + 4 * i, o.cost); }
        for (let i = 0; i < 4; i++) {
          t.gotoxy(0x23, i + 0x12);
          if (!m.r32(A(COST) + 4 * i)) putsPea(X, 0x1e67c); else money(X, m.r32(A(COST) + 4 * i));
        }
      } else for (let i = 0; i < 3; i++) { t.gotoxy(0x11, i + 0x12); t.puts(ptrAt(X, -22218, i)); }
    }
    if (s16(m.r16(A(SHOWN))) !== s16(me)) {
      m.w16(A(SHOWN), me);
      t.gotoxy(2, 0x12); t.putc(me + 0x31); t.putc(0x29); t.puts(codeStr(X, ch));
      pay(X, ch, 0);
    }
    k = toupper(X.io.key('guild.menu'));
    const j = k - 0x41;
    if (j >= 0 && j <= 3) {
      if (member) { buySpell(X, ch, sp[j], j, 'guild.msg'); if (j < 3) m.w16(A(SHOWN), 0xffff); redraw = 1; }
    } else if (j === 6) { gatherGold(X, me); pay(X, ch, 0); }
    else {
      const n = s16(k - 0x31);
      if (n >= 0 && n < size(X) && n !== s16(me) && party(X, n) < 0x18) { me = n; redraw = 1; }
    }
  } while (k !== ESC);
  rule44E0(feOf(X, 'guild.menu'));
  return cleanup(X);
}

/** the ported units of this file (oracle unit -> port) */
export const TEMPLE_PORT: Record<string, (X: Xp, arg: number) => number> = {
  pictemple: X => templeSvc(X),
  picguild: X => guildSvc(X),
};
