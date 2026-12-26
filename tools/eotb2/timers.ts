/**
 * The members' own clocks in `START.EXE`: 0x28227 sets one (ten per member: when at +0x113, what at +0x13B; the
 * program's timers 6..11 wake the member's), 0x283F5 runs what is due. Compared with the program under Unicorn
 * (`rules_oracle/strike.py`); docs/eotb2/dosvga/game-rules.md section 19.
 */
import { blowDamage, clearMember, damage, saves } from './member.ts';
import { memberAt, present } from './party.ts';
import { TIMERS } from './monsters.ts';
import { BLOW } from './blow.ts';
import type { Game2 } from './remake/rules.ts';

export const CLOCK = 0x6684;
const DUE = 0x113, CODE = 0x13b, SLOTS = 10;
const timerOf = (c: number) => TIMERS.base + TIMERS.size * (c + 6);
const due = (c: number, i: number) => memberAt(c) + DUE + 4 * i;
const code = (c: number, i: number) => memberAt(c) + CODE + i;

/** 0x27B07.. : switch a timer and count its interval from now */
function setTimer(g: Game2, t: number, on: number): void {
  g.w8(t + 0xf, on);
  g.w32(t + 8, (g.u32(CLOCK) + g.u32(t + 4)) >>> 0);
}

/** 0x28227: something is due for a member in `delay` ticks; `reuse` takes the place that already holds `what` */
export function charTimer(g: Game2, c: number, delay: number, what: number, reuse: number): void {
  const t = timerOf(c), at = (g.u32(CLOCK) + delay) >>> 0;
  if (!g.u8(t + 0xf)) {
    g.w32(t + 4, delay >>> 0);
    g.w32(due(c, 0), at);
    g.w8(code(c, 0), what);
    setTimer(g, t, 1);
    return;
  }
  if (g.u32(t + 8) > at) g.w32(t + 8, at);
  if (!reuse) {
    for (let i = 0; i < SLOTS; i++) if (!g.u32(due(c, i))) { g.w32(due(c, i), at); g.w8(code(c, i), what); return; }
    return;
  }
  let slot = -1;
  for (let i = 0, found = false; i < SLOTS && !found; i++) {
    if (slot === -1 && !g.u32(due(c, i))) slot = i;
    if (g.u8(code(c, i)) === (what & 0xff)) { slot = i; found = true; }
  }
  g.w32(due(c, slot), at);
  g.w8(code(c, slot), what);
}

/** 0x283AE: a hand's last result is wiped (how 0, 1, 2) and the hand freed (how 0, 2) */
function freeHand(g: Game2, c: number, how: number, hand: number): void {
  const m = memberAt(c);
  if (how !== 1) g.w8(m + 0x20, g.u8(m + 0x20) ^ (1 << hand));
  g.w8(m + 0x14e + hand, 0);
}

function expire(g: Game2, c: number, what: number): void {
  const m = memberAt(c);
  switch (what) {
    case 0: case 1: freeHand(g, c, 0, what); return;
    // the hand stays busy a while longer, a quarter as long for the hastened
    case 2: case 3: freeHand(g, c, 1, what - 2); charTimer(g, c, g.u16(m + 0x14b) & 1 ? 9 : 0x24, what + 2, 1); return;
    case 4: case 5: freeHand(g, c, 2, what - 4); return;
    case 6: g.w8(m + 0x14d, 0); return;                              // the mark of a blow
    case 7:                                                          // a change of strength ends
      g.call('say', 0x5d0f, c);
      g.w8(m + 0xd, g.u8(m + 0xe));
      g.w8(m + 0xf, g.u8(m + 0x10));
      return;
    case 8:                                                          // poison
      if (!(g.u8(m + 1) & 2)) { g.w8(m + 1, g.u8(m + 1) & 0xfd); return; }
      { const points = blowDamage(g, c, { times: 0, pips: 0, add: 5, flags: 0x400, save: 5, onSave: 3 }); if (points) {                                              // (0x209FC closes a fallen member's page and marks him)
          damage(g, c, points);
          if (g.s16(m + 0x1b) <= 0 && g.u8(BLOW.pageShown) === 1 && g.s8(BLOW.current) === c) g.call('page.close');
          charTimer(g, c, 0x12, 6, 1);
        } }     // the mark, as 0x209FC sets it
      charTimer(g, c, 0x222, 8, 1);
      return;
    case 9:                                                          // paralysis wears off
      if (!(g.u8(m + 1) & 4)) return;
      g.call('say', 0x5d41, c);
      g.w8(m + 1, g.u8(m + 1) & 0xfb);
      return;
    case 10: return;
    case 11:
      if (!(g.u8(m + 0x20) & 4)) return;
      g.w8(m + 0x20, g.u8(m + 0x20) & 0xfb);
      if (g.s8(BLOW.current) === c && g.u8(BLOW.pageShown)) g.call('page.redraw');
      return;
    case 12:                                                         // haste ends
      g.w16(m + 0x14b, g.u16(m + 0x14b) & 0xfffe);
      g.call('print', 0x5d31);
      return;
    default: g.call('skip:what runs out on a member (a spell or a potion)');
  }
}

/** 0x283F5: what is due for a member happens; the member's timer then waits for the next, or stops */
export function runCharTimers(g: Game2, c: number): void {
  for (let i = 0; i < SLOTS; i++) {
    const at = g.u32(due(c, i));
    if (!at || at > g.u32(CLOCK)) continue;
    g.w32(due(c, i), 0);
    const what = g.s8(code(c, i));
    if (what < 0) g.call('spell.end', -what, c, 1);
    else expire(g, c, what);
  }
  rearm(g, c, false);
}

/** the member's timer waits for the next thing due, or stops; `count` also starts its wait from now */
function rearm(g: Game2, c: number, count: boolean): void {
  let next = 0xffffffff;
  for (let i = 0; i < SLOTS; i++) { const at = g.u32(due(c, i)); if (at && at < next) next = at; }
  const t = timerOf(c);
  if (next !== 0xffffffff) g.w32(t + 4, (next - g.u32(CLOCK)) >>> 0);
  else g.w32(t + 4, next);
  if (next === 0xffffffff) setTimer(g, t, 0);
  else if (count) setTimer(g, t, 1);
}

/** 0x288E6: what a member was waiting for under `what` is forgotten, and 0x287E5 sets every member's timer anew */
export function dropTimer(g: Game2, c: number, what: number): void {
  for (let i = 0; i < SLOTS; i++) if (g.s8(code(c, i)) === what) { g.w8(code(c, i), 0); g.w32(due(c, i), 0); }
  rearmTimers(g);
}

/** 0x287E5: every member's timer is set for what is due next */
export function rearmTimers(g: Game2): void {
  for (let m = 0; m < 6; m++) if (present(g, m, 1)) rearm(g, m, true);
}

/** 0x2813F, for the members: every one of their timers whose time has come */
export function runMemberTimers(g: Game2, clock: number): void {
  for (let c = 0; c < 6; c++) {
    const t = timerOf(c);
    if (!g.u8(t + 0xf) || g.u32(t + 8) >= clock) continue;
    runCharTimers(g, c);
    if (g.u8(t + 0xf)) g.w32(t + 8, (clock + g.u32(t + 4)) >>> 0);
  }
}

export const TOUCH: Record<number, { say: number; save: number; delay: number; what: number }> = {
  2: { say: 0x317d, save: 0, delay: 1, what: 8 },                  // poison
  4: { say: 0x3186, save: 2, delay: 5, what: 9 },                  // paralysis
  8: { say: 0x3190, save: 2, delay: 0, what: 0 },                  // stone
};

/** 0x20B26: a monster's special touch: `mask` is the bit of the member's flags it sets */
export function special(g: Game2, c: number, mask: number, save = TOUCH[mask]!.save): void {
  const m = memberAt(c), touch = TOUCH[mask]!;
  if (g.u8(m + 1) & mask) return;
  if (!present(g, c, 3)) return;
  if (save !== 5 && saves(g, c, save, 1)) return;
  if (mask & 8) { clearMember(g, c); g.w8(m + 1, (g.u8(m + 1) & 1) | 8); }
  else g.w8(m + 1, g.u8(m + 1) | mask);
  if (mask & 0xc && g.u8(BLOW.pageShown) && g.s8(BLOW.current) === c) g.call('page.close');
  if (touch.delay) charTimer(g, c, touch.delay * 0x222, touch.what, 1);
  g.call('say', 0x55cf, c);                                        // the program's line naming the member and `touch.say`
}
