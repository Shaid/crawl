/**
 * A monster's attack on the party in `START.EXE` (0x1AEAD): whom it picks, the roll to hit (0x1AC62), the damage of its
 * attacks, the member's hit mark and fall (0x209FC). Compared with the program under Unicorn (`rules_oracle/blow.py`);
 * docs/eotb2/dosvga/game-rules.md section 18. The special touches (poison, paralysis, stone, 0x20B26) and the disarm
 * (0x1CBE5) are only named to the host, as are a fallen member's clearing, sounds and the mark's timer.
 *
 * Member (DS:E608 + 0x159 c): +1 flags, +0x1B hit points, +0x1F armour class, +0x25 food, +0x145 / +0x148 guarding
 * spells' remaining points, +0x149 effect bits, +0x14D the hit mark. Type: +1 the roll to hit armour class 0, +6 the
 * number of attacks, +7 three of (dice, sides, add), +0x12 touches.
 */
import type { Game } from '../eotb/rules.ts';
import { M, monAt, T } from './monsters.ts';
import { memberAt, present } from './party.ts';
import { B } from './remake/rules.ts';

/** data segment: the column of a heading pair, the two member orders of a column, which half a quarter faces */
export const BLOW = { column: 0x3096, order: 0x30a6, half: 0x30d6, flags: 0x6ddc, current: 0xd0b0, pageShown: 0xe441 } as const;
const s16 = (v: number) => (v << 16) >> 16;

/** 0x1CBE5: the first thing from a random place on that can be knocked away leaves the member, and is gone */
export function disarm(g: Game, c: number): void {
  let s = (g.roll(1, 27, -1) << 16) >> 16;
  for (let n = 0; n < 27; n++, s = s + 1 < 27 ? s + 1 : 0) {
    const at = memberAt(c) + 0xdd + 2 * s, item = g.u16(at);
    if (!item || !(g.u16(0x946e + 16 * g.s8((0x71ca + 14 * item + 4) & 0xffff) + 14) & 0x80)) continue;
    g.w16(at, 0);
    g.call('member.disarm', c, item);                            // the message naming it
    break;
  }
  g.call('char.redraw', c);
}

/** 0x209FC: a member loses hit points; at -10 he is dead */
export function hurt(g: Game, c: number, amount: number): void {
  const m = memberAt(c);
  if (!present(g, c, 3)) return;
  if (g.u8(m + 0x148)) {
    g.w8(m + 0x148, g.u8(m + 0x148) - amount);
    if (g.s8(m + 0x148) < 0) g.w8(m + 0x148, 0);
  }
  g.w16(m + 0x1b, g.u16(m + 0x1b) - amount);
  g.w8(m + 0x14d, amount);
  if (g.s16(m + 0x1b) <= -10) {                                  // 0x209CF
    g.w16(m + 0x1b, -10 & 0xffff);
    g.w8(m + 1, g.u8(m + 1) & 1);
    g.w8(m + 0x25, 0);
    g.call('member.die', c);
    g.call('sound', 0x16);
  } else g.call('sound', 0x15);
  if (g.s8(m + 0x145) > 0) {
    g.w8(m + 0x145, g.u8(m + 0x145) - amount);
    if (g.s8(m + 0x145) <= 0) { g.w8(m + 0x145, 0); g.call('armor.end', 1, c); }
  }
  if (g.s16(m + 0x1b) <= 0 && g.u8(BLOW.pageShown) === 1 && g.s8(BLOW.current) === c) g.call('page.close');
  g.call('char.timer', c, 0x12, 0, 6, 1);                        // the mark goes after 18 ticks
}

/**
 * 0x1AC62: 20 always hits. As compiled, its caller hands it the number of the attack (0, 1, 2) where the member's
 * number belongs: a type's first attack is tried against the first character's armour class, whoever is struck.
 */
export function monsterHits(g: Game, m: number, c: number): boolean {
  const type = T.base + T.size * g.s8(m), who = memberAt(c);
  let roll = g.roll(1, 20, 0);
  if (roll !== 20) {
    if (g.u16(who + 0x149) & 0x800) roll -= 2;
    if (g.u16(who + 0x149) & 0x10) roll -= 2;
    if (g.u16(BLOW.flags) & 0x8000) roll -= 1;
  }
  return s16(roll) >= s16(g.s8(type + 1) - g.s8(who + 0x1f)) || roll === 20;
}

/** 0x1AD07: all the attacks of the monster's type on one member, then its touches */
export function blow(g: Game, m: number, c: number): void {
  const type = T.base + T.size * g.s8(m), count = g.s8(type + 6);
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (monsterHits(g, m, i)) total = s16(total + g.roll(g.u8(type + 7 + 3 * i), g.u8(type + 8 + 3 * i), g.u8(type + 9 + 3 * i)));
  }
  if (total <= 0) return;
  const touch = g.u16(type + 0x12);
  if (touch & 0x80 && g.roll(1, 4, -1) !== 3) disarm(g, c);      // three times in four
  hurt(g, c, total);
  if (touch & 0x10) {
    g.call('member.special', c, 2);
    g.w16(memberAt(c) + 0x149, g.u16(memberAt(c) + 0x149) & 0xdfff);
  }
  if (touch & 0x20) g.call('member.special', c, 4);
  if (touch & 0x8000) g.call('member.special', c, 8);
}

/** 0x1AEAD: monster `i` attacks the first member of its side's order who can be reached; some go on to the others */
export function monsterAttack(g: Game, i: number): void {
  const m = monAt(i % M.count);
  const column = g.s8(BLOW.column + g.u16(B.dir) * 4 + g.s8(m + 5));
  const half = g.s8(m + 4) === 4 ? g.roll(1, 2, -1) : g.s8(BLOW.half + 4 * g.s8(m + 5) + g.s8(m + 4));
  const at = column * 12 + (half & 0xffff ? 6 : 0);
  for (let k = 0; k < 6; k++) {
    const c = g.s8(BLOW.order + at + k);
    if (!present(g, c, 3)) continue;
    // a member guarded by effect 0x100 or 0x40 is passed over 15 times in 20
    if (g.u16(memberAt(c) + 0x149) & 0x140 && g.roll(1, 20, 0) >= 5) continue;
    blow(g, m, c);
    if (!(g.u16(T.base + T.size * g.s8(m) + 0x12) & 0x4000)) break;
  }
}
