/**
 * The notices of resting (`R+0xFEA6`), the hirelings' pay at dawn (`OV4+0xC704`), the halls and gates that turn the
 * party back, and a map that forbids saving. Every word is read from the user's executable. The rest's three windows and
 * the pay page are compared with the program on made-up strings (rules_oracle/rules41.py); which string the other places
 * hand to the notice routine is read from the code. Shown, never read by a rule.
 */
import { cformat } from './cformat.ts';
import { confirmOf, notice, type ItemWords } from './item-windows.ts';
import type { ServiceWindow } from './service-windows.ts';

/** rest refused: the place is too dangerous */
export const restDanger = (w: ItemWords): ServiceWindow => notice(w, w.string(0, 0x100a4));
/** asked when a member may die of the rest (`R+0xFF22`) */
export const restAsk = (w: ItemWords): ServiceWindow => confirmOf(w, w.string(0, 0x100c0));
/** after the night: whether there was food for all, and how much was eaten */
export const restReport = (w: ItemWords, starving: boolean, eaten: number): ServiceWindow =>
  notice(w, cformat(w.string(0, 0x100e1), [w.string(0, starving ? 0x1011c : 0x10138), eaten]));

export interface WageRow { name: string; level: number; price: number; how: 'paid' | 'left' | 'dead' }
/** `R+0x188A`'s eight words (`OV4+0xC8FA`) */
const WAGES = [8, 8, 0xd8, 0x84, 1, 0x96, 4, 0x18];
/** the page has room for seven hirelings; a key closes it */
export function wagesWindow(w: ItemWords, rows: readonly WageRow[]): ServiceWindow {
  const row = (r: WageRow) => cformat(w.string(4, 0xc944), [r.name, r.level, r.how === 'dead' ? 0 : r.price, w.string(4, r.how === 'dead' ? 0xc963 : r.how === 'paid' ? 0xc96a : 0xc96f)]);
  return { open: WAGES, texts: [cformat(w.string(4, 0xc974), Array.from({ length: 7 }, (_, i) => (rows[i] ? row(rows[i]!) : '')))] };
}

/** the two guarded halls, the gate that wants its things, and a map that forbids saving: the string the notice is given */
export const TURNED_BACK = { hall1: 0x7fe6, hall2: 0x8002, gate: 0xb60c, noSaveHere: 0x14d12 } as const;
export const turnedBack = (w: ItemWords, where: keyof typeof TURNED_BACK): ServiceWindow => notice(w, w.string(4, TURNED_BACK[where]));
