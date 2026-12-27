/**
 * The casting screen and the spells' own windows as the engine shows them: what `../cast-windows.ts` composes, with the
 * program's lists, click places and the mark on the strip, read from the user's executable. Shown, never read by a rule.
 */
import { BEACON_LIST, BOOK_A, BOOK_B, CAST_LIST, DETECT_LIST, ELEMENT_LIST, castStack, detectDraws, type CastWords } from '../cast-windows.ts';
import type { SubScreen } from '../fight.ts';
import { buttonRects } from '../frame.ts';
import { g, type Mem } from '../rules-mem.ts';
import type { ServiceWindow } from '../service-windows.ts';
import { MARK_LIST, QUICK_LIST, markHeight, panelWindow, quickWindow, type PanelWords } from '../panel-windows.ts';
import { readList, type Box, type ListItem } from './boxes.ts';
import { itemWords } from './item-boxes.ts';

export interface CastShown { boxes: Box[]; areas: { rect: [number, number, number, number]; code: number }[] }

/** the sheets the routines load (`OV8+0x2D7E`, `+0x288`, `+0x1300`, `+0x161C`, `OV4+0xFCA0`) */
const SHEETS = { fight: 'combat.icn', quick: 'train.icn', cast: 'cast.icn', element: 'element.icn', beacon: 'lloyds.icn', detect: 'detctmon.icn', book: 'scroll.icn' } as const;
/** the click places of each screen: x, y, width, height tables of the data segment */
const AREAS = {
  spell: [-0x31f4, -0x31ec, -0x31e9, -0x31e6], element: [-0x3166, -0x315c, -0x3158, -0x3154],
  beacon: [-0x31be, -0x31b8, -0x31b6, -0x31b4], book: [-0x328a, -0x3268, -0x3258, -0x3248],
} as const;
const STRIP_SHEET = 'global.icn';
const ALL: [number, number, number, number] = [0, 0, 320, 200];
const handle = (disp: number) => disp & 0xffff;

const words = (exe: Uint8Array): CastWords => ({ ...itemWords(exe), list: handle });

const panelWords = (exe: Uint8Array): PanelWords => ({ string: at => itemWords(exe).string(0, at), name: itemWords(exe).name, list: handle });
/** the member whose turn or whose screen it is, marked on the party strip (`R+0xC166`) */
const stripMark = (member: number): ListItem => ({ sheet: STRIP_SHEET, x: 38 * member + 10, y: 0x94, flags: 0, frame: 2 });

function toBox(w: ServiceWindow, lists: Record<number, ListItem[]>): Box {
  const [x, y, wd, h, pen, , style, frame] = w.open as number[];
  return { x: x!, y: y!, w: wd!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts: w.texts, lists };
}

/** the fight's panel, with the program's mark at the target's row and the strip's mark on whose turn it is */
export function panelBox(m: Mem, exe: Uint8Array, actor: number): Box {
  const list = readList(m, MARK_LIST, [SHEETS.fight], () => ({ y: markHeight(m) }), 1);
  return { ...toBox(panelWindow(m, panelWords(exe)), { [handle(MARK_LIST)]: list }), after: actor >= 0 ? [stripMark(actor)] : [] };
}

export function castShown(m: Mem, s: SubScreen, exe: Uint8Array): CastShown | null {
  // `R+0x1235C`: the quick fight options of the member whose turn it is
  if (s.screen === 'quick') {
    const box = toBox(quickWindow(m, panelWords(exe), s.member), { [handle(QUICK_LIST)]: readList(m, QUICK_LIST, [SHEETS.quick]) });
    const places = buttonRects(m, g(AREAS.beacon[0]), g(AREAS.beacon[1]), g(AREAS.beacon[2]), g(AREAS.beacon[3]));
    return { boxes: [{ ...box, after: [stripMark(s.member)] }], areas: places.map((rect, code) => ({ rect: rect as [number, number, number, number], code })) };
  }
  const stack: ServiceWindow[] | null = castStack(m, words(exe), s);
  if (!stack) return null;
  const lists = (): Record<number, ListItem[]> => ({
    [handle(CAST_LIST)]: readList(m, CAST_LIST, [SHEETS.cast]),
    [handle(ELEMENT_LIST)]: readList(m, ELEMENT_LIST, [SHEETS.element]),
    [handle(BEACON_LIST)]: readList(m, BEACON_LIST, [SHEETS.beacon]),
    [handle(DETECT_LIST)]: s.screen === 'detect' ? detectDraws(m).map(d => ({ sheet: SHEETS.detect, ...d })) : [],
    [handle(BOOK_A)]: readList(m, BOOK_A, [SHEETS.book]),
    [handle(BOOK_B)]: readList(m, BOOK_B, [SHEETS.book]),
  });
  const own = lists();
  const boxes = stack.map(w => toBox(w, own));
  // `R+0xC166`: the caster's place is marked on the strip
  const caster = s.screen === 'spell' ? s.member : 'under' in s ? s.under?.member : undefined;
  if (caster !== undefined) boxes[0]!.after = [stripMark(caster)];
  const places = s.screen === 'spell' || s.screen === 'element' || s.screen === 'beacon' || s.screen === 'book' ? AREAS[s.screen] : null;
  const areas = places
    ? buttonRects(m, g(places[0]), g(places[1]), g(places[2]), g(places[3])).map((rect, code) => ({ rect: rect as [number, number, number, number], code }))
    // a window that any key closes (a click anywhere is ours)
    : s.screen === 'message' || s.screen === 'identify' || s.screen === 'detect' ? [{ rect: ALL, code: 13 }] : [];
  return { boxes, areas };
}
