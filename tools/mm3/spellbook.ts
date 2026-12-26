/** The list of the spells a character knows, as the casting screen offers them (`OV4+0xF178`, casting mode). */
import { g, type Mem } from './rules-mem';
import { maxSp } from './rules';

const SCHOOL: Record<number, number> = { 1: 0, 2: 1, 3: 0, 4: 1, 8: 2, 9: 2 };
/** which of the three spell lists a class casts from */
export const schoolOf = (m: Mem, ch: number): number => SCHOOL[m.r8(ch + 0x13)] ?? 0;
/** the spell number at place `i` of a school (`A4-0x427C`, 36 to a row) */
export const spellOfSchool = (m: Mem, school: number, i: number): number => m.r8(g(-0x427c) + school * 36 + i);

/** the places of the school's list the character knows (flags at `+0x53`); none for one who casts nothing */
export function knownSpells(m: Mem, ch: number): number[] {
  const cls = m.r8(ch + 0x13);
  // `R+0xAC46`: only one with spell points to have is a caster
  if (SCHOOL[cls] === undefined || !maxSp(m, ch)) return [];
  const school = SCHOOL[cls]!, groups = school === 2 ? 15 : 17, out: number[] = [];
  let base = 0;
  for (let group = 0; group < groups; group++) {
    const n = m.r8(g(-0x42af) + school * 17 + group);
    for (let i = 0; i < n; i++) if (m.r8(ch + 0x53 + base + i)) out.push(base + i);
    base += n;
  }
  return out;
}
