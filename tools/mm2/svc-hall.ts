/**
 * Might & Magic II (Amiga): the Hall of Training (selector 2, CODE+0x20988, unit `pictrain`) as a TypeScript port with its screens (inventory phase M4; harness
 * `rules_oracle/rules17.py` `pic*`, game-rules 24; see `services.ts`). Retail text and tables are never in this file.
 */
import { g } from './rules-mem.ts';
import { type Xp, codeStr, putsPea, cleanup, charOf, feOf } from './explore.ts';
import { clearArea, rule44E0 } from './rules9.ts';
import { xpNeeded, trainingCost } from './rules3.ts';
import { statBonus, learnSpellLevel, satAdd8 } from './rules.ts';
import { ESC, toupper, door, joints43A8, back6DA6 } from './svc-common.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const word = (X: Xp, i: number) => s16(X.m.r16(A(-31082) + 2 * s16(i)));
/** the bytes a sign pointer points at: the executable's strings or the game's memory (the A4 window, the heap); elsewhere the zero memory the oracle and the
 * interpreter both read (a pointer from a town byte past the table): an empty string */
export function signStr(X: Xp, p: number): ArrayLike<number> {
  if ((p >= 0x100000 && p < 0x100000 + 0x2593c) || (p >= 0x160000 && p < 0x168000) || (p >= 0x400000 && p < 0x500000)) return codeStr(X, p);
  return [];
}
const rec = (w: number) => (A(-10814) + Math.imul(w, 130)) >>> 0;

/** CODE+0x07F68(member): gather the gold of the party's characters to the member (a hireling: nothing done) */
function gatherGold(X: Xp, me: number): number {
  const { m } = X;
  if (word(X, me) >= 0x18) return 0;
  let sum = 0;
  for (let i = 0; i < s16(m.r16(A(-31066))); i++) {
    if (word(X, i) >= 0x18) continue;
    sum = (sum + m.r32(charOf(m, i) + 102)) >>> 0; m.w32(charOf(m, i) + 102, 0);
  }
  m.w32(charOf(m, me) + 102, sum);
  return 1;
}
/** CODE+0x205C8(member): G, the party's gold gathered to the member, its new amount at (7, 19) */
function hallGather(X: Xp, idx: number) {
  gatherGold(X, idx);
  X.t.gotoxy(7, 0x13);
  X.t.number(X.m.r32(rec(word(X, idx)) + 102), 1, 0x20);
}
/** CODE+0x20612(member): the member's digit and name at (2, 18), then its gold on row 19 (a character also the line on row 20); the roster record */
function hallMember(X: Xp, idx: number): number {
  const { m, t } = X;
  const w = word(X, idx);
  t.clear(2, 0x12, 0x0f, 0x14);
  t.gotoxy(2, 0x12); t.putc((idx + 0x31) & 0xffff); putsPea(X, 0x2065c);
  t.puts(codeStr(X, rec(w)));
  if (w < 0x18) {
    t.gotoxy(2, 0x13); putsPea(X, 0x20692); t.number(m.r32(rec(w) + 102), 1, 0x20);
    t.gotoxy(2, 0x14); putsPea(X, 0x206c8);
  } else {
    t.gotoxy(2, 0x13); putsPea(X, 0x206e2); t.number(m.r32(rec(w) + 102), 1, 0x20);
  }
  return rec(w);
}
/** CODE+0x20232(member, cost): T, train: a member with a condition is refused, cost 0 (a hireling) adds half its gold (at most 50000), a short purse is refused;
 * else the level (+0x20, +0x71, an Archer / Sorcerer's +0x1E) up, the hit points by the class and hall tables plus the endurance bonus, a caster's spell level
 * (CODE+0x20064); the result lines and the gold at (7, 19); then a key */
function hallTrain(X: Xp, idx: number, cost: number) {
  const { m, t } = X;
  let spells = 0;
  clearArea(feOf(X, 'training'), 7);
  const ch = charOf(m, idx);
  let gold = m.r32(ch + 102);
  const aff = gold >= (cost >>> 0);
  if (m.r8(ch + 38)) {
    t.gotoxy(0x12, 0x13); putsPea(X, 0x20286);
    t.gotoxy(0x12, 0x14); putsPea(X, 0x2029e);
  } else {
    if (!cost) {
      gold = Math.floor(gold / 2) >>> 0;
      m.w32(ch + 102, (m.r32(ch + 102) + gold) >>> 0);
      if (m.r32(ch + 102) > 0xc350) m.w32(ch + 102, 0xc350);
    } else if (!aff) {
      t.gotoxy(0x12, 0x13); putsPea(X, 0x202fc);
      t.gotoxy(0x12, 0x14); putsPea(X, 0x20314);
    }
    if (aff) {
      if (cost) m.w32(ch + 102, (m.r32(ch + 102) - cost) >>> 0);
      satAdd8(m, ch + 32, 1);
      satAdd8(m, ch + 113, 1);
      const cls = () => m.r8(ch + 15);
      if ((cls() === 6 || cls() === 5) && m.r8(ch + 30)) satAdd8(m, ch + 30, 1);
      const tv = Math.imul(m.r16(A(-25818) + 2 * m.r8(ch + 15)), m.r16(A(-25838) + 2 * m.r8(A(-31218)))) & 0xffff;
      const div = m.r16(A(-25828) + 2 * m.r8(A(-31218)));
      let rem = tv % div;
      let q = Math.floor(tv / div) & 0xffff;
      if (cls() === 3 || cls() === 6 || cls() === 5) rem = 0;
      if (rem) q = (q + 1) & 0xffff;
      let b = statBonus(m, m.r8(ch + 39));
      if (b >= 0xf0) b = 0;
      q = (q + b) & 0xffff;
      for (const f of [96, 116, 94]) m.w16(ch + f, m.r16(ch + f) + q);
      if (cls() === 3 || cls() === 4 || cls() === 2 || cls() === 1) spells = learnSpellLevel(m, idx);
      t.gotoxy(0x14, 0x13); putsPea(X, 0x204c8); t.number(q, 1, 0x20);
      t.gotoxy(0x14, 0x14); putsPea(X, 0x204f2);
      if (spells) { t.gotoxy(0x14, 0x15); putsPea(X, 0x20510); }
      t.clear(7, 0x13, 0x0f, 0x13);
      t.gotoxy(7, 0x13); t.number(m.r32(ch + 102), 1, 0x20);
    }
  }
  X.io.key('training.trained');
}

/** CODE+0x20988: the Hall of Training: the hall's four sign lines (A4-26078[town * 4 + i], rows 19..22), the door prompt; inside, the member's page (level to
 * train to, the experience still needed or the cost) and keys: G gather gold (a character), T train when eligible, 1..size another member, Esc leaves */
export function hallSvc(X: Xp): number {
  const { m, t } = X;
  let idx = 0, redraw = 1, elig = 0, cost = 0;
  m.w8(A(-29148), 0xfd);
  m.w8(A(-31056), m.r8(A(-31056)) | 6);
  clearArea(feOf(X, 'training'), 0);
  for (let i = 0; i < 4; i++) {
    t.gotoxy(1, i + 0x13);
    t.puts(signStr(X, m.r32(A(-26078) + ((m.r8(A(-31218)) << 4) + i * 4))));
  }
  door(X, 'training.door');
  if (m.r8(A(-31057))) {
    m.w8(A(-31056), m.r8(A(-31056)) | 1);
    joints43A8(X);
    back6DA6(X);
    clearArea(feOf(X, 'training'), 2);
    t.inverse(1); t.gotoxy(2, 0x11); putsPea(X, 0x20a2a);
    t.inverse(0); t.gotoxy(2, 0x15); putsPea(X, 0x20a4a);
    let k: number;
    do {
      if (redraw) {
        clearArea(feOf(X, 'training'), 7);
        redraw = 0;
        const ch = hallMember(X, idx);
        let lv = m.r8(ch + 32);
        if (lv !== 0xff) lv = (lv + 1) & 0xff;
        const need = xpNeeded(m, ch);
        t.gotoxy(0x11, 0x12); putsPea(X, 0x20aae); t.number(lv, 1, 0x20);
        elig = m.r32(ch + 98) >= need ? 1 : 0;
        t.gotoxy(0x11, 0x14);
        if (!elig) {
          putsPea(X, 0x20af8); t.number((need - m.r32(ch + 98)) >>> 0, 1, 0x20);
          t.gotoxy(0x15, 0x15); putsPea(X, 0x20b2c);
        } else {
          cost = trainingCost(m, ch, idx);
          putsPea(X, 0x20b4a);
          if (cost) t.number(cost, 1, 0x20); else putsPea(X, 0x20b6e);
          t.gotoxy(0x11, 0x15); putsPea(X, 0x20b86);
        }
      }
      k = toupper(X.io.key('training.menu'));
      if (k === 0x47 && word(X, idx) < 0x18) hallGather(X, idx);
      else if (k === 0x54 && elig) { hallTrain(X, idx, cost); redraw = 1; }
      else if (k !== ESC) {
        const n = s16(k - 0x31);
        if (n >= 0 && n < s16(m.r16(A(-31066)))) { redraw = 1; idx = n; }
      }
    } while (k !== ESC);
    rule44E0(feOf(X, 'training'));
  }
  return cleanup(X);
}

/** the ported units of this file (oracle unit -> port; the argument is the selector's argument) */
export const HALL_PORT: Record<string, (X: Xp, arg: number) => number> = { pictrain: X => hallSvc(X) };
