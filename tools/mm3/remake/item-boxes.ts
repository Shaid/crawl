/**
 * The item screen's messages, questions and the short notices as the engine shows them: what `../item-windows.ts`
 * composes, with the words, sheets and click places read from the user's executable. Shown, never read by a rule.
 */
import { buttonRects } from '../frame.ts';
import { CONFIRM_LIST, PROMPT_LIST, confirmWindow, itemNotice, promptWindow, shortNotice, type ItemWords } from '../item-windows.ts';
import { g, type Mem } from '../rules-mem.ts';
import { codeHunks } from '../sound/tables.ts';
import type { ItemMode, ItemMsg, ItemWait } from '../items.ts';
import type { ServiceWindow } from '../service-windows.ts';
import { overlayString, readList, type Box, type ListItem } from './boxes.ts';
import { dataStrings } from './data-hunk.ts';

export interface ItemShown { boxes: Box[]; areas?: { rect: [number, number, number, number]; code: number }[] }

/** names of the prompt's and the confirm's sheets (`OV7+0x4B8A`, root `0x8BEC`) */
const PROMPT_SHEET = 0x4b8a, CONFIRM_SHEET = 0x8bec;

const rootString = (exe: Uint8Array, at: number) => {
  const b = codeHunks(exe).root;
  let s = '';
  for (let i = at; b[i]; i++) s += String.fromCharCode(b[i]!);
  return s;
};

export const itemWords = (exe: Uint8Array): ItemWords => ({
  string: (overlay, at) => (overlay ? overlayString(exe, overlay, at) : rootString(exe, at)),
  name: disp => dataStrings(exe, [0x7ffe + disp])[0] ?? '',
  list: disp => (disp === PROMPT_LIST ? 1 : disp & 0xffff),
});

function box(w: ServiceWindow, lists: Record<number, ListItem[]> = {}): Box {
  const [x, y, wd, h, pen, , style, frame] = w.open as number[];
  return { x: x!, y: y!, w: wd!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts: w.texts, lists };
}

export const shortShown = (exe: Uint8Array, kind: number, side: number, how: number): ItemShown => ({ boxes: [box(shortNotice(itemWords(exe), kind, side, how))] });

/** what stands over the item page at a wait; null where the program's window is not ported */
export function itemShown(m: Mem, exe: Uint8Array, mode: ItemMode, wait: ItemWait, msg: ItemMsg | null): ItemShown | null {
  const w = itemWords(exe);
  if (wait.want === 'message') {
    const n = msg && itemNotice(m, w, mode, wait.member, msg);
    return n ? { boxes: [box(n)] } : null;
  }
  if (wait.want === 'confirm') {
    const list = readList(m, CONFIRM_LIST, [rootString(exe, CONFIRM_SHEET)]);
    // the two places the program gives the answers (x 0x81 and 0xB9, y 0x70), with its sizes; code 0 is yes
    const sizes = buttonRects(m, g(-0x300c), g(-0x3006), g(-0x3004), g(-0x3002));
    const areas = [0x81, 0xb9].map((x, code) => ({ rect: [x, 0x70, sizes[code]?.[2] || 0x18, sizes[code]?.[3] || 0x14] as [number, number, number, number], code }));
    return { boxes: [box(confirmWindow(m, w, mode, wait), { [CONFIRM_LIST & 0xffff]: list })], areas };
  }
  if (wait.want === 'row') {
    const item: ListItem = { sheet: overlayString(exe, 7, PROMPT_SHEET), x: 0xb1, y: 0, flags: 0, frame: 0 };
    return { boxes: [box(promptWindow(w, mode, wait.command), { 1: [item] })] };
  }
  return null;
}
