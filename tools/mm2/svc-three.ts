/**
 * Might & Magic II (Amiga): services II: skill (CODE+0xA62C, `picskill`), arena (0x9D76), well (0xDF04), quest (0x1980A) as TypeScript ports with their
 * screens (inventory phase M4; harness `rules_oracle/rules17.py` `pic*`, game-rules 24; see `services.ts`). The state halves follow rules12 (`svcskill` ...);
 * here the routines are whole, text and all, over the memory-faithful text layer. Retail text and tables are never in this file: strings come from the user's
 * executable (`PEA d16(PC)` sites through `putsPea`) or the game's memory.
 */
import { g, itemRecAt } from './rules-mem.ts';
import { type Xp, codeStr, cleanup, feOf, putsPea, keyRange, keyRangeCursor, charOf, wCode } from './explore.ts';
import { clearArea, rule44E0, message54F2 } from './rules9.ts';
import { randRange, unpackMonster } from './rules.ts';
import { removePackItem } from './rules6.ts';
import { mapCross } from './rules10.ts';
import { ESC, toupper, back6DA6, bottom6D86, joints43A8, encOff, battle, anyKey } from './svc-common.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
const CODE_BASE = 0x100000, CODE_LEN = 0x2593c;
const size = (X: Xp) => s16(X.m.r16(A(-31066)));
const ptr = (X: Xp, d: number) => X.m.r32(A(d));
const putsP = (X: Xp, p: number) => X.t.puts(codeStr(X, p));
const bset = (X: Xp, d: number, bit: number) => X.m.w8(A(d), X.m.r8(A(d)) | (1 << bit));
/** a byte of a string the routines patch (the executable's, through `X.patch`, or memory) */
function rdStr(X: Xp, a: number): number {
  if (a >= CODE_BASE && a < CODE_BASE + CODE_LEN) {
    const p = X.patch?.get(a);
    if (p !== undefined) return p;
    const s = X.s.code(a);
    return s && s.length ? s[0] : 0;
  }
  return X.m.r8(a);
}
/** CODE+0x0452C(p, n): the byte at p minus n, at least 0 */
function subSat(X: Xp, p: number, n: number) {
  const { m } = X;
  if (m.r8(p) < (n & 0xff)) m.w8(p, 0); else m.w8(p, m.r8(p) - (n & 0xff));
}
/** CODE+0x15D3C(0): yes / no; with argument 0 the reader depends on A4-31202 (read every key; both readers are the host's) */
function yesNo0(X: Xp, ctx: string): number {
  const { m } = X;
  m.w8(A(-31057), 0);
  let k: number;
  do { m.r8(A(-31202)); k = toupper(X.io.key(ctx)); } while (k !== 0x59 && k !== 0x4e);
  if (k === 0x59) m.w8(A(-31057), m.r8(A(-31057)) + 1);
  return k;
}

// ---- 7: skill ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x0A3AE(ch, n): the curse the town's skill teacher lifts: by n (0..15, a jump table) two stat bytes (current and max) lowered by 5, all of them by 1,
 * or one by 15 */
function skillPenalty(X: Xp, ch: number, n: number) {
  const s = (o: number, k: number) => subSat(X, ch + o, k);
  switch (n & 0xff) {
    case 1: s(20, 5); s(111, 5); break;
    case 2: s(19, 5); s(110, 5); break;
    case 5: s(18, 5); s(109, 5); break;
    case 6: s(21, 5); s(112, 5); break;
    case 7: s(16, 5); s(107, 5); break;
    case 8: for (const o of [16, 17, 18, 19, 20, 21, 30, 39, 107, 110, 111, 115, 108, 109, 112]) s(o, 1); break;
    case 9: s(17, 5); s(108, 5); break;
    case 14: s(30, 15); break;
    case 15: s(39, 5); s(115, 5); break;
    default: break;
  }
}
/** CODE+0x0A118: the skill screen of a town (A4-31218 != 0): the member question on the message line (the prompt A4-29070 with the party size's digit patched in
 * at +30); a member's six skill bytes +22..+29 with their labels; a key */
function skillTown(X: Xp) {
  const { m, t } = X;
  bset(X, -31056, 0);
  wCode(X, ptr(X, -29070) + 30, (size(X) + 0x30) & 0xff);
  back6DA6(X);
  msg54F2(X, ptr(X, -29070));
  let k = keyRangeCursor(X, 0x31, s8(rdStr(X, ptr(X, -29070) + 30)) & 0xffff, 'skill.member');
  if (k !== ESC) {
    t.putc(k);
    k -= 0x31;
    const ch = charOf(m, k);
    bset(X, -31056, 1);
    clearArea(feOf(X, 'skill'), 0);
    const row = (col: number, r: number, site: number, off: number) => { t.gotoxy(col, r); putsPea(X, site); t.number(m.r8(ch + off), 1, 0x20); };
    row(2, 0x13, 0xa1a2, 22); row(0x16, 0x13, 0xa1d4, 26);
    row(2, 0x14, 0xa206, 23); row(0x16, 0x14, 0xa238, 27);
    row(2, 0x15, 0xa26a, 24); row(0x16, 0x15, 0xa29c, 28);
    row(2, 0x16, 0xa2ce, 25); row(0x16, 0x16, 0xa300, 29);
    anyKey(X, 'skill.shown');
  }
  rule44E0(feOf(X, 'skill'));
}
const msg54F2 = (X: Xp, p: number) => message54F2(feOf(X, 'skill'), codeStr(X, p));

/** CODE+0x0A62C: skill. In a town the skill screen; in Sorpigal's square (A4-31218 = 0) the teacher's four lines (A4-29086), Y / N, then a member (the prompt
 * A4-29090, its size digit at +24): a character (roster index below 24) with less than 100 gold is refused, else the curse of +80 (both nibbles) is lifted */
export function skillSvc(X: Xp): number {
  const { m, t } = X;
  let ok = 1;
  if (m.r8(A(-31218))) skillTown(X);
  else {
    bset(X, -31056, 1);
    clearArea(feOf(X, 'skill'), 0);
    for (let i = 0; i < 4; i++) { t.gotoxy(1, i + 0x13); putsP(X, m.r32(A(-29086) + 4 * i)); }
    let k: number;
    do k = toupper(X.io.key('skill.door')); while (k !== 0x59 && k !== 0x4e);
    if (k === 0x59) {
      wCode(X, ptr(X, -29090) + 24, (size(X) + 0x30) & 0xff);
      clearArea(feOf(X, 'skill'), 0);
      t.gotoxy(6, 0x14); putsP(X, ptr(X, -29090));
      k = keyRangeCursor(X, 0x31, s8(rdStr(X, ptr(X, -29090) + 24)) & 0xffff, 'skill.member');
      if (k !== ESC) {
        t.clear(1, 0x14, 0x26, 0x14);
        t.gotoxy(4, 0x14);
        k -= 0x31;
        const ch = charOf(m, k);
        if (s16(m.r16(A(-31082) + 2 * k)) < 0x18 && m.r32(ch + 102) < 100) { ok--; putsPea(X, 0xa76c); }
        if (ok) {
          skillPenalty(X, ch, m.r8(ch + 80) & 15);
          skillPenalty(X, ch, m.r8(ch + 80) >> 4);
          putsPea(X, 0xa7ae);
          m.w8(ch + 80, 0);
        }
        anyKey(X, 'skill.done');
      }
    }
  }
  return cleanup(X);
}

// ---- 8: arena ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x09D76: the arena. The first pack item 0xD0..0xD3 of the party (a ticket) is taken (CODE+0x46F0), a fight of the ticket's strength (rand 1..16 over
 * (ticket * 3 + A4-29066[town]) * 16 in every member's slot, A4-31083 = 0x80); won: the found buffer cleared, the purse A4-29060[ticket][min(town, 2)] to the
 * first character, a flag bit (A4-29012 / -29000) for everyone; lost: A4-31210 = 1 (no key, no cleanup). Then the square's event bits set */
export function arenaSvc(X: Xp): number {
  const { m, t } = X;
  let found = 0, i = 0, j = 0, item = 0, ch = 0;
  bset(X, -31056, 1);
  for (i = 0; i < size(X); i++) {
    ch = charOf(m, i);
    for (j = 0; j < 6; j++) {
      item = m.r8(ch + j + 58);
      if (item >= 0xd0 && item <= 0xd3) found++;
      if (found) break;
    }
    if (found) break;
  }
  run: {
    if (!found) {
      clearArea(feOf(X, 'arena'), 0);
      t.gotoxy(2, 0x14); putsPea(X, 0x9e0c);
      t.gotoxy(9, 0x15); putsPea(X, 0x9e24);
      break run;
    }
    m.w8(A(-31057), item - 0xd0);
    removePackItem(m, ch, j);
    clearArea(feOf(X, 'arena'), 0);
    t.gotoxy(1, 0x14); putsPea(X, 0x9e64);
    t.gotoxy(9, 0x15); putsPea(X, 0x9e7c);
    let v = (m.r8(A(-31057)) * 3) & 0xff;
    v = (v + m.r8(A(-29066) + m.r8(A(-31218)))) & 0xff;
    v = (v * 16) & 0xff;
    v = (v + randRange(m, 1, 16)) & 0xff;
    for (let k = 0; k < 11; k++) m.w8(A(-4574) + k, 0);
    for (let k = 0; k < size(X); k++) m.w8(A(-4574) + k, v);
    m.w8(A(-31083), 0x80);
    battle(X);
    if (!m.r8(A(-30653))) { m.w8(A(-31210), 1); break run; }
    m.w8(A(-30653), 0);
    clearFound(X);
    const tk = (item - 0xd0) & 0xff;
    const town = Math.min(m.r8(A(-31218)), 2);
    let gold = m.r32(A(-29060) + tk * 12 + town * 4);
    for (let k = 0; k < size(X); k++) {
      const c = charOf(m, k);
      if (s16(m.r16(A(-31082) + 2 * k)) < 0x18) { m.w32(c + 102, (m.r32(c + 102) + gold) >>> 0); gold = 0; }
      const idx = tk * 3 + town;
      const p = c + m.r8(A(-29012) + idx);
      m.w8(p + 121, m.r8(p + 121) | m.r8(A(-29000) + idx));
    }
    clearArea(feOf(X, 'arena'), 0);
    t.gotoxy(5, 0x14); putsPea(X, 0xa00a);
    t.number(m.r32(A(-29060) + tk * 12 + town * 4), 1, 0x20);
    putsPea(X, 0xa040);
  }
  if (!m.r8(A(-31210))) { anyKey(X, 'arena.done'); cleanup(X); }
  bset(X, -21974, 7);
  const sq = (m.r8(A(-31216)) << 4) + m.r8(A(-31217));
  m.w8(A(-21690) + sq, m.r8(A(-21690) + sq) | 0x80);
  return sq;
}
/** CODE+0x063EE: the found buffer emptied (gold A4-16144, gems A4-16146, three bytes each at A4-16150 / -16153 / -16156) */
function clearFound(X: Xp) {
  const { m } = X;
  m.w32(A(-16144), 0); m.w16(A(-16146), 0);
  for (let i = 0; i < 3; i++) { m.w8(A(-16150) + i, 0); m.w8(A(-16153) + i, 0); m.w8(A(-16156) + i, 0); }
}

// ---- 100: the well ----------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x0DCD8(n): the well's message n (A4-28794) on the message line, then a key */
function wellMsg(X: Xp, n: number) {
  clearArea(feOf(X, 'well'), 2);
  X.t.gotoxy(1, 0x13); putsP(X, X.m.r32(A(-28794) + 4 * s16(n)));
  anyKey(X, 'well.msg');
}
const WELL_STAT = [16, 18, 20, 39, 19, 21];
/** CODE+0x0DD18(n): a drink after a cursed one: every member with +125 bit 1 loses it and gains 10 in stat n (above 90: 100), then message n */
function wellRestore(X: Xp, n: number) {
  const { m } = X;
  for (let i = 0; i < size(X); i++) {
    const ch = charOf(m, i);
    if (!(m.r8(ch + 125) & 2)) continue;
    m.w8(ch + 125, m.r8(ch + 125) & 0xfd);
    const p = ch + (n >= 0 && n < 6 ? WELL_STAT[n] : 17);
    const b = m.r8(p);
    m.w8(p, b > 0x5a ? 0x64 : b + 10);
  }
  wellMsg(X, n);
}
/** CODE+0x0DE2C(n): a drink: rand(1, 254) above 127 shows message n + 7; else the first free pack slot of the party gets item 0xDA (message 14), none: n + 7 */
function wellDrink(X: Xp, n: number) {
  const { m } = X;
  let done = 0;
  if (s16(randRange(m, 1, 0xfe)) > 0x7f) { wellMsg(X, n + 7); return; }
  for (let i = 0; i < size(X) && !done; i++) {
    const ch = charOf(m, i);
    for (let j = 0; j < 6 && !done; j++) {
      if (!m.r8(ch + j + 58)) { m.w8(ch + j + 58, 0xda); m.w8(ch + j + 64, 0); m.w8(ch + j + 70, 0); done++; }
    }
  }
  wellMsg(X, done ? 14 : n + 7);
}
/** CODE+0x0DF04: the well: four lines (A4-28834), yes / no; yes: the seven drinks (A4-28818) until Esc */
export function wellSvc(X: Xp): number {
  const { m, t } = X;
  let any = 0;
  bset(X, -31056, 1);
  clearArea(feOf(X, 'well'), 0);
  for (let i = 0; i < 4; i++) { t.gotoxy(1, i + 0x13); putsP(X, m.r32(A(-28834) + 4 * i)); }
  yesNo0(X, 'well.door');
  if (m.r8(A(-31057))) {
    back6DA6(X);
    bset(X, -31056, 0);
    joints43A8(X);
    let k: number;
    do {
      for (let i = 0; i < size(X); i++) { if (m.r8(charOf(m, i) + 125) & 2) any = 1; if (any) break; }
      clearArea(feOf(X, 'well'), 2);
      for (let i = 0; i < 6; i++) { t.gotoxy(2, i + 0x11); putsP(X, m.r32(A(-28818) + 4 * i)); }
      k = keyRange(X, 0x31, 0x37, 'well.drink');
      if (k !== ESC) {
        const n = k - 0x31;
        if (any) { wellRestore(X, n); any = 0; } else wellDrink(X, n);
      }
    } while (k !== ESC);
    rule44E0(feOf(X, 'well'));
  }
  return cleanup(X);
}

// ---- 201 / 202: the quest givers ---------------------------------------------------------------------------------------------------------------------------------------------
const QKIND = -23252, QMON = -23253, QITEM = -23254, QPAY = -27320;
/** CODE+0x18C74(item): the first member holding `item` in the pack: its record and slot (-1 when none) */
function findItem(X: Xp, item: number): [number, number] {
  const { m } = X;
  let ch = -1, j = -1;
  for (let i = 0; i < size(X); i++) {
    ch = charOf(m, i);
    for (j = 0; j < 6; j++) if (m.r8(ch + j + 58) === (item & 0xff)) break;
    if (j !== 6) break;
  }
  // unreachable: both callers run inside loops over the party (size >= 1); kept as a guard
  if (ch < 0) throw new Error('mm2 services: the quest item search with an empty party (uninitialised locals)');
  return [ch, j === 6 ? -1 : j];
}
const hasItem = (X: Xp, item: number) => (findItem(X, item)[1] + 1) & 0xffff;
function takeItem(X: Xp, item: number) { const [ch, j] = findItem(X, item); if (j !== -1) removePackItem(X.m, ch, j); }
/** CODE+0x18D3A(ch): a monster quest turned in */
function monQuest(X: Xp, ch: number): number {
  const { m } = X;
  let done = 0;
  if (!(m.r8(ch + 124) & 2)) return 0;
  const t = m.r8(ch + 120);
  if (!m.r8(A(QMON))) m.w8(A(QMON), t);
  if (t !== m.r8(A(QMON))) return 0;
  if (m.r8(ch + 38) >= 0x80) return 0;
  done++;
  let k = 0;
  for (; k < 10; k++) if (t < m.r8(A(-27370) + k)) break;
  m.w32(A(QPAY), m.r32(A(-27360) + 4 * k));
  m.w32(ch + 98, (m.r32(ch + 98) + m.r32(A(QPAY))) >>> 0);
  m.w8(ch + 120, 0);
  m.w8(ch + 124, m.r8(ch + 124) & 0xfd);
  return done;
}
/** CODE+0x18DE0(ch): an item quest turned in */
function itemQuest(X: Xp, ch: number): number {
  const { m } = X;
  let done = 0, first = 0, ok = 0;
  const t = m.r8(ch + 120);
  if (!t) return 0;
  if (!m.r8(A(QITEM))) first++;
  if (m.r8(A(QITEM)) !== t && m.r8(A(QITEM))) return 0;
  if (!first) ok++;
  if (first && hasItem(X, t)) { ok++; m.w8(A(QITEM), t); takeItem(X, t); }
  if (ok && m.r8(ch + 38) < 0x80) {
    done++;
    m.w8(ch + 120, 0);
    m.w32(A(QPAY), (m.r16(itemRecAt(m, t) + 18) << 3) >>> 0);
    m.w32(ch + 98, (m.r32(ch + 98) + m.r32(A(QPAY))) >>> 0);
  }
  return done;
}
/** CODE+0x18EC0(i): an item quest's target */
function pickItem(X: Xp, i: number): number {
  const { m } = X;
  const T = (k: number) => m.r8(A(-27400) + s16(i) * 8 + k);
  let found = 0;
  let r = (randRange(m, 1, T(0)) - 1) & 0xff;
  let j = 1;
  for (;;) {
    if (r < T(j)) found++; else r = (r - T(j + 1)) & 0xff;
    if (found) break;
    j++;
    if (j >= 7) break;
  }
  j--;
  r = (r + m.r8(A(-27418) + s16(i) * 6 + j)) & 0xff;
  m.w8(A(QITEM), r);
  return r;
}
/** CODE+0x18F78(i): a monster quest's target */
function pickMon(X: Xp, i: number): number {
  const { m } = X;
  const r = (randRange(m, 1, m.r8(A(-27376) + s16(i))) + m.r8(A(-27373) + s16(i))) & 0xff;
  m.w8(A(QMON), r);
  return r;
}
/** CODE+0x18FBA: the three great items 0xE2..0xE4 all held: taken; 1 */
function greatItems(X: Xp): number {
  const has = [0, 1, 2].map(j => hasItem(X, 0xe2 + j));
  if (!has[0] || !has[1] || !has[2]) return 0;
  for (let j = 0; j < 3; j++) takeItem(X, 0xe2 + j);
  return 1;
}
/** CODE+0x19030(i): accept quest i (A..C): every member's target and kind bit; the given quest shown with the target's name */
function acceptQuest(X: Xp, i: number) {
  const { m, t } = X;
  let kind = 1, v: number;
  if (!m.r8(A(QKIND))) { v = pickItem(X, i); kind--; } else v = pickMon(X, i);
  for (let k = 0; k < size(X); k++) {
    const ch = charOf(m, k);
    m.w8(ch + 120, v);
    m.w8(ch + 124, (m.r8(ch + 124) & 0xfe) | kind);
  }
  clearArea(feOf(X, 'quest'), 2);
  let name: number;
  if (m.r8(A(QKIND)) === 1) { m.w8(A(-4574), v); unpackMonster(m, 0); name = A(-4562); }
  else name = itemRecAt(m, v);
  t.gotoxy(1, 0x12); putsPea(X, 0x190f2);
  t.gotoxy(3, 0x13); putsPea(X, 0x1910a);
  putsP(X, name);
  for (let k = 0; k < 2; k++) { t.gotoxy(2, k + 0x14); putsP(X, m.r32(A(-27470) + m.r8(A(QKIND)) * 8 + k * 4)); }
}
/** CODE+0x191A6: the great quest: every member without the kind's mark gets it (+124 bit 2 and the kind bit); 1 when someone did (shown), else -1 */
function greatQuest(X: Xp): number {
  const { m, t } = X;
  let done = 0, mask = 0x10, bit = 1;
  if (!m.r8(A(QKIND))) { mask = 8; bit--; }
  for (let i = 0; i < size(X); i++) {
    const ch = charOf(m, i);
    let b = m.r8(ch + 124);
    if (!(b & mask)) { done = (done + 1) & 0xff; b = ((b & 0xfe) | 4 | bit) & 0xff; m.w8(ch + 124, b); }
  }
  if (done) {
    clearArea(feOf(X, 'quest'), 2);
    for (let i = 0; i < 4; i++) { t.gotoxy(1, i + 0x12); putsP(X, m.r32(A(-27502) + m.r8(A(QKIND)) * 16 + i * 4)); }
    return 1;
  }
  return -1;
}
/** CODE+0x19286 / 0x19318: a quest paid: the four lines A4-27316..-27304 with the monster's (unpacked) or the item's name and the pay A4-27320 */
function questPaid(X: Xp, monster: boolean) {
  const { m, t } = X;
  t.gotoxy(2, 0x12); putsP(X, ptr(X, -27316));
  t.gotoxy(4, 0x13); putsP(X, ptr(X, -27312));
  if (monster) { m.w8(A(-4574), m.r8(A(QMON))); unpackMonster(m, 0); putsP(X, A(-4562)); }
  else putsP(X, itemRecAt(m, m.r8(A(QITEM))));
  t.gotoxy(3, 0x14); putsP(X, ptr(X, -27308));
  t.gotoxy(3, 0x15); putsP(X, ptr(X, -27304));
  t.number(m.r32(A(QPAY)), 1, 0x20);
}
/** CODE+0x193AC: the finished great quests (100,000 / 1,000,000 experience), then every member's own quest turned in. How many things happened */
function questsDone(X: Xp): number {
  const { m, t } = X;
  let any = 0, cnt = 0;
  let xp: number | undefined;
  const kind = m.r8(A(QKIND));
  for (let i = 0; i < size(X); i++) {
    const ch = charOf(m, i);
    const b = m.r8(ch + 124);
    if (!(b & 4) || (b & 1) !== kind) continue;
    if (kind === 1) {
      if ((b & 0xe0) === 0xe0) { m.w8(ch + 124, m.r8(ch + 124) & 0x1f); if (!(b & 0x10)) cnt++; }
    } else if (!(b & 8)) {
      if (!any) any = greatItems(X);
      if (any) cnt++;
    }
    if (cnt) {
      any++;
      m.w8(ch + 124, m.r8(ch + 124) & 0xfb);
      m.w8(ch + 124, m.r8(ch + 124) | (kind ? 0x10 : 8));
      xp = kind === 1 ? 1000000 : 100000;
      m.w32(ch + 98, (m.r32(ch + 98) + xp) >>> 0);
    }
  }
  if (any) {
    // unreachable: `any` turns non-zero only in an iteration whose count is non-zero, which sets xp; kept as a guard
    if (xp === undefined) throw new Error('mm2 services: the quest reward shown with an unset amount (uninitialised local)');
    t.gotoxy(1, 0x12); putsPea(X, 0x194c2);
    t.gotoxy(2, 0x13); putsPea(X, 0x194da);
    t.number(xp, 1, 0x20);
    t.gotoxy(9, 0x14); putsPea(X, 0x19504);
  }
  for (let i = 0; i < size(X); i++) {
    const ch = charOf(m, i);
    m.w8(A(QITEM), 0); m.w8(A(QMON), 0);
    const r = kind ? monQuest(X, ch) : itemQuest(X, ch);
    if (!r) continue;
    for (let j = 0; j < size(X); j++) { const c = charOf(m, j); if (kind === 1) monQuest(X, c); else itemQuest(X, c); }
    questPaid(X, kind !== 0);
    any++;
  }
  return any;
}
/** CODE+0x1961E: the quest under way: the first member with bit 2 (a finished task, by kind) or a target (its name) */
function questShown(X: Xp): number {
  const { m, t } = X;
  let shown = 0;
  for (let i = 0; i < size(X); i++) {
    const ch = charOf(m, i);
    const b = m.r8(ch + 124);
    if (b & 4) {
      t.gotoxy(2, 0x12); putsP(X, ptr(X, -27426));
      t.gotoxy(4, 0x13); putsP(X, ptr(X, -27422));
      putsPea(X, b & 1 ? 0x19686 : 0x19692);
      shown++;
    } else if (m.r8(ch + 120)) {
      let name: number;
      if (b & 1) { m.w8(A(QMON), m.r8(ch + 120)); m.w8(A(-4574), m.r8(A(QMON))); unpackMonster(m, 0); name = A(-4562); }
      else { m.w8(A(QITEM), m.r8(ch + 120)); name = itemRecAt(m, m.r8(A(QITEM))); }
      t.gotoxy(2, 0x12); putsP(X, ptr(X, -27426));
      t.gotoxy(4, 0x13); putsP(X, ptr(X, -27422));
      putsP(X, name);
      shown++;
    }
    if (shown) break;
  }
  if (shown) { t.gotoxy(5, 0x14); putsPea(X, 0x19762); t.gotoxy(0x0e, 0x15); putsPea(X, 0x1977a); }
  return shown;
}
/** CODE+0x1980A(kind): the quest giver (201: items, 202: monsters): finished quests paid; a quest under way shown; else the offer (Y / N) and A..D a quest or the
 * great quest; N or Esc: the party is sent to the town's start (A4-31217 / -31216 = 9, 10, kind 1: 3, 5; CODE+0x1D0A) */
export function questSvc(X: Xp, arg: number): number {
  const { m, t } = X;
  let quit = 0;
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31056), 7);
  joints43A8(X);
  clearArea(feOf(X, 'quest'), 2);
  m.w8(A(QKIND), arg);
  run: {
    if (questsDone(X)) break run;
    if (questShown(X)) break run;
    for (let i = 0; i < 4; i++) { t.gotoxy(1, i + 0x11); putsP(X, m.r32(A(-27534) + s16(arg) * 16 + i * 4)); }
    let k: number;
    do k = toupper(X.io.key('quest.offer')); while (k !== 0x59 && k !== 0x4e);
    if (k !== 0x59) { quit++; break run; }
    clearArea(feOf(X, 'quest'), 2);
    back6DA6(X);
    for (let i = 0; i < 3; i++) { t.gotoxy(2, i + 0x12); putsP(X, m.r32(A(-27454) + 4 * i)); }
    t.gotoxy(2, 0x15);
    putsPea(X, m.r8(A(QKIND)) ? 0x19908 : 0x198fc);
    t.clear(0x15, 0x12, 0x26, 0x15);
    for (let i = 0; i < 4; i++) { t.gotoxy(0x15, i + 0x12); putsP(X, m.r32(A(-27442) + 4 * i)); }
    do {
      let ok = false;
      do { k = toupper(X.io.key('quest.pick')); ok = k === ESC || (k >= 0x41 && k <= 0x44); } while (!ok);
      if (k !== ESC) k -= 0x41;
      if (s16(k) < 3) acceptQuest(X, k);
      if (k === 3) k = greatQuest(X);
      if (k === ESC) quit++;
    } while (k === -1);
  }
  if (quit) {
    clearArea(feOf(X, 'quest'), 2);
    t.gotoxy(0x0a, 0x13); putsPea(X, 0x19a0e);
    // CODE+0x6798(100): a timed wait (OS level, quiet)
    m.w8(A(-31217), 9); m.w8(A(-31216), 0x0a);
    if (m.r8(A(QKIND)) === 1) { m.w8(A(-31217), 3); m.w8(A(-31216), 5); }
    mapCross(m, { calls: [] as never, key: () => X.io.key('quest.cross'), onCall: (n, a) => X.io.call(n, a) });
    m.w8(A(-31058), 1);
  } else {
    rule44E0(feOf(X, 'quest'));
    bottom6D86(X);
    while ((X.io.key('quest.done') & 0xffff) !== 0x20) { /* again */ }
  }
  encOff(X);
  m.w8(A(-21960), 0xff);
  rule44E0(feOf(X, 'quest'));
  return cleanup(X);
}

/** the ported units of this file (oracle unit -> port; the argument is the selector's argument) */
export const THREE_PORT: Record<string, (X: Xp, arg: number) => number> = {
  picskill: X => skillSvc(X),
  picarena: X => arenaSvc(X),
  picwell: X => wellSvc(X),
  picquest: (X, arg) => questSvc(X, arg),
};
