/**
 * Spells that fly, in `START.EXE`: the launch (0x2166A), what a flying spell does where it is (the routine its record
 * points to, mostly over 0x21735), and monsters' casting and throwing (0x1A2CC, 0x1A333). The flight itself is
 * `flight.ts`. Compared with the program under Unicorn (`rules_oracle/burst.py`); docs/eotb2/dosvga/game-rules.md
 * section 26.
 */
import { make } from './items.ts';
import { hurt, monsterHits } from './blow.ts';
import { FLYING, launch } from './flight.ts';
import { awardExperience, blowDamage, saves } from './member.ts';
import { M, monAt, removeMonster, type Run } from './monsters.ts';
import { levelOf, memberAt, present } from './party.ts';
import { hits, holdMonster, monsterBlow } from './strike.ts';
import { special } from './timers.ts';
import { B, type Game2 } from './remake/rules.ts';

/** a reader of the program's image: segment as the file has it */
export type Far = (segment: number, offset: number) => number;
/**
 * data segment: the launch table (spell, range, flags, kind), the quarters nearest first (dir, quarter), the squares
 * an ice storm spreads to; `quarters` is in the segment before (file 0x2A16): whether the far monsters count
 */
export const BURST = { launch: 0x2558, nearest: 0x3106, spread: 0x58a2, place: 0x2352, party: 0x6ddc, defend: 2, several: 0xe5a2, redraw: 0xd0aa } as const;
const SPELLS = 0x29a6, QUARTERS = 0x2a16;
const obj = (i: number) => FLYING.base + FLYING.size * i;
const s8 = (v: number) => (v << 24) >> 24;
const word = (far: Far, seg: number, at: number) => far(seg, at) | (far(seg, at + 1) << 8);
const entryAt = (g: Game2, index: number) => 25 * g.s8(BURST.launch + 4 * index);

/** 0x2166A: spell `index` of the launch table flies from `block`; `by` -1 for a monster. Nothing when all ten fly */
export function launchSpell(g: Game2, by: number, index: number, block: number, pos: number, dir: number): void {
  let o = -1;
  for (let i = 0; i < FLYING.count && o === -1; i++) if (!g.u8(obj(i))) o = obj(i);
  if (o === -1) return;
  g.w8(o, 2);
  g.w16(o + 2, 1);
  g.w8(o + 0xc, g.u8(BURST.launch + 4 * index + 2));
  g.w8(o + 7, dir);
  g.w8(o + 0xd, g.u8(BURST.launch + 4 * index + 1));
  g.w16(o + 4, block);
  g.w8(o + 6, pos);
  g.w16(o + 8, index);
  g.w8(o + 0xa, g.u8(BURST.launch + 4 * index + 3));
  g.w8(o + 0xb, by);
  g.w8(BURST.redraw, 1);
}

/** 0x1B442: the monsters a spell at this quarter meets: all of them, the nearest, or the first that stands there */
export function struck(g: Game2, far: Far, block: number, pos: number, dir: number, all: boolean, nearest: boolean): number[] {
  const q = pos < 4 ? s8(far(QUARTERS, 4 * s8(dir) + pos)) : 1, out: number[] = [];
  const here = (i: number) => g.u16(monAt(i) + 2) === block, at = (i: number) => g.s8(monAt(i) + 4);
  const stands = (i: number) => here(i) && (at(i) === pos || (at(i) === 4 && q !== 0));
  if (all) {
    for (let i = 0; i < M.count; i++) if (here(i) && (at(i) !== 4 || q !== 0)) out.push(i);
  } else if (nearest) {                                            // 0x1B3BA
    let best = -1, rank = 5, exact = -1;
    for (let i = 0; i < M.count && exact === -1; i++) {
      if (!here(i)) continue;
      if (at(i) === pos) { exact = i; break; }
      for (let k = 0; k < 4; k++) if (g.u8(monAt(i) + 4) === g.u8(BURST.nearest + 16 * s8(dir) + 4 * pos + k) && k < rank) { rank = k; best = i; }
    }
    const one = exact !== -1 ? exact : best;
    if (one !== -1) out.push(one);
  } else {
    for (let i = 0; i < M.count; i++) if (stands(i)) { out.push(i); break; }
  }
  return out;
}

/**
 * 0x1AA42: after an area, the monsters hurt in sight fall. The panels are marked for drawing when one was hurt, or (as
 * compiled, the register that says so is the caller's) when `was` is not zero: the spell's kind of harm
 */
export function settle(g: Game2, was: number, run: Run): void {
  let any = was !== 0;
  for (let i = 0; i < M.count; i++) {
    const m = monAt(i);
    if (!(g.u8(m + 0x16) & 2)) continue;
    g.w8(m + 0x16, g.u8(m + 0x16) & 0xfd);
    any = true;
    if (g.s16(m + 0xe) <= 0) removeMonster(g, m, run, xp => awardExperience(g, xp));
  }
  g.w8(BURST.redraw, any ? 1 : 0);
  if (any) { g.w16(0x668e, 0); g.w16(0x668c, 1); }
  g.w8(BURST.several, 0);
}

/**
 * 0x21735: the spell in record `o` hurts what is where it is: `times`d`pips`+`add`, `mult` times over. Returns whether
 * it met something that stops it
 */
export function damageWhere(g: Game2, far: Far, o: number, times: number, pips: number, add: number, mult: number, run: Run): number {
  const flags = g.u8(o + 0xc), party = !!(flags & 0x10), all = !!(flags & 2), one = !!(flags & 1), aimed = !!(flags & 4);
  const save = flags & 8 ? 4 : 5, onSave = flags & 8 ? 0 : 3;
  const index = g.u16(o + 8), by = g.s8(o + 0xb), block = g.u16(o + 4);
  let kind = word(far, SPELLS, entryAt(g, index) + 0x17);
  if (by >= 0) kind |= 0x800;
  if (mult <= 0) mult = 1;
  const amount = () => s8(g.roll(times, pips, add) * mult);
  let hit = 0;
  if (g.u8(g.block(block) + 4) & 7 && (by >= 0 || party)) {
    const list = struck(g, far, block, g.s8(o + 6), g.u8(o + 7), all, one);
    g.w8(BURST.several, 1);
    for (const i of list) {
      const points = amount();
      if (aimed && !hits(g, by, i, 0, false)) continue;
      monsterBlow(g, i, 0, 0, points, kind, save, onSave, run);
      hit = 1;
    }
    settle(g, kind, run);
  }
  if (block === g.u16(B.party) && (by < 0 || party)) {
    const harm = (c: number) => {
      const points = blowDamage(g, c, { times: 0, pips: 0, add: amount(), flags: kind, save, onSave });
      hit = 1;
      if (points) hurt(g, c, points);
    };
    if (all) {
      for (let c = 0; c < 6; c++) {
        if (!present(g, c, 1)) continue;
        if (monsterHits(g, M.base, c) || !aimed) harm(c);
      }
    } else {
      let p = g.s8(BURST.place + 4 * g.u16(B.dir) + (g.u8(o + 6) & 3));
      if (p > 2 && (present(g, 5, 1) || present(g, 6, 1)) && g.roll(1, 2, -1)) p += 2;
      const who = 0xe608 + 0x159 * p;
      if (index === 0 && g.u16(who + 0x149) & 8) hit = 1;           // magic missile against a shield
      else if (g.u8(who + 1) & 1) { if (monsterHits(g, M.base, p) || !aimed) harm(p); }
    }
  }
  if (hit && flags & 0x40) g.call('burst', g.u16(o + 4), index);
  else if (index === 4) hit = 0;                                    // lightning goes on
  return hit;
}

/** what record `o`, a flying spell, does where it is; non-zero ends its flight */
export function impact(g: Game2, far: Far, o: number, run: Run): number {
  const index = g.u16(o + 8);
  const level = () => levelOf(g, g.s8(o + 0xb), false);
  const list = () => struck(g, far, g.u16(o + 4), g.s8(o + 6), g.u8(o + 7), true, true);
  switch (index) {
    case 0: return damageWhere(g, far, o, 1, 4, 1, (level() - 1) >> 1, run);        // magic missile
    case 1: return damageWhere(g, far, o, 2, 4, 0, Math.trunc(level() / 3), run);   // acid arrow
    case 2: return damageWhere(g, far, o, 1, 6, 0, level(), run);                   // fireball
    case 4: return damageWhere(g, far, o, 1, 6, 0, level(), run);                   // lightning
    case 5: {                                                                       // ice storm
      const hit = damageWhere(g, far, o, 1, 6, 0, level(), run);
      if (hit) {
        for (let k = 0; k < 4; k++) {
          const at = g.u16(o + 4);
          g.w16(o + 4, (at + g.s8(BURST.spread + k)) & 0x3ff);
          damageWhere(g, far, o, 1, 6, 0, level(), run);
          g.w16(o + 4, at);
        }
      }
      return hit;
    }
    case 3: {                                                                       // hold person
      if (g.u16(o + 4) !== g.u16(B.party)) { let any = 0; for (const i of list()) any |= holdMonster(g, i, 0, true, 4, run); return any; }
      let left = g.roll(1, 4, 0), c = g.roll(1, 6, 0);
      for (let k = 0; k < 6; k++) {
        if (present(g, c, 3)) { special(g, c, 4, 4); left--; }
        if (!left) break;
        if (++c >= 6) c = 0;
      }
      return 1;
    }
    case 6: { let any = 0; for (const i of list()) any |= holdMonster(g, i, 1, true, 4, run); return any; } // hold monster
    case 7: return damageWhere(g, far, o, 6, 8, 0, 0, run);                         // flame strike
    case 8: {                                                                       // a monsters' spell (number 63)
      if (!(g.u16(BURST.party + 2) & BURST.defend)) return damageWhere(g, far, o, 12, 10, 6, 0, run);
      const hit = damageWhere(g, far, o, 4, 10, 6, 0, run);
      if (hit) { g.w16(BURST.party + 2, g.u16(BURST.party + 2) & ~BURST.defend); g.call('party.redraw'); }
      return hit;
    }
  }
  if (index >= 9 && index <= 13) return monsterSpell(g, far, o, index, run);
  g.call('skip:a flying spell');
  return 0;
}

/** the lines the monsters' spells print (data segment); where the members' walk keeps its count */
const MONSTER_SAY = { many: 0x59c5, one: 0x59a9, hurt: 0x59f1 } as const, WALKED = 0xef48;
/** 0x239E7: the first member present, from a place drawn by lot; -1 when there is none */
function firstMember(g: Game2): number {
  let c = g.roll(1, 6, 0);
  for (g.w16(WALKED, 0); g.u16(WALKED) < 6; g.w16(WALKED, g.u16(WALKED) + 1)) {
    if (present(g, c, 3)) return c;
    if (++c > 6) c = 0;
  }
  return -1;
}
/** 0x23A36: the next one (as compiled, places passed over do not count) */
function nextMember(g: Game2, after: number): number {
  let c = after + 1;
  g.w16(WALKED, g.u16(WALKED) + 1);
  for (let k = 0; g.u16(WALKED) < 6 && k < 64; k++) {
    if (present(g, c, 3)) return c;
    if (++c > 6) c = 0;
  }
  return -1;
}

/**
 * 0x204A0: a saving throw, then a second die held against its answer (0 or 1) instead of against what is needed: as
 * compiled, the amount is always halved
 */
function thrown(g: Game2, c: number): void {
  saves(g, c, 4, 1);
  g.roll(1, 20, 0);
}

/** spells 65 to 69, which only monsters have (0x24EAD, 0x24CDA, 0x24C66, 0x24D51, 0x24DB3) */
function monsterSpell(g: Game2, far: Far, o: number, index: number, run: Run): number {
  if (index === 9) return damageWhere(g, far, o, 0, 0, 18, 0, run);
  if (g.u16(o + 4) !== g.u16(B.party)) return 0;                    // the rest do their work on the party only
  if (index === 10) {                                               // up to 1d4 of those below level 8 are slain
    let left = g.roll(1, 4, 0), c = firstMember(g);
    g.call('spell.say', MONSTER_SAY.many);
    for (; c !== -1 && left > 0; c = nextMember(g, c)) {
      if (g.s8(0xe608 + 0x159 * c + 0x26) < 8) { hurt(g, c, 300); left--; }
    }
  } else if (index === 11) {                                        // one dies, whatever the throw
    const c = firstMember(g);
    if (c !== -1) {
      thrown(g, c);
      hurt(g, c, 300);
      g.call('spell.say', MONSTER_SAY.one, (memberAt(c) + 2) & 0xffff);
    }
  } else if (index === 12) {                                        // one is hurt: 3d8+3
    const c = firstMember(g);
    if (c !== -1) {
      g.call('spell.say', MONSTER_SAY.hurt, (memberAt(c) + 2) & 0xffff);
      hurt(g, c, g.roll(3, 8, 3));
    }
  } else {                                                          // 69: every throw is made and nothing follows
    for (let c = firstMember(g); c !== -1; c = nextMember(g, c)) thrown(g, c);
  }
  return 1;
}

/** 0x1A333's end: monster record `m` uses `entry` of its type's list: a thing thrown, a spell, or the holding gaze */
export function monsterCast(g: Game2, far: Far, m: number, entry: number): void {
  const block = g.u16(m + 2), pos = g.s8(m + 4), dir = g.s8(m + 5);
  if (entry < 0) {
    const item = make(g, -entry);
    if (item && !launch(g, -1, item, block, pos, dir, g.s8(B.items + 14 * item + 4))) g.w16(B.items + 14 * item + 6, 0xffff);
  } else if (entry < 0x14) {
    launchSpell(g, -1, entry, block, pos, dir);
    g.call('sound.door', far(SPELLS, entryAt(g, entry) + 0x12), g.u16(m + 2));
  } else if (entry === 0x14) {
    g.call('sound.door', 0x67, block);
    g.call('print', 0x3146);
    for (let c = 0; c < 6; c++) special(g, c, 4, 1);
  }
}
