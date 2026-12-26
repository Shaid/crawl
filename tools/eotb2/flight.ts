/**
 * Things in the air, in `START.EXE`: throwing (0x1FB7B), shooting (0x1FC00), the hand filled again (0x1FAB6), a thing
 * let fly (0x1D44A), its flight (timer 1: 0x27E31, 0x27BC4), what it meets (0x27CFB, a monster 0x1F8BB, the party
 * 0x1F7CC), its end (0x27DD1), the throw into the upper view (0x1BF7E) and the thrown item of script instruction -23.
 * Compared with the program under Unicorn (`rules_oracle/flight.py`); docs/eotb2/dosvga/game-rules.md section 20.
 * Records of spells in flight are stepped here; `burst.ts` makes them and says what they do.
 */
import { blockList, CH, H, make, place, remove } from './items.ts';
import { hurt } from './blow.ts';
import { M, monAt, type Run } from './monsters.ts';
import { memberAt, present } from './party.ts';
import { impact } from './burst.ts';
import { hits, hurtMonster, monsterDamage, ranged, weaponDamage } from './strike.ts';
import { B, type Game2 } from './remake/rules.ts';

/** ten records of 18 bytes: +0 state (1 an item, 2 a spell), +2 not yet out of the square it was let fly in, +4 block,
 * +6 quarter, +7 direction, +8 item, +0xa item type, +0xb thrower (-1 nobody), +0xc flags, +0xd squares left */
export const FLYING = { base: 0xcc5c, size: 0x12, count: 10 } as const;
/** data segment: ammunition a launcher takes, the quarter thrown from, who stands at a quarter and the members of a
 * place, the next quarter in a direction, the quarter of a script's throw, the sizes of pictures */
export const F = { ammo: 0x5531, from: 0x2342, place: 0x2352, members: 0x5530, next: 0x5cff, scriptFrom: 0x5a9d, sizes: 0x2590 } as const;
const obj = (i: number) => FLYING.base + FLYING.size * i;
const s8 = (v: number) => (v << 24) >> 24;
const itemAt = (i: number) => (B.items + 14 * i) & 0xffff;
const kindOf = (g: Game2, i: number) => g.s8(itemAt(i) + 4);
/** where a member keeps what a hand or a slot holds */
const slot = (c: number, s: number) => memberAt(c) + CH.inventory + 2 * s;
const quarter = (g: Game2, c: number) => g.s8(F.from + 4 * g.u16(B.dir) + (c > 3 ? c - 2 : c));
/** head of the quiver's list */
const quiverOf = (c: number) => slot(c, CH.quiver);

/** 0x1D44A: an item leaves; false when all ten records are taken */
export function launch(g: Game2, thrower: number, item: number, block: number, pos: number, dir: number, kind: number): boolean {
  let o = -1;
  for (let i = 0; i < FLYING.count && o === -1; i++) if (!g.u8(obj(i))) o = obj(i);
  if (o === -1) return false;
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
  return true;
}

const take = (g: Game2, head: number) => remove(g, head, 0, 0xffff);

/** 0x1FAB6: an emptied hand is filled from the quiver when asked, else from the belt's three places */
export function refill(g: Game2, c: number, hand: number, not: number, quiver: number): void {
  if (quiver && g.u16(quiverOf(c))) { g.w16(slot(c, hand), take(g, quiverOf(c))); return; }
  for (let s = 0x18; s >= 0x16; s--) {
    const item = g.u16(slot(c, s));
    if (!item || (kindOf(g, item) === not && not !== -1)) continue;
    g.w16(slot(c, hand), item);
    g.w16(slot(c, s), 0);
    return;
  }
}

/** 0x1FB7B */
export function throwItem(g: Game2, c: number, hand: number, item: number): void {
  if (!launch(g, c, item, g.u16(B.party), quarter(g, c), g.u16(B.dir), kindOf(g, item))) return;
  g.call('sound', 0xb);
  g.w16(slot(c, hand), 0);
  refill(g, c, hand, -1, 0);
  g.w8(B.redraw, 1);
}

/** 0x1FC00: a launcher sends its ammunition; -4 when there is none (what finds no free record is gone) */
export function shoot(g: Game2, c: number, launcher: number): number {
  const kind = kindOf(g, launcher), want = g.s8(F.ammo + kind);
  let got = 0;
  if (want === 0x10) {                                           // arrows: a hand, then the quiver
    for (const hand of [0, 1]) {
      const it = g.u16(slot(c, hand));
      if (it && kindOf(g, it) === 0x10) { g.w16(slot(c, hand), 0); got = it; break; }
    }
    if (!got && g.u16(quiverOf(c))) got = take(g, quiverOf(c));
  } else {
    for (let s = 0; s < 27; s++) {
      const it = g.u16(slot(c, s));
      if (kindOf(g, it) !== want) continue;
      got = it;
      g.w16(slot(c, s), 0);
      if (s < 2) g.call('char.redraw', c);
      break;
    }
  }
  if (!got) return -4;
  if (launch(g, c, got, g.u16(B.party), quarter(g, c), g.u16(B.dir), kind)) {
    g.call('sound', kind === 7 ? 0x1a : 0xb);
    g.w8(B.redraw, 1);
  }
  return 0;
}

/** 0x1BF7E: the current member throws what the pointer holds into the upper view; `side` 0 left, 1 right */
export function throwHand(g: Game2, side: number): void {
  const item = g.u16(H.hand);
  if (!item) return;
  const dir = g.u16(B.dir);
  if (!launch(g, g.s8(0x9317), item, g.u16(B.party), g.s8(F.from + 4 * dir + side), dir, kindOf(g, item))) return;
  g.w16(H.hand, 0);
  g.call('item.picked', 0);
  g.w8(B.redraw, 1);
}

/** script instruction -23 for an item: a new one from prototype `proto` flies from `block`, thrown by nobody */
export function scriptThrow(g: Game2, proto: number, block: number, dir: number, place4: number): void {
  const item = make(g, proto);
  if (!item) return;
  if (!launch(g, -1, item, block, g.s8(F.scriptFrom + 2 * dir + place4), dir, kindOf(g, item))) g.w16(itemAt(item) + 6, 0xffff);
}

/** 0x1F8BB: a flying thing meets monster `i`; false when it misses */
export function strikeMonster(g: Game2, o: number, i: number, run: Run): boolean {
  const item = g.u16(o + 8), by = g.s8(o + 0xb);
  if (by !== -1 && !hits(g, by, i, item, false)) return false;
  const points = monsterDamage(g, -1, i, item, by === -1 ? 0x110 : 0x910);
  if (points > 0) hurtMonster(g, i, points, run, by !== -1);
  return true;
}

/** 0x1F7CC: it meets the party, one member of a column, or both from behind */
export function strikeParty(g: Game2, o: number): boolean {
  const item = g.u16(o + 8), dir = g.u16(B.dir), heading = g.s8(o + 7);
  const at = g.s8(F.place + 4 * dir + (g.u8(itemAt(item) + 5) & 3));
  const both = (heading === dir || heading === (dir ^ 2)) && at > 2;
  let k = at * 2, hit = false;
  if (at > 2) k += (g.roll(1, 2, -1) << 16) >> 16;
  for (let n = 0; n < 2; n++) {
    const c = g.s8(F.members + k);
    k ^= 1;
    if (present(g, c, 3)) {
      // 0x20854 for a weapon: the dice are rolled even for what is no weapon, and then count one
      let points = weaponDamage(g, -1, -1, item);
      if (!ranged(g, item)) points = 1;
      if (points) hurt(g, c, points);
      hit = true;
    }
    if (at < 2 || !both) break;
  }
  return hit;
}

/** 0x27CFB: does the thing at `block`, quarter `pos`, meet anything */
function meets(g: Game2, o: number, block: number, pos: number, run: Run): boolean {
  if (g.u16(o + 2)) {                                            // still where it was let fly
    const from = g.u16(o + 4), by = g.s8(o + 0xb);
    if (!(from === g.u16(B.party) && by < 0) && !(g.u8(g.block(from) + 4) & 7 && by >= 0)) return false;
  }
  if (g.u8(o) === 2) return impact(g, g.far!, o, run) !== 0;       // the spell's own routine
  if (g.u8(g.block(block) + 4) & 7) {
    for (let i = 0; i < M.count; i++) {
      const m = monAt(i);
      if (g.u16(m + 2) !== block || (g.s8(m + 4) !== pos && g.u8(m + 4) !== 4)) continue;
      if (strikeMonster(g, o, i, run)) return true;
    }
    return false;
  }
  return block === g.u16(B.party) && strikeParty(g, o);
}

/** 0x27DD1: the record ends; an item lies where it is */
function finish(g: Game2, o: number, run: Run): void {
  if (g.u8(o) === 1) {
    const p = itemAt(g.u16(o + 8)) + 5;
    g.w8(p, g.u8(p) & 3);
    run(g.u16(o + 4), 4);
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

/** 0x27BC4: to the next place, if nothing solid is there; a wall that stops it is struck with click flag 0x10 */
function advance(g: Game2, o: number, block: number, pos: number, run: Run): boolean {
  const flags = g.s8(B.wallFlags + g.s8(g.block(block) + s8(g.u8(o + 7) ^ 2)));
  const item = g.u16(o + 8), thing = g.u8(o) === 1;
  if (thing) {
    const small = g.s8(F.sizes + g.s8(itemAt(item) + 3)) >= 0xf;
    if (!(flags & 1 || g.u16(o + 2) || (flags & 2 && small))) {
      g.w16(B.clickFlags, 0x10);
      g.hitWall(block, g.s8(o + 7), run);
      return false;
    }
    remove(g, blockList(g, g.u16(o + 4)), 0, item);
    place(g, blockList(g, block), block, item, (pos | 4) & 0xff);
  } else if (!(flags & 1) && g.u16(o + 4) !== block) return false;
  g.w16(o + 4, block);
  g.w8(o + 6, pos);
  if (thing || g.u8(o + 0xd) !== 0xff) g.w8(o + 0xd, g.u8(o + 0xd) - 1);
  return true;
}

/** 0x27E31: timer 1, every third tick: each thing moves half a square */
export function flyingStep(g: Game2, run: Run): void {
  for (let i = 0; i < FLYING.count; i++) {
    const o = obj(i);
    if (!g.u8(o)) continue;
    let done = !g.u8(o + 0xd), pos = g.u8(F.next + 4 * g.s8(o + 7) + (g.u8(o + 6) & 3)), block = g.u16(o + 4);
    const on = pos & 0x80;
    if (on) { pos &= 3; block = g.step(block, g.s8(o + 7)); g.w16(o + 2, 0); }
    if (advance(g, o, block, pos, run)) {
      if (on) run(block, 0x10);
      if (meets(g, o, block, pos, run)) done = true;
    } else {
      if (g.u8(o + 0xc) & 0x20 && !meets(g, o, g.u16(o + 4), g.s8(o + 6), run)) g.call('burst', g.u16(o + 4), g.u16(o + 8));
      done = true;
    }
    if (done) finish(g, o, run);
    g.w8(B.redraw, 1);
  }
}

/** 0x28A34: after the monsters moved, what now stands in the way is struck */
export function flyingUpdate(g: Game2, run: Run): void {
  for (let i = 0; i < FLYING.count; i++) {
    const o = obj(i);
    if (g.u8(o) && meets(g, o, g.u16(o + 4), g.s8(o + 6), run)) finish(g, o, run);
  }
}

/** 0x6C2B9, in the level loader: before a level is left, what flies comes down where it is */
export function landFlying(g: Game2, run: Run): void {
  for (let i = 0; i < FLYING.count; i++) {
    const o = obj(i);
    if (g.u8(o) === 1) {
      const at = itemAt(g.u16(o + 8));
      g.w8(at + 5, g.u8(at + 5) & 3);
      run(g.u16(at + 6), 4);
      g.w8(o, 0);
    } else if (g.u8(o) === 2) g.w8(o, 0);
  }
}

/** script instruction -24 -11 (0x27540): what flies over the script's block turns */
export function turnFlying(g: Game2, block: number, by: number): void {
  for (let i = 0; i < FLYING.count; i++) {
    const o = obj(i);
    if (g.u8(o) && g.u16(o + 4) === block) g.w8(o + 7, (g.u8(o + 7) + by) & 3);
  }
}
