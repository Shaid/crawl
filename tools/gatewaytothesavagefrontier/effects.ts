/**
 * What a combatant's effects do at the game's moments (0x1D9B6 -> 0x1D88A ->
 * the handler table at A4-0xDE2). The handlers change a few working values:
 * the d20 of a blow, a saving throw, the damage of a spell, an effect about to
 * be applied. Ported: the handlers of the effects the combat spells of levels
 * 1 to 3 add, the immunities the game's monsters carry and what their blows
 * bring (poison, paralysis, weapons that do more or less); the rest are
 * reported through `unported`.
 */
import { MOMENT_EFFECTS, type Fighter } from './combat.ts';

export interface Working {
  /** the d20 of a blow (-$23D0) */
  roll: number;
  /** morale bonus (-$1A4A) */
  morale: number;
  /** a saving throw's roll and class (-$B4D, -$B4C) */
  save: number;
  saveClass: number;
  /** damage about to be done and its kind bits (-$1A42, -$1A41) */
  damage: number;
  kind: number;
  /** the dice count of the last capped roll (-$B4B) */
  dice: number;
  /** the effect about to be added (-$B36), 0 when it was turned away */
  adding: number;
  /** the spell being cast (-$B33) */
  spell: number;
  /** a spell aimed at an area (-$1A17) */
  area: boolean;
  /** attacks or movement being worked out (-$1A44) */
  moves: number;
  /** attacks left of the blow under way (-$1A3E) */
  strikes: number;
  /** the attacker cannot see the target (-$1A3F) */
  unseen: boolean;
  /** the last saving throw was made (-$B4E) */
  saved: boolean;
  /** movement, not attacks, is being worked out (-$1A43) */
  moving: boolean;
  /** -$B32: set by two routines at 0x33C98 / 0x3401E that the port does not have; effect 54 asks */
  flag32: boolean;
}

export const working = (): Working => ({ roll: 0, morale: 0, save: 0, saveClass: 0, damage: 0, kind: 0, dice: 0, adding: 0, spell: 0, area: false, moves: 0, strikes: 0, unseen: false, saved: false, moving: false, flag32: false });

export interface EffectEnv {
  pick(n: number): number;
  /** the one whose turn it is (-$2A1A) */
  actor(): Fighter | null;
  hasEffect(f: Fighter, id: number): boolean;
  /** 0x1E81C with the working save */
  save(f: Fighter, saveClass: number, modifier: number): boolean;
  /** whether the spell allows a save at all (spell table byte 8) */
  spellSaves(id: number): boolean;
  /** 0x2A936 */
  casterLevel(id: number): number;
  unported?(id: number): void;
  /** the fight around the one with the effect: handlers that need a part it lacks are unported */
  world?: EffectWorld;
  /** false: the effect is not listened to (the tests' control) */
  hears?(id: number): boolean;
}

/** what the handlers read and do beyond the working values */
export interface EffectWorld {
  /** 0x20754: the weapon or missile the one acting strikes with */
  weapon(): Uint8Array | null;
  /** what the one acting has in hand (record +0x156) */
  hand(): Uint8Array | null;
  itemTypes: Uint8Array;
  /** 0x2A80C */
  distance(a: Fighter, b: Fighter): number;
  /** the record of one of `f`'s effects, to read and change */
  data(f: Fighter, id: number): Uint8Array | null;
  remove(f: Fighter, id: number): void;
  /** 0x1D88A for the effects that reach allies: the record held by one near enough */
  held(f: Fighter, id: number): Uint8Array | null;
  /** whom the combatant has picked (combat block +0x0C) */
  target(f: Fighter): Fighter | null;
  /** 0x29300 */
  recalc?(f: Fighter): void;
  /** 0x1E91A */
  add(f: Fighter, id: number, turns: number, level: number, ends: number): void;
  /** 0x1E1A8 with status 6, or `status` */
  kill(f: Fighter, status?: number): void;
  /** harm, a spell lost, and one who goes down (the moments of the damage are the caller's) */
  hurt?(t: Fighter, amount: number): void;
  setTarget?(f: Fighter, t: Fighter | null): void;
  /** 0x34832 with no limit of range: everybody a line reaches from `f`, nearest first */
  reached?(f: Fighter): Fighter[];
  items?(f: Fighter): Uint8Array[];
  /** 0x1FE12 */
  hammer?(f: Fighter): void;
  countSides?(): void;
  spellLevel(id: number): number;
  /** 0x2A8D2 */
  endTurn(f: Fighter): void;
  /** the combatant's place in the game's list, 1 based, and the one at a place */
  number?(f: Fighter): number;
  nth?(n: number): Fighter | null;
  /** what is in a readied slot (record +0x156 + 4 * slot) */
  readied?(f: Fighter, slot: number): Uint8Array | null;
  /** 0x18C90, the whole attack a hold makes each turn */
  strike?(a: Fighter, t: Fighter): void;
  round?(): number;
  /** 0x1E998, and for a monster the count of those got rid of (area word 0x4D03) */
  surrender?(f: Fighter): void;
  /** 0x1F908: on their feet again with `hp`, if there is room */
  standUp?(f: Fighter, hp: number): boolean;
  /** the sound of the burst over a fighter (0x2A3BC; silent outside a fight) */
  sound?(n: number): void;
  /** something to tell the player, `t`: whom it is done to */
  tell?(what: 'grabs' | 'acid' | 'diseased' | 'weakened' | 'charmed' | 'rises', f: Fighter, t?: Fighter): void;
}

const roll = (env: EffectEnv, sides: number) => (sides ? (env.pick(sides) % sides) + 1 : 0);
const align = (env: EffectEnv, among: number[]) => {
  const a = env.actor();
  return !!a && among.includes(a.record[0x11c]);
};

/** 0x1F9D4: immunity turns the effect (0: any) and its damage away */
function immune(w: Working, id: number): void {
  if (id && w.adding !== id) return;
  w.damage = 0;
  w.adding = 0;
}

/** handlers with nothing to do at these moments */
const NOTHING = new Set([4, 6, 24, 47, 48, 60, 61, 72, 73, 75, 76, 84, 85, 86, 87, 90, 104, 120, 122, 123, 127, 130, 131, 143, 145]);

export function applyEffect(env: EffectEnv, w: Working, id: number, f: Fighter, record: Uint8Array | null = env.world?.data(f, id) ?? null): void {
  const r = f.record;
  const add = (v: number, n: number) => (v + n) & 0xff;
  switch (id) {
    case 1: w.morale = add(w.morale, 5); w.roll = add(w.roll, 1); return;
    case 2: w.morale = w.morale < 5 ? 0 : w.morale - 5; w.roll = add(w.roll, -1); return;
    // protection from evil and from good, one's own and a circle
    // two better to hit, to no more than 60 - 0
    case 7:
      r[0x19f] = r[0x19f] < 0x3a ? r[0x19f] + 2 : 0x3c;
      r[0x1a0] = r[0x1a0] < 0x3a ? r[0x1a0] + 2 : 0x3c;
      return;
    case 136: f.combat[8] = 0; return;
    case 8: case 9: case 45: case 46:
      if (align(env, id === 8 || id === 45 ? [2, 5, 8] : [0, 3, 6])) { w.save = add(w.save, 2); w.roll = add(w.roll, -2); }
      return;
    case 36: w.roll = add(w.roll, -4); w.save = add(w.save, -4); return;
    case 33:
      w.roll = add(w.roll, -4);
      r[0x19f] -= 4;
      r[0x1a0] -= 4;
      w.save = add(w.save, -4);
      return;
    case 29: w.damage -= Math.trunc(w.damage / 4); return;
    case 42: w.moves = Math.trunc(w.moves / 2); return;
    // silence, seen as the holder's: whoever is in it loses the word
    case 21:
      f.combat[2] = 0;
      f.combat[1] = 0;
      return;
    case 37:
      // (no combat block outside a fight: nothing)
      if (f.combat.length && !f.combat[4] && !f.combat[5]) { w.unseen = true; w.roll = 0xff; }
      return;
    case 19: case 5: case 38: case 22:
      // asked about elsewhere; nothing changes here
      return;
    case 10: if (w.kind & 2) { w.damage >>= 1; w.save = add(w.save, 3); } return;
    case 20: if (w.kind & 1) { w.damage >>= 1; w.save = add(w.save, 3); } return;
    case 17:
      if (r[0x19f] < 0x39) r[0x19f] = 0x39;
      w.save = add(w.save, 1);
      if (w.spell === 0x0f) w.damage = 0;
      return;
    case 25: {
      const a = env.actor();
      if (!a || !env.hasEffect(a, 0x18)) { w.unseen = true; w.roll = add(w.roll, -4); }
      return;
    }
    case 71: w.unseen = true; w.roll = add(w.roll, -4); return;
    case 82:
      if (w.kind & 3) {
        if (env.save(f, 4, 0) && env.spellSaves(w.spell)) w.damage = 0;
        else w.damage >>= 1;
      }
      return;
    case 93: if (w.kind & 1) w.damage >>= 1; return;
    case 105: case 106: {
      const chance = (5 * (11 - env.casterLevel(w.spell)) + (id === 105 ? 50 : 15)) & 0xff;
      if ((w.adding || w.kind & 8) && roll(env, 100) <= chance) immune(w, 0);
      return;
    }
    case 108: immune(w, 0x0b); immune(w, 0x35); return;
    case 109: immune(w, 0x34); return;
    case 110: if (w.kind & 2) immune(w, 0); return;
    case 111:
      immune(w, 0x37);
      immune(w, 0x34);
      if (!w.saveClass) w.save = 100;
      return;
    case 112: if (w.kind & 1) immune(w, 0); return;
    case 113:
      if (w.kind & 1) {
        for (let i = 1; i <= w.dice; i++) {
          w.damage = add(w.damage, -1);
          if (w.damage < w.dice) { w.damage = w.dice; i++; }
        }
      }
      return;
    case 133:
      immune(w, 0x8e);
      immune(w, 0x1d);
      immune(w, 0x44);
      if (w.kind & 0x40) immune(w, 0);
      return;
    default:
      if (NOTHING.has(id)) return;
      if (!env.world || !fought(env, env.world, w, id, f, record)) env.unported?.(id);
  }
}

const POISON: Record<number, number> = { 64: 0, 65: 4, 66: 2, 70: -2 };

/** the handlers that need the fight around them; false: not one of these */
function fought(env: EffectEnv, world: EffectWorld, w: Working, id: number, f: Fighter, record: Uint8Array | null): boolean {
  const r = f.record;
  const has = (b: Uint8Array | null, word: number) => !!b && (b[0x30] === word || b[0x31] === word || b[0x32] === word);
  const actor = env.actor();
  if (id in POISON) {
    const t = world.target(f);
    if (t && !env.save(t, 0, POISON[id])) {
      world.add(t, 0x37, 0, 0xff, 0);
      world.kill(t);
    }
    return true;
  }
  // one made to fight for someone: turned on their own side
  const stray = () => {
    r[0x19d] = 1;
    r[0xf7] = r[0xf7] <= 0x7f || r[0xf7] === 0xb3 ? 0xb3 : 0xb2;
    world.setTarget?.(f, null);
  };
  const t = () => world.target(f);
  const dice = (count: number, sides: number) => {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += roll(env, sides);
    return sum & 0xff;
  };
  // damage with its kind, as a spell's (0x1F488)
  const harmed = (on: Fighter, amount: number, kind: number, saved: boolean) => {
    w.damage = amount;
    moment(env, w, on, 6);
    if (saved) {
      if (kind === 1) w.damage = 0;
      else if (kind === 2) w.damage >>= 1;
    } else moment(env, w, on, 0x14);
    world.hurt?.(on, w.damage);
  };
  const apply = (effect: number, on: Fighter, from: Uint8Array | null = null) => applyEffect(env, w, effect, on, from);
  const hasWord = (item: Uint8Array | null, word: number) => has(item, word);
  // 0x3A, held fast, and the holder's own effect that goes on with it
  const grab = (on: Fighter, holder: number, also: () => void) => {
    const n = world.number!(on);
    world.tell?.('grabs', f, on);
    world.add(on, 58, 0, n, 0);
    also();
    apply(58, on);
    world.add(f, holder, 0, n, 1);
  };
  switch (id) {
    // the holds, taken in an attack
    case 57: {
      const on = t();
      if (!world.number) return false;
      if (w.strikes === 2 && on && on.record[0x19b] && !env.hasEffect(on, 58) && !env.hasEffect(on, 13)) {
        // the rounds before the held one suffocates
        const n = world.number(on);
        world.tell?.('grabs', f, on);
        world.add(on, 58, 0, n, 0);
        apply(58, on);
        world.add(on, 13, 0, dice(2, 4), 0);
        world.add(f, 139, 0, n, 1);
      }
      return true;
    }
    case 96: {
      const on = t();
      if (!world.number) return false;
      if (((w.roll << 24) >> 24) >= 18 && on) grab(on, 144, () => {});
      return true;
    }
    case 149: {
      const on = t();
      if (!world.number) return false;
      if (roll(env, 10) <= 4 && on && on.record[0x19b] && !env.hasEffect(f, 150) && !env.hasEffect(on, 58)) grab(on, 150, () => {});
      return true;
    }
    case 155: {
      const on = t();
      if (!world.number) return false;
      if (roll(env, 10) <= 4 && on && on.record[0x19b] && r[0x19b] && !env.hasEffect(f, 156) && !env.hasEffect(on, 58)) {
        grab(on, 156, () => world.add(on, 136, 0, world.number!(on), 0));
      }
      return true;
    }
    // a hold on its holder's turn: it squeezes, or it is let go
    case 139: case 144: case 150: case 156: {
      if (!record || !world.nth) return false;
      const on = world.nth(record[4]);
      const release = () => {
        if (!on) return;
        world.remove(on, 58);
        if (id === 139) world.remove(on, 13);
      };
      if (!r[0x19b] || !on?.record[0x19b]) {
        release();
        record[5] = 0;
        world.remove(f, id);
        return true;
      }
      r[0x1a2] = 2;
      r[0x1a3] = 0;
      [r[0x1a4], r[0x1a6]] = id === 156 ? [1, 2] : id === 150 ? [1, 4] : [2, 8];
      world.strike?.(f, on);
      world.endTurn(f);
      w.moves = 0;
      if (!on.record[0x19b]) {
        record[5] = 0;
        world.remove(f, id);
        release();
      }
      return true;
    }
    case 58:
      f.combat[8] = 0;
      if (w.moving) w.moves = 0;
      return true;
    case 18: case 26: {
      const on = t();
      if (on && on.record[0x14f] & (id === 18 ? 2 : 4)) w.roll = (w.roll + 1) & 0xff;
      return true;
    }
    case 50: case 54: {
      const [first, second] = id === 50 ? [2, 1] : [1, 2];
      if (w.kind & first) w.save = (w.save + 2) & 0xff;
      else if (w.kind & second && !(id === 50 ? w.saved : w.flag32)) w.damage = (w.damage * 2) & 0xff;
      return true;
    }
    case 56: world.add(f, 0x19, 1, 12, 0); return true;
    case 79: {
      const on = t();
      if (!on) return true;
      w.kind = 9;
      w.dice = 2;
      harmed(on, dice(2, 10), 0, false);
      return true;
    }
    case 81: w.damage >>= 1; return true;
    // one blow a round misses
    case 89:
      if (!record || !world.round) return true;
      if (!world.round() && !w.roll) record[4] &= 0x0f;
      else if (!(record[4] & 0x10)) { w.roll = 0xff; record[4] |= 0x10; }
      return true;
    case 94: {
      const held = world.weapon();
      if (held && world.itemTypes[held[0x2e] * 16 + 7] & 0x81) w.damage >>= 1;
      return true;
    }
    case 97: {
      if (w.saveClass !== 4 && w.saveClass !== 2) return true;
      const score = r[0x19];
      w.save = (w.save + (score < 4 || score > 20 ? 0 : score <= 6 ? 1 : score <= 10 ? 2 : score <= 13 ? 3 : score <= 17 ? 4 : 5)) & 0xff;
      return true;
    }
    // down, and up again for a few rounds
    case 99: {
      if (!world.standUp) return false;
      const left = r[0x19a] === 5 ? (f.combat[0x10] < 6 ? 6 - f.combat[0x10] : 0) : r[0x19a] === 4 ? 6 : 0;
      if (left && world.standUp(f, left)) {
        world.tell?.('rises', f);
        world.add(f, 95, roll(env, 4) + 1, 0xff, 1);
        if (record) record[5] = 0;
        world.remove(f, 99);
      }
      return true;
    }
    case 103: {
      const on = t();
      if (on && !env.hasEffect(on, 20) && !env.hasEffect(on, 54) && !env.hasEffect(on, 61)) w.damage = (w.damage + roll(env, 6)) & 0xff;
      return true;
    }
    case 116: {
      const held = world.weapon();
      if (held && held[0x33] > 0 && held[0x33] < 0x80) w.damage >>= 1;
      return true;
    }
    // spits acid, once
    case 121: {
      const on = t();
      if (roll(env, 100) > 25 || !on || world.distance(f, on) >= 4) return true;
      world.endTurn(f);
      w.moves = 0;
      world.tell?.('acid', f, on);
      const saved = env.save(on, 3, 0);
      w.dice = 8;
      harmed(on, dice(8, 4), 2, saved);
      world.remove(f, 121);
      world.remove(f, 80);
      return true;
    }
    case 125:
      for (const e of [0x0b, 0x35, 0x34, 0x37]) immune(w, e);
      if (!w.saveClass) w.save = 100;
      return true;
    case 134: {
      const on = t();
      if (on && on.record[0x14f] & 8) w.damage = (w.damage + ((r[0x10e] << 24) >> 24)) & 0xff;
      return true;
    }
    case 148:
      if (w.kind & 1) w.damage = (w.damage + roll(env, 6)) & 0xff;
      return true;
    case 152: {
      const on = t();
      if (on && hasWord(world.readied?.(on, 2) ?? null, 0x89)) w.damage >>= 1;
      return true;
    }
    // a gaze that charms
    case 154: {
      const on = t();
      if (!on || env.hasEffect(on, 11) || env.save(on, 4, 0)) return true;
      world.add(on, 11, 0, ((r[0x19c] << 7) + 3) & 0xff, 1);
      world.tell?.('charmed', f, on);
      if (env.hasEffect(on, 11)) apply(11, on, world.data(on, 11));
      world.endTurn(on);
      w.moves = 0;
      return true;
    }
    case 157:
      if (t()?.record[0x11b] === 3) {
        w.roll = (w.roll + 2) & 0xff;
        w.damage = (w.damage + 2) & 0xff;
        w.kind = 9;
      }
      return true;
    case 158:
      world.surrender?.(f);
      return true;
    // disease: 0x22 weakens, through 0x2B
    case 159: {
      const on = t();
      if (on && !env.save(on, 0, 0)) {
        world.sound?.(4);
        world.tell?.('diseased', f, on);
        apply(34, on, record);
      }
      return true;
    }
    case 34:
      apply(43, f, record);
      apply(44, f, record);
      return true;
    case 43:
      world.add(f, 43, 0x3c, record?.[4] ?? 0, 1);
      if (r[0x11] > 3) { r[0x11]--; world.tell?.('weakened', f); }
      else if (!env.hasEffect(f, 31)) world.add(f, 31, 0, 0xff, 0);
      return true;
    // and it eats at the hit points
    case 44:
      world.add(f, 44, 10, record?.[4] ?? 0, 1);
      if (r[0x1a9] > 1) {
        w.kind = 0;
        harmed(f, 1, 0, false);
      } else if (!env.hasEffect(f, 31)) world.add(f, 31, 0, 0xff, 0);
      return true;
    // charm: the first moment after it takes hold changes the side
    case 11:
      if (!record) return true;
      if (!(record[4] & 0x20)) {
        record[4] += (r[0x19c] << 6) + 0x20;
        r[0x19c] = record[4] >> 7;
        r[0x19d] = 1;
        if (r[0xf7] <= 0x7f) r[0xf7] = 0xb3;
        world.setTarget?.(f, null);
        world.countSides?.();
      }
      w.morale = 100;
      return true;
    // suffocating: the turns left are counted in the effect
    case 13:
      if (!record) return true;
      if (record[4]) record[4]--;
      else world.kill(f);
      return true;
    case 23: world.hammer?.(f); return true;
    // confusion: a die of 100 for what the confused one does, then a save to be rid of it
    case 35: {
      const d = roll(env, 100);
      // each branch tells what happens with a burst
      world.sound?.(4);
      if (d <= 10) {
        world.remove(f, 35);
        f.combat[0x12] = 1;
        r[0x19d] = 1;
        if (r[0xf7] <= 0x7f) r[0xf7] = 0xb3;
        world.setTarget?.(f, null);
        world.add(f, 0x8e, 10, 0, 1);
        w.adding = 0x8e;
      } else if (d <= 60) { world.endTurn(f); w.moves = 0; }
      else if (d <= 80) {
        world.add(f, 0x89, 1, r[0x19c], 1);
        w.adding = 0x89;
        stray();
        const near = world.reached?.(f).find((x) => x !== f);
        if (near) {
          world.setTarget?.(f, near);
          r[0x19c] = near.record[0x19c] ^ 1;
        }
      }
      if (env.save(f, 4, 0xfe)) world.remove(f, 35);
      return true;
    }
    // harder to hit for the one acting; some cannot make out their target at all
    case 69:
      if (actor && actor.record[0x11b] === 0x13) {
        if (!env.hasEffect(actor, 0x18)) w.unseen = true;
        w.roll = (w.roll - 4) & 0xff;
      }
      return true;
    // squeezing: 1d4 more to whoever is held
    case 80: {
      w.kind = 0x10;
      const t = world.target(f);
      if (!t) return true;
      w.dice = 1;
      w.damage = roll(env, 4);
      moment(env, w, t, 6);
      moment(env, w, t, 0x14);
      world.hurt?.(t, w.damage);
      return true;
    }
    // a gaze that turns to stone, and a mirror that turns it back
    case 83: {
      let t = world.target(f);
      if (!t) return true;
      if (env.hasEffect(t, 0x7f) && world.items?.(t).some((i) => i[0x35] && has(i, 0x76))) t = f;
      if (!env.save(t, 1, 0)) world.kill(t, 7);
      return true;
    }
    // held, charmed and the like: the turn is over
    case 3: case 27: case 31: case 51: case 52: case 53:
      world.endTurn(f);
      w.moves = 0;
      return true;
    case 67: {
      const turns = (roll(env, 8) + roll(env, 8)) & 0xff;
      const t = world.target(f);
      if (t && !env.save(t, 0, 0)) {
        world.sound?.(4);
        world.add(t, 0x34, turns, 0xc, 0);
      }
      return true;
    }
    // coughing in a cloud: no spells for the turn, and easier to hit
    case 30: {
      f.combat[1] = 0;
      f.combat[2] = 0;
      world.recalc?.(f);
      const r = f.record;
      r[0x1a0] = r[0x1a0] > 0x34 ? r[0x1a0] - 2 : 0x32;
      r[0x19f] = r[0x1a0];
      return true;
    }
    case 28: {
      // mirror images: one of them may be what a spell finds
      if (!record) return true;
      if (roll(env, (record[4] >> 4) + 1) <= 1 || !w.spell || w.area) return true;
      immune(w, 0);
      record[4]--;
      if (!record[4]) world.remove(f, 28);
      return true;
    }
    case 39:
      // haste: a year older the first time, attacks and movement doubled
      if (record && !(record[4] & 0x10)) {
        record[4] += 0x10;
        const age = ((r[0x76] << 8) | r[0x77]) + 1;
        r[0x76] = age >> 8;
        r[0x77] = age;
      }
      w.moves = (w.moves * 2) & 0xff;
      return true;
    case 41: {
      // normal missiles miss
      const weapon = world.weapon();
      if (!weapon || weapon[0x33] || !actor || !world.hand() || world.distance(actor, f) <= 1) return true;
      if (roll(env, 100) > 100) return true;
      w.damage = 0;
      w.roll = 0xff;
      w.strikes = (w.strikes - 1) & 0xff;
      return true;
    }
    case 49: {
      // prayer: its side gains one, the other loses one
      const side = record ? (record[4] & 0x10) >> 4 : 0;
      const n = r[0x19c] === side ? 1 : -1;
      w.roll = (w.roll + n) & 0xff;
      w.save = (w.save + n) & 0xff;
      return true;
    }
    case 63:
      // the globe turns away spells below the fourth level
      if (w.spell && world.spellLevel(w.spell) < 4) immune(w, 0);
      return true;
    case 100:
      if (!(w.kind & 1) && !(w.kind & 0x10)) world.add(f, 0x66, (roll(env, 6) + roll(env, 6) + roll(env, 6)) & 0xff, 0xff, 1);
      return true;
    case 101:
      if (!env.hasEffect(f, 0x62) && !env.hasEffect(f, 0x3b)) world.add(f, 0x3b, 3, 0xff, 1);
      return true;
    case 115: {
      const weapon = world.weapon();
      if (!weapon) return true;
      const kind = world.itemTypes[weapon[0x2e] * 16 + 7];
      if (!kind || kind & 1) w.damage >>= 1;
      return true;
    }
    case 117:
      if (world.hand()?.[0x2e] === 0x55) { w.dice = 1; w.damage = roll(env, 6) + 1; }
      return true;
    case 119: {
      const weapon = world.weapon();
      if (weapon?.[0x33]) return true;
      if (actor && (s8(actor.record[0x74]) > 0 || s8(actor.record[0xe5]) < 4)) w.damage = 0;
      return true;
    }
    case 151: if (has(world.weapon(), 0x90)) w.damage = (w.damage * 2) & 0xff; return true;
    case 153: if (has(world.weapon(), 0xfa)) w.damage = (w.damage * 2) & 0xff; return true;
    default: return false;
  }
}

const s8 = (v: number) => (v << 24) >> 24;

/** silence, the two circles of protection and prayer reach whoever stands near (0x1D8BA) */
const SHARED = new Set([21, 45, 46, 49]);

/** 0x1D9B6: the effects asked for at a moment, in the game's order */
export function moment(env: EffectEnv, w: Working, f: Fighter, when: number): void {
  for (const id of MOMENT_EFFECTS[when] ?? []) {
    if (!(env.hears?.(id) ?? true)) continue;
    if (env.hasEffect(f, id)) applyEffect(env, w, id, f);
    else if (SHARED.has(id)) {
      const record = env.world?.held(f, id);
      if (record) applyEffect(env, w, id, f, record);
    }
  }
}
