/** The purse: paying and receiving (`2d0e:01e7`, `2d0e:0291`), the price script function 189 gives (`0fbe:3457`), and
 * two questions a shop asks of the carried row (116 `0fbe:22dc`, 172 `0c59:0410`). Harness: rules_oracle/money.py. */
import { HAND, ROW, ROW_PLACES, SCROLL, type HandMemory } from './inventory.ts';

export type PurseMemory = HandMemory & { ds: Uint8Array; u8(a: number): number };

/** credits (a signed word), the six coin piles of the money panel, and the program's table that picks a pile */
export const MONEY = 0x81e0, PILES = 0x9bc;
const PICK = 0x9d5, PILED = 60;
/** the image segment with the program's ascending price list, ended by 0 */
const PRICES = 0x3800 + 0x2c0c * 16;

const s16 = (v: number) => (v << 16) >> 16;

/** the pile a coin goes to; only the first 60 credits lie as coins */
function pile(g: PurseMemory, have: number): number {
  const p = ((g.u8(PICK + (have % 12)) << 24) >> 24) - Math.trunc(have / 12);
  return PILES + (p < 0 ? p + 5 : p);
}

export function receive(g: PurseMemory, amount: number): void {
  let left = s16(amount);
  const step = Math.trunc(left / 30) || 1;
  while (left) {
    const n = Math.min(step, left);
    let have = s16(g.u16(MONEY));
    if (have < PILED) {
      for (let i = 0; i < n; i++) {
        if (have < PILED) { const at = pile(g, have); g.ds[at] = g.ds[at]! + 1; }
        have++;
      }
    } else have += n;
    g.w16(MONEY, have);
    left = s16(left - n);
  }
}

/** paying takes no more than there is */
export function pay(g: PurseMemory, amount: number): void {
  let left = Math.min(s16(amount), s16(g.u16(MONEY)));
  const step = Math.trunc(left / 30) || 1;
  while (left) {
    const n = Math.min(step, left);
    let have = s16(g.u16(MONEY));
    if (have - n < PILED) {
      for (let i = 0; i < n; i++) {
        have--;
        if (have < PILED) { const at = pile(g, have); g.ds[at] = g.ds[at]! - 1; }
      }
    } else have -= n;
    g.w16(MONEY, have);
    left = s16(left - n);
  }
}

export function price(exe: Uint8Array, v: number): number {
  const n = s16(v);
  if (n < 0) {
    const m = s16(-n);
    return m < 50 ? 50 : (Math.trunc(s16(m + 99) / 100) * 100) & 0xffff;
  }
  for (let at = PRICES; ; at += 2) {
    const p = s16(exe[at]! | (exe[at + 1]! << 8));
    if (!p) return 0;
    if (p >= n) return p & 0xffff;
  }
}

export function rowFull(g: HandMemory): boolean {
  for (let i = 0; i < ROW_PLACES; i++) if (!g.u16(ROW + 2 * i)) return false;
  return true;
}

/** the first place of the row that holds a thing of this kind changes places with the hand, and the row is scrolled
 * there; what the hand held is the answer, or -1 */
export function swapFromRow(g: HandMemory, kind: number, take: (item: number) => void, kindOf: (item: number) => number): number {
  for (let i = 0; i < ROW_PLACES; i++) {
    const item = g.u16(ROW + 2 * i);
    if (!item || kindOf(item) !== (kind & 0xffff)) continue;
    g.w16(SCROLL, i);
    const held = g.u16(HAND);
    take(item);
    g.w16(ROW + 2 * i, held);
    return held;
  }
  return 0xffff;
}
