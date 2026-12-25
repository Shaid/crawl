/**
 * What the script's damage command asks of its surroundings: the dice 0x1E8C0,
 * the saving throw 0x1E81C, the attack roll 0x1E6D4 and the harm routine
 * 0x1D76E, outside a fight. A member's effects are heard at the save (moment
 * 12) and at the attack roll (moment 16).
 */
import { attackRoll, harm, savingThrow, type CombatEnv, type Fighter } from './combat.ts';
import { moment, working, type EffectEnv, type EffectWorld } from './effects.ts';
import type { VmHost } from './vm.ts';

/** `pick(n)`: 0..n-1; `report`: a member is about to be hurt, or killed outright; `effects`: a member's */
export function scriptHurt(
  pick: (n: number) => number, report: (record: Uint8Array, amount: number, slain: boolean) => void,
  effects: (record: Uint8Array) => Uint8Array[] = () => [],
): Pick<VmHost, 'dice' | 'save' | 'attack' | 'harm'> {
  const fighter = (record: Uint8Array) => ({ record, combat: new Uint8Array(0), weapon: null, ammo: null, x: 0, y: 0 } as unknown as Fighter);
  const env = (): CombatEnv => {
    const vars = working();
    const out = { pick, inFight: false, vars } as unknown as CombatEnv;
    const has = (f: Fighter, id: number) => effects(f.record).some((e) => e[0] === id);
    const data = (f: Fighter, id: number) => effects(f.record).find((e) => e[0] === id) ?? null;
    // outside a fight there is no field: nobody is near, nobody is aimed at
    const world = { data, held: () => null, target: () => null, weapon: () => null, hand: () => null, round: () => 0 } as unknown as EffectWorld;
    const heard: EffectEnv = {
      pick, actor: () => null, hasEffect: has, world,
      save: (f, cls, mod) => savingThrow(out, f, cls, mod),
      spellSaves: () => false, casterLevel: () => 0,
    };
    out.moment = (f, when) => moment(heard, vars, f, when);
    return out;
  };
  return {
    dice: (count, sides) => {
      let sum = 0;
      for (let i = 0; i < count; i++) sum += 1 + pick(sides);
      return sum & 0xff;
    },
    save: (m, kind, modifier) => savingThrow(env(), fighter(m.record), kind, modifier),
    attack: (m, bonus) => attackRoll(env(), fighter(m.record), bonus),
    harm: (m, amount) => {
      // nothing more happens to one who is gone
      if (m.record[0x19a] === 6) return;
      report(m.record, amount, amount > m.record[0x1a9] + 10);
      harm(env(), fighter(m.record), amount);
    },
  };
}
