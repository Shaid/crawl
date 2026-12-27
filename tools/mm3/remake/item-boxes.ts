/**
 * The item screen as the engine shows it: its page (`../item-page.ts`), and the messages, questions and short notices
 * over it (`../item-windows.ts`), with the words, sheets and click places read from the user's executable. Shown, never read by a rule.
 */
import { buttonRects } from '../frame.ts';
import { CONFIRM_LIST, PROMPT_LIST, confirmWindow, itemNotice, promptWindow, shortNotice, type ItemWords } from '../item-windows.ts';
import { ARROW_PLACES, BUTTON_LIST, itemAreaRects, itemPage, rowList } from '../item-page.ts';
import { g, type Mem } from '../rules-mem.ts';
import { codeHunks } from '../sound/tables.ts';
import type { ItemMode, ItemMsg, ItemWait } from '../items.ts';
import type { ServiceWindow } from '../service-windows.ts';
import { overlayString, readList, type Box, type ListItem } from './boxes.ts';
import { dataStrings } from './data-hunk.ts';

export interface ItemShown { boxes: Box[]; areas?: { rect: [number, number, number, number]; code: number }[] }
/** the sheet of the rows' icons (`OV7+0x1BF6`) and the table of the button sheets' names by mode */
const ROW_SHEET = 0x1bf6, MODE_SHEETS = -0x44ce;
const PROMPT_ESC: [number, number, number, number] = [227, 111, 24, 20];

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

/** the confirm asker (`R+0x8A40`) with its two answer buttons: code 0 is yes */
export function askShown(m: Mem, exe: Uint8Array, win: ServiceWindow): ItemShown {
  const list = readList(m, CONFIRM_LIST, [rootString(exe, CONFIRM_SHEET)]);
  // the two places the program gives the answers (x 0x81 and 0xB9, y 0x70), with its sizes
  const sizes = buttonRects(m, g(-0x300c), g(-0x3006), g(-0x3004), g(-0x3002));
  const areas = [0x81, 0xb9].map((x, code) => ({ rect: [x, 0x70, sizes[code]?.[2] || 0x18, sizes[code]?.[3] || 0x14] as [number, number, number, number], code }));
  return { boxes: [box(win, { [CONFIRM_LIST & 0xffff]: list })], areas };
}

/** a window of the program's words as a box */
export const windowBox = (w: ServiceWindow, lists: Record<number, ListItem[]> = {}): Box => box(w, lists);

/** what stands over the item page at a wait; null where the program's window is not ported */
export function itemShown(m: Mem, exe: Uint8Array, mode: ItemMode, wait: ItemWait, msg: ItemMsg | null): ItemShown | null {
  const w = itemWords(exe);
  if (wait.want === 'message') {
    const n = msg && itemNotice(m, w, mode, wait.member, msg);
    return n ? { boxes: [box(n)] } : null;
  }
  if (wait.want === 'confirm') return askShown(m, exe, confirmWindow(m, w, mode, wait));
  if (wait.want === 'row') {
    const item: ListItem = { sheet: overlayString(exe, 7, PROMPT_SHEET), x: 0xb1, y: 0, flags: 0, frame: 0 };
    return { boxes: [box(promptWindow(w, mode, wait.command), { 1: [item] })] };
  }
  return null;
}

type CommandWait = Extract<ItemWait, { want: 'command' }>;

/** the page drawn at a command's wait: the button panel with its arrows, and the list */
export function pageShown(m: Mem, exe: Uint8Array, mode: ItemMode, wait: CommandWait): ItemShown {
  const w = itemWords(exe), shown = mode === 7 ? 0 : mode;
  const p = itemPage(m, w, mode, wait.member, { page: wait.page, selected: wait.mark, category: wait.category ?? 0 });
  const sheet = `${w.name(MODE_SHEETS + 4 * shown)}.icn`, rows = overlayString(exe, 7, ROW_SHEET);
  const [panel, list] = p.windows.map(win => box(win)) as [Box, Box];
  panel.lists = { [BUTTON_LIST & 0xffff]: readList(m, BUTTON_LIST, [sheet]) };
  panel.after = p.arrows.map((frame, n) => ({ sheet, x: ARROW_PLACES[n]![0], y: ARROW_PLACES[n]![1], flags: 0, frame }));
  list.lists = Object.fromEntries(p.rows.map((r, n) => [rowList(n), [{ sheet: rows, ...r }]]));
  return { boxes: [panel, list], areas: itemAreaRects(m) };
}

/**
 * One item screen's picture from wait to wait: the page is drawn when a command is asked for and stands under the
 * questions and notices that follow. A click anywhere answers a notice (ours; the program takes any key).
 */
export function itemScreenPicture(exe: Uint8Array) {
  let page: ItemShown | null = null;
  return (m: Mem, mode: ItemMode, wait: ItemWait, msg: ItemMsg | null): ItemShown | null => {
    if (wait.want === 'command') return (page = pageShown(m, exe, mode, wait));
    if (!page) return null;
    const over = itemShown(m, exe, mode, wait, msg);
    const areas = wait.want === 'confirm' ? over?.areas ?? []
      // the prompt draws an Esc button; its click place is ours
      : wait.want === 'row' ? [...page.areas!.filter(a => a.code >= 7), { rect: PROMPT_ESC, code: 27 }]
        : [{ rect: [0, 0, 320, 200] as [number, number, number, number], code: 13 }];
    return { boxes: [...page.boxes, ...(over?.boxes ?? [])], areas };
  };
}
