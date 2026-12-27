/**
 * The information screen (`OV4+0xBE26`): the day's name, the time, and the party-wide effects in force (`OV4+0x92D2`).
 * The values and their order are compared with the program under Unicorn (rules_oracle/rules18.py, __tests__/info.test.ts);
 * the labels are ours.
 */
import { cformat } from './cformat.ts';
import { g, type Mem } from './rules-mem.ts';
import type { ServiceWindow } from './service-windows.ts';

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

export interface InfoWords {
  /** a string of overlay 4 */
  string(at: number): string;
  /** the string at an address a data-segment pointer table holds */
  pointed(address: number): string;
}
const INFO_FORMAT = 0xbf32, EFFECT_LIST = 0x9515;
/** the program's line for each effect, in its order */
const EFFECT_FORMATS = [0x9474, 0x948a, 0x94a0, 0x94b6, 0x94cc, 0x94e4, 0x94fe] as const;

/**
 * The window of `OV4+0xBE26`, which grows by a line for each effect in force. Compared with the program on made-up
 * strings (rules_oracle/rules34.py).
 */
export function infoWindow(m: Mem, w: InfoWords): ServiceWindow {
  const i = information(m), on = new Map(i.effects.map(e => [e.place, e.value]));
  let count = 0;
  const lines = EFFECTS.map(([place], k) => {
    if (!on.has(place)) return '';
    // the first effect's line is led by a new line, the others by an empty code; light's format has its own
    const lead = count++ ? 1 : 10, value = on.get(place) ?? 0;
    return cformat(w.string(EFFECT_FORMATS[k]!), k === 0 ? [value] : [lead, value]);
  });
  const text = cformat(w.string(INFO_FORMAT), [w.pointed(m.r32(g(-0x4422) + 4 * i.weekday)), i.hour, i.minute,
    (i.pm ? 'p' : 'a').charCodeAt(0), i.day, i.year, cformat(w.string(EFFECT_LIST), lines)]);
  return { open: [0x58, 0x1c, 0xa0, (count ? count * 9 + 0x10 : 0) + 0x56, 1, 0x96, 4, 0x18], texts: [text] };
}
