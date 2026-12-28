/** The arena's windows (`../arena-windows.ts`) as the engine shows them, from the user's words and pictures. */
import type { ArenaStage } from '../arena.ts';
import { arenaWindow } from '../arena-windows.ts';
import type { ImageMem } from '../image-mem.ts';
import { g } from '../rules-mem.ts';
import { doorCycle, PANEL, PICTURE } from '../service-windows.ts';
import { readList } from './boxes.ts';
import type { SquareIo } from './squares.ts';

/** the arena among the places with a door */
const PLACE = 7;
const handle = (disp: number) => disp & 0xffff;

/** opens the window of a wait and what it is answered with */
export function arenaShown(m: ImageMem, stage: ArenaStage, boxes: SquareIo['boxes']): void {
  if (!boxes) return;
  const text = (i: number) => {
    let t = '', a = m.r32(g(0xcba)) + m.r16(g(0x5b96 + 2 * i));
    // the routine takes 300 characters at most
    for (let k = 0; k < 300; k++) { const c = m.r8(a++); if (!c) break; t += String.fromCharCode(c); }
    return t;
  };
  const w = arenaWindow(m, stage, { string: at => boxes.string(5, at), name: disp => boxes.name(disp), square: text, list: handle });
  const [x, y, wd, h, pen, , style] = w.open as [number, number, number, number, number, number, number, number];
  // once it is answered the panel is back over the two buttons
  const [first, buttons, ...rest] = w.texts, texts = stage.at === 'reply' ? [first!, ...rest] : w.texts;
  boxes.open({
    x, y, w: wd, h, pen, style, frame: true, texts: buttons === undefined ? [first!] : texts,
    lists: { [handle(PICTURE)]: w.picture.map((p, n) => ({ sheet: p.file, x: p.x, y: p.y, flags: p.flags, frame: p.frame, ...(n && stage.at === 'door' ? { cycle: doorCycle(m, PLACE) } : {}) })), [handle(PANEL)]: readList(m, PANEL, ['global.icn', 'confirm2.icn']) },
  });
  boxes.prompt(!w.asks);
}
