/**
 * EOB1 spells (unit 1ef3): casting by book, scroll or wand, the 48 spell routines, spell missiles (the party's and the
 * monsters'), effect timers and their ends. Addresses are those of EOB.EXE loaded at 0x1000. Drawing is left out
 * (flash, sparkles, cone picture); messages are host calls.
 */
import { A, Game } from './rules.ts';
import { setTimer } from './chars.ts';
import { damageChar, damageMonster, direction, kill, relocate, TIMERS } from './monsters.ts';
import { handFree, hits } from './combat.ts';
import { heal, saveNeeded, saves } from './use.ts';
import { deleteHand, invAddr } from './items.ts';

const CHARS = 0xf580, CSIZE = 0xf3, M = A.monsters, MSIZE = 0x1c, TYPES = 0x1a3b, ITEMS = 0x8dd0;
/** 19-byte spell records: name, target flags (+4), cast routine (+5), impact (+9), end (+13), sound (+17), flags (+18) */
export const SPELLS = 0x1344;
const rec = (n: number) => SPELLS + 0x13 * n;
const chr = (ch: number) => (CHARS + CSIZE * ((ch << 24) >> 24)) & 0xffff;
const mon = (i: number) => M + MSIZE * i;
const sbyte = (v: number) => (v << 24) >> 24;
/** the game's working variables */
const V = {
  caster: 0xdf52, book: 0xf43d, target: 0xdcfa, targetPtr: 0xf51c, spell: 0xefb8, fn: 0xefba, scroll: 0x8dce,
  keepCaster: 0xfc74, keepBook: 0xfc76, quarter: 0xf3b8, effects: 0xfbd2, redraw: 0xdf4c, expiring: 0xa999,
} as const;

const caster = (g: Game) => g.s8(V.caster);
const targetPtr = (g: Game) => g.u16(V.targetPtr);
const roll = (g: Game, n: number, sides: number, add: number) => (g.roll(n, sides, add) << 16) >> 16;
const effects = (g: Game, c: number) => g.u16(c + 0xe3);
const orEffect = (g: Game, c: number, bits: number) => g.w16(c + 0xe3, effects(g, c) | bits);
const clearEffect = (g: Game, c: number, bits: number) => g.w16(c + 0xe3, effects(g, c) & ~bits);
const say = (g: Game, what: string, ...args: number[]) => { g.call(what, ...args); };
const redraw = (g: Game, ch: number) => { g.call('char.redraw', ch); };
/** 1d1c:0583: the whole screen again */
const redrawAll = (g: Game) => { g.call('view.draw'); };
/** 1d1c:0670: bit 1 present, bit 2 above -10 hit points */
const fit = (g: Game, ch: number, what: number) => !(what & 1 && !(g.u8(chr(ch) + 1) & 1)) && !(what & 2 && g.s8(chr(ch) + 0x1b) <= -10);

// ---- levels, saves ----------------------------------------------------------------------------------------------
/** 1a72:007b: which of a character's (up to three) classes is `want`, or -1 */
export const classPlace = (g: Game, cls: number, want: number) => [0, 1, 2].find(i => g.s8(0x35d4 + 4 * cls + i) === want) ?? -1;
/** 1ef3:0498 */
export function mageLevel(g: Game, ch: number): number {
  if (g.u16(V.scroll)) return 9;
  if (ch === -1) return g.u16(A.level) < 7 ? 5 : 9;
  const i = classPlace(g, g.s8(chr(ch) + 0x20), 1);
  return i < 0 ? 1 : g.s8(chr(ch) + 0x24 + i);
}
/** 1ef3:04f7 */
export function clericLevel(g: Game, ch: number): number {
  if (g.u16(V.scroll)) return 9;
  if (ch === -1) return g.u16(A.level) < 7 ? 5 : 9;
  const cls = g.s8(chr(ch) + 0x20), i = classPlace(g, cls, 2);
  if (i >= 0) return g.s8(chr(ch) + 0x24 + i);
  const p = classPlace(g, cls, 4);
  return p >= 0 && g.s8(chr(ch) + 0x24 + p) > 8 ? g.s8(chr(ch) + 0x24 + p) - 8 : 1;
}

/** 1de8:0f98: half damage for a character. The save routine's yes or no is then compared with a second die: always half */
function halfForChar(g: Game, ch: number, dmg: number): number {
  const s = saves(g, ch, 4) ? 1 : 0;
  return roll(g, 1, 20, 0) < s ? dmg : sbyte(dmg) >> 1;
}
/** 1de8:0fca */
function halfForMonster(g: Game, m: number, dmg: number): number {
  const need = saveNeeded(g, 0, g.s8(TYPES + 27 * g.s8(m) + 2), 4);
  return roll(g, 1, 20, 0) < need ? dmg : ((dmg << 16) >> 16) >> 1;
}
/** 1d1c:0bab: the monster shrugs magic off (percent in its type) */
export const resists = (g: Game, i: number) => roll(g, 1, 100, 0) < g.s8(TYPES + 27 * g.s8(mon(i)) + 0x1a);
/** 18e6:106b, with the monster the caller names */
function monsterHits(g: Game, m: number, ch: number): boolean {
  let r = roll(g, 1, 20, 0);
  const c = chr(ch);
  if (r !== 20) {
    if (effects(g, c) & 0x200) r -= 2;
    if (g.u8(V.effects) & 0x20) r--;
  }
  return r >= g.s8(TYPES + 27 * g.s8(m) + 1) - g.s8(c + 0x1d) || r === 20;
}

// ---- armour class -------------------------------------------------------------------------------------------------
const itemRec = (i: number) => ITEMS + 14 * i;
const typeOf = (i: number, g: Game) => 0xa9f0 + 16 * g.s8(itemRec(i) + 4);
const isGear = (g: Game, i: number) => !(g.u16(typeOf(i, g) + 0xe) & 0x7f);
/** 1de8:0d5e: the armour class from dexterity, armour, rings and spells */
export function armorClass(g: Game, ch: number, handFree: (g: Game, ch: number, hand: number) => boolean): void {
  const c = chr(ch), mod = (g.u16(0x349e + 2 * g.s8(c + 0x15)) << 16) >> 16;
  g.w8(c + 0x1d, mod + 10);
  const inv = (slot: number) => g.u16(c + 0x77 + 2 * slot);
  for (let i = 0; i < 4; i++) {
    const item = inv(g.s8(0x553e + i));
    if (!item) continue;
    if (i === 2 && !handFree(g, ch, 1)) continue;
    const type = g.s8(itemRec(item) + 4), t = typeOf(item, g);
    const usable = sbyte(g.u8(t + 5) & g.u8(0x1231 + g.s8(c + 0x20)));
    if (!isGear(g, item) || !usable) continue;
    if (i >= 1 && i <= 2 && type !== 0x1b) continue;
    g.w8(c + 0x1d, g.u8(c + 0x1d) + g.u8(t + 4));
    g.w8(c + 0x1d, g.u8(c + 0x1d) - g.u8(itemRec(item) + 0xd));
  }
  if (!g.u8(itemRec(g.u16(c + 0x99)) + 0xd)) {
    const ring = (at: number) => { const it = g.u16(c + at); return it && isGear(g, it) ? g.s8(itemRec(it) + 0xd) : 0; };
    g.w8(c + 0x1d, g.u8(c + 0x1d) - Math.max(ring(0xa9), ring(0xab)));
  }
  if (g.s8(c + 0xdf) > 0) {
    if (g.s8(c + 0x1d) > mod + 6) g.w8(c + 0x1d, mod + 6);
    else g.w8(c + 0xdf, 0);
  }
  if (effects(g, c) & 2 && g.s8(c + 0x1d) > 4) g.w8(c + 0x1d, 4);
  if (effects(g, c) & 0x100) {
    let need = 5;
    if (clericLevel(g, ch) > 5) need += Math.trunc((clericLevel(g, ch) - 5) / 3);
    if (g.s8(c + 0x1d) > need) g.w8(c + 0x1d, need);
  }
}

// ---- effect timers -----------------------------------------------------------------------------------------------
/** 1ef3:0302: the effect of spell `n` ends on the target after (level + times) x `base` ticks */
function lasting(g: Game, n: number, level: number, times: number, code: number, base = 0x222): void {
  const delay = (((level << 16) >> 16) * base + ((times << 16) >> 16) * base) >>> 0;
  g.call('char.timer', g.u8(V.target), delay & 0xffff, delay >>> 16, -n & 0xff, code);
}
/** 2414:0c2d: drop a character's timers of one code */
export function dropTimer(g: Game, ch: number, code: number): void {
  const c = chr(ch);
  for (let i = 0; i < 10; i++) if (g.s8(c + 0xd5 + i) === code) { g.w8(c + 0xd5 + i, 0); g.w32(c + 0xad + 4 * i, 0); }
  refreshTimers(g);
}
/** 2414:0b2e: the six character timers, each to the earliest due of its character */
export function refreshTimers(g: Game): void {
  for (let ch = 0; ch < 6; ch++) {
    if (!fit(g, ch, 1)) continue;
    let next = 0xffffffff;
    for (let i = 0; i < 10; i++) { const at = g.u32(chr(ch) + 0xad + 4 * i); if (at && at < next) next = at; }
    const t = TIMERS.base + TIMERS.size * (ch + 6), on = next !== 0xffffffff;
    g.w32(t + 4, on ? (next - g.u32(A.clock)) >>> 0 : next);
    setTimer(g, ch + 6, on ? 1 : 0);
  }
}

// ---- conjured weapons ---------------------------------------------------------------------------------------------
const conjured = (item: number) => item >= 0xb && item <= 0x11;
/** 1ef3:035a: one of the six spare item types (0x33..0x38) */
function conjureType(g: Game, f: { name: number; word2: number; b4: number; b5: number; small: number; large: number; h: number; word: number }): number {
  let i = 0x33;
  while (i < 0x39 && g.u8(0xa9f0 + 16 * i + 4) !== 0xe2) i++;
  const t = 0xa9f0 + 16 * i;
  g.w16(t, f.name); g.w8(t + 6, 0); g.w16(t + 2, f.word2); g.w8(t + 4, f.b4); g.w8(t + 5, f.b5);
  g.w8(t + 0xa, f.small); g.w8(t + 7, f.small); g.w8(t + 0xb, f.large); g.w8(t + 8, f.large);
  g.w8(t + 0xc, f.h); g.w8(t + 9, f.h); g.w16(t + 0xe, f.word);
  return i;
}
/** 1ef3:0418: one of the spare items (11..16) of that type */
function conjureItem(g: Game, name: number, icon: number, value: number, type: number): number {
  let i = 0xb;
  while (i < 0x11 && g.s16(itemRec(i) + 6) !== -2) i++;
  const r = itemRec(i);
  g.w8(r + 2, name + 0x20); g.w8(r + 3, icon); g.w8(r + 4, type); g.w8(r + 0xd, value);
  g.w8(0x8dd5, 0);
  g.w16(r + 6, 0); g.w8(r + 1, 0); g.w8(r, 0); g.w16(r + 0xa, 0); g.w16(r + 8, 0);
  return i;
}
/** 1ef3:03d8 */
function release(g: Game, item: number): void {
  g.w16(itemRec(item) + 6, 0xfffe);
  g.w8(itemRec(item) + 0xc, 0xff);
  g.w8(0xa9f0 + 16 * g.s8(itemRec(item) + 4) + 4, 0xe2);
}
/** 1ef3:1233: take back the conjured weapon from a hand */
function takeConjured(g: Game, c: number): void {
  for (let hand = 0; hand < 2; hand++) {
    const item = g.u16(c + 0x77 + 2 * hand);
    if (!conjured(item)) continue;
    release(g, item);
    g.w16(c + 0x77 + 2 * hand, 0);
    break;
  }
  redraw(g, g.s8(V.expiring));
}
const freeHand = (g: Game, c: number) => (g.u16(c + 0x79) ? 0 : 1);

// ---- spell missiles -----------------------------------------------------------------------------------------------
/** 1ef3:097b: missile `kind` (0..8) leaves `block`; `by` is the caster, -1 (0xff) a monster */
export function launch(g: Game, by: number, kind: number, block: number, pos: number, dir: number): void {
  let i = 0;
  while (i < 10 && g.u8(0xdd2c + 0x12 * i)) i++;
  if (i === 10) return;
  const o = 0xdd2c + 0x12 * i, t = 0x56e7 + 4 * ((kind << 16) >> 16);
  g.w8(o, 2); g.w16(o + 2, 1); g.w8(o + 0xc, g.u8(t + 2)); g.w8(o + 7, dir); g.w8(o + 0xd, g.u8(t + 1));
  g.w16(o + 4, block); g.w8(o + 6, pos); g.w16(o + 8, kind); g.w8(o + 0xa, g.u8(t + 3)); g.w8(o + 0xb, by);
  const n = g.s8(t);
  g.w16(o + 0xe, g.u16(rec(n) + 9)); g.w16(o + 0x10, g.u16(rec(n) + 11));
  g.w8(V.redraw, 1);
}

/** 18e6:155f/15b4: the monster a hand in the front row reaches in `block` */
function reachable(g: Game, ch: number, block: number): number {
  const at = [-1, -1, -1, -1, -1];
  for (let i = 0; i < 30; i++) if (g.u16(mon(i) + 2) === block) at[g.s8(mon(i) + 4)] = i;
  if (at[4] !== -1) return at[4]!;
  const order = 0x329b + 8 * g.u16(A.dir) + 4 * (ch & 1);
  for (let k = 0; k < 4; k++) if (at[g.s8(order + k)] !== -1) return at[g.s8(order + k)]!;
  return -1;
}
/** 18e6:17fd with 18e6:1775: the monsters of a block: all of them, or the one in a quarter, or the nearest to it */
export function monstersAt(g: Game, block: number, pos: number, dir: number, all: number, pick: number): number[] {
  const here: number[] = [];
  for (let i = 0; i < 30; i++) if (g.u16(mon(i) + 2) === block) here.push(i);
  if (all) return here;
  if (!pick) return here.filter(i => g.s8(mon(i) + 4) === pos || g.u8(mon(i) + 4) === 4).slice(0, 1);
  let best = 5, found = -1;
  for (let i = 0; i < 30; i++) {
    if (g.u16(mon(i) + 2) !== block) continue;
    if (g.s8(mon(i) + 4) === pos) return [i];
    const order = 0x32c3 + 16 * ((dir << 24) >> 24) + 4 * ((pos << 24) >> 24);
    for (let k = 0; k < 4; k++) if (g.u8(mon(i) + 4) === g.u8(order + k) && k < best) { best = k; found = i; }
  }
  return found < 0 ? [] : [found];
}

/** 1ef3:0a3f: a missile bursts: n d sides + add, `times` over, on the monsters of its block or on the party */
function burst(g: Game, o: number, n: number, sides: number, add: number, times: number): number {
  const flags = g.u8(o + 0xc), pick = flags & 1, all = flags & 2, needHit = flags & 4, save = flags & 8, anyone = flags & 0x10;
  const by = g.s8(o + 0xb), block = g.u16(o + 4);
  if (times <= 0) times = 1;
  let touched = 0;
  const dice = () => sbyte(roll(g, n, sides, add) * times);
  // a missile that may not strike monsters here goes on to the party test
  if (g.u8(g.block(block) + 4) & 7 && (by >= 0 || anyone)) {
    for (const m of monstersAt(g, block, g.s8(o + 6), g.s8(o + 7), all, pick)) {
      let dmg = dice();
      if (!hits(g, by, m, 0, 0) && needHit) continue;
      if (save) dmg = sbyte(halfForMonster(g, mon(m), dmg));
      touched = 1;
      if (!resists(g, m)) damageMonster(g, mon(m), dmg);
    }
  } else if (block === g.u16(A.party) && (by < 0 || anyone)) {
    if (all) {
      for (let ch = 0; ch < 6; ch++) {
        if (!(g.u8(chr(ch) + 1) & 1)) continue;
        if (!monsterHits(g, 0, ch) && needHit) continue;
        let dmg = dice();
        if (save) dmg = sbyte(halfForChar(g, ch, dmg));
        touched = 1;
        damageChar(g, ch, dmg);
      }
    } else {
      let ch = g.s8(0x1a2b + 4 * g.u16(A.dir) + (g.u8(o + 6) & 3));
      if (ch > 2 && (fit(g, 5, 1) || fit(g, 6, 1)) && roll(g, 1, 2, -1)) ch += 2;
      if (!g.u16(o + 8) && effects(g, chr(ch)) & 2) touched = 1;              // the shield stops magic missiles
      else if (g.u8(chr(ch) + 1) & 1) {
        if (monsterHits(g, 0, ch) || !needHit) {
          let dmg = dice();
          if (save) dmg = sbyte(halfForChar(g, ch, dmg));
          damageChar(g, ch, dmg);
          touched = 1;
        }
      }
    }
  }
  if (touched && g.u8(o + 0xc) & 0x40) say(g, 'spell.impact', o, g.dsSeg);
  else if (g.u16(o + 8) === 5) touched = 0;                                    // lightning goes on
  return touched;
}

/** 1ef3:1530 / 1a30: hold person, hold monster */
function holds(g: Game, o: number, bit: number): number {
  let any = 0;
  for (const m of monstersAt(g, g.u16(o + 4), g.s8(o + 6), g.s8(o + 7), 1, 1)) {
    if (resists(g, m)) continue;
    any = 1;
    if (g.u8(TYPES + 27 * g.s8(mon(m)) + 0xf) & bit) { g.w8(mon(m) + 8, 0xa); g.w8(mon(m) + 0xb, 0xf); }
  }
  return any;
}

/** the impact routines a missile record can name (their offsets in the unit) */
const IMPACT: Record<number, (g: Game, o: number) => number> = {
  0x10f2: (g, o) => burst(g, o, 1, 4, 1, (mageLevel(g, g.s8(o + 0xb)) - 1) >> 1),
  0x12e3: (g, o) => burst(g, o, 2, 4, 0, Math.trunc(mageLevel(g, g.s8(o + 0xb)) / 3)),
  0x141e: (g, o) => burst(g, o, 1, 6, 0, mageLevel(g, g.s8(o + 0xb))),
  0x146b: (g, o) => burst(g, o, 5, 6, 0, mageLevel(g, g.s8(o + 0xb))),
  0x1530: (g, o) => holds(g, o, 1),
  0x162a: (g, o) => burst(g, o, 1, 6, 0, mageLevel(g, g.s8(o + 0xb))),
  0x17d8: (g, o) => {
    const first = burst(g, o, 1, 6, 0, mageLevel(g, g.s8(o + 0xb)));
    if (first) {
      for (let k = 0; k < 4; k++) {
        const at = g.u16(o + 4);
        g.w16(o + 4, (at + g.s8(0x5733 + k)) & 0x3ff);
        burst(g, o, 1, 6, 0, mageLevel(g, g.s8(o + 0xb)));
        g.w16(o + 4, at);
      }
    }
    return first;
  },
  0x1a30: (g, o) => holds(g, o, 2),
  0x2032: (g, o) => burst(g, o, 6, 8, 0, 0),
  0x208a: (g, o) => burst(g, o, 0, 0, 0xc, 1),
  // a beam that kills one member who fails a save
  0x20a8: (g, o) => {
    if (g.u16(o + 4) !== g.u16(A.party)) return 0;
    // one die for the first member tried (1..6 although the places are 0..5), then round from 0
    for (let k = 0, ch = roll(g, 1, 6, 0); k < 6; k++, ch = ch + 1 >= 6 ? 0 : ch + 1) {
      if (!fit(g, ch, 3) || halfForChar(g, ch, 1)) continue;
      damageChar(g, ch, 0x64);
      say(g, 'msg.slain', ch);
      return 1;
    }
    return 0;
  },
  // a death cloud on the members below level 8
  0x2145: (g, o) => {
    if (g.u16(o + 4) !== g.u16(A.party)) return 0;
    say(g, 'msg.cloud');
    let left = roll(g, 1, 4, 0);
    for (let ch = 0; ch < 6; ch++) {
      if (!fit(g, ch, 3) || g.s8(chr(ch) + 0x24) >= 8) continue;
      damageChar(g, ch, 0x64);
      if (!--left) break;
    }
    return 1;
  },
};
/** 2414:0172, spell records: the impact routine at record +14 */
export function impact(g: Game, o: number): boolean {
  const fn = IMPACT[g.u16(o + 0xe)];
  return fn ? !!fn(g, o) : false;
}

// ---- touch ------------------------------------------------------------------------------------------------------
/** 1ef3:0e1b: a hand in the front row on the monster ahead */
function touch(g: Game, n: number, sides: number, add: number): void {
  const by = caster(g);
  if (!g.u8(0x5717 + by)) { say(g, 'msg.cannotReach', by); return; }
  const block = g.step(g.u16(A.party), g.u16(A.dir)), m = reachable(g, by, block);
  if (m < 0) return;
  if (!hits(g, by, m, 0, 1)) { say(g, 'msg.spellMiss', by); return; }
  const dmg = roll(g, n, sides, add);
  if (!resists(g, m)) damageMonster(g, mon(m), dmg);
}

/** 18e6:16d6 with 18e6:1634: dice on the monsters of a block, in the order of the facing */
function onBlock(g: Game, block: number, n: number, sides: number, add: number, save: number): void {
  const at = [-1, -1, -1, -1, -1];
  for (let i = 0; i < 30; i++) if (g.u16(mon(i) + 2) === block) at[g.s8(mon(i) + 4)] = i;
  g.w16(0xf518, 1);
  const hurt = (i: number) => {
    const level = g.s8(TYPES + 27 * g.s8(mon(i)) + 2);
    let dmg = roll(g, n, sides, add);
    if (save && roll(g, 1, 20, 0) >= saveNeeded(g, 0, level, 4)) dmg = save === 1 ? dmg >> 1 : 0;
    if (!resists(g, i)) damageMonster(g, mon(i), dmg);
  };
  if (at[4] !== -1) hurt(at[4]!);                        // and on through the two places, as compiled
  const order = 0x32bb + 2 * g.u16(A.dir);
  for (let k = 0; k < 2; k++) if (at[g.s8(order + k)] !== -1) hurt(at[g.s8(order + k)]!);
  flushHits(g, block);
}

/** 18e6:0e48: the monsters a spell hit on the spot show it, and the dead ones fall */
export function flushHits(g: Game, di: number): void {
  // as compiled the "anything to redraw" flag starts as whatever the caller left in the DI register
  let any = !!di;
  for (let i = 0; i < 30; i++) {
    const m = mon(i);
    if (!(g.u8(m + 0x16) & 2)) continue;
    g.w8(m + 0x16, g.u8(m + 0x16) & 0xfd);
    any = true;
    if (g.s16(m + 0xe) <= 0) kill(g, m);
  }
  g.w8(V.redraw, any ? 1 : 0);
  if (any) { g.w16(0x849a, 1); g.w16(0x849c, 0); }
  g.w16(0xdd10, 0);
  g.w16(0xf518, 0);
}

/** 18e6:000b */
function scare(g: Game, m: number): void {
  const mode = g.s8(m + 8);
  if (mode === 7 || mode === 8 || mode === 10) return;
  g.w8(m + 8, 0);
  g.w8(m + 5, (direction(g, g.u16(m + 2), g.u16(A.party)) ^ 4) >> 1);
  g.w8(m + 0x16, g.u8(m + 0x16) | 8);
}

// ---- the spells -------------------------------------------------------------------------------------------------
type Cast = (g: Game) => void;
const send = (kind: number): Cast => g => launch(g, caster(g), kind, g.u16(A.party), g.s8(V.quarter), g.u16(A.dir));
const curing = (n: number, sides: number, add: number): Cast => g => { heal(g, g.s8(V.target), roll(g, n, sides, add)); };
const touching = (n: number, sides: number, add: number): Cast => g => touch(g, n, sides, add);
const each = (f: (c: number, i: number) => void) => { for (let i = 0; i < 6; i++) f(chr(i), i); };
const spellNo = (g: Game) => g.s8(V.spell);
/** 1de8:0d5e as a call: the host supplies the hand test */
const acUpdate = (g: Game, ch: number) => armorClass(g, ch, handFree);
/** 1ef3:12a1: a character shows again */
export function endInvisible(g: Game, c: number): void { clearEffect(g, c, 4); redraw(g, g.s8(V.target)); }

const hold: Cast = send(4);
const detect: Cast = g => {
  g.w8(V.effects, g.u8(V.effects) | 1);
  say(g, 'view.draw');
  lasting(g, spellNo(g), 0, 2, 1);
};
const dispel: Cast = g => {
  const c = targetPtr(g);
  say(g, 'msg.dispel', g.u8(V.target));
  for (let i = 0; i < 10; i++) {
    const code = g.s8(c + 0xd5 + i);
    if (code < 0) {
      end(g, -code, c);
      g.w8(c + 0xd5 + i, 0);
      g.w32(c + 0xad + 4 * i, 0);
    }
    // inside the loop, as compiled
    if (effects(g, c) & 4) endInvisible(g, c);
    if (g.s8(c + 0xdf) > 0) acUpdate(g, g.u8(c));
  }
  g.w8(c + 0xdf, 0);
  g.w16(c + 0xe3, 0); g.w16(c + 0xe5, 0);
  redraw(g, g.s8(c));
};

/** the cast routines, by spell number; the game's routines for 11, 23 and 44 do nothing */
const CAST: Record<number, Cast> = {
  1: g => {                                                                      // armor
    const c = targetPtr(g), mod = (g.u16(0x349e + 2 * g.s8(c + 0x15)) << 16) >> 16;
    if (g.s8(c + 0x1d) <= mod + 6) { say(g, 'msg.armorHigh', g.u8(V.target)); return; }
    g.w8(c + 0xdf, mageLevel(g, caster(g)) + 8);
    acUpdate(g, g.s8(V.target));
  },
  2: g => { onBlock(g, g.step(g.u16(A.party), g.u16(A.dir)), 1, 3, mageLevel(g, caster(g)) << 1, 1); g.w8(V.redraw, 1); },   // burning hands
  3: detect,
  4: send(0),                                                                    // magic missile
  6: g => { orEffect(g, chr(caster(g)), 2); acUpdate(g, caster(g)); lasting(g, spellNo(g), 0, 5, 1); },     // shield
  7: g => {                                                                      // shocking grasp
    const hand = freeHand(g, targetPtr(g)), level = mageLevel(g, caster(g));
    const type = conjureType(g, { name: 0, word2: 0, b4: 0, b5: 0xf, small: 1, large: 8, h: level, word: 1 });
    const item = conjureItem(g, 0x10, 0x52, 0, type);
    g.w16(targetPtr(g) + 0x77 + 2 * hand, item);
    redraw(g, caster(g));
    lasting(g, spellNo(g), 0, 1, 1);
  },
  8: g => { orEffect(g, targetPtr(g), 4); redraw(g, g.s8(V.target)); },          // invisibility
  10: send(1),
  11: () => {},
  12: dispel,
  13: send(2),
  14: send(3),
  15: g => {                                                                     // haste
    each((c, i) => {
      if (!(g.u8(c + 1) & 1)) return;
      orEffect(g, c, 8);
      g.w8(V.target, i);
      lasting(g, spellNo(g), 3, 1, 1);
    });
  },
  16: hold,
  17: g => { each(c => orEffect(g, c, 4)); redrawAll(g); },                      // invisibility, all
  18: send(5),
  19: g => {                                                                     // vampiric touch
    const hand = freeHand(g, targetPtr(g)), level = mageLevel(g, caster(g)) >> 1;
    const type = conjureType(g, { name: 0, word2: 0, b4: 0, b5: 0xf, small: level, large: 6, h: 0, word: 1 });
    const item = conjureItem(g, 0x18, 0x53, 0, type);
    g.w16(targetPtr(g) + 0x77 + 2 * hand, item);
    redraw(g, caster(g));
    lasting(g, spellNo(g), 0, 1, 1);
  },
  20: g => {                                                                     // fear
    say(g, 'spell.flash');
    const block = g.step(g.u16(A.party), g.u16(A.dir));
    for (let i = 0; i < 30; i++) {
      const m = mon(i), t = TYPES + 27 * g.s8(m);
      if (g.u16(m + 2) !== block || !(g.u16(t + 0xf) & 3) || resists(g, i)) continue;
      const need = saveNeeded(g, 0, g.s8(t + 2), 4);
      if (roll(g, 1, 20, 0) < need) scare(g, m);
    }
  },
  21: send(6),
  22: g => { g.w8(targetPtr(g) + 0xe0, roll(g, 1, 4, 0) + (mageLevel(g, caster(g)) >> 1)); },     // stoneskin
  23: () => {},
  24: g => {                                                                     // cone of cold
    const level = mageLevel(g, caster(g));
    say(g, 'spell.cone');
    const offsets = g.u16(0x5763 + 4 * g.u16(A.dir));
    g.w16(0xf518, 1);
    let di = 0;                                                 // the wrapper does not set it
    for (let k = 0; k < 7; k++) {
      const block = (g.u16(A.party) + g.s8(offsets + k)) & 0x3ff;
      for (const m of monstersAt(g, block, 4, g.u16(A.dir), 1, 1)) {
        const dmg = roll(g, level, 4, level);
        di = dmg;
        if (!resists(g, m)) damageMonster(g, mon(m), dmg);
      }
    }
    flushHits(g, di);
  },
  25: send(7),
  26: g => {                                                                     // bless
    if (g.u8(V.effects) & 0x10) { say(g, 'msg.already'); return; }
    lasting(g, spellNo(g), 6, 0, 1);
    g.w8(V.effects, g.u8(V.effects) | 0x10);
    say(g, 'view.draw');
  },
  27: curing(1, 8, 0),
  28: touching(1, 8, 0),
  29: detect,
  30: g => { orEffect(g, targetPtr(g), 0x200); lasting(g, spellNo(g), 0, 3, 1); },                 // protection from evil
  31: g => {                                                                     // aid
    if (!fit(g, g.s8(V.target), 3)) { say(g, 'msg.aidFails', g.u8(V.target)); return; }
    const c = targetPtr(g);
    orEffect(g, c, 0x40);
    const r = roll(g, 1, 8, 0);
    if (g.s8(c + 0x1b) >= sbyte(g.u8(c + 0x1b) + r)) return;
    g.w8(c + 0xe2, g.u8(c + 0xe2) + r);
    g.w8(c + 0x1b, g.u8(c + 0x1b) + r);
    lasting(g, spellNo(g), 1, 1, 1);
  },
  32: g => {                                                                     // flame blade
    const hand = freeHand(g, targetPtr(g));
    const type = conjureType(g, { name: 0, word2: 0, b4: 0, b5: 0xf, small: 1, large: 4, h: 4, word: 1 });
    const item = conjureItem(g, 0, 0x54, 0, type);
    g.w16(targetPtr(g) + 0x77 + 2 * hand, item);
    redraw(g, caster(g));
    lasting(g, spellNo(g), 4, clericLevel(g, caster(g)) >> 1, 1);
  },
  33: hold,
  34: g => {                                                                     // slow poison
    if (!(g.u8(chr(g.s8(V.target)) + 1) & 2)) { say(g, 'msg.notPoisoned', g.u8(V.target)); return; }
    orEffect(g, targetPtr(g), 0x80);
    lasting(g, spellNo(g), 1, clericLevel(g, caster(g)), 1, 0x7ff8);
  },
  35: g => each(c => g.w8(c + 0x23, 0x64)),                                      // create food
  36: dispel,
  37: g => { orEffect(g, targetPtr(g), 0x100); acUpdate(g, caster(g)); lasting(g, spellNo(g), 0, 5, 1); },        // magical vestment
  38: g => { g.w8(V.effects, g.u8(V.effects) | 0x20); lasting(g, spellNo(g), 0, 2, 1); say(g, 'view.draw'); },     // prayer
  39: g => {                                                                     // remove paralysis
    let left = 4;
    each(c => { if (g.u8(c + 1) & 4 && left) { g.w8(c + 1, g.u8(c + 1) & 0xfb); left--; } });
    say(g, 'view.draw');
  },
  40: curing(2, 8, 1),
  41: touching(2, 8, 1),
  42: g => {                                                                     // neutralize poison
    if (!g.u8(targetPtr(g) + 1)) { say(g, 'msg.notPoisoned', g.u8(V.target)); return; }
    cure(g, g.s8(V.target));
  },
  43: g => { each(c => orEffect(g, c, 0x200)); lasting(g, spellNo(g), 0, clericLevel(g, caster(g)), 1, 0x1554); say(g, 'view.draw'); },
  44: () => {},
  45: curing(3, 8, 3),
  46: touching(3, 8, 3),
  47: send(8),
  48: g => {                                                                     // raise dead
    const c = targetPtr(g);
    if (g.u8(c + 0x1b) !== 0xf6 || g.s8(c + 0x1f) >> 1 === 1) { say(g, 'msg.noEffect', g.u8(V.target)); return; }
    g.w8(c + 0x1b, 1);
    redraw(g, g.s8(V.target));
  },
  49: g => { heal(g, g.s8(V.target), g.s8(chr(caster(g)) + 0x24) << 1); },       // lay on hands
};

/** 1ef3:1ce8: the poison is gone */
export function cure(g: Game, ch: number): void {
  const c = chr(ch);
  g.w8(c + 1, g.u8(c + 1) & 0xfd);
  clearEffect(g, c, 0x80);
  dropTimer(g, ch, -34);
  redraw(g, ch);
}

/** the routines at record +13: what happens when the effect of a spell ends on the character record at `c` */
const END: Record<number, (g: Game, c: number) => void> = {
  0x0f86: (g, c) => acUpdate(g, g.u8(c)),
  0x10ae: g => { g.w8(V.effects, g.u8(V.effects) & 0xfe); say(g, 'view.draw'); },
  0x1176: (g, c) => { clearEffect(g, c, 2); acUpdate(g, g.u8(c)); },
  0x1233: takeConjured,
  0x12a1: endInvisible,
  0x14f9: (g, c) => clearEffect(g, c, 8),
  0x16dc: (g, c) => { if (g.s8(c + 0x1b) > g.s8(c + 0x1c)) g.w8(c + 0x1b, g.u8(c + 0x1c)); takeConjured(g, c); },
  0x1b13: g => g.w8(V.effects, g.u8(V.effects) & 0xef),
  0x1b8d: (g, c) => clearEffect(g, c, 0x200),
  0x1c45: (g, c) => {
    if (g.u8(c + 0xe2)) { g.w8(c + 0x1b, g.u8(c + 0x1b) - g.u8(c + 0xe2)); g.w8(c + 0xe2, 0); }
    clearEffect(g, c, 0x40);
  },
  0x1cd2: (g, c) => clearEffect(g, c, 0x80),
  0x1e1d: (g, c) => { clearEffect(g, c, 0x100); acUpdate(g, caster(g)); },
  0x1e6c: g => { g.w8(V.effects, g.u8(V.effects) & 0xdf); say(g, 'view.draw'); },
  0x1f8f: g => { each(c => clearEffect(g, c, 0x200)); say(g, 'view.draw'); },
};
/** 1ef3:0f86, also when a blow uses up the armour spell (1de8:09b9) */
export const endArmor = (g: Game, c: number): void => END[0x0f86]!(g, c);
function end(g: Game, n: number, c: number): void {
  END[g.u16(rec(n) + 13)]?.(g, c);
}
/** 1ef3:0d78: a character's effect timer of spell `n` runs out */
export function expire(g: Game, n: number, ch: number): void {
  say(g, 'msg.spellEnds', ch, n);
  g.w8(V.expiring, ch);
  end(g, n, chr(ch));
  const flags = g.u8(rec(n) + 4);
  if (flags & 7) redraw(g, ch);
  else if (flags & 8) redrawAll(g);
}

/** 19c4 melee, 1ef3:18a2: stoneskin takes a blow; true when the skin took it */
export function absorb(g: Game, c: number): boolean {
  if (!g.u8(c + 0xe0)) return false;
  g.w8(c + 0xe0, g.u8(c + 0xe0) - 1);
  return true;
}

// ---- casting ------------------------------------------------------------------------------------------------------
/** 1ef3:2604: a scroll is used up, a wand loses a charge */
function consume(g: Game, ch: number, hand: number): void {
  const item = g.u16(invAddr(ch, hand)), type = g.s8(itemRec(item) + 4);
  if (type === 0x22 || type === 0x23) deleteHand(g, ch, hand);
  else if (type === 0x30) {
    if ((g.u8(itemRec(item) + 2) & 0x3f) - 1 === 0) deleteHand(g, ch, hand);
    else g.w8(itemRec(item) + 2, g.u8(itemRec(item) + 2) - 1);
  }
}
/** 1ef3:026f: after a scroll or wand: the hand is busy, the book's caster is back */
function afterScroll(g: Game): void {
  g.w16(V.scroll, g.u16(V.scroll) - 1);
  const c = chr(caster(g)), hand = g.u8(V.scroll);
  g.w8(c + 0x1e, g.u8(c + 0x1e) ^ (1 << (hand & 7)));
  g.call('char.timer', g.u8(V.caster), 0x12, 0, hand + 2, 1);
  redraw(g, caster(g));
  g.w8(V.caster, g.u8(V.keepCaster));
  g.w8(V.book, g.u8(V.keepBook));
  g.w16(V.scroll, 0);
}

/** 2039:128f, in the wrapper: a memorised spell is used: the level's list closes up, and it goes to the end negated */
export function useMemorised(g: Game, list: number, level: number, index: number): void {
  const at = list + 6 * level, n = g.u8(at + index);
  if (index < 5) for (let i = index; i < 5; i++) g.w8(at + i, g.u8(at + i + 1));
  g.w8(at + 5, -n);
}

/**
 * 1ef3:2676: spell `n` by the caster in V.caster. A scroll (or wand) in hand `hand` when V.scroll is set, else a
 * memorised spell. 'target' when the spell then needs a party member (see `castOn`), 'no' when it could not be cast.
 */
export function cast(g: Game, n: number, hand: number): 'done' | 'target' | 'no' {
  const r = rec(n), by = caster(g), c = chr(by);
  g.w8(V.spell, n);
  if (g.u8(r + 0x12) & 1 && effects(g, c) & 4) endInvisible(g, c);
  g.w16(V.fn, g.u16(r + 5)); g.w16(V.fn + 2, g.u16(r + 7));
  g.w8(V.quarter, g.u8(0x1a1b + 4 * g.u16(A.dir) + (by > 3 ? by - 2 : by)));
  const kind = g.u8(r + 4);
  if (kind & 2) {
    const h0 = g.u16(c + 0x77), h1 = g.u16(c + 0x79);
    if (h0 && h1) { say(g, 'msg.handsFull', by); return 'no'; }
    if (conjured(h0) || conjured(h1)) { say(g, 'msg.twoActive', by); return 'no'; }
  }
  if (g.u16(V.scroll)) consume(g, by, hand);
  else useMemorised(g, g.u16(0xdd14), g.s8(0xdde2), g.s8(0xa9c5));
  say(g, 'msg.casts', g.u8(V.caster), n);
  if (kind & 1) { say(g, 'spell.ask'); return 'target'; }
  g.w8(V.target, by);
  g.w16(V.targetPtr, c);
  g.call('sound', g.u8(r + 0x11));
  if (kind & 6) g.call('char.flash', g.u8(V.target));
  else if (kind & 8) g.call('char.flash', 0xffff);
  finish(g, n);
  return 'done';
}
function finish(g: Game, n: number): void {
  CAST[n]?.(g);
  if (g.u8(rec(n) + 4) & 4) redraw(g, g.s8(V.target));
  if (g.u16(V.scroll)) afterScroll(g);
}
/** 1ef3:08cf: the chosen member; -1 gives up (the spell stays spent) */
export function castOn(g: Game, ch: number): void {
  const n = g.s8(V.spell);
  g.w8(V.target, ch);
  if (sbyte(ch) === -1) { if (g.u16(V.scroll)) afterScroll(g); return; }
  g.w16(V.targetPtr, chr(ch));
  if (!(g.u8(chr(ch) + 1) & 1)) return;
  say(g, 'msg.casts', g.u8(V.caster), n);
  g.call('sound', g.u8(rec(n) + 0x11));
  g.call('char.flash', g.u8(V.target));
  CAST[n]?.(g);
  redraw(g, g.s8(V.target));
  if (g.u16(V.scroll)) afterScroll(g);
}

/** a memorised spell from a book: the variables the spell book window (1ef3:21e0) sets before casting */
export function castMemorised(g: Game, ch: number, cleric: boolean, level: number, index: number): 'done' | 'target' | 'no' {
  const list = (chr(ch) + (cleric ? 0x55 : 0x37)) & 0xffff, v = g.s8(list + 6 * level + index);
  if (v <= 0) return 'no';
  g.w8(V.caster, ch);
  g.w8(V.book, cleric ? 1 : 0);
  g.w16(V.scroll, 0);
  g.w16(0xdd14, list);
  g.w8(0xdde2, level);
  g.w8(0xa9c5, index);
  return cast(g, cleric ? v + 0x19 : v, 0);
}
/** the memorised spells of a character as the book lists them; names are the executable's own, read at run time */
export function memorised(g: Game, ch: number, cleric: boolean): { level: number; index: number; spell: number; name: string }[] {
  const list = (chr(ch) + (cleric ? 0x55 : 0x37)) & 0xffff, out = [];
  for (let level = 0; level < 5; level++) for (let index = 0; index < 6; index++) {
    const v = g.s8(list + 6 * level + index);
    if (v <= 0) continue;
    const spell = cleric ? v + 0x19 : v;
    let name = '';
    for (let p = g.u16(rec(spell)); g.u8(p) && name.length < 30; p++) name += String.fromCharCode(g.u8(p));
    out.push({ level, index, spell, name });
  }
  return out;
}

/** 1ef3:28ed: a scroll or wand in `hand` casts spell `n` for `ch` */
export function castFromHand(g: Game, ch: number, n: number, hand: number): 'done' | 'target' | 'no' {
  g.w16(V.keepCaster, g.s8(V.caster));
  g.w16(V.keepBook, g.s8(V.book));
  g.w16(V.scroll, hand + 1);
  g.w8(V.caster, ch);
  g.w8(V.book, n > 0x19 ? 1 : 0);
  return cast(g, n, hand);
}

/** 1bd2:0114 and 1bd2:0ee8: the use of a scroll (kinds 9 mage, 10 cleric) or wand (18) in a hand */
export function useScroll(g: Game, ch: number, hand: number, use: number): 'done' | 'target' | 'no' {
  const value = g.s8(itemRec(g.u16(invAddr(ch, hand))) + 0xd);
  if (use === 9) return castFromHand(g, ch, value, hand);
  if (use === 10) return castFromHand(g, ch, value + 0x19, hand);
  return useWand(g, ch, hand, value);
}
function useWand(g: Game, ch: number, hand: number, value: number): 'done' | 'target' | 'no' {
  if (!value) { say(g, 'msg.wandEmpty', ch); return 'no'; }
  if (value !== 5) return castFromHand(g, ch, g.s8(0x38fa + value), hand);
  // the wand that pushes: the monsters ahead go one square further
  const dir = g.u16(A.dir), near = g.step(g.u16(A.party), dir), far = g.step(near, dir);
  g.call('sound', 0x62);
  say(g, 'spell.flash');
  if (!(g.u8(A.wallFlags + g.s8(g.block(far) + (dir ^ 2))) & 4) || g.u8(g.block(far) + 4) & 7 || !(g.u8(g.block(near) + 4) & 7)) {
    say(g, 'msg.wandFails', ch);
    return 'no';
  }
  for (let i = 0; i < 30; i++) if (g.u16(mon(i) + 2) === near) { relocate(g, mon(i), far, -1); g.w8(V.redraw, 1); }
  return 'done';
}
