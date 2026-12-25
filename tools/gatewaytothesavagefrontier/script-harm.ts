/**
 * What the script's damage command asks of its surroundings: the dice 0x1E8C0,
 * the saving throw 0x1E81C, the attack roll 0x1E6D4 and the harm routine
 * 0x1D76E, outside a fight. Effects are not heard at their moments.
 */
import { attackRoll, harm, savingThrow, type CombatEnv, type Fighter } from './combat.ts';
import type { VmHost } from './vm.ts';

/** `pick(n)`: 0..n-1; `report`: a member is about to be hurt, or killed outright */
export function scriptHurt(pick: (n: number) => number, report: (record: Uint8Array, amount: number, slain: boolean) => void): Pick<VmHost, 'dice' | 'save' | 'attack' | 'harm'> {
  const env = () => ({ pick, inFight: false } as unknown as CombatEnv);
  const fighter = (record: Uint8Array) => ({ record, combat: new Uint8Array(0x20) } as unknown as Fighter);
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
