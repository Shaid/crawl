/**
 * Potions and food, healing, poison and paralysis (`EOB.EXE`): 1bd2:0d2d (potion), 1acd:07e0 (eat), 1de8:0adb (heal),
 * 1de8:101a (a status, unless saved against), 1d1c:059b with 1a72:0006 (saving throw). Compared with the original
 * under Unicorn (`rules_oracle/missiles.py`); game-rules section 12.
 */
import { type Game } from './rules.ts';
import { deleteHand, handItem, setHand } from './items.ts';
import { chr, rec, kindOf } from './combat.ts';

const s8 = (v: number) => (v << 24) >> 24;
/** 2414:05ed, through the host (chars.ts `charTimer`) */
const later = (g: Game, ch: number, delay: number, what: number) => { g.call('char.timer', ch, delay & 0xffff, (delay >>> 16) & 0xffff, what, 1); };
const fit = (g: Game, ch: number) => !!(g.u8(chr(ch) + 1) & 1) && g.s8(chr(ch) + 0x1b) > -10;

/** 1a72:0006: what a class of a level must roll to save against `kind` */
export function saveNeeded(g: Game, cls: number, level: number, kind: number): number {
  const top = g.s8(0x341e + cls);
  const l = top >= level ? level : top;
  const row = s8(Math.trunc(l / g.s8(0x3424 + cls)) + g.s8(0x342a + cls) * kind);
  return g.s8((g.u16(0x3406 + 4 * cls) + row) & 0xffff);
}

/** 1d1c:059b: true when saved */
export function saves(g: Game, ch: number, kind: number): boolean {
  const c = chr(ch);
  let cls = g.s8(0x35d4 + 4 * g.s8(c + 0x20));
  if (cls === 4 || cls === 5) cls = 0;
  let need = saveNeeded(g, cls, g.s8(c + 0x24), s8(kind));
  // the record's byte 0x1f doubled, as compiled: only 4 can ever match (3 and 5 cannot)
  const race = g.s8(c + 0x1f) * 2;
  const bonus = () => g.s8(0x54f6 + g.s8(c + 0x17));
  if ((race === 3 || race === 5) && (kind === 4 || kind === 0 || kind === 1)) need -= bonus();
  if (race === 4 && (kind === 4 || kind === 1)) need -= bonus();
  return ((g.roll(1, 20, 0) << 16) >> 16) >= need;
}

/** 1de8:101a: `mask` in the flag byte for `rounds` x 0x222 ticks (timer code `what`), unless saved against */
export function status(g: Game, ch: number, mask: number, text: number, kind: number, rounds: number, what: number, keep: number): void {
  const c = chr(ch);
  if (mask & g.u8(c + 1) && keep) return;
  if (saves(g, ch, kind)) return;
  g.w8(c + 1, g.u8(c + 1) | mask);
  later(g, ch, ((rounds << 16) >> 16) * 0x222, what);
  g.call('status.shown', ch, mask, text);
}

/** 1de8:0adb */
export function heal(g: Game, ch: number, amount: number): void {
  if (!fit(g, ch)) return;
  const c = chr(ch);
  g.w8(c + 0x1b, g.s8(c + 0x1b) + amount > g.s8(c + 0x1c) ? g.u8(c + 0x1c) : g.u8(c + 0x1b) + amount);
  g.call('char.redraw', ch);
}

/** 1bd2:0d2d: drink what the hand holds */
export function drink(g: Game, ch: number, hand: number): void {
  const c = chr(ch), v = deleteHand(g, ch, hand);       // 1bd2:0106: the bottle is gone
  g.call('sound', 0xa);
  const flash = () => g.call('char.flash', ch);
  const roll = (n: number, sides: number, add: number) => (g.roll(n, sides, add) << 16) >> 16;
  switch (v) {
    case 1:                                              // strength 22 for a while
      flash();
      g.w8(c + 0xd, 0x16);
      g.w8(c + 0xf, 0);
      later(g, ch, (roll(1, 4, 0) + 4) * 0x222, 7);
      break;
    case 2: flash(); heal(g, ch, roll(2, 4, 2)); break;
    case 3: flash(); heal(g, ch, roll(3, 8, 3)); break;
    case 4:                                              // poison
      status(g, ch, 2, 0x39b0, 0, 1, 8, 1);
      g.w16(c + 0xe3, g.u16(c + 0xe3) & 0xff7f);
      break;
    case 5:
      flash();
      g.w8(c + 0x23, 0x64);
      if (g.u8(0xfb44)) g.call('char.redraw', ch);
      break;
    case 6: flash(); break;
    case 7: flash(); g.w16(c + 0xe3, g.u16(c + 0xe3) | 4); g.call('char.redraw', ch); break;
    case 8:                                              // poison cured
      flash();
      g.w8(c + 1, g.u8(c + 1) & 0xfd);
      g.w16(c + 0xe3, g.u16(c + 0xe3) & 0xff7f);
      g.call('timer.drop', ch, 0xffde);
      g.call('char.redraw', ch);
      break;
  }
  if (!(v === 4 && g.u8(c + 1) & 2)) g.call('potion.text', ch, v);
}

/** 1acd:07e0: eat the food on the pointer (the plate button of the inventory page) */
export function eat(g: Game, ch: number): void {
  const c = chr(ch);
  if (!(g.u8(c + 1) & 1) || g.s8(c + 0x1b) <= 0) { g.call('msg.cannotEat', ch); return; }   // 1d1c:0670(ch, 5)
  const item = handItem(g);
  const kind = kindOf(g, item);
  if (kind !== 0x1f && kind !== 0x31) { if (item) g.call('msg.notFood', ch); return; }
  if (g.u8(c + 0x23) + g.s8(rec(item) + 0xd) > 0x64) g.w8(c + 0x23, 0x64);
  else g.w8(c + 0x23, g.u8(c + 0x23) + g.u8(rec(item) + 0xd));
  g.w16(rec(item) + 6, 0xffff);
  setHand(g, 0);
  g.call('food.redraw', ch);
  g.call('sound', 9);
}