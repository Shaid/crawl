/**
 * What a combatant's effects do at the game's moments (0x1D9B6 -> 0x1D88A ->
 * the handler table at A4-0xDE2). The handlers change a few working values:
 * the d20 of a blow, a saving throw, the damage of a spell, an effect about to
 * be applied. Ported: the handlers of the effects the level 1 and 2 combat
 * spells add and the immunities the game's monsters carry; the rest are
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
  /** the attacker cannot see the target (-$1A3F) */
  unseen: boolean;
}

export const working = (): Working => ({ roll: 0, morale: 0, save: 0, saveClass: 0, damage: 0, kind: 0, dice: 0, adding: 0, spell: 0, unseen: false });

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
  /** false: the effect is not listened to (the tests' control) */
  hears?(id: number): boolean;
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
const NOTHING = new Set([24, 61, 73, 84, 86, 90, 120, 127, 131]);

export function applyEffect(env: EffectEnv, w: Working, id: number, f: Fighter): void {
  const r = f.record;
  const add = (v: number, n: number) => (v + n) & 0xff;
  switch (id) {
    case 1: w.morale = add(w.morale, 5); w.roll = add(w.roll, 1); return;
    case 2: w.morale = w.morale < 5 ? 0 : w.morale - 5; w.roll = add(w.roll, -1); return;
    case 8: case 9:
      if (align(env, id === 8 ? [2, 5, 8] : [0, 3, 6])) { w.save = add(w.save, 2); w.roll = add(w.roll, -2); }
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
      if (!NOTHING.has(id)) env.unported?.(id);
  }
}

/** 0x1D9B6: the effects asked for at a moment, in the game's order */
export function moment(env: EffectEnv, w: Working, f: Fighter, when: number): void {
  for (const id of MOMENT_EFFECTS[when] ?? []) {
    // these also reach the neighbours of whoever has them (0x1D8BA): not ported
    if (env.hasEffect(f, id) && (env.hears?.(id) ?? true)) applyEffect(env, w, id, f);
  }
}
