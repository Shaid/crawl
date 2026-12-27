/** The windows of a town service as the engine shows them: what `../service-windows.ts` composes, with the program's lists and click areas. */
import { buttonRects } from '../frame.ts';
import { g } from '../rules-mem.ts';
import type { ImageMem } from '../image-mem.ts';
import { BANK, COLUMN, PANEL, PICTURE, PLACE, TRAIN, serviceWindows, sprintf, type ServiceWords } from '../service-windows.ts';
import type { ServiceScreen } from '../services.ts';
import { readList, type Box, type ListItem } from './boxes.ts';
import type { SquareIo } from './squares.ts';

export interface TownShown {
  boxes: Box[];
  /** printed on the screen itself: the door's picture and the two buttons */
  screen: { text: string; lists: Record<number, ListItem[]> } | null;
  /** the program's click areas of the column, with the code each gives */
  areas: { rect: [number, number, number, number]; code: number }[];
}

/** the program's names of the two overlay-5 formats of the door's picture and buttons */
const DOOR_PICTURE = 0x4c5, DOOR_BUTTONS = 0x4eb;
/** the click areas of each service's loop: x, y, width, height tables of the data segment */
const AREAS = { training: [-0x31be, -0x31b8, -0x31b6, -0x31b4], bank: [-0x31f4, -0x31ec, -0x31e9, -0x31e6], other: [-0x3182, -0x3176, -0x3171, -0x316c] } as const;
const handle = (disp: number) => disp & 0xffff;

export function townShown(m: ImageMem, s: ServiceScreen, host: NonNullable<SquareIo['boxes']>, words: { tavern(i: number): string; joke(i: number): string }): TownShown | null {
  const text = (at: number) => { let t = '', a = m.r32(g(0xcba)) + at; for (let i = 0; i < 400; i++) { const c = m.r8(a++); if (!c) break; t += String.fromCharCode(c); } return t; };
  const w: ServiceWords = {
    string: at => host.string(5, at), name: disp => host.name(disp), square: i => text(m.r16(g(0x5b96 + 2 * i))),
    tavern: words.tavern, joke: words.joke, list: handle,
  };
  const windows = serviceWindows(m, s, w);
  if (!windows) return null;
  const place = PLACE[s.service];
  const picture = place === undefined ? '' : `${host.name(-0x436e + 4 * place)}.out`;
  const lists = (): Record<number, ListItem[]> => ({
    [handle(PANEL)]: readList(m, PANEL, ['global.icn', 'confirm2.icn']),
    [handle(COLUMN)]: readList(m, COLUMN, ['esc.icn']),
    [handle(TRAIN)]: readList(m, TRAIN, ['train.icn']),
    // the bank's buttons are one list with another sheet in the side window
    // (`OV5+0x4FE` writes 0x4A over the three heights while the side window stands, and 0x64 back after)
    [handle(BANK)]: s.stage === 'menu' ? readList(m, BANK, ['bank.icn']) : readList(m, BANK, ['bank2.icn'], () => ({ y: 0x4a })),
    // the jester's list is the speaker's: a frame and a face
    [handle(PICTURE)]: readList(m, PICTURE, ['frame.out', 'eface00.out'], n => (n === 0 ? { x: 1, y: 1, frame: 0 } : { y: 7, frame: 0 })),
  });
  const boxes = windows.map((win, n): Box => {
    const [x, y, wd, h, pen, , style, frame] = win.open as number[];
    const own = lists();
    // the main window behind the bank's side window keeps its own buttons
    if (n === 0 && s.service === 'bank' && windows.length > 1) own[handle(BANK)] = readList(m, BANK, ['bank.icn']);
    return { x: x!, y: y!, w: wd!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts: win.texts, lists: own };
  });
  const door = picture ? {
    text: sprintf(host.string(5, DOOR_PICTURE), [handle(PICTURE), 0]) + (s.stage === 'door' ? sprintf(host.string(5, DOOR_BUTTONS), [handle(PANEL)]) : ''),
    lists: { [handle(PICTURE)]: readList(m, PICTURE, [picture]), [handle(PANEL)]: readList(m, PANEL, ['global.icn', 'confirm2.icn']) },
  } : null;
  let areas: TownShown['areas'] = [];
  if (s.stage !== 'door' && s.service !== 'jester') {
    const t = s.service === 'training' ? AREAS.training : s.service === 'bank' ? AREAS.bank : AREAS.other;
    areas = buttonRects(m, g(t[0]), g(t[1]), g(t[2]), g(t[3])).map((rect, code) => ({ rect: rect as [number, number, number, number], code }));
  }
  return { boxes, screen: door, areas };
}
