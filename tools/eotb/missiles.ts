/**
 * Thrown weapons, bows and slings, and what flies (`EOB.EXE`): 1de8:0537 (throw), 05bb (launch), 0474 (the hand is
 * filled again), 1bd2:07de (a flying object is made), 2414:0285 (they move, every third tick), 0d63 / 0172 / 020f
 * (they strike and land), 1de8:02d4 / 01ff (a monster / the party is struck). Spells in flight are not made by the
 * remake. Compared with the original under Unicorn (`rules_oracle/missiles.py`); game-rules section 12.
 */
import { impact } from './spells.ts';
import { A, type Game } from './rules.ts';
import { blockList, I, invAddr, place, remove } from './items.ts';
import { damage, hits, typeRec, chr, rec, kindOf } from './combat.ts';
import { damageChar, damageMonster } from './monsters.ts';

/** ten records of 18 bytes: +0 state (1 an item), +2 just thrown, +4 block, +6 quarter, +7 direction, +8 item,
 * +0xa item type that gives the damage, +0xb thrower (-1 a monster), +0xc flags, +0xd squares left */
export const FLYING = { base: 0xdd2c, size: 0x12, count: 10 } as const;
const obj = (i: number) => FLYING.base + FLYING.size * i;
const s8 = (v: number) => (v << 24) >> 24;

/** 1bd2:07de: 1 when a record was free */
export function launch(g: Game, thrower: number, item: number, block: number, pos: number, dir: number, kind: number): number {
  let o = -1;
  for (let i = 0; i < FLYING.count && o === -1; i++) if (!g.u8(obj(i))) o = obj(i);
  if (o === -1) return 0;
  place(g, blockList(g, block), block, item, (pos | 4) & 0xff);
  g.w8(o, 1);
  g.w16(o + 2, 1);
  g.w8(o + 0xc, 0);
  g.w8(o + 7, dir);
  g.w8(o + 0xd, 0xc);
  g.w16(o + 4, block);
  g.w8(o + 6, pos);
  g.w16(o + 8, item);
  g.w8(o + 0xa, kind);
  g.w8(o + 0xb, thrower);
  g.w16(o + 0xe, 0);
  g.w16(o + 0x10, 0);
  g.call('sound', kind === 7 ? 0x1a : 0xb);
  return 1;
}

const take = (g: Game, head: number) => remove(g, head, 0, 0xffff);
/** the quarter a character throws from: the back rows use the middle one's */
const from = (g: Game, ch: number) => g.s8(0x1a1b + 4 * g.u16(A.dir) + (ch > 3 ? ch - 2 : ch));

/** 1de8:0474: fill an emptied hand, from the quiver when asked, else from the belt */
function refill(g: Game, ch: number, hand: number, not: number, quiver: number): void {
  const c = chr(ch);
  if (quiver && g.u16(c + 0x97)) { g.w16(invAddr(ch, hand), take(g, c + 0x97)); return; }
  for (let slot = 0x18; slot >= 0x16; slot--) {
    const item = g.u16(invAddr(ch, slot));
    if (!item || (kindOf(g, item) === not && not !== -1)) continue;
    g.w16(invAddr(ch, hand), item);
    g.w16(invAddr(ch, slot), 0);
    return;
  }
}

/** 1de8:0537 */
export function throwItem(g: Game, ch: number, hand: number, item: number): number {
  if (!launch(g, ch, item, g.u16(A.party), from(g, ch), g.u16(A.dir), kindOf(g, item))) return 0;
  g.call('sound', 0xb);
  g.w16(invAddr(ch, hand), 0);
  refill(g, ch, hand, -1, 0);
  g.w8(A.redraw, 1);
  return 0;
}

/** 1de8:05bb: a launcher sends its ammunition; -4 when there is none */
export function shoot(g: Game, ch: number, launcher: number): number {
  const kind = kindOf(g, launcher), want = g.s8(0x552f + kind), c = chr(ch);
  let got = 0;
  if (want === 0x10) {                                  // arrows: a hand, then the quiver
    for (const hand of [0, 1]) {
      const it = g.u16(invAddr(ch, hand));
      if (it && kindOf(g, it) === 0x10) { g.w16(invAddr(ch, hand), 0); got = it; break; }
    }
    if (!got && g.u16(c + 0x97)) got = take(g, c + 0x97);
  } else {
    for (let slot = 0; slot < 27; slot++) {
      const it = g.u16(invAddr(ch, slot));
      if (kindOf(g, it) !== want) continue;
      got = it;
      g.w16(invAddr(ch, slot), 0);
      if (slot < 2) g.call('char.redraw', ch);
      break;
    }
  }
  if (!got) return -4;
  if (launch(g, ch, got, g.u16(A.party), from(g, ch), g.u16(A.dir), kind)) {
    g.call('sound', kind === 7 ? 0x1a : 0xb);
    g.w8(A.redraw, 1);
  }
  return 0;
}

const ranged = (g: Game, kind: number) => { const use = g.u16(typeRec(g, kind) + 0xe) & 0x7f; return use === 2 || use === 3; };
const standing = (g: Game, ch: number) => !!(g.u8(chr(ch) + 1) & 1);

/** 1de8:02d4: a flying thing meets monster `m` */
function strikeMonster(g: Game, o: number, m: number): boolean {
  const item = g.u16(o + 8), kind = g.s8(o + 0xa), by = g.s8(o + 0xb);
  if (by !== -1 && !hits(g, by, m, item, 0)) return false;
  damageMonster(g, A.monsters + 0x1c * m, ranged(g, kind) ? damage(g, by, m, item, kind, false) : 1);
  return true;
}

/** 1de8:01ff: it meets the party */
function strikeParty(g: Game, o: number): boolean {
  const item = g.u16(o + 8), kind = g.s8(o + 0xa);
  let ch = g.s8(0x1a2b + 4 * g.u16(A.dir) + (g.u8(rec(item) + 5) & 3));
  const dmg = ranged(g, kind) ? damage(g, -1, -1, item, kind, false) : 1;
  if ((standing(g, 5) || standing(g, 6)) && ((g.roll(1, 2, -1) << 16) >> 16)) ch = s8(ch + 2);
  if (!standing(g, ch)) return false;
  damageChar(g, ch, dmg);
  return true;
}

/** 2414:0172 */
function strikes(g: Game, o: number, block: number, pos: number): boolean {
  if (g.u16(o + 2)) return false;                       // not in the tick it was thrown
  if (g.u8(o) === 2) return impact(g, o);               // a spell: the routine its record names
  if (g.u8(g.block(block) + 4) & 7) {
    for (let i = 0; i < 30; i++) {
      const m = A.monsters + 0x1c * i;
      if (g.u16(m + 2) !== block || (g.s8(m + 4) !== pos && g.u8(m + 4) !== 4)) continue;
      if (strikeMonster(g, o, i)) return true;
    }
    return false;
  }
  return block === g.u16(A.party) && strikeParty(g, o);
}

/** 2414:020f: the record ends; an item stays where it is */
function finish(g: Game, o: number): void {
  if (g.u8(o) === 1) {
    const p = rec(g.u16(o + 8)) + 5;
    g.w8(p, g.u8(p) & 3);
    g.call('script', g.u16(o + 4), 4);
    g.call('sound.door', 0x12);
  }
  g.w8(o, 0);
  g.w8(o + 0xd, 0);
  g.w8(o + 7, 0);
  g.w16(o + 4, 0);
  g.w8(o + 0xb, 0);
  g.w8(o + 0xa, 0);
  g.w16(o + 8, 0);
}

/** 2414:003e: to the next place, if nothing solid is there */
function advance(g: Game, o: number, block: number, pos: number): boolean {
  const flags = g.u8(A.wallFlags + g.s8(g.block(block) + s8(g.u8(o + 7) ^ 2)));
  const item = g.u16(o + 8), flying = g.u8(o) === 1;
  if (flying) {
    const small = g.s8(I.iconSize + g.s8(rec(item) + 3)) >= 0xf;
    if (!(flags & 1 || g.u16(o + 2) || (flags & 2 && small))) {
      g.w16(A.clickFlags, 0x10);
      g.call('wall.hit', block, g.s8(o + 7));
      return false;
    }
    remove(g, blockList(g, g.u16(o + 4)), 0, item);
    place(g, blockList(g, block), block, item, (pos | 4) & 0xff);
  } else if (!(flags & 1) && g.u16(o + 4) !== block) {   // a spell stops at any face without flag 1
    g.w16(A.clickFlags, 1);
    g.call('wall.hit', block, g.s8(o + 7));
    return false;
  }
  g.w16(o + 4, block);
  g.w8(o + 6, pos);
  if (flying || g.u8(o + 0xd) !== 0xff) g.w8(o + 0xd, g.u8(o + 0xd) - 1);
  return true;
}

/** 2414:0285: the timer of the flying things */
export function flyingStep(g: Game): void {
  for (let i = 0; i < FLYING.count; i++) {
    const o = obj(i);
    if (!g.u8(o)) continue;
    let done = !g.u8(o + 0xd);
    const t = g.u8(0x5cab + 4 * g.s8(o + 7) + (g.u8(o + 6) & 3));
    const next = t & 0x80;
    let block: number, pos = t;
    if (next) { pos = t & 3; block = (g.u16(o + 4) + g.s8(0x1790 + g.s8(o + 7))) & 0x3ff; g.w16(o + 2, 0); } else block = g.u16(o + 4);
    if (advance(g, o, block, pos)) {
      if (next) g.call('script', block, 0x10);
      if (strikes(g, o, block, pos)) done = true;
    } else {
      if (g.u8(o + 0xc) & 0x20 && !strikes(g, o, g.u16(o + 4), g.s8(o + 6))) g.call('spell.impact', o, g.dsSeg);
      done = true;
    }
    if (done) finish(g, o);
    g.w8(A.redraw, 1);
  }
}

/** 2414:0d63: after the monsters moved, what now stands in the way is struck */
export function flyingUpdate(g: Game): void {
  for (let i = 0; i < FLYING.count; i++) {
    const o = obj(i);
    if (g.u8(o) && strikes(g, o, g.u16(o + 4), g.s8(o + 6))) finish(g, o);
  }
}
