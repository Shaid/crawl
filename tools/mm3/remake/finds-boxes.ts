/**
 * The hand-out of finds as the engine shows it: the program's window (`../loot-windows.ts`), its two warnings and its
 * key waits. The things' pages appear one by one while the last wait stands. Shown, never read by a rule.
 */
import { notice } from '../item-windows.ts';
import { WARNINGS, findsEnd, findsPage, findsWindow, type FindsWords } from '../loot-windows.ts';
import type { LootView } from '../loot.ts';
import { g, type Mem } from '../rules-mem.ts';
import type { ServiceWindow } from '../service-windows.ts';
import { overlayString, type Box } from './boxes.ts';
import { dataStrings } from './data-hunk.ts';
import type { Shownwindows } from './engine.ts';
import { itemWords } from './item-boxes.ts';

export interface FindsIo {
  /** what stands on the screen as the window opens */
  under(): Shownwindows;
  show(shown: Shownwindows): void;
  /** one key; it may throw, to be asked again */
  wait(): void;
  sound(n: number): void;
}

/**
 * The control panel's delay setting (0 to 9): the program waits half of it in redraws (`R+0x7ABC`, only here), once
 * before a page and once after it, so a page stands for two pauses before the next; at 0 or 1 there is no pause. How
 * long a redraw took is not set by the program and is not known.
 */
const PAUSE = -0x1662, REDRAW_MS = 100;

const box = (w: ServiceWindow, texts: string[] = w.texts): Box => {
  const [x, y, wd, h, pen, , style, frame] = w.open as number[];
  return { x: x!, y: y!, w: wd!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts };
};

export function findsView(m: Mem, exe: Uint8Array | undefined, io: FindsIo): LootView {
  const words: FindsWords | null = exe ? { string: (o, at) => overlayString(exe, o, at), name: disp => dataStrings(exe, [0x7ffe + disp])[0] ?? '' } : null;
  let under: Shownwindows = {}, main: Box | null = null;
  const put = (over: Box[], reveal?: number) => {
    if (!main) return;
    io.show({ ...under, boxes: [...(under.boxes ?? []), { ...main, ...(reveal ? { reveal } : {}) }, ...over], boxed: true, full: true, areas: [{ rect: [0, 0, 320, 200], code: 13 }] });
  };
  const print = (text: string) => { if (main) main = { ...main, texts: [...main.texts, text] }; };
  return {
    cue: n => io.sound(n),
    open: () => { under = io.under(); if (words) main = box(findsWindow(m, words)); },
    warn: which => {
      if (words && exe) put([box(notice(itemWords(exe), words.string(4, WARNINGS[which])))]);
      io.wait();
    },
    delay: () => {},
    page: (member, item) => { if (words) print(findsPage(m, words, member, item)); },
    end: () => {
      if (words) print(findsEnd(words));
      put([], (m.r8(g(PAUSE)) >> 1) * 2 * REDRAW_MS);
      io.wait();
      if (words) io.show(under);
    },
  };
}
