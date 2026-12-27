/**
 * The windows of the item screen's messages and questions (overlay 7) and the short notices `OV4+0xB6F8`, with the item
 * name of `OV7+0x05CC`. Every word is read from the user's executable; compared with the program on made-up strings
 * (rules_oracle/rules30.py). The list of what an identified item does (`OV7+0x4E08`) is not ported.
 */
import { CHAR0, CHAR_SIZE } from './rules.ts';
import { itemPrice } from './rules4.ts';
import { g, type Mem } from './rules-mem.ts';
import { sprintf, type ServiceWindow } from './service-windows.ts';
import type { ItemMode, ItemMsg, ItemWait } from './items.ts';

export interface ItemWords {
  /** a string of the root (0) or of an overlay */
  string(overlay: number, at: number): string;
  /** a string the data segment points at */
  name(disp: number): string;
  /** what `%8x` prints for a draw list: our own name for it */
  list(disp: number): number;
}

/** `R+0x188A`'s eight words */
const NOTICE = [0x2a, 0x4c, 0xe0, 0x30, 1, 0x96, 4, 0x18];
const SHORT = [0x32, 0x4c, 0xd8, 0x30, 1, 0x96, 4, 0x18];
const PROMPT = [0x32, 0x67, 0xd8, 0x24, 1, 0x96, 4, 0x18];
/** the yes / no window of `R+0x8A40` without its extra line (flags 0, the only kind the item screen asks) */
const CONFIRM = [0x63, 0x3b, 0x8a, 0x52, 1, 0x96, 4, 0x18];
/** the prompt's own draw list is built on the stack: one sheet (named at `OV7+0x4B8A`) at x 0xB1 */
export const PROMPT_LIST = -1;
export const CONFIRM_LIST = -0x2a72;

const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const ascii = (m: Mem, a: number, n = 24) => {
  let s = '';
  for (let k = 0; k < n; k++) { const c = m.r8(a + k); if (!c) break; s += String.fromCharCode(c); }
  return s;
};

/** `OV7+0x05CC(record, slot, buffer, flag)` */
export function itemName(m: Mem, w: ItemWords, c: number, slot: number, flag = 1): string {
  const s = (at: number) => w.string(7, at), at = (p: number) => m.r8(c + p + slot);
  const flags = at(0x90), special = (flags & 0xc0) !== 0, power = at(0xef);
  const part = (table: number, n: number) => w.name(table + 4 * n);
  const name = sprintf(s(0x74e), [
    special ? s(0x766) : part(-0x523e, at(0xa3)), special ? s(0x767) : part(-0x51aa, at(0xb6)), special ? s(0x768) : part(-0x514e, at(0xc9)),
    s(flags & 0x80 ? 0x769 : 0x774), s(flags & 0x40 ? 0x775 : 0x780), flag,
    part(-0x502a, at(0xdc)), s(!special && power ? 0x782 : 0x781), special ? s(0x786) : part(-0x4e8a, power), s(0x787),
  ]);
  // a capital: past a leading colour code if there is one
  const i = name.charCodeAt(0) === 0x0c ? 3 : 0;
  return name.slice(0, i) + name.charAt(i).toUpperCase() + name.slice(i + 1);
}

const notice = (w: ItemWords, text: string): ServiceWindow => ({ open: NOTICE, texts: [w.string(0, 0xbf76), text] });
const small = (text: string): ServiceWindow => ({ open: SHORT, texts: [text] });

/** `OV4+0xB6F8(what, side, how)`: not enough gold, gems or food, or (`how` 1) nothing there to move */
export function shortNotice(w: ItemWords, what: number, side: number, how: number): ServiceWindow {
  return small(sprintf(w.string(4, how ? 0xb7d5 : 0xb7b6), [w.name(-0x478e + 0x40 + 4 * what), w.name(-0x442a + 4 * side)]));
}

/** the item screen's own record: the shelf's while buying */
const record = (mode: ItemMode, member: number) => (mode === 1 ? g(-0x2f8) : chr(member));

/** the notice the item screen waits under after `msg`; null: not ported (what an identified item does) */
export function itemNotice(m: Mem, w: ItemWords, mode: ItemMode, member: number, msg: ItemMsg): ServiceWindow | null {
  const s = (at: number) => w.string(7, at), c = record(mode, member);
  const item = (id: number) => w.name(-0x502a + 4 * id);
  const named = () => itemName(m, w, c, msg.slot!);
  const say = (at: number, ...args: (string | number)[]) => notice(w, sprintf(s(at), args));
  const word = () => w.name(-0x52a6);
  switch (msg.what) {
    case 'worn': return notice(w, s(0x2d5e));
    case 'class': return small(sprintf(s(0x97c), [w.name(-0x483e + 4 * m.r8(c + 0x13)), item(msg.item), s(msg.item >= 0x22 && msg.item <= 0x29 ? 0x9a9 : 0x9a6)]));
    case 'conflict': return small(sprintf(s(0x2874), [item(msg.other), item(msg.item)]));
    case 'medalsFull': return small(sprintf(s(0x283c), [s(0x2869)]));
    case 'ringsFull': return small(sprintf(s(0x283c), [s(0x286e)]));
    case 'cannotEquip': return say(0x4bad, item(msg.item));
    case 'cursed': return notice(w, s(msg.at === 'give' ? 0x1db5 : msg.at === 'discard' ? 0x4cbf : 0x4bc3));
    case 'full': {
      const who = ascii(m, chr(msg.member));
      if (mode === 1) return say(0x4d7c, who);
      return mode === 5 ? say(0x4dc2, word()) : say(0x1dd8, who);
    }
    case 'notHere': return notice(w, s(0x4be6));
    case 'condition': return notice(w, sprintf(w.name(-0x52aa), [ascii(m, c)]));
    case 'fromPage': return notice(w, s(0x4c1c));
    case 'noPower': return say(0x4c5f, named());
    case 'cannotUse': return say(0x4c7f, named());
    case 'necessary': return say(0x4ce3, named());
    case 'noNeed': return say(0x4d26, named());
    case 'notBroken': return notice(w, s(0x4d42));
    case 'notRechargeable': return say(0x4daa, word());
    case 'tooPowerful': return say(0x4dd7, word());
    case 'notEnchantable': return say(0x4df0, word());
    case 'short': return shortNotice(w, msg.kind, msg.side, 0);
    case 'identified': return null;
  }
}

/** the yes / no window of a `confirm` wait, with the price the program works out (`OV7+0x03CC`, `+0x07E0`) */
export function confirmWindow(m: Mem, w: ItemWords, mode: ItemMode, wait: Extract<ItemWait, { want: 'confirm' }>): ServiceWindow {
  const s = (at: number) => w.string(7, at), c = record(mode, wait.member), slot = wait.slot, deal = wait.deal ?? 'discard';
  const name = itemName(m, w, c, slot);
  let text: string;
  if (deal === 'discard') text = sprintf(s(0x4ca7), [name]);
  else if (deal === 'buy') text = sprintf(s(0x4d95), [name, itemPrice(m, c, slot, mode, 0) >>> 0]);
  else if (deal === 'sell') text = sprintf(s(0x4d10), [name, itemPrice(m, c, slot, mode, 0x80 | (m.r8(c + 0x2f) === 0 ? 1 : 0)) >>> 0]);
  else {
    const price = m.r8(c + 0xdc + slot) > 0x49 ? 1 : itemPrice(m, c, slot, mode, deal === 'repair' ? 1 : 2) >>> 0;
    text = sprintf(s(0x858), [s(deal === 'repair' ? 0x875 : 0x86c), name, price]);
  }
  return { open: CONFIRM, texts: [sprintf(w.string(0, 0x8bf8), [text, w.list(CONFIRM_LIST)])] };
}

/** the line that asks for a row (`OV7+0x401C`): the words go by the command and the screen's mode (7 as 0) */
export function promptWindow(w: ItemWords, mode: ItemMode, command: number): ServiceWindow {
  return { open: PROMPT, texts: [sprintf(w.string(7, 0x4b92), [w.name(-0x455e + 0x24 * command + 4 * (mode === 7 ? 0 : mode)), w.list(PROMPT_LIST)])] };
}
