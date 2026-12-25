/**
 * The characters' own clocks and experience (`EOB.EXE`, DOS): 2414:05ed (set a character timer), 07ca (it fires),
 * 0c82 (food), 0ce7 (idle shuffle of the monsters), 1de8:0c2b / 0b45 / 0c82 (experience and levels), 1a72:01ae (hit
 * points of a level). Compared with the original under Unicorn (`rules_oracle/chars.py`);
 * docs/eotb/dosvga/game-rules.md section 12.
 */
import { refreshTimers } from './spells.ts';
import { A, type Game } from './rules.ts';
import { damageChar, TIMERS, visible } from './monsters.ts';

const CHARS = 0xf580, CSIZE = 0xf3, SLOTS = 10;
const chr = (c: number) => (CHARS + CSIZE * c) & 0xffff;
const due = (_: Game, ch: number, i: number) => (chr(ch) + 0xad + 4 * i) & 0xffff;
const code = (_: Game, ch: number, i: number) => (chr(ch) + 0xd5 + i) & 0xffff;
const s8 = (v: number) => (v << 24) >> 24;

/** 2414:0c2d: a member's clocks of one kind are struck out (a cure drops the poison's or a spell's) */
export function dropTimer(g: Game, ch: number, what: number): void {
  const c = chr(ch);
  for (let i = 0; i < SLOTS; i++) {
    if (g.s8(c + 0xd5 + i) !== (what << 16) >> 16) continue;
    g.w8(c + 0xd5 + i, 0);
    g.w32(c + 0xad + 4 * i, 0);
  }
  refreshTimers(g);
}
/** 2414:05a4 */
export function setTimer(g: Game, index: number, active: number): void {
  const t = TIMERS.base + TIMERS.size * index;
  g.w8(t + 0xf, active);
  g.w32(t + 8, (g.u32(A.clock) + g.u32(t + 4)) >>> 0);
}

/**
 * 2414:05ed: something is due for a character in `delay` ticks. Ten places; with `reuse` the place that already holds
 * this code is taken, else the first free one.
 */
export function charTimer(g: Game, ch: number, delay: number, what: number, reuse: number): void {
  const t = TIMERS.base + TIMERS.size * (s8(ch) + 6);
  const at = (g.u32(A.clock) + delay) >>> 0;
  if (!g.u8(t + 0xf)) {
    g.w32(t + 4, delay >>> 0);
    g.w32(due(g, ch, 0), at);
    g.w8(code(g, ch, 0), what);
    setTimer(g, s8(ch) + 6, 1);
    return;
  }
  if (g.u32(t + 8) > at) g.w32(t + 8, at);
  if (!reuse) {
    for (let i = 0; i < SLOTS; i++) if (!g.u32(due(g, ch, i))) { g.w32(due(g, ch, i), at); g.w8(code(g, ch, i), what); return; }
    return;
  }
  let slot = -1;
  for (let i = 0, found = false; i < SLOTS && !found; i++) {
    if (slot === -1 && !g.u32(due(g, ch, i))) slot = i;
    if (g.u8(code(g, ch, i)) === (what & 0xff)) { slot = i; found = true; }
  }
  g.w32((chr(ch) + 0xad + 4 * slot) & 0xffff, at);
  g.w8((chr(ch) + 0xd5 + slot) & 0xffff, what);
}

/** 2414:0770: a hand's number is wiped (`how` 0 or 1) and the hand freed (`how` 0 or 2) */
function freeHand(g: Game, ch: number, how: number, hand: number): void {
  const c = chr(ch);
  if (how !== 0 && how !== 1 && how !== 2) return;
  if (how !== 1) g.w8(c + 0x1e, g.u8(c + 0x1e) ^ (1 << hand));
  g.w8(c + 0xe8 + hand, 0);
  g.call('char.redraw', ch);
}

/** what runs out when a character's timer fires */
function expire(g: Game, ch: number, what: number): void {
  const c = chr(ch);
  const name = () => g.call('text.build', 0xfe6e, g.dsSeg, what, c + 2, g.dsSeg);
  switch (what) {
    case 0: freeHand(g, ch, 0, 0); return;
    case 1: freeHand(g, ch, 0, 1); return;
    case 2: case 3: {
      freeHand(g, ch, 1, what - 2);
      // the hand stays busy twice as long again, half that for the hastened
      let wait = 0x24;
      if (g.u16(c + 0xe3) & 8) wait >>= 1;
      charTimer(g, ch, wait, what + 2, 1);
      return;
    }
    case 4: freeHand(g, ch, 2, 0); return;
    case 5: freeHand(g, ch, 2, 1); return;
    case 6: g.w8(c + 0xe7, 0); g.call('char.redraw', ch); return;
    case 7:
      name(); g.call('text.show', 0xfe6e, g.dsSeg);
      g.w8(c + 0xd, g.u8(c + 0xe));
      g.w8(c + 0xf, g.u8(c + 0x10));
      if (g.u8(0xfb44) === 2) g.call('char.redraw', ch);
      return;
    case 8:                                                     // poison
      if (g.u8(c + 1) & 2) {
        if (!(g.u16(c + 0xe3) & 0x80)) { damageChar(g, ch, 5); name(); g.call('text.show', 0xfe6e, g.dsSeg); }
        charTimer(g, ch, 0x222, 8, 1);
        return;
      }
      g.w8(c + 1, g.u8(c + 1) & 0xfd);
      g.call('char.redraw', ch);
      return;
    case 9:                                                     // paralysis
      if (!(g.u8(c + 1) & 4)) return;
      name(); g.call('text.show', 0xfe6e, g.dsSeg);
      g.w8(c + 1, g.u8(c + 1) & 0xfb);
      g.call('char.redraw', ch);
      return;
  }
}

/** 2414:07ca: the timer of one character */
export function charFire(g: Game, ch: number): void {
  const c = chr(ch);
  for (let i = 0; i < SLOTS; i++) {
    const at = g.u32(due(g, ch, i));
    if (!at || at > g.u32(A.clock)) continue;
    g.w32(due(g, ch, i), 0);
    const what = g.s8(c + 0xd5 + i);
    if (what < 0) g.call('spell.expire', -what, ch); else expire(g, ch, what);
  }
  let next = 0xffffffff;
  for (let i = 0; i < SLOTS; i++) { const at = g.u32(due(g, ch, i)); if (at && at < next) next = at; }
  const t = TIMERS.base + TIMERS.size * (ch + 6);
  if (next !== 0xffffffff) g.w32(t + 4, (next - g.u32(A.clock)) >>> 0);
  else { g.w32(t + 4, next); setTimer(g, ch + 6, 0); }
}

/** 1d1c:0163: does a ring of this value sit on a ring finger (item type 47) */
export function ring(g: Game, ch: number, value: number): boolean {
  for (let slot = 25; slot <= 26; slot++) {
    const item = g.u16(chr(ch) + 0x77 + 2 * slot);
    if (item && g.s8(0x8dd0 + 14 * item + 4) === 0x2f && g.s8(0x8dd0 + 14 * item + 0xd) === value) return true;
  }
  return false;
}

/** 2414:0c82: everybody gets a little hungrier (the ring test cannot stop it, as compiled) */
export function hunger(g: Game): void {
  for (let ch = 0; ch < 6; ch++) {
    const c = chr(ch);
    ring(g, ch, 2);
    if (!g.u8(c + 0x23) || !(g.u8(c + 1) & 1) || g.s8(c + 0x1b) <= -10) continue;
    g.w8(c + 0x23, g.u8(c + 0x23) - 1);
    g.call('food.redraw', ch);
  }
}

/** 2414:0ce7: monsters shift about on their quarters */
export function shuffle(g: Game): void {
  for (let i = 0; i < 30; i++) {
    const m = A.monsters + 0x1c * i;
    if (g.roll(1, 2, 0) !== 1) continue;
    g.w8(m + 0x17, g.roll(1, 2, 0) << 4);
    g.w8(m + 0x17, g.u8(m + 0x17) + g.roll(1, 2, 0));
    visible(g, g.u16(m + 2));
  }
}

// ------------------------------------------------------------------ experience
const fit = (g: Game, ch: number) => !!(g.u8(chr(ch) + 1) & 1) && g.s8(chr(ch) + 0x1b) > -10;
/** 1a72:0509: the class in place `i` of a (multi)class, -1 for none */
const classIn = (g: Game, cls: number, i: number) => g.s8(0x35d4 + 4 * cls + i);

/** 1a72:04b7: the experience a class needs for `level`, -1 for no class. `at` reads through a far table of DS:35BC */
function threshold(g: Game, cls: number, i: number, level: number): number {
  const k = classIn(g, cls, i);
  if (k === -1) return 0xffffffff;
  return g.u32((g.u16(0x35bc + 4 * k) + 4 * s8(level) - 4) & 0xffff);
}

/** 1a72:01ae: the hit points a level brings; `gain` says which of the class places advanced */
export function levelHits(g: Game, cls: number, con: number, gain: [number, number, number]): number {
  const [a, b, c] = gain;
  const die = (t: number) => g.s8(t + cls);
  const roll = (n: number, t: number) => (g.roll(n, die(t) & 0xff, 0) << 16) >> 16;
  let total = roll(a, 0x174b) + roll(b, 0x175a) + roll(c, 0x1769);
  let adj = g.s8(0x1778 + s8(con - 1));
  if (adj > 2 && die(0x174b) < 10) adj = 2;
  total += a * adj;
  if (b && die(0x175a)) total += adj * b;
  if (c && die(0x1769)) total += adj * c;
  total = (total << 16) >> 16;
  if (die(0x1769)) total = Math.trunc(total / 3);
  else if (die(0x175a)) total = Math.trunc(total / 2);
  return total;
}

/** 1de8:0c82 */
function levelUp(g: Game, ch: number, cls: number, i: number): void {
  const c = chr(ch);
  g.w8(c + 0x24 + i, g.u8(c + 0x24 + i) + 1);
  const hp = levelHits(g, cls, g.s8(c + 0x17), [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0]);
  g.w8(c + 0x1b, g.u8(c + 0x1b) + hp);
  g.w8(c + 0x1c, g.u8(c + 0x1c) + hp);
  g.call('char.level', ch, i);
  g.call('char.redraw', ch);
  g.call('sound', 0x17);
}

/** 1de8:0b45: one character's share, split over the classes */
function gainShare(g: Game, ch: number, share: number): void {
  const c = chr(ch), cls = g.s8(c + 0x20);
  const each = Math.trunc(share / g.s8(0x115f + cls));
  for (let i = 0; i < 3; i++) {
    if (classIn(g, cls, i) === -1) continue;
    g.w32(c + 0x27 + 4 * i, (g.u32(c + 0x27 + 4 * i) + each) >>> 0);
    const need = threshold(g, cls, i, g.u8(c + 0x24 + i) + 1);
    if (need !== 0xffffffff && g.u32(c + 0x27 + 4 * i) > need) levelUp(g, ch, cls, i);
  }
}

/** 1de8:0c2b: experience for the party, split evenly over those still alive */
export function partyExperience(g: Game, amount: number): void {
  let n = 0;
  for (let ch = 0; ch < 6; ch++) if (fit(g, ch)) n++;
  const x = (amount << 16) >> 16, share = n > 0 ? Math.trunc(x / n) : x;
  for (let ch = 0; ch < 6; ch++) if (fit(g, ch)) gainShare(g, ch, (share << 16) >> 16);
}
