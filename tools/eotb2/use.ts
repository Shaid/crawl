/**
 * Using what a hand holds that is no weapon, in `START.EXE` (0x1DE0A, the rest of 0x1DD20): scrolls, wands and potions,
 * what casting from a thing uses up (0x22485, 0x1CCE1) and how it ends (0x20FFF). The cast itself is `spells.ts`.
 * Compared with the program under Unicorn (`rules_oracle/use.py`); docs/eotb2/dosvga/game-rules.md section 28.
 */
import { hurt } from './blow.ts';
import { heal } from './member.ts';
import { CH, H } from './items.ts';
import { memberAt, present, setHand } from './party.ts';
import { BOOK, castSpell, M, type Far } from './spells.ts';
import { charTimer, dropTimer, special } from './timers.ts';
import { B, type Game2 } from './remake/rules.ts';

/** data segment: who was at the book before the thing's cast; wands' spells by their number; readings' lines */
export const USE = { member: 0xef46, priest: 0xef4a, wands: 0x377e, lines: 0x3786, potions: 0x3720, page: 0xee3a } as const;
/** how the thing's use word tells them apart */
export const USES = { scroll: [9, 10], potion: 14, wand: 18, reading: 19, odd: 20 } as const;
const PRIEST_FROM = 0x21, ODD_SPELL = 0x37, TURN = 0x222;
const SAY = { noCharge: 0x388e, potion: 0x3880 } as const;
const item = (n: number) => B.items + 14 * n;
const held = (g: Game2, c: number, hand: number) => (hand === -1 ? g.u16(H.hand) : g.u16(memberAt(c) + CH.inventory + 2 * hand));

/** 0x1CCE1: the thing leaves the hand for good; returns its number */
export function takeHeld(g: Game2, c: number, hand: number): number {
  const at = item(held(g, c, hand)), value = g.s8(at + 0xd);
  g.w16(at + 6, 0xffff);
  if (hand === -1) g.call('item.picked', 0);
  else {
    g.w16(memberAt(c) + CH.inventory + 2 * hand, 0);
    g.call('char.redraw', c);
  }
  return value;
}

/** 0x22485: what a cast from the thing uses up: a scroll is gone, a wand loses a charge */
export function spendThing(g: Game2, c: number, hand: number): void {
  const at = item(held(g, c, hand)), type = g.s8(at + 4);
  if ([0x1a, 0x22, 0x23, 0x3a].includes(type)) takeHeld(g, c, hand);
  else if ((type === 0x30 || type === 0x3e) && g.s8(at + 0xd) !== 5) {
    if ((g.u8(at + 2) & 0x3f) === 1) takeHeld(g, c, hand);
    else g.w8(at + 2, g.u8(at + 2) - 1);
  }
}

/** 0x20FFF: a cast from a thing is over: the hand waits, the book's holder is what it was */
export function thingDone(g: Game2): void {
  g.w8(BOOK.fromThing, g.u8(BOOK.fromThing) - 1);
  const c = g.s8(BOOK.member), m = memberAt(c), hand = g.u8(BOOK.fromThing);
  g.w8(m + M.hands, g.u8(m + M.hands) ^ (1 << hand));
  charTimer(g, c, 0x12, hand + 2, 1);
  g.call('char.redraw', c);
  g.w8(BOOK.member, g.u8(USE.member));
  g.w8(BOOK.priest, g.u8(USE.priest));
  g.w16(BOOK.fromThing, 0);
}

/** 0x22A93: member `c` casts spell `n` out of what the hand holds; returns whether it asks for a member */
export function castFromThing(g: Game2, far: Far, c: number, n: number, hand: number): boolean {
  g.w16(USE.member, g.s8(BOOK.member));
  g.w16(USE.priest, g.s8(BOOK.priest));
  g.w16(BOOK.fromThing, hand + 1);
  g.w8(BOOK.member, c);
  g.w8(BOOK.priest, n > PRIEST_FROM ? 1 : 0);
  return castSpell(g, far, n, hand);
}

function drink(g: Game2, c: number, hand: number): void {
  const which = takeHeld(g, c, hand), m = memberAt(c);
  g.call('sound', 0xa);
  const forAWhile = (what: number) => charTimer(g, c, (g.roll(1, 4, 0) + 4) * TURN, what, 1);
  switch (which) {
    case 0: g.w8(m + 0xd, 0x16); g.w8(m + 0xf, 0); forAWhile(7); break;          // a giant's strength
    case 1: heal(g, c, g.roll(2, 4, 2)); break;
    case 2: heal(g, c, g.roll(3, 8, 3)); break;
    case 3: special(g, c, 2, 0); g.w16(m + M.effects, g.u16(m + M.effects) & 0xdfff); break;   // poison
    case 4: g.w8(m + M.food, 100); if (g.u8(USE.page)) g.call('char.redraw', c); break;
    case 5:                                                                      // speed
      g.w16(m + M.effects + 2, g.u16(m + M.effects + 2) | 1);
      forAWhile(12);
      g.call('sound', 0x64);
      g.call('char.redraw', c);
      break;
    case 6: g.w16(m + M.effects, g.u16(m + M.effects) | 0x40); g.call('char.redraw', c); break;   // unseen
    case 7:                                                                      // 0x20E7F: the poison is gone
      g.w8(m + 1, g.u8(m + 1) & 0xfd);
      g.w16(m + M.effects, g.u16(m + M.effects) & 0xdfff);
      dropTimer(g, c, -34);
      g.call('char.redraw', c);
      break;
  }
  if (which !== 3 || !(g.u8(m + 1) & 2)) g.call('potion.say', SAY.potion, c, which);
}

/** eating: the thing on the pointer, or with the keyboard the chosen slot of the member shown (0x1E592) */
const EAT = { keys: 0x6655, shown: 0x9317, slot: 0xe5a4, dead: 0x35c6, spoiled: 0x35e8, not: 0x361b, food: 0x1f } as const;
const chosen = (g: Game2) => (g.u8(EAT.keys) ? g.u16(memberAt(g.s8(EAT.shown)) + CH.inventory + 2 * g.s8(EAT.slot)) : g.u16(H.hand));

/** 0x1C2E1: member `c` eats it */
export function eat(g: Game2, c: number): void {
  const m = memberAt(c);
  if (!present(g, c, 5)) { g.call('spell.say', EAT.dead, (m + M.name) & 0xffff); return; }
  const n = chosen(g), at = item(n);
  if (g.u8(at + 4) !== EAT.food) { if (n) g.call('spell.say', EAT.not); return; }
  const value = g.s8(at + 0xd);
  if (value === -1) { g.call('spell.say', EAT.spoiled); return; }
  g.w8(m + M.food, g.u8(m + M.food) + value > 100 ? 100 : g.u8(m + M.food) + value);
  g.w16(at + 6, 0xffff);
  setHand(g, 0);                                                 // (the pointer is cleared, whichever it was)
  g.call('char.redraw', c);
  g.call('sound', 9);
}

/** what member `c` does with a thing of use `use` in `hand`; returns whether a spell is asking for a member */
export function useThing(g: Game2, far: Far, c: number, hand: number, use: number): boolean {
  const at = item(held(g, c, hand)), value = g.s8(at + 0xd), page = g.u8(USE.page);
  if (use === 7) { if (g.u8(EAT.keys)) eat(g, c); }
  else if (use === 9 && !page) return castFromThing(g, far, c, value, hand);
  if (use === 10 && !page) return castFromThing(g, far, c, value, hand);
  if (use === USES.potion) drink(g, c, hand);
  else if (use === USES.wand && !page) {
    if (!value) g.call('spell.say', SAY.noCharge);
    else return castFromThing(g, far, c, value === 5 ? 0x40 : g.s8(USE.wands + value), hand);
  } else if (use === USES.reading) {
    g.call('spell.say', g.u16(USE.lines + 4 * (value - 1)));
    g.call('sound', far(0x2a17, value - 1));
  } else if (use === USES.odd) {
    let asks = false;
    if (value === 1) hurt(g, c, 200);
    else asks = castFromThing(g, far, c, ODD_SPELL, hand);
    takeHeld(g, c, hand);
    return asks;
  }
  return false;
}
