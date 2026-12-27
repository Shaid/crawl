/**
 * The window of the finds (`OV4+0x13E14`): the gold and gems, then one page for each thing and who takes it, all printed
 * into the one window. Every word is read from the user's executable; compared with the program on made-up strings
 * (rules_oracle/rules35.py). Shown, never read by a rule.
 */
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { g, type Mem } from './rules-mem.ts';
import { sprintf, type ServiceWindow } from './service-windows.ts';

export interface FindsWords {
  /** a string of overlay 4 or 5 */
  string(overlay: number, at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
}

/** `R+0x188A`'s eight words */
const FINDS = [0xe2, 0, 0x5d, 0x92, 1, 0x96, 4, 0x18];
const HEADER = 0x14252, PAGE = 0x142e2, END = 0x14328;
/** the two warnings, shown by the notice `R+0xBEF6` */
export const WARNINGS = { full: 0x14281, needed: 0x142b0 } as const;
const ITEM_NAMES = -0x502a;

/** `OV5+0x2618`: a sum of a million or more is told in millions */
const sum = (w: FindsWords, v: number) => (v > 999999 ? sprintf(w.string(5, 0x2662), [Math.trunc(v / 1000000)]) : sprintf(w.string(5, 0x266a), [v]));
const money = (m: Mem, w: FindsWords): [string, number] => [sum(w, m.r32(g(0x70a0))), m.r32(g(0x709c))];

export const findsWindow = (m: Mem, w: FindsWords): ServiceWindow => ({ open: FINDS, texts: [sprintf(w.string(4, HEADER), money(m, w))] });

export function findsPage(m: Mem, w: FindsWords, member: number, item: number): string {
  let who = '';
  for (let a = g(CHAR0) + member * CHAR_SIZE, k = 0; k < 16 && m.r8(a + k); k++) who += String.fromCharCode(m.r8(a + k));
  return sprintf(w.string(4, PAGE), [...money(m, w), who, w.name(ITEM_NAMES + 4 * item)]);
}

export const findsEnd = (w: FindsWords): string => w.string(4, END);
