/**
 * The windows of a lock's report (`OV4+0xE2C6`) and of a spell a square offers (`OV4+0xC382`). Every word is read from
 * the user's executable; compared with the program on made-up strings (rules_oracle/rules36.py). Shown, never read by a
 * rule. The bottom box of both is `R+0x188A` over the lower part of the screen.
 */
import { sprintf } from './service-windows.ts';

export interface ReportWords {
  /** a string of overlay 4 */
  string(at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
}

/** `R+0x188A`'s eight words */
export const BOTTOM = [0, 0x8f, 0x140, 0x38, 1, 0x96, 4, 0x18];
const OPENED = 0xe5fe, FAILED = 0xe627, LEARNED = 0xc656;
const NOBODY = -0x46f6, OFFER = -0x46f2, CANNOT = -0x46ee, SPELLS = -0x4a82;

/** the lock is picked: the bottom box; the failure is printed by the notice `R+0xBEF6` */
export const lockText = (w: ReportWords, opened: boolean, who: string): string => sprintf(w.string(opened ? OPENED : FAILED), [who]);
export const nobodyText = (w: ReportWords): string => w.name(NOBODY);
export const offerText = (w: ReportWords, spell: number): string => sprintf(w.name(OFFER), [w.name(SPELLS + 4 * spell)]);
export const learnedText = (w: ReportWords, who: string, spell: number): string => sprintf(w.string(LEARNED), [who, w.name(SPELLS + 4 * spell)]);
export const cannotText = (w: ReportWords, who: string): string => sprintf(w.name(CANNOT), [who]);
