/**
 * The party strikes, in `START.EXE`: 0x1DD20 (may the hand act), 0x1FDB9 (the act), 0x1F933 (melee), the roll to hit
 * (0x1F55F), the damage (0x1F6E5, 0x20662) with what some monsters shrug off, and the monster's hurt and death
 * (0x205A0, 0x1AAC1) with its drops and the experience. Compared with the program under Unicorn
 * (`rules_oracle/strike.py`); docs/eotb2/dosvga/game-rules.md section 19. Throwing and shooting are in `flight.ts`.
 */
import { CH } from './items.ts';
import { shoot, throwItem } from './flight.ts';
import { hurt } from './blow.ts';
import { awardExperience, blowDamage, halved, saveNeed } from './member.ts';
import { direction, distance, M, monAt, removeMonster, T, tryStep, type Run } from './monsters.ts';
import { canUse, handUsable, memberAt, P, present } from './party.ts';
import { charTimer } from './timers.ts';
import { B, type Game2 } from './remake/rules.ts';

/** data segment */
export const S = {
  side: 0x9444, facing: 0x30e6, strHit: 0x3298, strDamage: 0x32bb, groupAttack: 0x3462, groupLevels: 0x3466,
  group: 0x1ed7, dexHit: 0x32d4, resist: 0x5559, target: 0xcb70, quickDraw: 0x6ddc,
} as const;
const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
const itemAt = (i: number) => (B.items + 14 * i) & 0xffff;
const kindOf = (g: Game2, i: number) => g.s8(itemAt(i) + 4);
const typeAt = (k: number) => (B.itemTypes + 16 * k) & 0xffff;
const monType = (g: Game2, m: number) => T.base + T.size * g.s8(m);
const d = (g: Game2, n: number, sides: number, add: number) => s16(g.roll(n, sides, add));

/** 0x1B630 / 0x1B689: what strength, with its percentage, adds */
function strength(g: Game2, c: number, table: number): number {
  const m = memberAt(c), ext = g.s8(m + 0xf);
  let v = g.s8(table + g.s8(m + 0xd));
  if (ext) for (let i = 0; i < 5; i++) if (ext >= g.s8(table - 9 + i)) v = g.s8(table - 4 + i);
  return v;
}

/** 0x1BAA9: what a member must roll against an armour class */
function needed(g: Game2, c: number, armour: number): number {
  const m = memberAt(c), group = g.s8(S.group + g.s8(m + 0x22)), level = s8(g.u8(m + 0x26) - 1);
  return s8(20 - Math.trunc(level / g.s8(S.groupLevels + group)) * g.s8(S.groupAttack + group) - armour);
}

/** 0x1F55F: with `melee` strength helps, else (what flies) dexterity */
export function hits(g: Game2, c: number, i: number, item: number, melee = true): boolean {
  if (c < 0) return true;
  const use = item ? g.u16(typeAt(kindOf(g, item)) + 14) & 0x7f : 0, m = monAt(i), type = monType(g, m);
  if (g.u8(m + 0x16) & 0x20) return true;
  const armed = use >= 1 && use <= 3;
  let bonus = armed ? g.s8(itemAt(item) + 0xd) : 0;
  if (armed || !item) {                                          // monsters only an enchanted weapon can reach
    if (g.u16(type + 0x10) & 0x200 && bonus <= 0) return false;
    if (g.u16(type + 0x10) & 0x1000 && bonus <= 1) return false;
  }
  bonus += melee ? strength(g, c, S.strHit) : g.s8(S.dexHit + g.s8(memberAt(c) + 0x15));
  const need = s16(needed(g, c, g.s8(type)) - bonus);
  let roll = d(g, 1, 20, 0);
  g.w8(m + 0x16, g.u8(m + 0x16) | 1);
  if (g.u16(S.quickDraw) & 0x8400 || g.u16(memberAt(c) + 0x149) & 0x1000) roll++;
  return Math.max(Math.min(roll, 20), 1) >= need;
}

/** 0x1F6E5 */
export function weaponDamage(g: Game2, c: number, i: number, item: number): number {
  let total = c === -1 ? 0 : strength(g, c, S.strDamage);
  if (item) {
    const t = typeAt(kindOf(g, item)), big = i >= 0 && g.u16(monType(g, monAt(i)) + 0x12) & 1;
    const dice = t + (big ? 10 : 7);
    total += d(g, g.u8(dice), g.u8(dice + 1), g.u8(t + 9));
    total += g.s8(itemAt(item) + 0xd);
  } else total += d(g, 1, 2, 0);
  total = s16(total);
  return total < 0 ? 0 : total;
}

/** is the item a thrown weapon or a launcher (0x1F7A1) */
export function ranged(g: Game2, item: number): boolean {
  const use = g.u16(typeAt(kindOf(g, item)) + 14) & 0x7f;
  return use === 2 || use === 3;
}

/**
 * 0x20662: the damage of a weapon and what the monster's type takes off it. `flags`: 0x100 a weapon, 1 a wand-like
 * one (magic resistance), 0x10 flying (what is neither thrown nor shot counts one); `c` -1 adds no strength
 */
export function monsterDamage(g: Game2, c: number, i: number, item: number, flags: number): number {
  let total = weaponDamage(g, c, i, item);
  if ((flags & 0x110) === 0x110 && !ranged(g, item)) total = 1;
  const m = monAt(i), type = monType(g, m), resist = g.u16(type + 0x10);
  // (as compiled: the item's number, not its kind, picks the type record that is asked for an edge)
  if (resist & 0x100 && !(g.u8((typeAt(0) + 5 + 16 * item) & 0xffff) & 4)) total >>= 1;
  if (resist & 0x2000) {
    const value = g.s8(itemAt(item) + 0xd);
    if (value < 3) total >>= 2;
    if (value === 3) total >>= 1;
    if (!total) total = value;
  }
  if (flags & 1 && d(g, 1, 100, 0) < g.s8(type + 0x2a)) total = 0;
  for (let k = 0; k < 6; k++) if (flags & g.u16(S.resist + 4 * k) && resist & g.u16(S.resist + 4 * k + 2)) total = 0;
  return total;
}

/** 0x1B54D as a monster saves (0x204DA): group 0, its type's level, no race or constitution */
const monsterSaves = (g: Game2, i: number, save: number) => save !== 5 && s16(g.roll(1, 20, 0)) >= saveNeed(g, 0, g.s8(monType(g, monAt(i)) + 2), save);
/** 0x1ECB6 */
const resists = (g: Game2, i: number) => d(g, 1, 100, 0) < g.s8(monType(g, monAt(i)) + 0x2a);

/** 0x20808 for what is no weapon (0x20662): a spell's dice on monster `i`; `flags` 0x800 shares out experience */
export function monsterBlow(g: Game2, i: number, times: number, pips: number, add: number, flags: number, save: number, onSave: number, run: Run): void {
  const resist = g.u16(monType(g, monAt(i)) + 0x10);
  let total = s16(g.roll(times, pips, add));
  if (monsterSaves(g, i, save)) total = halved(total, onSave);
  if (resist & 0x2000) total >>= 1;
  if (flags & 1 && resists(g, i)) total = 0;
  for (let k = 0; k < 6; k++) if (flags & g.u16(S.resist + 4 * k) && resist & g.u16(S.resist + 4 * k + 2)) total = 0;
  if (total > 0) hurtMonster(g, i, total, run, !!(flags & 0x800));
}

/** 0x19B49: a monster that is not waiting or held turns from the party and steps away */
function flee(g: Game2, i: number, run: Run): void {
  const m = monAt(i);
  if ([7, 8, 10].includes(g.s8(m + 8))) return;
  g.w8(m + 8, 0);
  g.w8(m + 0xb, 0x14);
  const away = s16(direction(g, g.u16(m + 2), g.u16(B.party)) ^ 4) >> 1;
  g.w8(m + 0x16, g.u8(m + 0x16) | 8);
  tryStep(g, m, 0xffff, away, run);
}

/**
 * 0x20C4E: what a spell does to monster `i` besides harm. `kind` 0 holds persons, 1 and 2 hold monsters (and anything),
 * 3 kills unless the type is proof, 4 kills, 5 turns to stone, 6 makes it flee. With `check`, magic resistance can
 * stop it (-1); 0 when it saves against `save`, else 1
 */
export function holdMonster(g: Game2, i: number, kind: number, check: boolean, save: number, run: Run): number {
  const m = monAt(i), type = monType(g, m), proof = (bit: number) => !!(g.u16(type + 0x10) & bit);
  if (check && (resists(g, i) || proof(0x10))) return -1;
  if (monsterSaves(g, i, save)) return 0;
  if (kind <= 2) {
    const fits = kind === 1 ? g.u16(type + 0x16) & 2 : kind === 0 ? g.u16(type + 0x16) & 1 : 1;
    if (fits && !proof(2)) { g.w8(m + 8, 10); g.w8(m + 0xb, 15); }
  } else if (kind === 3) { if (!proof(8)) hurtMonster(g, i, 1000, run, true); }
  else if (kind === 4) hurtMonster(g, i, 1000, run, true);
  else if (kind === 5) { g.w8(m + 0x16, g.u8(m + 0x16) | 0x20); g.w8(B.redraw, 1); }
  else if (kind === 6 && !proof(4)) flee(g, i, run);
  return 1;
}

/** 0x1B299: whom a front member faces on a square, -1 for nobody */
export function facing(g: Game2, c: number, block: number): number {
  const slots = [-1, -1, -1, -1, -1, -1, -1, -1];
  for (let i = 0; i < M.count; i++) if (g.u16(monAt(i) + 2) === block) slots[g.s8(monAt(i) + 4)] = i;
  if (slots[4] !== -1) return slots[4]!;
  const table = S.facing + g.u16(B.dir) * 8 + (c & 1) * 4;
  for (let k = 0; k < 4; k++) { const s = slots[g.s8(table + k)]; if (s !== undefined && s !== -1) return s; }
  return -1;
}

function kill(g: Game2, i: number, run: Run): void {
  removeMonster(g, monAt(i), run, xp => awardExperience(g, xp));
}

/** 0x20DA4: a monster that bursts when struck; next to it every place takes 6d6, saved against for half */
export function burst(g: Game2, i: number): void {
  const m = monAt(i);
  g.w8(m + 0x16, g.u8(m + 0x16) | 2);
  if (distance(g.u16(m + 2), g.u16(B.party)) < 2) {
    g.call('burst.show', g.u16(B.party));
    for (let c = 0; c < 6; c++) {
      const points = blowDamage(g, c, { times: 6, pips: 6, add: 0, flags: 8, save: 1, onSave: 0 });
      if (points) hurt(g, c, points);
    }
  } else g.call('burst.show', g.u16(m + 2));
  g.w8(m + 0x16, g.u8(m + 0x16) & 0xfd);
}

/** 0x205A0: the monster loses hit points; `reward` shares out its experience if it dies */
export function hurtMonster(g: Game2, i: number, amount: number, run: Run, reward = true): void {
  const m = monAt(i), square = () => g.u16(m + 2);
  const seen = () => { let v = false; for (let k = 0; k < 15; k++) if (g.u16(B.visibleBlocks + 2 * k) === square()) v = true; g.seen(square()); return v; };
  g.w16(m + 0xe, g.u16(m + 0xe) - amount);
  g.w8(m + 0x16, (g.u8(m + 0x16) & 0xf7) | 1);
  if (g.u16(monType(g, m) + 0x12) & 0x2000) {
    burst(g, i);
    seen();
    g.w16(m + 0xe, 0);
  } else if (seen()) {
    g.w8(m + 0x16, g.u8(m + 0x16) | 2);
    if (g.u8(0xe5a2)) return;                       // an area is being struck: the dead fall when it is done
  }
  if (g.s16(m + 0xe) <= 0) removeMonster(g, m, run, reward ? xp => awardExperience(g, xp) : undefined);
  else if (distance(square(), g.u16(B.party)) < 4) g.w16(m + 0x10, g.u16(B.party));
}

/** 0x1F933: -3 not in front, -5 / -2 a wall gave way (-5: the weapon bears it), -1 a miss, else the damage */
export function melee(g: Game2, c: number, item: number, run: Run): number {
  if (c > 1) return -3;
  const block = g.step(g.u16(B.party), g.u16(B.dir)), i = facing(g, c, block);
  if (i === -1) {
    const wall = g.s8(g.block(block) + g.s8(S.side)), special = g.s8(B.wallSpecial + wall);
    if (special !== -1 && special !== 8 && special !== 9) return -1;
    if (special === -1) {
      for (let k = 0; k < 4; k++) if (g.u8(B.wallSpecial + g.s8(g.block(block) + k)) === 0xff) g.w8(g.block(block) + k, g.u8(g.block(block) + k) + 1);
      g.w8(B.redraw, 1);
    }
    return g.u8((typeAt(0) + 5 + 16 * g.u8(itemAt(item) + 4)) & 0xffff) & 4 || !item ? -5 : -2;
  }
  const m = monAt(i);
  if (g.u8(m + 0x16) & 0x20) { kill(g, i, run); g.call('print', 0x5571); return -2; }
  if (!hits(g, c, i, item)) return -1;
  g.w8(S.target, i);
  return monsterDamage(g, c, i, item, item >= 11 && item <= 17 ? 0x101 : 0x100);
}

/** 0x1FDB9: what the hand holds is used as a weapon, and the hand is then busy */
export function attack(g: Game2, c: number, hand: number, item: number, run: Run): void {
  const m = memberAt(c), kind = item ? kindOf(g, item) : 0;
  let result = 0;
  if (g.u16(m + 0x149) & 0x40) g.call('spell.end', 10, c, 1);       // the unseen are seen
  const use = g.u16(typeAt(kind) + 14) & 0x7f;
  if (use === 1) { result = melee(g, c, item, run) || -1; g.call('sound', 0x20); }
  if (use === 2) throwItem(g, c, hand, item);
  if (use === 3) { result = shoot(g, c, item); g.call('char.redraw', c); }
  if (result > 0) {
    const flags = g.u8(itemAt(item) + 2);
    if (flags & 8) g.w16(m + 0x1b, g.u16(m + 0x1b) + result);
    if (flags & 0x10) g.w16(m + CH.inventory + 2 * hand, 0);
    hurtMonster(g, g.s8(S.target), result, run);
  }
  g.w8(m + 0x20, g.u8(m + 0x20) ^ (1 << hand));
  g.w8(m + 0x14e + hand, result);
  charTimer(g, c, 0x12, result >= -2 ? hand + 2 : hand, 1);
}

/** 0x1DD20: a member uses the hand (0 or 1) */
export function useHand(g: Game2, c: number, hand: number, run: Run): void {
  if (!present(g, c, 0xd)) return;
  const m = memberAt(c), item = g.u16(m + CH.inventory + 2 * hand), h = hand <= 1 ? hand : -1;
  if (h !== -1 && !handUsable(g, c, h)) return;
  if (!g.u8(P.view) && g.s8(m + 0x20) & (1 << hand)) return;
  if (!canUse(g, item, c)) { g.call('print', (m + 2) & 0xffff); g.call('print', 0x3951); return; }
  if (!item && h === -1) return;
  const use = g.u16(typeAt(kindOf(g, item)) + 14) & 0x7f;
  if (use === 0 || use === 16) g.call('print', 0x396a);
  else if (use === 4 || use === 8 || use === 12 || use === 13 || use === 15) g.call('print', 0x3993);    // the switch at 0x1DE89
  else if (use === 17) { /* nothing */ }
  else if (use <= 3) { if (!g.u8(P.view)) attack(g, c, hand, item, run); }
  else g.call('item.other', c, hand, use);
  // what a hand does is shown to the wall ahead (a blade only from the front): its script runs with flag 0x100
  if (!(use === 1 && c >= 2)) {
    g.w16(0xcc32, item);                                         // what the script may ask about
    g.call('script', g.step(g.u16(B.party), g.u16(B.dir)), 0x100);
    g.w16(0xcc32, 0);
  }
}

