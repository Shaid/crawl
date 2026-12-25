/**
 * The party strikes with what a hand holds (`EOB.EXE`): 1bd2:1001 (may the hand act), 1de8:0763 (by the item's kind),
 * 1de8:0359 (melee), the to-hit and damage routines and the bonuses of unit 1a72. Harnessed with the monsters
 * (`rules_oracle/monsters.py`, unit `attack`); docs/eotb/dosvga/game-rules.md section 11.5.
 * Launchers and thrown weapons are in `missiles.ts`, potions in `use.ts`; scrolls, wands and spell books are not ported:
 * the host is told which was asked for.
 */
import { useScroll } from './spells.ts';
import { A, type Game } from './rules.ts';
import { I, invAddr } from './items.ts';
import { damageMonster } from './monsters.ts';
import { shoot, throwItem } from './missiles.ts';
import { drink } from './use.ts';

const CHARS = 0xf580, CSIZE = 0xf3, M = A.monsters, TYPES = 0x1a3b;
export const chr = (c: number) => (CHARS + CSIZE * c) & 0xffff;
export const rec = (item: number) => (I.records + 14 * item) & 0xffff;
export const kindOf = (g: Game, item: number) => g.s8(rec(item) + 4);
export const typeRec = (_: Game, k: number) => (I.types + 16 * k) & 0xffff;
const monType = (g: Game, m: number) => TYPES + 27 * g.s8(M + 28 * m);
const d = (g: Game, n: number, sides: number, add: number) => (g.roll(n, sides, add) << 16) >> 16;

/** 1a72:00cf / 0128: the bonus of a strength and its percentage */
function strength(g: Game, ch: number, base: number, steps: number, values: number): number {
  let v = g.s8(base + g.s8(chr(ch) + 0xd));
  const ext = g.s8(chr(ch) + 0xf);
  if (ext) for (let i = 0; i < 5; i++) if (ext >= g.s8(steps + i)) v = g.s8(values + i);
  return v;
}

/** 1a72:0522: what a character must roll on 1d20 against an armour class */
function needed(g: Game, ch: number, armour: number): number {
  const c = chr(ch), group = g.s8(0x116e + g.s8(c + 0x20));
  const steps = Math.trunc((g.s8(c + 0x24) - 1) / g.s8(0x3614 + group));
  return ((20 - steps * g.s8(0x3610 + group) - armour) << 24) >> 24;
}

/** 1de8:0007 (the blade is `melee`; a shot takes the dexterity bonus instead) */
export function hits(g: Game, ch: number, m: number, item: number, melee: number): boolean {
  const kind = item ? kindOf(g, item) : 0;
  let bonus = kind >= 1 && kind <= 3 ? g.s8(rec(item) + 0xd) : 0;
  bonus += melee ? strength(g, ch, 0x3439, 0x3430, 0x3435) : (g.u16(0x3474 + 2 * g.s8(chr(ch) + 0x15)) << 16) >> 16;
  g.w8(M + 28 * m + 0x16, g.u8(M + 28 * m + 0x16) | 1);
  const need = needed(g, ch, g.s8(monType(g, m))) - bonus;
  let roll = d(g, 1, 20, 0);
  if (g.u8(0xfbd2) & 0x30) roll++;
  if (g.u16(chr(ch) + 0xe3) & 0x40) roll++;
  roll = roll >= 20 ? 20 : roll <= 1 ? 1 : roll;
  return roll >= need;
}

/** 1de8:011a */
export function damage(g: Game, ch: number, m: number, item: number, kind: number, useStrength: boolean): number {
  let total = useStrength ? strength(g, ch, 0x345c, 0x3453, 0x3458) : 0;
  if (item) {
    const t = typeRec(g, kind);
    const at = m !== -1 && g.u8(monType(g, m) + 0xe) & 1 ? t + 0xa : t + 7;
    total += at === t + 0xa ? d(g, g.u8(t + 0xa), g.u8(t + 0xb), g.u8(t + 9)) : d(g, g.u8(t + 7), g.u8(t + 8), g.u8(t + 9));
    total += g.s8(rec(item) + 0xd);
  } else total += d(g, 1, 2, 0);
  return total < 0 ? 0 : total;
}

/** 18e6:15b4: the monster a front character faces on a block, -1 for none */
function facing(g: Game, block: number, ch: number): number {
  const slots = [-1, -1, -1, -1, -1, -1];
  for (let i = 0; i < 30; i++) if (g.u16(M + 28 * i + 2) === block) slots[g.s8(M + 28 * i + 4)] = i;
  if (slots[4] !== -1) return slots[4]!;
  const table = 0x329b + g.u16(A.dir) * 8 + (ch & 1) * 4;
  for (let k = 0; k < 4; k++) { const s = slots[g.s8(table + k)]; if (s !== undefined && s !== -1) return s; }
  return -1;
}

/** 1de8:0359: -3 not in the front row, -2 a wall gave way, -1 miss, else the damage */
export function melee(g: Game, ch: number, item: number): number {
  if (ch > 1) return -3;
  const block = g.step(g.u16(A.party), g.u16(A.dir));
  const m = facing(g, block, ch);
  if (m === -1) {
    const side = g.s8(0xa9c6);
    if (g.s8(A.wallSpecial + g.s8(g.block(block) + side)) !== -1) return -1;
    for (const s of [side, side ^ 2]) g.w8(g.block(block) + s, g.u8(g.block(block) + s) + 1);
    g.w8(A.redraw, 1);
    return -2;
  }
  if (!hits(g, ch, m, item, 1)) return -1;
  const kind = kindOf(g, item);
  // some monsters shrug off the item kinds 52 to 56
  if (kind > 0x33 && kind < 0x39 && d(g, 1, 100, 0) < g.s8(monType(g, m) + 0x1a)) return -1;
  g.w8(0xdca4, m);
  let dmg = damage(g, ch, m, item, kind, true);
  if (g.u8(monType(g, m) + 0xe) & 4 && !(g.u8(typeRec(g, kind) + 5) & 4)) dmg >>= 1;
  return dmg;
}

/** 1de8:0763: the hand acts, and is then busy for a while (bit in the record's byte 0x1e) */
export function attack(g: Game, ch: number, hand: number, item: number): void {
  const c = chr(ch), kind = item ? kindOf(g, item) : 0;
  if (g.u16(c + 0xe3) & 4) g.call('char.unhide', c, g.dsSeg);
  const use = g.u16(typeRec(g, kind) + 0xe) & 0x7f;
  let res = 0;
  if (use === 2) res = throwItem(g, ch, hand, item);
  if (use === 3) { res = shoot(g, ch, item); g.call('char.redraw', ch); }
  if (use === 1) {
    res = melee(g, ch, item) || -1;
    g.call('sound', 0x20);
  }
  if (res > 0) {
    const flags = g.u8(rec(item) + 2);
    if (flags & 8) {                                     // the blow heals the striker
      g.w8(c + 0x1b, g.s8(c + 0x1b) + res < 0x80 ? g.u8(c + 0x1b) + res : 0x7f);
      g.call('char.redraw', ch);
    }
    if (flags & 0x10) g.w16(invAddr(ch, hand), 0);
    damageMonster(g, M + 28 * g.s8(0xdca4), res);
  }
  g.w8(c + 0x1e, g.u8(c + 0x1e) ^ (1 << hand));
  g.w8(c + 0xe8 + hand, res);
  g.call('char.redraw', ch);
  g.call('char.timer', ch, 0x12, 0, res >= -2 ? hand + 2 : hand, 1);
}

const classMayUse = (g: Game, ch: number, item: number) =>
  !item || (g.u8(typeRec(g, kindOf(g, item)) + 5) & g.u8(I.classMask + g.s8(chr(ch) + 0x20))) !== 0;

/** 1d1c:07db: the main hand always; the other one not beside a two-handed item, and only with small things */
export function handFree(g: Game, ch: number, hand: number): boolean {
  const main = g.u16(invAddr(ch, 0));
  if (!hand) return classMayUse(g, ch, main);
  const off = g.u16(invAddr(ch, 1)), may = classMayUse(g, ch, off);
  if (main && g.u8(typeRec(g, kindOf(g, main)) + 6) === 2) return false;
  if (!off) return true;
  const t = typeRec(g, kindOf(g, off)), use = g.u16(t + 0xe) & 0x7f;
  if (use > 0 && use < 4 && g.u8(t + 6)) return false;
  return may;
}

/** 1bd2:1001: use what a hand (0 or 1) holds; only weapons are carried out */
export function useHand(g: Game, ch: number, hand: number): void {
  const c = chr(ch), flags = g.u8(c + 1);
  if (!(flags & 1) || g.s8(c + 0x1b) <= 0 || flags & 4) return;        // 1d1c:0670(ch, 0xd)
  const item = g.u16((c + 0x77 + 2 * hand) & 0xffff);
  const h = hand <= 1 ? hand : -1;
  if (h !== -1 && !handFree(g, ch, h)) return;
  if (!g.u8(0xfb44) && g.s8(c + 0x1e) & (1 << hand)) return;
  if (!classMayUse(g, ch, item)) { g.call('msg.classCannot', ch); return; }
  if (!item && h === -1) return;
  const use = g.u16(typeRec(g, kindOf(g, item)) + 0xe) & 0x7f;
  if (use >= 1 && use <= 3) { if (!g.u8(0xfb44)) attack(g, ch, hand, item); return; }
  if (use === 14) { drink(g, ch, hand); return; }
  if (use === 9 || use === 10 || use === 18) { if (!g.u8(0xfb44)) useScroll(g, ch, hand, use); return; }
  if (use === 5 || use === 6) { if (!g.u8(0xfb44)) g.call('spell.book', ch, hand, use === 6 ? 1 : 0); return; }
  if (use <= 0x12) g.call('item.other', ch, hand, use);
}
