/**
 * Abandoned Places 1 (Amiga) fight routines that are understood: a character's melee attack with one hand
 * (`module` 0x400E -> 0x432E) and the hit of an explosion or missile on a square (0x8CDC). Checked against
 * the game's routines (`__tests__/fight.test.ts`, vectors from `oracle/fight.py`). Tables are read from the
 * user's `module`.
 *
 * Not covered: the other attack kinds (jump table 0x40FA: 0x462C, 0x47B6, 0x485C, 0x49AC, 0x4B0E, 0x4BFC,
 * 0x4BFE, 0x4F1E, 0x5012, 0x5020), monster movement and timers (0x621A), monster attacks and missile
 * flight (0x8088..0x8CDB), experience levels.
 */
import { ITEM_TABLES } from './records.ts';

export interface Fighter {
  hp: number; class: number; hitBonus: number; damageBonus: number; defence: number; resist: number;
  recovery: number; experience: number;
  /** Item codes in the two hand places (places 2 and 3). */
  hands: [number, number];
  busy: [number, number]; // ticks until the hand may act again
  anim: [number, number];
  /** Hurt display: timer and amount. */
  hurt: [number, number];
}
export interface Battle {
  members: Fighter[];          // by member index
  order: number[];             // party position -> member index (0x10734)
  place: number[];             // member index -> place in the marching square (0x103CE)
  x: number; y: number; facing: number;
  grid: Uint16Array;           // 32x32, bit 1 party, bit 3 monster
  monsters: Uint8Array[];      // list 8 records, 32 bytes
  rng: number;                 // counter at 0xE1EC
}

const MELEE = 0x432e;
const u8 = (m: Uint8Array, a: number): number => m[0x20 + a];
const s8 = (m: Uint8Array, a: number): number => (u8(m, a) << 24) >> 24;
const u16 = (m: Uint8Array, a: number): number => (u8(m, a) << 8) | u8(m, a + 1);
const s16 = (v: number): number => (v << 16) >> 16;
const rd = (r: Uint8Array, o: number): number => (r[o] << 8) | r[o + 1];
const wr = (r: Uint8Array, o: number, v: number): void => { r[o] = (v >> 8) & 0xff; r[o + 1] = v & 0xff; };

/** 0xE1BA: the game's random bytes are a 256-byte table walked backwards. */
export function random(module: Uint8Array, b: Battle): number {
  b.rng = b.rng === 0 ? 0xff : (b.rng - 1) & 0xffff;
  return u8(module, 0xe1ee + b.rng);
}

const cell = (b: Battle, x: number, y: number): number => b.grid[((y << 16 >> 16) * 32 + (x << 16 >> 16)) & 1023];

/** Live records of the monster list on a square and quarter. */
function* monstersAt(b: Battle, x: number, y: number, quarter: number): Generator<Uint8Array> {
  for (const r of b.monsters) {
    if (r[0] & 0x80) return;
    if (rd(r, 0) && rd(r, 2) === x && rd(r, 4) === y && r[6] === quarter) yield r;
  }
}

/** Take `damage` from a monster; a blow above its hit points clears its live flags and counts only what was left. */
function wound(r: Uint8Array, damage: number): number {
  const hp = rd(r, 12);
  if (hp >= damage) { wr(r, 12, hp - damage); return damage; }
  if (r[15]) {
    r[15] = 0;
    r[16] = 0;
    r[20] = 0;
    r[8] &= 0xfc;
  }
  return hp;
}

/** The click on a hand of the character at party position `k`. */
export function attack(module: Uint8Array, b: Battle, k: number, hand: 0 | 1): void {
  const m = b.order[k];
  const c = b.members[m];
  if (!c.hp) return;
  const item = c.hands[hand];
  if (!((u16(module, ITEM_TABLES.classes + 2 * item) >>> (c.class & 31)) & 1)) return;
  if (u16(module, 0x40fa + 4 * item) * 0x10000 + u16(module, 0x40fa + 4 * item + 2) !== MELEE) return;
  if (c.busy[hand]) return;
  let roll = u16(module, ITEM_TABLES.toHit + 2 * item);
  let damage = u16(module, ITEM_TABLES.damage + 2 * item);
  const mask = u16(module, ITEM_TABLES.damageMask + 2 * item);
  c.busy[hand] = (c.recovery + u16(module, ITEM_TABLES.recovery + 2 * item)) & 0xffff;
  const code = s8(module, 0x409a + k * 4 + b.place[m]);
  roll = (roll + (random(module, b) & 7) + c.hitBonus) & 0xffff;

  if (code >= 0 && code < 4) {
    // a comrade stands in the way
    const t = b.members[b.order[code]];
    if (t.defence >= roll) return;
    damage = (damage + (random(module, b) & mask)) & 0xffff;
    const total = (c.damageBonus + damage) & 0xffff;
    if (total & 0x8000 || !t.hp) return;
    t.hp = t.hp >= total ? t.hp - total : 0;
    t.hurt = [10, total];
    c.anim[hand] = 4;
    return;
  }

  damage = (damage + c.damageBonus) & 0xffff;
  let pick = (code - 4) & 0xffff, other = code & 0xffff;
  let seen = false;
  for (;;) {
    const at = (b.facing * 8 + pick) & 0xffff;
    const entry = 2 * ((s8(module, 0x40aa + s16(at)) - 4) | 0);
    const dir = s8(module, 0x40ca + entry), quarter = u8(module, 0x40ca + entry + 1);
    const x = (b.x + u16(module, 0xad62 + 4 * dir)) & 0xffff, y = (b.y + u16(module, 0xad62 + 4 * dir + 2)) & 0xffff;
    if (!(cell(b, x, y) & 8) || roll & 0x8000) return;
    for (const r of monstersAt(b, x, y, quarter)) {
      seen = true;
      if (((roll << 24) >> 24) <= ((r[11] << 24) >> 24)) return;
      const blow = ((random(module, b) & mask) + damage) & 0xffff;
      if (blow & 0x8000) return;
      c.experience = (c.experience + wound(r, blow) * r[23]) >>> 0;
      c.anim[hand] = 4;
      return;
    }
    // nothing in that quarter: try the neighbouring one once
    if (!other || seen) return;
    pick = ((other ^ 1) - 4) & 0xffff;
    other = 0;
  }
}

/**
 * 0x8CDC: `damage` arrives on a quarter of a square. Monsters there (and the party, if it stands on it) roll
 * to take half. `owner` is the member index + 1 who earns the experience, 0 for none.
 */
export function blast(module: Uint8Array, b: Battle, x: number, y: number, damage: number, quarter: number, owner: number): void {
  const c = cell(b, x, y);
  if (c & 8) {
    for (const r of monstersAt(b, x, y, quarter)) {
      if (!r[15]) continue;
      let d = damage & 0xffff;
      if ((random(module, b) & 15) <= ((r[14] << 24) >> 24)) d >>= 1;
      const taken = wound(r, d);
      if (owner & 0xff) {
        const who = b.members[(owner & 0xff) - 1];
        who.experience = (who.experience + taken * r[23]) >>> 0;
      }
    }
  }
  if (!(c & 2)) return;
  const position = s8(module, 0x6df4 + quarter + b.facing * 4);
  const t = b.members[b.order[position]];
  let d = damage & 0xffff;
  if ((random(module, b) & 15) <= s16(t.resist)) d >>= 1;
  if (!t.hp) return;
  t.hp = t.hp >= d ? t.hp - d : 0;
  t.hurt = [10, d];
}
