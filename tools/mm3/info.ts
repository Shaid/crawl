/**
 * The information screen (`OV4+0xBE26`): the day's name, the time, and the party-wide effects in force (`OV4+0x92D2`).
 * The values and their order are compared with the program under Unicorn (rules_oracle/rules18.py, __tests__/info.test.ts);
 * the labels are ours.
 */
import { g, type Mem } from './rules-mem.ts';

/** the effects in the program's order: data-segment place, size, our label (`null` value = on / off) */
const EFFECTS = [[-0x1324, 2, 'Light'], [-0x1322, 2, 'Fire ward'], [-0x1320, 2, 'Electricity ward'], [-0x131e, 2, 'Cold ward'],
  [-0x131c, 2, 'Poison ward'], [-0x1660, 1, 'Levitation'], [-0x165d, 1, 'Water walking']] as const;

export interface Info { weekday: number; hour: number; minute: number; pm: boolean; day: number; year: number; effects: { place: number; label: string; value: number | null }[] }

export function information(m: Mem): Info {
  const minutes = m.r16(g(-0x131a)), h = Math.floor(minutes / 60), day = m.r8(g(-0x1327));
  return {
    weekday: day % 10, hour: h > 12 ? h - 12 : h || 12, minute: minutes % 60, pm: h > 11, day, year: m.r16(g(-0x1326)),
    effects: EFFECTS.flatMap(([place, size, label]) => {
      const v = size === 2 ? m.r16(g(place)) : m.r8(g(place));
      return v ? [{ place, label, value: place === -0x165d ? null : v }] : [];
    }),
  };
}
