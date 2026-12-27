/**
 * The control panel as the view draws it (`../control-panel.ts` composes the words): the program's window with its
 * buttons and click places, and the two questions and refusals over it. Shown, never read by a rule. The panel is drawn
 * afresh after every key, where the program prints the changed part over what stands.
 */
import { buttonRects, type Rect } from '../frame.ts';
import { noSaveHere, PANEL_LIST, PANEL_TABLE, panelAsk, panelNotice, panelWindow, savingWindow, type PanelAt } from '../control-panel.ts';
import { g, type Mem } from '../rules-mem.ts';
import { readList } from './boxes.ts';
import { askShown, itemWords, windowBox } from './item-boxes.ts';
import type { Shownwindows } from './engine.ts';

export interface PanelState { at: PanelAt; effects: boolean; music: boolean; delay: number; game: string }

export function controlShown(m: Mem, exe: Uint8Array, s: PanelState): Shownwindows {
  const words = itemWords(exe);
  const win = panelWindow(words, Number(s.effects), Number(s.music), s.delay, s.game);
  // the two switches' buttons show the second picture of their pair while on (`-0x2D34`, `-0x2D2C`)
  const list = readList(m, PANEL_LIST, ['cpanel.icn']).map((item, i) => (i < 2 ? { ...item, frame: Number(i ? s.music : s.effects) } : item));
  const panel = windowBox(win, { [words.list(PANEL_LIST)]: list });
  const all: Rect = [0, 0, 320, 200];
  const common = { boxed: true, full: true };
  if (s.at === 'noLoad' || s.at === 'noSave') return { ...common, boxes: [panel, windowBox(panelNotice(words, s.at))], areas: [{ rect: all, code: 13 }] };
  if (s.at === 'saved') return { ...common, boxes: [panel, windowBox(savingWindow(words, s.game))], areas: [{ rect: all, code: 13 }] };
  if (s.at === 'noSaveHere') return { ...common, boxes: [panel, windowBox(noSaveHere(words))], areas: [{ rect: all, code: 13 }] };
  if (s.at === 'quit' || s.at === 'wizard') {
    const asked = askShown(m, exe, panelAsk(words, s.at));
    return { ...common, boxes: [panel, ...asked.boxes], areas: asked.areas };
  }
  const [x, y, w, h] = PANEL_TABLE.map(d => g(d)) as [number, number, number, number];
  return { ...common, boxes: [panel], areas: buttonRects(m, x, y, w, h).map((rect, code) => ({ rect, code })) };
}
