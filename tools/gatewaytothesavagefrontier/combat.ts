/**
 * Gateway to the Savage Frontier (Amiga): the combat rules. Ports of the game's
 * routines, checked against them under Unicorn on made-up records
 * (oracle/combat.py, `__tests__/combat.test.ts`): dice 0x1E8C0, per-member
 * preparation 0x1766E, turn order 0x13440, to-hit 0x1E73C and 0x1E6D4, saving
 * throw 0x1E81C, harm 0x2A5A4, damage 0x177DE, backstab 0x198AC, direction
 * 0x1994A, range penalty 0x18EF4 and the attack 0x1888C.
 */
import { oldClassActive } from './script-mem.ts';

export const COMBAT_SIZE = 0x18;
export const ITEM_TYPE_SIZE = 16;

/** bytes of the per-combatant block at record +0x192 */
export const C = {
  spell: 0, mayCast: 1, b2: 2, initiative: 4, slot: 6, b7: 7, movement: 8, used: 0xa, facing: 0xb,
  dying: 0x10, attacked: 0x11, turned: 0x14,
} as const;

/**
 * 0x1D9B6: the effect numbers the game looks for at each moment, in its order.
 * The moments the ported rules raise: 2 / 3 a blow of hand 1 / 2 landed, 4 and
 * 5 damage given and taken, 10 attacking, 11 being attacked, 12 saving, 13
 * going down, 16 being a target, 18 movement and attacks of a round.
 */
export const MOMENT_EFFECTS: readonly (readonly number[])[] = [
  [],
  [37,25,71,69],
  [79,80,145,57,96,122,123,149,154,155,64,67,159],
  [65,66,67,70,79,87],
  [29,6,103,75,76,134,152],
  [28,41,104,120,101,115,116,119,94,117,60,81,82,85,130,143,151,153],
  [113,61,10,20,105,106,112,114,118,17,93,101,28,110,73,82,84,129,133,135,63,148],
  [51,53,52,31,3,27,136],
  [89,72,56],
  [28,105,106,107,108,109,110,111,112,124,125,63,129,148],
  [1,2,33,36,49,6,157,18,26,75,76],
  [33,17,8,9,45,46,30,7],
  [8,9,10,17,20,33,36,45,46,49,61,111,125,97,50,54,148],
  [99,100],
  [83,88,121,86,87,90,126,128,131,132,139,144,150],
  [21,30,11,13,77],
  [25,71,37,47,48,89,4],
  [1,2,11,158],
  [39,42],
  [98,23,72,56,11],
  [50,54,148],
  [35],
  [138],
  [74],
];

export interface Fighter {
  /** the 0x1B2-byte character or monster record */
  record: Uint8Array;
  combat: Uint8Array;
  /** readied weapon and the ammunition it takes (item records) */
  weapon: Uint8Array | null;
  ammo: Uint8Array | null;
  /** what record +0x182 / +0x186 point to */
  arrows?: Uint8Array | null;
  bolts?: Uint8Array | null;
  /** cell on the battlefield */
  x: number;
  y: number;
}

export interface CombatEnv {
  /** the game's random pick, 0 .. n-1 */
  pick(n: number): number;
  itemTypes: Uint8Array;
  /** the fight counts its sides (mode 5) */
  counts: [number, number];
  inFight: boolean;
  round: number;
  /** area word 0x4CF7: nothing that flies is counted */
  noCount?: boolean;
  /** party word 0x7ECB: the party is surprised */
  surprise: number;
  /** party words 0x7F72, 0x7F71, 0x7F70 and area word 0x4CF4 */
  moveBonus: number;
  partyHit: number;
  monsterHit: number;
  areaHit: number;
  /** an effect moment (0x1D9B6): effects.ts has what the listed effects do */
  moment?(f: Fighter, moment: number): void;
  /** the values the effects may change at a moment */
  vars?: { roll: number; save: number; saveClass?: number; damage?: number; moves?: number; strikes?: number; saved?: boolean; moving?: boolean; dice?: number; kind?: number };
  /** held, asleep and the like (0x292BC) */
  helpless?(f: Fighter): boolean;
  distance(a: Fighter, b: Fighter): number;
  /** a spell being cast is lost by a hit (0x299B0) */
  loseSpell?(f: Fighter, spell: number): void;
  /** the combatant goes down (0x1EA6A), then, if still out, leaves the field (0x4278E) */
  down?(f: Fighter): void;
  remove?(f: Fighter): void;
  /** the turn is over (0x2A8D2); returns the flag the game keeps */
  endTurn?(f: Fighter): number;
  /** the sound call 0x3B82E with its number (sound.ts plays them) */
  sound?(n: number): void;
  /** one attempt of hand 1 or 2 (the counters -$1A3C) */
  swing?(hand: number): void;
  /** our log: one line per blow, in our words */
  blow?(b: Blow): void;
  /** clear what an attacker loses by striking (0x1EA2C: effect 0x19) */
  strikes?(f: Fighter): void;
}

export interface Blow { attacker: Fighter; target: Fighter; hit: boolean; damage: number; backstab: boolean }

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
export const word = (f: Fighter, at: number) => s16((f.combat[at] << 8) | f.combat[at + 1]);
const setWord = (f: Fighter, at: number, v: number) => {
  f.combat[at] = (v >> 8) & 0xff;
  f.combat[at + 1] = v & 0xff;
};

/** 0x1E8C0: a byte, so large sums wrap */
export function dice(env: Pick<CombatEnv, 'pick'>, count: number, sides: number): number {
  let total = 0;
  for (let i = 0; i < count; i++) total = (total + env.pick(sides) + 1) & 0xff;
  return total;
}

/** 0x296F6 */
export function dexterityBonus(dex: number): number {
  // the game also means to give 0 below 2, but that test can never be true
  if (dex > 25) return 0;
  if (dex <= 2) return -4;
  if (dex <= 5) return dex - 6;
  if (dex <= 15) return 0;
  if (dex <= 18) return dex - 15;
  if (dex <= 20) return 3;
  return dex <= 23 ? 4 : 5;
}

const weaponType = (env: CombatEnv, f: Fighter) => (f.weapon ? env.itemTypes.subarray(f.weapon[0x2e] * ITEM_TYPE_SIZE, f.weapon[0x2e] * ITEM_TYPE_SIZE + ITEM_TYPE_SIZE) : null);
/** 0x2AEF8 */
export const isRanged = (env: CombatEnv, f: Fighter) => (weaponType(env, f)?.[0xc] ?? 0) > 1;

/** 0x183C8: half attacks, the odd one in odd rounds */
const halve = (env: CombatEnv, n: number) => (((n + (env.round & 1)) & 0xff) >> 1) & 0xff;

/** moment 18: attacks or movement of a round pass through the effects */
function atMoment(env: CombatEnv, f: Fighter, count: number, moving: boolean): number {
  if (env.vars) { env.vars.moves = count & 0xff; env.vars.moving = moving; }
  env.moment?.(f, 0x12);
  return env.vars?.moves ?? count;
}

/** 0x182E6: the attacks of the main hand this round */
export function mainAttacks(env: CombatEnv, f: Fighter): void {
  const r = f.record;
  const before = r[0x1a1];
  r[0x1a1] = r[0x11d];
  // something that flies, with its ammunition or needing none (flags 0x0A)
  const flying = isRanged(env, f) && !env.noCount && (!!f.ammo || weaponType(env, f)![14] === 0x0a);
  const ammo = flying ? f.ammo : null;
  const rate = flying ? Math.max(2, weaponType(env, f)![5]) : r[0x1a1];
  let n = halve(env, atMoment(env, f, rate, false));
  if (ammo) {
    const held = ammo[0x3a] > 1 ? ammo[0x3a] : 1;
    if (held < n && ammo[0x3a] > 0) n = held;
  }
  if (!f.combat[C.used] || n < before || (n < before * 2 && !flying)) r[0x1a1] = n;
}

/** 0x17780: the movement of a round, in half squares */
export function movement(env: CombatEnv, f: Fighter): number {
  let v = f.record[0x1aa];
  if (!f.record[0x19c]) v = (v + env.moveBonus) & 0xff;
  if (v < 1 || v > 0x60) v = 1;
  return (atMoment(env, f, v, true) * 2) & 0xff;
}

/** 0x1766E: a member or monster at the start of a round */
export function prepare(env: CombatEnv, f: Fighter): void {
  const r = f.record, c = f.combat;
  c[C.spell] = 0;
  c[C.mayCast] = 1;
  c[C.b2] = 1;
  c[C.used] = 0;
  c[C.slot] = 2;
  mainAttacks(env, f);
  const off = r[0x11e];
  r[0x1a2] = halve(env, atMoment(env, f, off, false));
  c[C.b7] = r[0xdd];
  if (r[0x19b]) {
    const roll = dice(env, 1, 6);
    let v = s16(s8(dexterityBonus(r[0x17])) + roll);
    if (v < 1) v = 1;
    if (env.surprise && r[0x19c] !== 0xff) v = s16(v - 6);
    setWord(f, C.initiative, v < 0 || v > 20 ? 0 : v);
  } else setWord(f, C.initiative, 0);
  c[C.movement] = movement(env, f);
}

/** 0x13440: who acts next (highest initiative left, ties by d100); null: the round is over */
export function nextActor(env: CombatEnv, list: Fighter[]): Fighter | null {
  let best = 0, tie = 0;
  let out: Fighter | null = null;
  for (const f of list) {
    const roll = dice(env, 1, 100);
    const v = word(f, C.initiative);
    if (best < v) tie = roll;
    if (!(best > v) && roll >= tie) {
      tie = roll;
      best = f.combat[C.initiative + 1];
      out = f;
    }
  }
  return best ? out : null;
}

/** 0x1E6D4: the to-hit roll of traps and the like, `bonus` against the armour class */
export function attackRoll(env: CombatEnv, target: Fighter, bonus: number): boolean {
  let d = dice(env, 1, 20);
  // the die is left where the effects read it, a 1 too
  if (env.vars) env.vars.roll = d;
  if (d <= 1) return false;
  if (d === 20) d = 100;
  if (env.vars) env.vars.roll = d;
  env.moment?.(target, 0x10);
  if (env.vars) d = env.vars.roll;
  return s8(d) >= 0 && s8(d) + bonus > target.record[0x19f];
}

/** the hit adjustment of the party's side by area word 0x4CF4 (table of 0x1E7C2) */
const AREA_HIT = [2, 1, 0, -1, -2];

/** 0x1E73C: a blow against armour class `ac` (stored as 60 - AC) */
export function toHit(env: CombatEnv, attacker: Fighter, target: Fighter, ac: number): boolean {
  env.strikes?.(attacker);
  let d = dice(env, 1, 20);
  const vars = env.vars;
  if (vars) vars.roll = d;
  if (d <= 1) return false;
  if (d === 20) d = 100;
  if (vars) vars.roll = d;
  env.moment?.(attacker, 0xa);
  env.moment?.(target, 0x10);
  if (vars) d = vars.roll;
  const bonus = attacker.record[0x19c] ? env.monsterHit : env.partyHit + (AREA_HIT[env.areaHit] ?? 0);
  return s8(d) >= 0 && s8(d) + attacker.record[0x19e] + s8(bonus) >= ac;
}

/** 0x1E81C: true when the save is made */
export function savingThrow(env: CombatEnv, target: Fighter, save: number, modifier: number): boolean {
  let d = dice(env, 1, 20);
  // the die is kept for the effects even when it settles the matter
  if (env.vars) env.vars.save = d;
  if (env.vars) env.vars.saved = d !== 1;
  if (d === 1) return false;
  if (d === 20) return true;
  d = (d + s8(modifier) + s8(target.record[0x18b])) & 0xff;
  if (env.vars) { env.vars.save = d; env.vars.saveClass = save; }
  env.moment?.(target, 0xc);
  if (env.vars) d = env.vars.save;
  const made = d >= target.record[0xdf + s8(save)];
  if (env.vars) env.vars.saved = made;
  return made;
}

/** 0x2A5A4: hit points and status after `damage` */
export function harm(env: CombatEnv, f: Fighter, damage: number): void {
  const r = f.record;
  const hp = r[0x1a9];
  const left = hp >= damage ? hp - damage : 0;
  const over = hp >= damage ? 0 : damage - hp;
  if (over > 9 || (!left && r[0x19a] === 1)) r[0x19a] = 6;
  else if (over) {
    r[0x19a] = 5;
    if (env.inFight) f.combat[C.dying] = over;
  } else if (!left) r[0x19a] = 4;
  if (r[0x19a] && r[0x19a] !== 1) {
    r[0x19b] = 0;
    r[0x1a9] = 0;
    if (env.inFight) {
      const side = r[0x19c] & 1;
      env.counts[side] = (env.counts[side] - 1) & 0xff;
      setWord(f, C.initiative, 0);
    }
  } else r[0x1a9] = left;
}

/** 0x1994A: the direction (0 north, clockwise) from one cell to another */
export function direction(from: { x: number; y: number }, to: { x: number; y: number }): number {
  const ax = Math.abs(to.x - from.x), ay = Math.abs(to.y - from.y);
  const steep = (ax * 0x26a) >> 8, flat = (ax * 0x6a) >> 8;
  const north = to.y <= from.y, south = to.y >= from.y, east = to.x >= from.x, west = to.x <= from.x;
  const diagonal = steep >= ay && flat <= ay;
  const tests = [
    north && steep <= ay,
    north && east && diagonal,
    east && flat >= ay,
    south && east && diagonal,
    south && steep <= ay,
    south && west && diagonal,
    west && flat >= ay,
    north && west && diagonal,
  ];
  return tests.indexOf(true);
}

/** 0x198AC: a thief's blow from behind */
export function canBackstab(_env: CombatEnv, attacker: Fighter, target: Fighter): boolean {
  const a = attacker.record, t = target.record;
  if (!(s8(a[0x110]) > 0 || (s8(a[0x118]) > 0 && oldClassActive(a)))) return false;
  const type = attacker.weapon?.[0x2e];
  if (type !== undefined && !(type === 0x61 || type === 7 || type === 8 || (type > 0x22 && type < 0x26))) return false;
  return target.combat[C.attacked] > 1 && s8(t[0xde] & 0x7f) <= 1 && direction(attacker, target) === target.combat[C.facing];
}

/** 0x177DE: the damage of one blow of hand `slot` (1 main, 2 other) */
export function damageRoll(env: CombatEnv, attacker: Fighter, target: Fighter, slot: number): number {
  const r = attacker.record;
  let v = (dice(env, r[0x1a2 + slot], r[0x1a4 + slot]) + s8(r[0x1a6 + slot])) & 0xff;
  if (canBackstab(env, attacker, target)) {
    const factor = Math.trunc(((oldClassActive(r) ? 1 : 0) * s8(r[0x118]) + s8(r[0x110]) - 1) / 4) + 2;
    v = (factor * v) & 0xff;
  }
  const vars = env.vars;
  if (vars) {
    // the dice count stays where effects read it, and a blow is of no kind
    vars.damage = v;
    vars.dice = r[0x1a2 + slot];
    vars.kind = 0;
  }
  env.moment?.(attacker, 4);
  env.moment?.(target, 5);
  return vars?.damage ?? v;
}

/** 0x18EF4: the armour class grows with the range band */
export function rangePenalty(env: CombatEnv, attacker: Fighter, target: Fighter, ac: number): number {
  let far = env.distance(attacker, target) & 0xff;
  const band = isRanged(env, attacker) ? Math.trunc((weaponType(env, attacker)![0xc] - 1) / 3) & 0xff : far;
  if (s8(far) > s8(band)) {
    far = (far - band) & 0xff;
    ac += 2;
  }
  if (s8(far) > s8(band)) ac += 3;
  return ac & 0xff;
}

/** the message half of 0x17894: what the blow does to the target */
function land(env: CombatEnv, attacker: Fighter, target: Fighter, hit: boolean, damage: number, backstab: boolean): void {
  env.blow?.({ attacker, target, hit, damage, backstab });
  if (hit) harm(env, target, damage);
  if (damage > 0) {
    target.combat[C.mayCast] = 0;
    if (target.combat[C.spell]) {
      env.loseSpell?.(target, target.combat[C.spell]);
      target.combat[C.spell] = 0;
    }
  }
  if (!target.record[0x19b]) {
    env.down?.(target);
    env.moment?.(target, 0xd);
    if (!target.record[0x19b]) env.remove?.(target);
  }
}

/**
 * 0x1888C: the attacks of one combatant on one target. Returns whether the
 * turn is over.
 */
export function attack(env: CombatEnv, a: Fighter, t: Fighter, fromBehind = false, ammo: Uint8Array | null = a.ammo): number {
  const r = a.record;
  let done = 0;
  const finish = () => {
    a.combat[C.b7] = 0;
    if (!r[0x19b]) done = 1;
    if (done) done = env.endTurn ? env.endTurn(a) : 1;
    return done;
  };
  a.combat[C.used] = 1;
  // blows of the main hand that landed (-$1A3E); no damage yet (-$1A42)
  if (env.vars) { env.vars.strikes = 0; env.vars.damage = 0; }

  if (env.helpless?.(t)) {
    for (let guard = 0; guard < 255 && !r[0x1a0 + a.combat[C.slot]]; guard++) a.combat[C.slot] = (a.combat[C.slot] - 1) & 0xff;
    env.sound?.(7);
    env.swing?.(a.combat[C.slot]);
    land(env, a, t, true, (t.record[0x1a9] + 5) & 0xff, false);
    env.strikes?.(a);
    r[0x1a1] = 0;
    r[0x1a2] = 0;
    done = 1;
    return finish();
  }

  const big = t.record[0xde];
  const type = weaponType(env, a);
  if (type && (big > 0x80 || (big & 7) > 1)) {
    r[0x1a3] = type[2];
    r[0x1a5] = type[3];
    r[0x1a7] = (r[0x1a7] - type[0xb] + type[4]) & 0xff;
  }
  env.moment?.(t, 0xb);
  let ac = t.record[0x19f];
  if (canBackstab(env, a, t)) ac = (t.record[0x1a0] - 4) & 0xff;
  else {
    if (t.combat[C.attacked] > 1 && direction(a, t) === t.combat[C.facing] && t.combat[C.turned] > 4) fromBehind = true;
    ac = t.record[fromBehind ? 0x1a0 : 0x19f];
  }
  ac = rangePenalty(env, a, t, ac);
  let kind = fromBehind ? 1 : 0;
  if (canBackstab(env, a, t)) kind = 2;

  let landed = false, over = false;
  for (let hand = a.combat[C.slot]; hand >= 1; hand--) {
    while (r[0x1a0 + hand] && !over) {
      r[0x1a0 + hand]--;
      a.combat[C.slot] = hand;
      env.swing?.(hand);
      let hit = toHit(env, a, t, ac);
      if (!hit && env.helpless?.(t)) hit = true;
      if (!hit) continue;
      landed = true;
      env.sound?.(7);
      if (hand === 1 && env.vars) env.vars.strikes = ((env.vars.strikes ?? 0) + 1) & 0xff;
      land(env, a, t, true, damageRoll(env, a, t, hand), kind === 2);
      if (t.record[0x19b]) env.moment?.(a, hand + 1);
      // what the attacker's effects do on a hit (poison) may be what ends it
      if (!t.record[0x19b]) over = true;
      // the game goes on to the other hand even then
      if (!r[0x19b]) r[0x1a0 + hand] = 0;
    }
  }
  if (ammo && !ammo[0x3a] && ammo[0x2e] === 0x64) {
    r[0x1a1] = 0;
    r[0x1a2] = 0;
  }
  if (!landed) {
    env.sound?.(9);
    land(env, a, t, false, 0, kind === 2);
  }
  done = r[0x1a1] || r[0x1a2] ? 0 : 1;
  return finish();
}
