/**
 * Might & Magic II (Amiga): services II: teleport (CODE+0xD576, `pictele`), fight (0xD634), portal (0xD6A4), item (0xD89C), xp1 (0x1445A), xp2 (0x1456E),
 * gems (0x145E2), hp (0x146E4), era (0x1480A) as TypeScript ports with their screens (inventory phase M4; harness `rules_oracle/rules17.py` `pic*`, game-rules 24;
 * see `services.ts`). The state halves were ported earlier without the text (rules12). Retail text and tables are never in this file.
 */
import { g } from './rules-mem.ts';
import { type Xp, feOf, charOf, keyRange, putsPea, codeStr, statusLine } from './explore.ts';
import { clearArea, message54F2, rule44E0 } from './rules9.ts';
import { randRange } from './rules.ts';
import { mapCross } from './rules10.ts';
import { typedNumberX } from './sheet.ts';
import { back6DA6, battle, encOff } from './svc-common.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const PX = -31217, PY = -31216;

// ---- the cleanup with its D0 (explore.ts `cleanup` models D0 only after an empty last party slot or the view copy) ------------------------------------------
/** CODE+0x2249C through its puts: an unsigned long right-aligned in `width` cells padded with `pad`; D0 = the puts' (textlayer.ts `number`, with its D0) */
function numberD0(X: Xp, v: number, width: number, pad: number): number {
  const { m } = X;
  v >>>= 0;
  let wd = s16(width); if (wd > 24) wd = 24;
  let n = 1;
  for (let i = 1; i < 11; i++) if (v >= m.r32(A(-24938) + 4 * i)) n++;
  let k = s16(wd - n);
  const out: number[] = [];
  if (k > 0) for (let i = 0; i < k; i++) out.push(pad & 0xff); else k = 0;
  do {
    const p = m.r32(A(-24938) + 4 * (n - 1));
    const q = p ? Math.floor(v / p) >>> 0 : 0;
    out.push((q + 0x30) & 0xff);
    v = (v - Math.imul(q, p)) >>> 0;
    n--;
  } while (n);
  return X.t.puts(out);
}
/** CODE+0x06150: the party lines (explore.ts `partyLines`) with the D0 a drawn last slot leaves (its last putc / puts) */
function partyLinesD0(X: Xp): number {
  const { m, t } = X;
  let col = 1, d0 = -1;
  for (let i = 0; i < 8; i++) {
    const row = (i >> 1) + 0x13;
    if (m.r16(A(-31082) + 2 * i) === 0xffff) { t.clear(col, row, col + 0x12, row); d0 = 1; }
    else {
      const ch = charOf(m, i);
      t.gotoxy(col, row); t.putc(0x20); t.putc(i + 0x31); t.putc(0x29);
      t.inverse(m.r8(ch + 38) !== 0); t.putc(0x20); t.puts(codeStr(X, ch)); t.putc(0x20); t.inverse(0); d0 = t.putc(0x2f);
      const hp = m.r16(ch + 94);
      if (hp > 999) d0 = putsPea(X, 0x625a);
      else { d0 = numberD0(X, hp, 1, 0x20); if (hp < 100) d0 = t.putc(0x20); if (hp < 10) d0 = t.putc(0x20); }
    }
    col = col === 1 ? 0x14 : 1;
  }
  return d0;
}
/** CODE+0x171AC (explore.ts `cleanup`) with D0 from `partyLinesD0` */
function cleanup(X: Xp): number {
  const { m, t } = X;
  encOff(X);
  m.w8(A(-21960), 0xff);
  if (m.r8(A(-31207)) && !m.r32(A(-31230))) throw new Error('mm2 services: CODE+0x05080 (reload the area pictures) is not ported');
  let d0 = m.r8(A(-31056)) & 3;
  if (d0 === 3) { t.pen(m.r8(A(-31313))); t.hline(0, 0x27, 0x12); t.pen(m.r8(A(-31314))); d0 = -1; }
  if (m.r8(A(-31056)) & 1) d0 = statusLine(X);
  if (m.r8(A(-31056)) & 2) d0 = partyLinesD0(X);
  if (m.r8(A(-31056)) & 4) {
    if (!X.view) throw new Error('mm2 services: CODE+0x171AC with the view redraw (CODE+0x53A0) and no host for it');
    X.view();
    d0 = t.copyRect(1, 0, 8, 8, 0xd7, 0x7f);
    m.w8(A(-30046), 0);
  }
  m.w8(A(-31056), 0);
  return d0;
}

/** CODE+0x1D0A through rules10 `mapCross` (the map loader is a logged host call) */
function cross(X: Xp) {
  mapCross(X.m, { calls: [], key: () => { throw new Error('mm2 services: a key inside CODE+0x1D0A'); }, onCall: (n, a) => X.io.call(n, a) });
}
/** CODE+0x22586 until a key that is not 0 */
function anyKey(X: Xp, ctx: string) { while (!(X.io.key(ctx) & 0xffff)) { /* again */ } }
/** clear the event bit (7) of the party's collision byte and of A4-21974 */
function clearEventBit(X: Xp) {
  const { m } = X;
  const a = A(-21690) + ((m.r8(A(PY)) << 4) + m.r8(A(PX)));
  m.w8(a, m.r8(a) & 0x7f);
  m.w8(A(-21974), m.r8(A(-21974)) & 0x7f);
}
/** CODE+0x04442(v): the stat bonus: 0xFD plus the count of thresholds A4-29830[i] below v (unsigned bytes) */
function statBonus(X: Xp, v: number): number {
  let d = 0xfd, i = 0;
  while ((v & 0xff) > X.m.r8(A(-29830) + i)) { d = (d + 1) & 0xff; i++; }
  return d;
}
/** a party member (1..size) picked by CODE+0x042AA, Esc asked again; its index */
function pickMember(X: Xp, ctx: string): number {
  let k: number;
  do k = keyRange(X, 0x31, (X.m.r8(A(-31065)) + 0x30) & 0xff, ctx); while (k === 0x1b);
  return k - 0x31;
}

// ---- 126: teleport CODE+0xD576 ----------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xD576: the message area cleared, four lines (A4-28896[i]) at (5, 19+i), then x and y as typed numbers of two digits (until 0..15) at (25, 21) / (25, 22):
 * the party's position, CODE+0x1D0A, the cleanup, A4-31058 = 1 */
export function teleSvc(X: Xp): number {
  const { m, t } = X;
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  clearArea(feOf(X, 'tele'), 0);
  for (let i = 0; i < 4; i++) { t.gotoxy(5, i + 0x13); t.puts(codeStr(X, m.r32(A(-28896) + 4 * i))); }
  t.gotoxy(0x19, 0x15);
  let v: number;
  do v = typedNumberX(X, 2, 'tele.x'); while (s16(v) > 15);
  const x = v & 0xff;
  t.gotoxy(0x19, 0x16);
  do v = typedNumberX(X, 2, 'tele.y'); while (s16(v) > 15);
  m.w8(A(PX), x); m.w8(A(PY), v & 0xff);
  cross(X);
  const d0 = cleanup(X);
  m.w8(A(-31058), 1);
  return d0;
}

// ---- fight CODE+0xD634 ------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xD634: the monster slots A4-4574[0..10] and A4-30654 cleared; one monster rand(1, 16) - 1 + y * 16 in the first `party size` slots; the battle */
export function fightSvc(X: Xp): number {
  const { m } = X;
  for (let i = 0; i < 11; i++) m.w8(A(-4574) + i, 0);
  m.w8(A(-30654), 0);
  const r = (randRange(m, 1, 0x10) - 1 + (m.r8(A(PY)) << 4)) & 0xff;
  for (let i = 0; i < s16(m.r16(A(-31066))); i++) m.w8(A(-4574) + i, r);
  battle(X);
  return 0;
}

// ---- portal CODE+0xD6A4 -----------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xD6A4: the first of ten squares (A4-28880 / -28870) the party stands on: its event bit cleared, the party moved to (A4-28860[i], A4-28850[i]),
 * CODE+0x1D0A, A4-31058 = 1, A4-31056 |= 5, the message line, a key; every member's ten stat bytes halved; the cleanup. On none of them nothing */
export function portalSvc(X: Xp): number {
  const { m } = X;
  let found = 0, i = 0;
  for (;;) {
    if (m.r8(A(-28880) + i) === m.r8(A(PX)) && m.r8(A(-28870) + i) === m.r8(A(PY))) found++;
    if (found) break;
    i++;
    if (i >= 10) break;
  }
  if (i >= 10) return 9;   // D0: the last index the search loaded
  clearEventBit(X);
  m.w8(A(PX), m.r8(A(-28860) + i));
  m.w8(A(PY), m.r8(A(-28850) + i));
  cross(X);
  m.w8(A(-31058), 1);
  m.w8(A(-31056), m.r8(A(-31056)) | 5);
  message54F2(feOf(X, 'portal'), X.s.pea(0xd740));
  anyKey(X, 'portal.message');
  for (let k = 0; k < s16(m.r16(A(-31066))); k++) {
    const ch = charOf(m, k);
    for (const o of [112, 109, 108, 115]) m.w8(ch + o, m.r8(ch + o) >> 1);
    m.w16(ch + 88, m.r16(ch + 88) >>> 1);
    for (const o of [114, 113, 106, 111, 110, 107]) m.w8(ch + o, m.r8(ch + o) >> 1);
  }
  return cleanup(X);
}

// ---- item CODE+0xD89C ---------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xD89C(n): an item rand(1, A4-28840[n]) + A4-28837[n] - 1 into the first free pack slot (+0x3A..) of the party; with one, the message area: the line
 * and the item's name (the record A4-16126 + 20 id, read flagless), a key, the event bit cleared; the cleanup */
export function itemSvc(X: Xp, arg: number): number {
  const { m, t } = X;
  let found = 0, k = 0, j = 0, ch = 0;
  const id = (randRange(m, 1, m.r8(A(-28840) + s16(arg))) + m.r8(A(-28837) + s16(arg)) - 1) & 0xff;
  for (k = 0; k < s16(m.r16(A(-31066))); k++) {
    ch = charOf(m, k);
    for (j = 0; ; ) {
      if (!m.r8(ch + j + 58)) found++;
      if (found) break;
      j++;
      if (j >= 6) break;
    }
    if (found) break;
  }
  if (found) {
    m.w8(ch + j + 58, id);
    m.w8(A(-31056), m.r8(A(-31056)) | 2);
    clearArea(feOf(X, 'item'), 0);
    t.gotoxy(7, 0x14);
    putsPea(X, 0xd95e);
    t.puts(codeStr(X, (A(-16126) + id * 20) >>> 0));
    anyKey(X, 'item.message');
    clearEventBit(X);
  }
  return cleanup(X);
}

// ---- xp1 / xp2 / gems / hp / era CODE+0x1445A.. ----------------------------------------------------------------------------------------------------------------
/** CODE+0x143DE(n): message n (n >= 0): the message area cleared, lines A4-27956[n] and [n + 1] centred on rows 20 / 21, a key; then the cleanup */
function svcMsg(X: Xp, n: number): number {
  const { m, t } = X;
  if (s16(n) >= 0) {
    clearArea(feOf(X, 'svc'), 0);
    t.lineMode(2);
    t.gotoxy(0, 0x14); t.puts(codeStr(X, m.r32(A(-27956) + 4 * s16(n))));
    t.gotoxy(0, 0x15); t.puts(codeStr(X, m.r32(A(-27956) + 4 * (s16(n) + 1))));
    t.lineMode(0);
    anyKey(X, 'svc.message');
  }
  return cleanup(X);
}
/** CODE+0x1445A: a member's gold (+0x66) into experience (+0x62); a hireling: message 2, no gold: message 4 */
export function xp1Svc(X: Xp): number {
  const { m, t } = X;
  let msg = 0;
  m.w8(A(-31056), m.r8(A(-31056)) | 2);
  clearArea(feOf(X, 'xp1'), 0);
  t.gotoxy(4, 0x14); putsPea(X, 0x1447e);
  t.gotoxy(4, 0x15); putsPea(X, 0x14496);
  const i = pickMember(X, 'xp1.member');
  const ch = charOf(m, i);
  if (s16(m.r16(A(-31082) + 2 * i)) >= 0x18) msg = 2;
  else if (!m.r32(ch + 102)) msg = 4;
  if (!msg) { m.w32(ch + 98, (m.r32(ch + 98) + m.r32(ch + 102)) >>> 0); m.w32(ch + 102, 0); }
  return svcMsg(X, msg);
}
/** CODE+0x1456E: every character's gold times 3 into experience; message 6 */
export function xp2Svc(X: Xp): number {
  const { m } = X;
  m.w8(A(-31056), m.r8(A(-31056)) | 2);
  for (let i = 0; i < s16(m.r16(A(-31066))); i++) {
    if (s16(m.r16(A(-31082) + 2 * i)) >= 0x18) continue;
    const ch = charOf(m, i);
    const v = Math.imul(m.r32(ch + 102), 3) >>> 0;
    m.w32(ch + 102, 0);
    m.w32(ch + 98, (m.r32(ch + 98) + v) >>> 0);
  }
  return svcMsg(X, 6);
}
/** CODE+0x145E2: a member's gems (+0x5C) times 10 into experience; none: message 10, else 8 */
export function gemsSvc(X: Xp): number {
  const { m, t } = X;
  let msg = 8;
  m.w8(A(-31056), m.r8(A(-31056)) | 2);
  clearArea(feOf(X, 'gems'), 0);
  t.gotoxy(4, 0x14); putsPea(X, 0x14608);
  t.gotoxy(4, 0x15); putsPea(X, 0x14620);
  const i = pickMember(X, 'gems.member');
  const ch = charOf(m, i);
  if (!m.r16(ch + 92)) msg = 10;
  else { m.w32(ch + 98, (m.r32(ch + 98) + m.r16(ch + 92) * 10) >>> 0); m.w16(ch + 92, 0); }
  return svcMsg(X, msg);
}
/** CODE+0x146E4: a member's base hit points (+0x60) and maximum (+0x74) raised to (bonus(+0x27) + A4-27884[class]) * level when higher and the member has
 * 0xF0000 gold or more (none taken); no message, no cleanup. D0 as the routine leaves it */
export function hpSvc(X: Xp): number {
  const { m, t } = X;
  m.w8(A(-31056), m.r8(A(-31056)) | 2);
  clearArea(feOf(X, 'hp'), 0);
  t.gotoxy(9, 0x14); putsPea(X, 0x1470a);
  let k: number;
  do k = keyRange(X, 0x31, (m.r8(A(-31065)) + 0x30) & 0xff, 'hp.member'); while (k === 0x1b);
  const i = k - 0x31;
  if (s16(m.r16(A(-31082) + 2 * i)) >= 0x18) return (i * 2) & 0xffff;
  const ch = charOf(m, i);
  const b = (statBonus(X, m.r8(ch + 39)) + m.r8(A(-27884) + m.r8(ch + 15))) & 0xff;
  const v = (b * m.r8(ch + 32)) & 0xffff;
  if (v <= m.r16(ch + 96)) return v;
  if (m.r32(ch + 102) < 0xf0000) return v;
  m.w16(ch + 116, v); m.w16(ch + 96, v);
  return v;
}
/** CODE+0x1480A: a member with bit 1 of +0x80: the question, the Esc line, a digit 1..8 (the bottom rule after): 5 and up also sets the calendar entry A4-31158;
 * then the map loader (host call) to A4-27860 / -27876 / -27868 [d - 1], A4-31056 = 0, the cleanup. None: message 16 */
export function eraSvc(X: Xp): number {
  const { m, t } = X;
  let found = 0;
  m.w8(A(-31056), m.r8(A(-31056)) | 3);
  clearArea(feOf(X, 'era'), 0);
  for (let i = 0; i < s16(m.r16(A(-31066))); i++) {
    const ch = charOf(m, i);
    if (m.r8(ch + 128) & 2) found++;
    if (found) break;
  }
  if (!found) return svcMsg(X, 16);
  t.gotoxy(4, 0x14); putsPea(X, 0x1486e);
  back6DA6(X);
  const k = keyRange(X, 0x31, 0x38, 'era.digit');
  rule44E0(feOf(X, 'era'));
  if (k === 0x1b) return m.r8(A(-31314));   // D0: the text pen the bottom rule set last
  let d = k - 0x30;
  if (d >= 5) m.w16(A(-31158), d & 0xff);
  d--;
  m.w8(A(PX), m.r8(A(-27876) + d));
  m.w8(A(PY), m.r8(A(-27868) + d));
  X.io.call('goto', [m.r8(A(-27860) + d), m.r8(A(PX)), m.r8(A(PY))]);
  m.w8(A(-31056), 0);
  return cleanup(X);
}

/** the ported units of this file (oracle unit -> port; the argument is the selector's argument) */
export const TWO_PORT: Record<string, (X: Xp, arg: number) => number> = {
  pictele: X => teleSvc(X),
  picfight: X => fightSvc(X),
  picportal: X => portalSvc(X),
  picitem: (X, a) => itemSvc(X, a),
  picxp1: X => xp1Svc(X),
  picxp2: X => xp2Svc(X),
  picgems: X => gemsSvc(X),
  pichp: X => hpSvc(X),
  picera: X => eraSvc(X),
};
