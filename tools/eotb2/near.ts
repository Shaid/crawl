/**
 * The spells that reach what is near, in `START.EXE`: the squares ahead (burning hands 0x23B33, fear 0x2409B, cone of
 * cold 0x2420F), the wounding touches (0x21BFB), the conjured weapons (0x2105D, 0x21125) and the spells on the one
 * monster ahead (0x24595 to 0x24708). Compared with the program under Unicorn (`rules_oracle/near.py`);
 * docs/eotb2/dosvga/game-rules.md section 27.
 */
import { settle } from './burst.ts';
import { M, monAt, type Run } from './monsters.ts';
import { levelOf, memberAt } from './party.ts';
import { facing, hits, holdMonster, hurtMonster, monsterBlow } from './strike.ts';
import { dropTimer } from './timers.ts';
import { M as MEMBER, SAY } from './spells.ts';
import { B, type Game2 } from './remake/rules.ts';

/** data segment: who stands in front; the area spell's order of quarters (in the segment before, file 0x2A14); the
 * cone's squares, a near pointer a direction; the item types and items conjured weapons are made of */
export const NEAR = { front: 0x56a2, cone: 0x58d2, types: 0x946e, items: 0x71ca, abort: 0xdf38, target: 0xcbc2 } as const;
const QUARTERS = 0x2a14;
const s8 = (v: number) => (v << 24) >> 24;
const run = (g: Game2): Run => (block, flags) => { g.call('script', block, flags); };
const ahead = (g: Game2) => g.step(g.u16(B.party), g.u16(B.dir));
const here = (g: Game2, i: number, block: number) => g.u16(monAt(i) + 2) === block;

/** 0x1B319: the monsters of a square, one to a quarter, in the order of the direction looked */
function areaOn(g: Game2, far: (s: number, o: number) => number, block: number, times: number, pips: number, add: number, flags: number): void {
  const at = [-1, -1, -1, -1, -1, -1];
  for (let i = 0; i < M.count; i++) if (here(g, i, block)) at[g.s8(monAt(i) + 4)] = i;
  g.w8(0xe5a2, 1);
  for (let k = 0; k < 6; k++) {
    const i = at[s8(far(QUARTERS, 8 * g.u16(B.dir) + k))];
    if (i !== undefined && i !== -1) monsterBlow(g, i, times, pips, add, flags, 4, 0, run(g));
  }
  settle(g, g.effectNumber, run(g));                    // (as compiled: the register asked holds the spell's number)
}

export function burningHands(g: Game2, far: (s: number, o: number) => number, c: number): void {
  areaOn(g, far, ahead(g), 1, 3, s8(levelOf(g, c, false) * 2), 0x21);
  g.w8(B.redraw, 1);
}

export function fear(g: Game2): void {
  const block = ahead(g);
  for (let i = 0; i < M.count; i++) if (here(g, i, block)) holdMonster(g, i, 6, true, 4, run(g));
}

export function coneOfCold(g: Game2, c: number): void {
  const level = levelOf(g, c, false), list = g.u16(NEAR.cone + 4 * g.u16(B.dir)), party = g.u16(B.party);
  g.w8(0xe5a2, 1);
  for (let k = 0; k < 7; k++) {
    const block = (party + g.s8(list + k)) & 0x3ff;
    const on: number[] = [];
    for (let i = 0; i < M.count; i++) if (here(g, i, block)) on.push(i);
    for (const i of on) monsterBlow(g, i, level, 4, level, 0x41, 4, 0, run(g));
  }
  settle(g, 7, run(g));
}

/** 0x21BFB: a member in front who can hit the monster he faces wounds it; -1 dice leaves it 1d4 hit points */
export function touch(g: Game2, c: number, times: number, pips: number, add: number): void {
  const name = (memberAt(c) + MEMBER.name) & 0xffff;
  if (!g.u8(NEAR.front + c)) { g.call('spell.say', SAY.tooFar, name); return; }
  const i = facing(g, c, ahead(g));
  if (i === -1) { g.call('spell.say', SAY.noOne, name); return; }
  if (!hits(g, c, i, 0, true)) return;
  if (times === -1) {
    add = g.u16(monAt(i) + 0xc) - g.roll(1, 4, 0);
    times = 0; pips = 0;
  }
  monsterBlow(g, i, times, pips, add, 0x801, 4, 2, run(g));
}

/** 0x2105D: a free one of the six item types for conjured weapons is filled; -1 when none is free */
function weaponType(g: Game2, fields: number[]): number {
  const [hands, classes, armor, kind, times, pips, add, extra] = fields as [number, number, number, number, number, number, number, number];
  let t = 0x33;
  while (t < 0x39 && g.u8(NEAR.types + 16 * t + 4) !== 0xe2) t++;
  if (t === 0x39) return -1;
  const at = NEAR.types + 16 * t;
  g.w16(at, hands & 0xff);
  g.w8(at + 6, 0);
  g.w16(at + 2, classes & 0xff);
  g.w8(at + 4, armor);
  g.w8(at + 5, kind);
  g.w8(at + 0xa, times); g.w8(at + 7, times);
  g.w8(at + 0xb, pips); g.w8(at + 8, pips);
  g.w8(at + 0xc, add); g.w8(at + 9, add);
  g.w16(at + 0xe, extra);
  return t;
}
/** 0x21125: one of items 11 to 17 becomes the weapon */
function weaponItem(g: Game2, name: number, icon: number, value: number, type: number): number {
  let n = 11;
  while (n < 0x11 && g.u16(NEAR.items + 14 * n + 6) !== 0xfffe) n++;
  if (n === 0x11) return -1;
  const at = NEAR.items + 14 * n;
  g.w8(at + 2, name + 0x20);
  g.w8(at + 3, icon);
  g.w8(at + 4, type);
  g.w8(at + 0xd, value);
  g.w8(NEAR.items + 5, 0);
  g.w16(at + 6, 0);
  g.w8(at + 1, 0); g.w8(at, 0);
  g.w16(at + 0xa, 0); g.w16(at + 8, 0);
  return n;
}

/** spells 6, 18 (mage) and 40 (the priest's 7th): a weapon in an empty hand, or the spell is off again */
export function conjure(g: Game2, n: number, t: number, c: number): void {
  const m = memberAt(t), hand = g.u16(m + 0xdf) === 0 ? 1 : 0;       // 0x21199: the second hand if empty, else the first
  const level = () => levelOf(g, c, false);
  const [fields, name, icon, fail, ends] = n === 6 ? [[0, 0, 0, 0xf, 1, 8, level(), 1], 0x10, 0x52, SAY.noShock, 6]
    : n === 18 ? [[0, 0, 0, 0xf, levelOf(g, c, false) >> 1, 6, 0, 1], 0x18, 0x53, SAY.noTouch, 18]
      : [[0, 0, 0, 0xf, 1, 4, 4, 1], 0, 0x54, SAY.noBlade, 6];
  const type = weaponType(g, fields as number[]);
  const item = type === -1 ? -1 : weaponItem(g, name as number, icon as number, 0, type);
  if (type !== -1 && item !== -1) { g.w16(m + MEMBER.items + 2 * hand, item); return; }
  g.call('spell.say', fail as number);
  g.call('spell.end', ends as number, g.s8(NEAR.target), 0);
  dropTimer(g, g.s8(NEAR.target), -(ends as number));
  g.w8(NEAR.abort, 1);
}

/** 0x23D54: the conjured weapon leaves the hand */
export function unconjure(g: Game2, c: number): void {
  const m = memberAt(c);
  for (let h = 0; h < 2; h++) {
    const item = g.u16(m + MEMBER.items + 2 * h);
    if (item < 11 || item > 0x11) continue;
    const at = NEAR.items + 14 * item;
    g.w8(NEAR.types + 16 * g.s8(at + 4) + 4, 0xe2);
    g.w16(at + 6, 0xfffe);
    g.w8(at + 0xc, 0xff);
    g.w16(m + MEMBER.items + 2 * h, 0);
    break;
  }
}

/** 0x24395: the monster a member faces on the first of `n` squares ahead that the sight reaches */
export function monsterAhead(g: Game2, c: number, n: number): number {
  let block = g.u16(B.party), i = -1;
  while (i === -1 && n) {
    block = g.step(block, g.u16(B.dir));
    i = facing(g, c, block);
    n--;
    const wall = g.s8(g.block(block) + g.s8(0x9444));
    if (!(g.u8(B.wallFlags + wall) & 1)) { n = 0; i = -1; }
  }
  return i;
}

/** spells 26, 27, 30, 31 (and the priest's slay living, as finger of death) on the monster ahead */
export function onOne(g: Game2, n: 26 | 27 | 30 | 31, c: number): void {
  // flesh to stone alone does not ask whether a wall is in the way
  const i = n === 27 ? facing(g, c, ahead(g)) : monsterAhead(g, c, n >= 30 ? 2 : 1);
  if (i === -1) { if (n === 27) g.call('spell.say', SAY.noStone); return; }
  if (n === 26) holdMonster(g, i, 4, true, 4, run(g));
  else if (n === 27) holdMonster(g, i, 5, true, 4, run(g));
  else if (n === 30) {
    if (holdMonster(g, i, 3, true, 4, run(g)) === 0) hurtMonster(g, i, g.roll(2, 8, 1), run(g), true);
  } else if (g.s16(monAt(i) + 0xe) < 0x5a) holdMonster(g, i, 2, true, 5, run(g));
}
