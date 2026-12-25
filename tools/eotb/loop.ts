/**
 * What the game's main loop does besides input, timers and drawing (file 0xE35A-0xE43D of EOB.EXE): the background
 * sound of levels 1 to 3 and the clerics' and paladins' turning of undead on levels 2 and 7.
 */
import { A, type Game } from './rules.ts';
import { damageMonster, direction } from './monsters.ts';
import { classPlace, flushHits, monstersAt } from './spells.ts';

const CHARS = 0xf580, CSIZE = 0xf3, M = A.monsters, MSIZE = 0x1c, TYPES = 0x1a3b, ITEMS = 0x8dd0, ITEM_TYPES = 0xa9f0;
const NEXT_SOUND = 0xfc5a, TURNING = 0x3618;
const roll = (g: Game, n: number, sides: number, add: number) => (g.roll(n, sides, add) << 16) >> 16;

/** the clock of the next background sound, 4 to 13 seconds on */
const nextSound = (g: Game) => g.w32(NEXT_SOUND, (g.u32(A.clock) + ((roll(g, 1, 10, 3) * 18 << 16) >> 16)) >>> 0);
/** before the loop's first pass */
export const loopStart = (g: Game): void => { nextSound(g); };

/** 0xE3BE: on levels 1 to 3, sound 1Eh from somewhere up to eleven squares along the row */
export function ambientSound(g: Game): void {
  const level = g.s16(A.level);
  if (g.u32(NEXT_SOUND) >= g.u32(A.clock) || level <= 0 || level >= 4) return;
  nextSound(g);
  g.call('sound.at', 0x1e, (g.u16(A.party) + roll(g, 1, 12, -1)) & 0xffff);
}

/** 1d1c:08b1: a holy symbol (use 6) in either hand */
const holds = (g: Game, o: number) => [0, 1].some(hand => {
  const item = g.u16(o + 0x77 + 2 * hand);
  return !!item && g.u16(ITEM_TYPES + 16 * g.s8(ITEMS + 14 * item + 4) + 0xe) === 6;
});

/** 1d1c:0903: the member who turns best and at what level (a paladin two levels below), packed as the game does */
function turner(g: Game): number {
  let who = 0, best = 0;
  for (let ch = 0; ch < 6; ch++) {
    const o = CHARS + CSIZE * ch;
    // 1d1c:0670(ch, 0xd): present, hit points above none, not held
    if (!(g.u8(o + 1) & 1) || g.s8(o + 0x1b) <= 0 || g.u8(o + 1) & 4 || !holds(g, o)) continue;
    const cls = g.s8(o + 0x20), cleric = classPlace(g, cls, 2);
    const at = cleric >= 0 ? cleric : classPlace(g, cls, 4);
    if (at < 0) continue;
    const level = g.s8(o + 0x24 + at) - (cleric >= 0 ? 0 : 2);
    if (level > best) { best = level; who = ch; }
  }
  return ((who << 8) + best) & 0xffff;
}

/** 1d1c:09cb: one monster against a die: destroyed, sent running, or unmoved */
function turnOne(g: Game, m: number, die: number, level: number): boolean {
  const need = g.s8(TURNING + 14 * g.s8(TYPES + 27 * g.s8(m) + 0x19) + Math.min(level, 14));
  if (need === -1) { damageMonster(g, m, 100); return true; }
  if (die < need) return false;
  g.w8(m + 0x16, g.u8(m + 0x16) | 8);
  g.w8(m + 5, (direction(g, g.u16(m + 2), g.u16(A.party)) ^ 4) >> 1);
  return true;
}

/** 1d1c:0a43, at the end of every pass; the die is cast whenever somebody able stands before a monster.
 * Returns the member who turned something, or -1. */
export function turnUndead(g: Game): number {
  const level = g.u16(A.level);
  if (level !== 2 && level !== 7) return -1;
  const ahead = (g.u16(A.party) + g.s8(0x1790 + g.u16(A.dir))) & 0x3ff;
  if (!(g.u8(g.block(ahead) + 4) & 7)) return -1;
  const best = turner(g);
  if (!best) return -1;
  const here = monstersAt(g, ahead, 4, 4, 1, 1).slice(0, 5), die = roll(g, 1, 20, 0);
  let turned = false;
  for (const i of here) {
    const m = M + MSIZE * i;
    if (!(g.u8(TYPES + 27 * g.s8(m) + 0xf) & 4) || g.u8(m + 0x16) & 0x10) continue;
    g.w16(0xf518, 1);
    g.w8(m + 0x16, g.u8(m + 0x16) | 0x10);       // tried once
    if (turnOne(g, m, die, best & 0xff)) turned = true;
  }
  if (turned) {
    g.call('text.build', 0xfe6e, g.dsSeg, 0x550e, g.dsSeg, CHARS + 2 + CSIZE * (best >> 8), g.dsSeg);
    g.call('text.show', 0xfe6e, g.dsSeg);
    g.call('sound', 0x5f);
    g.call('turn.flash');                        // 1ef3:06e7: draws; the host does its one state write
    g.call('view.draw', 1);                      // 18e6:0e48 draws before it looks
    flushHits(g, best);
  }
  g.w16(0xf518, 0);
  return turned ? best >> 8 : -1;       // who turned them, for the line the game prints
}
