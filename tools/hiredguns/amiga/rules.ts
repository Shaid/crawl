/**
 * Hired Guns (Amiga, floppy retail) rules, each checked against the game's own routine
 * (`__tests__/oracle-rules.test.ts`). Small models only: no game runtime.
 *
 * Cell words are plane 1 (see map.ts); layers are 529 cells apart.
 */
import { LAYER } from './map.ts';

export type CellReader = (index: number) => number;

const FLOOR = 0x601, BLOCK = 0x1f802, WATER = 0x60004, AUX = 0xf0000020;
/** block | floor | opaque: what counts as "something above". */
const ABOVE = 0x1fe43;
/** block | opaque. */
const SOLID = 0x1f842;
const blockWord = (b: number): number => (b << 11) | 2;

// ---- monster movement (CODE+0xDC8A) ------------------------------------------------------------

/** Per direction N/E/S/W: the stair-up aux word, the stair-down block word, the cell delta. */
export const STAIR_UP = [0x80000020, 0x90000020, 0xa0000020, 0xb0000020] as const;
export const STAIR_DOWN = [0x9002, 0x9802, 0x8002, 0x8802] as const;
export const STEP = [-23, 1, 23, -1] as const;

export interface MonsterTraits { twoHigh: boolean; waterOnly: boolean }
export interface MonsterStep {
  result: 'refused' | 'bump' | 'moved';
  /** Target cell when `moved`. */
  cell: number;
  openedDoor: boolean;
}

/**
 * One monster step. `noMonster(i)` is plane 3 bit 29. Differs from the player's `tryStep`: it
 * never steps off a ledge, honours the no-monster flag, and applies the two monster traits.
 */
export function monsterStep(at: CellReader, noMonster: (i: number) => boolean, from: number, dir: number, t: MonsterTraits): MonsterStep {
  const out = (result: MonsterStep['result'], openedDoor = false, cell = from): MonsterStep => ({ result, cell, openedDoor });
  const c = at(from);
  const supported = (c & FLOOR) !== 0 || (at(from - LAYER) & BLOCK) !== 0
    || (at(from - 2 * LAYER) & BLOCK) === blockWord(4) || (c & WATER) >= 0x40004;
  if (!supported) return out('refused');
  let to = from + STEP[dir & 3]!;
  const aux = (c & AUX) >>> 0;
  if (aux !== 0 && aux === STAIR_UP[dir & 3]) {
    if ((at(from + LAYER) & ABOVE) !== 0) return out('refused');
    to += LAYER;
  } else {
    const under = at(from - LAYER) & BLOCK;
    if (under !== 0 && under === STAIR_DOWN[dir & 3] && (at(to) & FLOOR) === 0) {
      const u = at(to - LAYER) & SOLID;
      if (u === 0 || (u >= blockWord(32) && u <= blockWord(47))) to -= LAYER;
    }
  }
  if (noMonster(to)) return out('refused');
  if (t.twoHigh && (at(to + LAYER) & ABOVE) !== 0) return out('refused');
  const v = at(to);
  if (t.waterOnly && (v & WATER) < 0x60004) return out('refused');
  const solid = v & SOLID;
  if (solid !== 0) {
    if (solid >= blockWord(20) && solid <= blockWord(21)) return out('refused', true);
    return out('bump');
  }
  const floor = v & FLOOR;
  if (floor !== 0) {
    if ((t.twoHigh || t.waterOnly) && floor === 0x401) return out('refused'); // lift floor
    return out('moved', false, to);
  }
  const b = at(to - LAYER) & BLOCK;
  if (b === 0 || b === blockWord(4)) return out('refused');
  if (b >= blockWord(8) && b <= blockWord(47) && (b <= blockWord(15) || b >= blockWord(22))) return out('refused');
  return out('moved', false, to);
}

// ---- falling (CODE+0x1CC76, one player, one tick) ----------------------------------------------

export interface FallState { cell: number; fallDamage: number; waterFall: number }
export interface Faller { weight: number; agility: number; physique: number }
export interface FallTick extends FallState {
  moved: boolean;
  /** Raw hit passed to `damageFitness` on landing (0 = none). */
  hit: number;
  /** What the block underneath does to the tick, if anything. */
  onto: 'teleport' | 'monster' | 'player' | 'sentry' | null;
}

export function fallTick(at: CellReader, s: FallState, p: Faller): FallTick {
  let { cell, fallDamage, waterFall } = s;
  const done = (extra: Partial<FallTick> = {}): FallTick => ({ cell, fallDamage, waterFall, moved: false, hit: 0, onto: null, ...extra });
  const c = at(cell);
  if ((c & WATER) >= 0x40004) {
    fallDamage = 0;
    if (waterFall !== 0) { waterFall--; return done(); } // water of level 2+: sink one layer every third tick
    waterFall = 2;
  } else waterFall = 0;

  const under2 = at(cell - 2 * LAYER) & BLOCK;
  const under = at(cell - LAYER);
  const onTree = under2 === blockWord(4);
  if (!(c & 1) && !onTree && !(under & 2)) {
    let d = fallDamage;
    if (d === 0) d = ((Math.floor(p.weight / p.agility) + p.physique) & 0xffff) << 5;
    fallDamage = Math.min((d << 1) | 0, 0x1000000);
    cell -= LAYER;
    return done({ moved: true });
  }

  let onto: FallTick['onto'] = null;
  if (!(c & 1)) {
    const b = (onTree ? under2 : under) & BLOCK;
    if (b === blockWord(6)) return done({ fallDamage: (fallDamage = 0), onto: 'teleport' });
    if (b >= blockWord(8) && b < blockWord(16)) onto = 'monster';
    else if (b >= blockWord(32) && b <= blockWord(47)) onto = 'player';
    else if (b >= blockWord(24) && b <= blockWord(27)) onto = 'sentry';
  }
  let hit = 0;
  if (fallDamage !== 0) {
    const w = c & WATER;
    if (w === 0) hit = fallDamage;
    else if (w < 0x20004) hit = fallDamage >>> 2;
    fallDamage = 0;
  }
  return done({ hit, onto });
}

// ---- damage to a player (CODE+0x1AF46) ---------------------------------------------------------

export interface Victim {
  fitness: number;
  physique: number;
  /** Player word +0x4F0 is 87: the shield spell. */
  shielded: boolean;
  /** Window type 4: hurt while resting. */
  resting: boolean;
}

/** `damage_fitness` + `decr_fitness`: fitness is 0..65535 (655 per displayed percent). */
export function damageFitness(hit: number, v: Victim): { damage: number; fitness: number; dead: boolean } {
  const h = v.shielded ? hit >>> 3 : hit >>> 0;
  let q = Math.floor(h / v.physique);
  if (q > 0xffff) q = 0x28f5c2; // divu overflow; only the low word reaches the mulu
  let damage = (q & 0xffff) * 100;
  if (v.resting) damage = (damage * 4) >>> 0;
  if (damage > v.fitness) return { damage, fitness: v.fitness, dead: true };
  const fitness = v.fitness - damage;
  return { damage, fitness, dead: fitness < 655 };
}

// ---- tables in Game/GameFast.dat ---------------------------------------------------------------

export const ITEM_TABLE = { offset: 0x1938c, stride: 286, count: 114 } as const;
export const MONSTER_TABLE = { offset: 0x22a88, stride: 22, count: 80 } as const;

export interface MonsterDef {
  physique: number; weaponModifier: number; speed: number; fireball: number; poison: number; maxDistance: number;
  number: number; twoHigh: boolean; waterOnly: boolean; bravery: number; sample: number; period: number;
  fireSpeed: number; fireDecay: number; outline: number; stunnable: number;
}

export function monsterDef(gameFast: Uint8Array, i: number): MonsterDef {
  const o = MONSTER_TABLE.offset + i * MONSTER_TABLE.stride;
  const dv = new DataView(gameFast.buffer, gameFast.byteOffset + o, MONSTER_TABLE.stride);
  const b = (k: number) => dv.getUint8(k);
  return {
    physique: dv.getUint16(0), weaponModifier: dv.getUint16(2), speed: b(4), fireball: b(5), poison: b(6),
    maxDistance: b(7), number: b(8), twoHigh: b(9) !== 0, waterOnly: b(10) !== 0, bravery: dv.getUint16(12),
    sample: dv.getUint16(14), period: dv.getUint16(16), fireSpeed: b(18), fireDecay: b(19), outline: b(20), stunnable: b(21),
  };
}

/** The numeric part of an item record (the 254 B before it are its text lines). */
export interface ItemDef {
  category: number; image: number; container: number; waterDamage: number; maxDamage: number; weight: number;
  /** Weapon fields; other categories reuse these 12 bytes. */
  accuracy: number; fireDensity: number[]; clipTypes: number[]; maxRounds: number; damage: number;
}

export function itemDef(gameFast: Uint8Array, i: number): ItemDef {
  const o = ITEM_TABLE.offset + i * ITEM_TABLE.stride;
  const dv = new DataView(gameFast.buffer, gameFast.byteOffset + o, ITEM_TABLE.stride);
  const bytes = (from: number, n: number) => Array.from({ length: n }, (_, k) => dv.getUint8(from + k));
  return {
    category: dv.getUint8(254), image: dv.getUint8(255), container: dv.getUint8(256), waterDamage: dv.getUint8(257),
    maxDamage: dv.getUint16(258), weight: dv.getUint16(260), accuracy: dv.getUint8(274), fireDensity: bytes(275, 6),
    clipTypes: bytes(281, 3), maxRounds: dv.getUint8(284), damage: dv.getUint8(285),
  };
}
