/**
 * Casting in `START.EXE`: the spell book on the panel, the cast routine (0x2252E), a spell's effect (0x227BC) and its
 * end (0x21A8D), for the spells that act at once on the party or a member. Compared with the program under Unicorn
 * (`rules_oracle/spells.py`); docs/eotb2/dosvga/game-rules.md section 25. The spell table, the timers' numbers and
 * every string are read from the user's executable; messages are passed on as the places of the program's strings.
 */
import { memberAt, present, recalcArmor, levelOf } from './party.ts';
import { clearMember, heal } from './member.ts';
import { charTimer, dropTimer, rearmTimers } from './timers.ts';
import { launchSpell } from './burst.ts';
import { spendThing, thingDone } from './use.ts';
import { burningHands, coneOfCold, conjure, fear, onOne, turnUndead, wallOfForce, touch, unconjure } from './near.ts';
import { B, type Game2 } from './remake/rules.ts';

export type Far = (segment: number, offset: number) => number;

/** the data segment: the book's state, the lists' names, the party's effects and where a missile would leave from */
export const BOOK = { open: 0xe441, member: 0xd0b0, priest: 0xe4c6, level: 0xcd16, line: 0x936a, page: 0xd0ab, spell: 0xdf2a,
  target: 0xcbc2, fromThing: 0x71c8, party: 0x6ddc, missile: 0xe440, spellWall: 0x2342, mageNames: 0x1fe1, priestNames: 0x2065,
  abort: 0xdf38, asking: 0xcd18, dexArmor: 0x32e8 } as const;
/** a member's record: the spell lists (ten places a level) and the book's place, kept per member */
export const M = { name: 2, hp: 0x1b, hpMax: 0x1d, ac: 0x1f, dex: 0x15, hands: 0x20, race: 0x21, food: 0x25, level: 0x26,
  mageList: 0x39, priestList: 0x89, items: 0xdd, shield: 0x145, aid: 0x148, effects: 0x149, tab: 0x151, row: 0x150, scroll: 0x152 } as const;
/** a priest's spell `n` is number `n + 33` in the program's table of 25-byte entries */
export const PRIEST = 33;
const TABLE = 0x29a6, SIZE = 25, TURNING = 62, UNSEEN = 10, WAIT = 0x48, WAIT_KIND = 11, ASKED = 0x800;
/** the program's strings used here (data segment) */
export const SAY = { cast: 0x5817, onTarget: 0x5825, hasIt: 0x582a, partyHasIt: 0x5859, wears: 0x574e, choose: 0x571d, abort: 0x573d,
  nothing: 0x5711, armor: 0x58e2, aid: 0x5966,
  tooFar: 0x577e, noOne: 0x5766, noStone: 0x594c, noShock: 0x5912, noTouch: 0x5929, noBlade: 0x5997,
  handsFull: 0x57bd, armed: 0x57e8 } as const;

/** entry flags */
export const F = { member: 1, armor: 2, party: 4, timed: 8, notTwice: 0x10, ask: 0x20, redrawAll: 0x40, partyNotTwice: 0x50,
  eachMember: 0x200, weapon: 0x400, evenDown: 0x800 } as const;

export interface Entry { n: number; name: number; flags: number; timer: { a: number; b: number; c: number; reuse: number } | null; sound: number; mask: number }
export function entry(far: Far, n: number): Entry {
  const b = (o: number) => far(TABLE, SIZE * n + o), w = (o: number) => b(o) | (b(o + 1) << 8);
  const at = w(10), seg = w(12);
  const rec = (o: number) => ((far(seg, at + o) | (far(seg, at + o + 1) << 8)) << 16) >> 16;
  return { n, name: w(0), flags: w(8), sound: b(18), mask: (w(19) | (w(21) << 16)) >>> 0,
    timer: seg ? { a: rec(0), b: rec(2), c: rec(4), reuse: rec(6) } : null };
}
/** where the spell's name is kept (the data segment), as the book and the messages take it */
export const nameAt = (g: Game2, priest: boolean, n: number) => g.u16(((priest ? BOOK.priestNames : BOOK.mageNames) + 4 * n) & 0xffff);

/**
 * The spells that are ported. A handler returns nothing; setting DS:DF38 stops the cast, as the program's do.
 * `t` is the member the spell is on (DS:CBC2), `c` the caster's page (DS:D0B0)
 */
type Handler = (g: Game2, t: number, c: number, far: Far) => void;
const none: Handler = () => {};
const flags = (g: Game2, t: number) => g.u8(memberAt(t) + 1);
const nothing = (g: Game2) => g.call('spell.say', SAY.nothing);
/** dispel magic: nobody keeps anything */
const dispel: Handler = g => { for (let c = 0; c < 6; c++) if (present(g, c, 1)) clearMember(g, c); rearmTimers(g); };
const healing = (count: number, sides: number, add: number): Handler => (g, t) => heal(g, t, g.roll(count, sides, add));
const cureCurse: Handler = (g, t) => {
  // things worn or carried that are cursed (0x20 of +2), the sixteenth slot and the conjured weapons apart
  for (let s = 0; s < 27; s++) {
    if (s === 16) continue;
    const item = g.u16(memberAt(t) + M.items + 2 * s);
    if (!item) continue;
    const at = (0x71cc + 14 * item) & 0xffff, f = g.u8(at);
    if (f & 0x20 && !(item >= 11 && item <= 17)) g.w8(at, (f & 0xdf) | 0x40);
  }
};
const aid: Handler = (g, t, _, far) => {
  const m = memberAt(t);
  if (present(g, t, 3)) {
    if (g.s8(m + M.aid) <= 0) {
      const points = g.roll(1, 8, 0);
      g.w8(m + M.aid, points);
      g.w16(m + M.hp, g.u16(m + M.hp) + points);
      g.w16(m + M.effects, g.u16(m + M.effects) | 0x1000);
      return;
    }
    // a second aid: said, and the first one is taken away again
    g.call('spell.say', SAY.aid, (m + M.name) & 0xffff);
    g.call('sound', 0x4f);
  } else nothing(g);
  endSpell(g, far, PRIEST + 6, t, false);
  dropTimer(g, t, -(PRIEST + 6));
};
/** 0x20EC1: a member's timer for spell `n`: `b` ticks times `a + c * level` */
function spellTimer(g: Game2, spell: number, a: number, b: number, c: number, reuse: number): void {
  const level = levelOf(g, g.s8(BOOK.member), g.u8(BOOK.priest) === 1);
  charTimer(g, g.s8(BOOK.target), Math.imul(b, a + c * level) >>> 0, -spell & 0xff, reuse);
}

/** the spells that fly: from the party's square, in the quarter of the caster's place, the way the party looks */
const flies = (index: number): Handler => (g, _t, c) => launchSpell(g, c, index, g.u16(B.party), g.u8(BOOK.missile), g.u16(B.dir));
export const HANDLERS: Record<number, Handler> = {
  1: (g, t, c) => {                                                  // armor
    const m = memberAt(t);
    g.w8(m + M.shield, levelOf(g, c, false) + 8);
    const bare = g.u16(BOOK.dexArmor + 2 * g.s8(m + M.dex)) + 6;
    if (g.s8(m + M.ac) > ((bare << 16) >> 16)) return;                // worn armour as good already
    g.call('spell.say', SAY.armor, (m + M.name) & 0xffff);
  },
  3: none, 5: none, 7: none,                                         // detect magic, shield, blur
  9: (g, t) => {                                                     // identify what the hands hold
    for (let h = 0; h < 2; h++) {
      const item = g.u16(memberAt(t) + M.items + 2 * h), at = (0x71cc + 14 * item) & 0xffff;
      if (item) g.w8(at, g.u8(at) | 0x40);
    }
  },
  4: flies(0), 11: flies(1), 13: flies(2), 15: flies(3), 17: flies(4), 20: flies(5), 24: flies(6),
  [PRIEST + 8]: flies(3), [PRIEST + 21]: flies(7),
  2: (g, _t, c, far) => burningHands(g, far, c),
  6: (g, t, c) => conjure(g, 6, t, c), 18: (g, t, c) => conjure(g, 18, t, c), [PRIEST + 7]: (g, t, c) => conjure(g, PRIEST + 7, t, c),
  19: g => fear(g), 23: (g, _t, c) => coneOfCold(g, c),
  26: (g, _t, c) => onOne(g, 26, c), 27: (g, _t, c) => onOne(g, 27, c), 30: (g, _t, c) => onOne(g, 30, c), 31: (g, _t, c) => onOne(g, 31, c),
  [PRIEST + 23]: (g, _t, c) => onOne(g, 30, c),
  25: (g, _t, c) => wallOfForce(g, c), [PRIEST + 29]: (g, _t, c) => turnUndead(g, c),
  [PRIEST + 2]: (g, _t, c) => touch(g, c, 1, 8, 0), [PRIEST + 15]: (g, _t, c) => touch(g, c, 2, 8, 1),
  [PRIEST + 19]: (g, _t, c) => touch(g, c, 3, 8, 3), [PRIEST + 25]: (g, _t, c) => touch(g, c, -1, -1, -1),
  10: none,                                                          // invisibility
  12: dispel,
  14: none, 16: none, 21: none,                                      // haste, invisibility 10', improved invisibility
  22: cureCurse,
  28: (g, t) => { if (flags(g, t) & 8) g.w8(memberAt(t) + 1, flags(g, t) & 0xf7); else nothing(g); },
  [PRIEST + 1]: none,                                                // bless
  [PRIEST + 3]: healing(1, 8, 0),
  [PRIEST + 4]: none, [PRIEST + 5]: none,                            // detect magic, protection from evil
  [PRIEST + 6]: aid,
  [PRIEST + 9]: (g, t, c) => {                                       // slow poison
    if (!(flags(g, t) & 2)) { nothing(g); return; }
    const m = memberAt(t);
    g.w16(m + M.effects, g.u16(m + M.effects) | 0x2000);
    spellTimer(g, g.s8(BOOK.spell), 1, 0x7ff8, levelOf(g, c, true), 1);
  },
  [PRIEST + 10]: g => { for (let c = 0; c < 6; c++) if (present(g, c, 3)) g.w8(memberAt(c) + M.food, 100); },
  [PRIEST + 11]: dispel,
  [PRIEST + 12]: none, [PRIEST + 13]: none,                          // magical vestment, prayer
  [PRIEST + 14]: g => {                                              // remove paralysis, four of the party
    let left = 4;
    for (let c = 0; c < 6; c++) if (flags(g, c) & 4 && left) { g.w8(memberAt(c) + 1, flags(g, c) & 0xfb); left--; }
  },
  [PRIEST + 16]: healing(2, 8, 1),
  [PRIEST + 17]: (g, t) => {                                         // neutralize poison (0x20E7F)
    if (!(flags(g, t) & 2)) { nothing(g); return; }
    const m = memberAt(t);
    g.w8(m + 1, flags(g, t) & 0xfd);
    g.w16(m + M.effects, g.u16(m + M.effects) & 0xdfff);
    dropTimer(g, t, -34);                                            // (34 is bless's number; the program's)
    g.call('char.redraw', t);
  },
  [PRIEST + 18]: none,                                               // protection from evil, 10'
  [PRIEST + 20]: healing(3, 8, 3),
  [PRIEST + 22]: (g, t) => {                                         // raise dead: not for elves
    const m = memberAt(t);
    if (g.s16(m + M.hp) === -10 && (g.s8(m + M.race) >> 1) !== 1) g.w16(m + M.hp, 1);
    else nothing(g);
  },
  [PRIEST + 26]: (g, t) => {                                         // heal
    const missing = ((g.u16(memberAt(t) + M.hpMax) - g.u16(memberAt(t) + M.hp)) << 16) >> 16;
    if (missing > 0) heal(g, t, missing); else nothing(g);
  },
  [PRIEST + 28]: (g, t, c) => heal(g, t, 2 * g.s8(memberAt(c) + M.level)),   // lay on hands
  [PRIEST + 31]: none,                                               // mystic defense
};
/** what a spell's end does beyond taking its marks away */
export const ENDS: Record<number, (g: Game2, c: number) => void> = {
  6: unconjure, [PRIEST + 7]: unconjure,
  18: (g, c) => {                                                   // the points it lent go
    const m = memberAt(c);
    if (g.s16(m + M.hp) > g.s16(m + M.hpMax)) g.w16(m + M.hp, g.u16(m + M.hpMax));
    unconjure(g, c);
  },
  [PRIEST + 6]: (g, c) => {                                          // aid: its points go
    const m = memberAt(c);
    g.w16(m + M.hp, g.u16(m + M.hp) - g.s8(m + M.aid));
    g.w8(m + M.aid, 0);
    g.w16(m + M.effects, g.u16(m + M.effects) & 0xefff);
  },
  [PRIEST + 9]: (g, c) => g.w16(memberAt(c) + M.effects, g.u16(memberAt(c) + M.effects) & 0xdfff),
};
export const ported = (n: number) => n in HANDLERS;

const effects = (g: Game2, c: number) => g.u32(memberAt(c) + M.effects);
const mark = (g: Game2, c: number, mask: number, on: boolean) => g.w32(memberAt(c) + M.effects, (on ? effects(g, c) | mask : effects(g, c) & ~mask) >>> 0);
const markParty = (g: Game2, mask: number, on: boolean) => g.w32(BOOK.party, (on ? g.u32(BOOK.party) | mask : g.u32(BOOK.party) & ~mask) >>> 0);
function markAll(g: Game2, e: Entry, on: boolean): void {
  for (let c = 0; c < 6; c++) if (present(g, c, 1) && (present(g, c, 2) || e.flags & F.evenDown)) mark(g, c, e.mask, on);
}

/** 0x21A8D: spell `n` is over for member `c`; `said` for one that wears off (not one dispelled) */
export function endSpell(g: Game2, far: Far, n: number, c: number, said: boolean): void {
  const e = entry(far, n);
  if (said) g.call('spell.say', SAY.wears, (memberAt(c) + M.name) & 0xffff, e.name);
  ENDS[n]?.(g, c);
  if (e.flags & F.member) mark(g, c, e.mask, false);
  if (e.flags & F.party) markParty(g, e.mask, false);
  if (e.flags & F.eachMember) markAll(g, e, false);
  if (e.flags & F.armor) recalcArmor(g, g.s8(BOOK.target));          // (the last spell's member, not this one: the program's)
  if (said && e.flags & 0x20e0) g.call('char.redraw', c);
}

/** 0x227BC: spell `n` takes hold, on the member at DS:CBC2 */
export function effect(g: Game2, far: Far, n: number): void {
  const e = entry(far, n), t = g.s8(BOOK.target), c = g.s8(BOOK.member), m = memberAt(t);
  g.effectNumber = n;
  g.call('sound', e.sound);
  if (e.flags & F.ask) g.call('spell.say', SAY.onTarget, (m + M.name) & 0xffff);
  let held = false;
  if (e.flags & 0x30 && effects(g, t) & e.mask) { g.call('spell.say', SAY.hasIt, (m + M.name) & 0xffff, e.name); held = true; }
  else if (e.flags & F.partyNotTwice && g.u32(BOOK.party) & e.mask) { g.call('spell.say', SAY.partyHasIt, e.name); held = true; }
  if (!held) {
    if (e.flags & F.timed && e.timer) spellTimer(g, n, e.timer.a, e.timer.b, e.timer.c, e.timer.reuse);
    g.w8(BOOK.abort, 0);
    HANDLERS[n]?.(g, t, c, far);
    if (g.u8(BOOK.abort)) return;
    if (e.flags & F.member) mark(g, t, e.mask, true);
    if (e.flags & F.party) markParty(g, e.mask, true);
    if (e.flags & F.eachMember) markAll(g, e, true);
    if (e.flags & F.armor) recalcArmor(g, t);
    if (e.flags & 0x20a0) g.call('char.redraw', t);
  }
  // a thing's cast ends with its hand busy; else the caster's hands wait 72 ticks before the next
  if (g.u16(BOOK.fromThing)) thingDone(g);
  else {
    g.w8(memberAt(c) + M.hands, g.u8(memberAt(c) + M.hands) | 4);
    charTimer(g, c, WAIT, WAIT_KIND, 1);
  }
  g.w16(BOOK.asking, n);
  g.call('script', g.u16(0x6dd2), ASKED);
  g.w16(BOOK.asking, 0);
}

const listAt = (g: Game2) => memberAt(g.s8(BOOK.member)) + (g.u8(BOOK.priest) ? M.priestList : M.mageList) + 10 * g.s8(BOOK.level);

/** what a cast from the book uses up: the marked place's spell, which joins those waiting for a rest */
function spend(g: Game2): void {
  const list = listAt(g), at = g.s8(BOOK.line) + g.s8(BOOK.page), was = g.s8(list + at);
  if (at < 8) g.d.copyWithin(list + at, list + at + 1, list + 9);
  g.w8(list + 8, -was);
  if (g.s8(list + g.s8(BOOK.line) + g.s8(BOOK.page)) > 0) return;
  g.w8(BOOK.line, g.u8(BOOK.line) - 1);
  if (g.s8(BOOK.line) === -1 && g.u8(BOOK.page)) { g.w8(BOOK.page, 0); g.w8(BOOK.line, 5); }
  else if (g.s8(BOOK.line) === -1) g.w8(BOOK.line, 6);
}

/**
 * 0x2252E: the page's member casts spell `n` from the book. A spell that is not ported says so and nothing is used.
 * A spell for one member stops to ask which (the answer goes to `chooseTarget`); returns whether it is asking
 */
export function castSpell(g: Game2, far: Far, n: number, hand = -1): boolean {
  const c = g.s8(BOOK.member), e = entry(far, n);
  g.w8(BOOK.spell, n);
  if (!ported(n)) { g.call('skip:this spell (it is not used up)'); return false; }
  if (e.flags & 0x100 && effects(g, c) & 0x40) endSpell(g, far, UNSEEN, c, true);
  g.w8(BOOK.missile, g.u8(BOOK.spellWall + 4 * g.u16(0x6dd4) + (c <= 3 ? c : c - 2)));
  if (e.flags & F.weapon) {
    const held = [0, 1].map(h => g.u16(memberAt(c) + M.items + 2 * h));
    if (held[0] && held[1]) { g.call('spell.say', SAY.handsFull); return false; }
    if (held.some(i => i >= 11 && i <= 17)) { g.call('spell.say', SAY.armed); return false; }
  }
  if (n !== TURNING && !g.u16(BOOK.fromThing)) spend(g);
  if (hand !== -1) spendThing(g, c, hand);
  g.call('spell.say', SAY.cast, (memberAt(c) + M.name) & 0xffff, e.name);
  if (e.flags & F.ask) { g.call('spell.say', SAY.choose); return true; }
  g.w8(BOOK.target, c);
  effect(g, far, n);
  return false;
}

/**
 * 0x215FF: a member (0 to 5) is chosen for the spell waiting, or nobody (-1: the spell stays spent). Returns whether
 * it is still asking, which it is after a place nobody stands in
 */
export function chooseTarget(g: Game2, far: Far, who: number): boolean {
  g.w8(BOOK.target, who);
  if (who < 0) {
    g.call('spell.say', SAY.abort);
    if (g.u16(BOOK.fromThing)) thingDone(g);
    return false;
  }
  if (!(g.u8(memberAt(who) + 1) & 1)) return true;
  effect(g, far, g.s8(BOOK.spell));
  return false;
}

// ---- the book itself ----
const spellAt = (g: Game2, i: number) => g.s8(listAt(g) + i);
/** the place the book was at, kept in the member's record */
function keep(g: Game2, what: ('tab' | 'row' | 'scroll')[]): void {
  const m = memberAt(g.s8(BOOK.member));
  for (const w of what) g.w8(m + M[w], g.u8(w === 'tab' ? BOOK.level : w === 'row' ? BOOK.line : BOOK.page));
}

/** 0x21D16: member `c` opens the mage's book or the priest's symbol, at the place last left */
export function openBook(g: Game2, c: number, priest: boolean): void {
  const m = memberAt(c);
  g.w8(BOOK.level, g.u8(m + M.tab));
  g.w8(BOOK.line, g.u8(m + M.row));
  g.w8(BOOK.page, g.u8(m + M.scroll));
  g.w8(BOOK.member, c);
  g.w8(BOOK.priest, priest ? 1 : 0);
  if (spellAt(g, g.s8(BOOK.page) + g.s8(BOOK.line)) <= 0) {
    g.w8(BOOK.line, 0);
    while (g.s8(BOOK.line) < 10) {
      if (spellAt(g, g.s8(BOOK.line)) > 0) {
        if (g.s8(BOOK.line) > 5) { g.w8(BOOK.page, 6); g.w8(BOOK.line, g.u8(BOOK.line) - 6); }
        break;
      }
      g.w8(BOOK.line, g.u8(BOOK.line) + 1);
    }
    if (g.s8(BOOK.line) === 10) { g.w8(BOOK.page, 0); g.w8(BOOK.line, 6); }
  }
  g.w8(BOOK.open, 1);
}

/** 0x222C7 */
export const closeBook = (g: Game2): void => g.w8(BOOK.open, 0);

/** 0x22326: a level's tab (0 to 5) */
export function bookTab(g: Game2, level: number): void {
  g.w8(BOOK.level, level);
  g.w8(BOOK.page, 0);
  g.w8(BOOK.line, 0);
  while (g.s8(BOOK.line) < 6 && spellAt(g, g.s8(BOOK.line)) <= 0) g.w8(BOOK.line, g.u8(BOOK.line) + 1);
  keep(g, ['tab', 'row', 'scroll']);
}

/** 0x22428: the six lines shown change for the next, where there are more */
export function bookPage(g: Game2): void {
  if (spellAt(g, 6) > 0 || g.s8(BOOK.page) === 6) { g.w8(BOOK.page, g.u8(BOOK.page) ^ 6); g.w8(BOOK.line, 0); }
  keep(g, ['scroll', 'row']);
}

/**
 * 0x22AD1 for the lines a pointer presses (0 to 5) and the key that casts the marked one (7). Returns whether a spell
 * is now asking for its member
 */
export function bookLine(g: Game2, far: Far, arg: number): boolean {
  const page = g.s8(BOOK.page);
  if (arg !== 7 && spellAt(g, page + arg) <= 0) { keep(g, ['row', 'scroll']); return false; }
  if (arg < 6 && page + arg < 9) g.w8(BOOK.line, arg);
  else if (arg !== 7) return false;
  let asking = false;
  if (g.s8(BOOK.line) < 6 && page + g.s8(BOOK.line) < 9) {
    if (g.u8(memberAt(g.s8(BOOK.member)) + M.hands) & 4) return false;
    asking = castSpell(g, far, spellAt(g, page + g.s8(BOOK.line)) + (g.u8(BOOK.priest) === 1 ? PRIEST : 0));
  } else if (g.s8(BOOK.line) === 6 && arg === 7) closeBook(g);
  keep(g, ['row', 'scroll']);
  return asking;
}
