/**
 * A member's page as the engine shows it: what `../member-windows.ts` composes, with the program's icons, the boxes'
 * cursor, the mark on the strip and the click places, read from the user's executable. Shown, never read by a rule.
 */
import { buttonRects } from '../frame.ts';
import type { SubScreen } from '../fight.ts';
import { infoWindow } from '../info.ts';
import { EXCHANGE_LIST, PAGE_LIST, exchangeWindow, pageWindow, referenceWindow, statWindow, type MemberWords } from '../member-windows.ts';
import { itemWords } from './item-boxes.ts';
import { g, type Mem } from '../rules-mem.ts';
import type { ServiceWindow } from '../service-windows.ts';
import { overlayString, readList, type Box, type ListItem } from './boxes.ts';
import type { StatWords } from './statbox-text.ts';

export interface MemberShown { boxes: Box[]; areas: { rect: [number, number, number, number]; code: number }[] }
/** the page's icons and cursor, and the sheet of the exchange's button */
const VIEW_SHEET = 'view.icn', ESC_SHEET = 'esc.icn', STRIP_SHEET = 'global.icn';
/** the exchange's one button (`+0x2660`: the places it writes) */
const EXCHANGE_ESC: [number, number, number, number] = [0xeb, 0x78, 0x18, 0x14];
const ALL: [number, number, number, number] = [0, 0, 320, 200];

export function memberWords(w: StatWords): MemberWords {
  return {
    string: at => { let s = ''; for (let i = at; i < w.overlay.length && w.overlay[i]; i++) s += String.fromCharCode(w.overlay[i]!); return s; },
    pointed: p => w.names.get(p) ?? '',
    award: n => w.awards[n] ?? '',
    flagsAward: n => w.kinds[n] === 'flags',
    list: disp => disp & 0xffff,
  };
}

function box(w: ServiceWindow, lists: Record<number, ListItem[]> = {}): Box {
  const [x, y, wd, h, pen, , style, frame] = w.open as number[];
  return { x: x!, y: y!, w: wd!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts: w.texts, lists };
}

/** the windows at a wait of the page; `null` for every other screen */
export function memberShown(m: Mem, stat: StatWords, s: SubScreen, exe?: Uint8Array): MemberShown | null {
  if (s.screen === 'info' || s.screen === 'reference') {
    if (!exe) return null;
    const pointed = (p: number) => stat.names.get(p) ?? '';
    let w: ServiceWindow;
    if (s.screen === 'info') w = infoWindow(m, { string: at => overlayString(exe, 4, at), pointed });
    else {
      w = referenceWindow(m, { root: at => itemWords(exe).string(0, at), pointed });
      // on a member's page the program's flag is set: the framed window over the page
      if (s.page) w = { ...w, open: [...w.open.slice(0, 6), 0xfffd, 1] };
    }
    return { boxes: [box(w)], areas: [{ rect: ALL, code: 13 }] };
  }
  if (s.screen !== 'page' && s.screen !== 'stat' && s.screen !== 'exchange') return null;
  const w = memberWords(stat);
  const page = box(pageWindow(m, w, s.member, s.screen === 'page' ? s.index ?? s.member : s.member), { [PAGE_LIST & 0xffff]: readList(m, PAGE_LIST, [VIEW_SHEET], () => ({}), 32) });
  const cursor = m.r8(g(-0x1049));
  page.after = [
    { sheet: VIEW_SHEET, x: m.r8(g(-0x3c87) + Math.floor(cursor / 5)), y: m.r8(g(-0x3c83) + (cursor % 5)), flags: 0, frame: 49 },
    { sheet: STRIP_SHEET, x: 38 * (s.place ?? s.member) + 10, y: 0x94, flags: 0, frame: 2 },
  ];
  if (s.screen === 'page') {
    const places = buttonRects(m, g(-0x30ee), g(-0x30bc), g(-0x30a4), g(-0x308c));
    return { boxes: [page], areas: places.map((rect, code) => ({ rect: rect as [number, number, number, number], code })) };
  }
  if (s.screen === 'stat') {
    const over = box(statWindow(m, w, { awards: stat.kinds }, s.member, s.box));
    return { boxes: [page, over], areas: [{ rect: ALL, code: 13 }] };
  }
  const list: ListItem[] = [{ sheet: ESC_SHEET, x: 0xb1, y: 0, flags: 0, frame: 0 }];
  // the program prints the list by its address on its own stack; here it goes by its displacement
  return { boxes: [page, box(exchangeWindow(m, w), { [EXCHANGE_LIST & 0xffff]: list })], areas: [{ rect: EXCHANGE_ESC, code: 27 }] };
}
