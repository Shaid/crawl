/** The draw list painted into a 320x200 colour-index picture, as the blitter `R+0x2398` places the cells (code grade). */
import type { Draw } from '../view.ts';
import { SHEET } from '../view.ts';
import { sheetMark, type Mm3View } from './engine.ts';

export interface Frame { x: number; y: number; w: number; h: number; px: string }
export interface SheetsJson { palette: [number, number, number][]; sheets: Record<string, (Frame | null)[]> }
export const CLEAR = 255;
/** the view window: flag bit 1 keeps an item inside it */
const WINDOW = { x0: 8, x1: 224, y0: 8, y1: 140 };

const pixels = new WeakMap<Frame, Uint8Array>();
const decode = (f: Frame) => {
  let p = pixels.get(f);
  if (!p) pixels.set(f, p = Uint8Array.from(atob(f.px), c => c.charCodeAt(0)));
  return p;
};

/** which extracted file stands behind a sheet of the list */
export function sheetName(mark: number, v: Pick<Mm3View, 'series' | 'night'>): string | null {
  if (mark === sheetMark(SHEET.sky)) return v.night ? 'night.vga' : 'day.vga';
  const n = [SHEET.wall1, SHEET.wall2, SHEET.wall3, SHEET.wall4].findIndex(s => sheetMark(s) === mark);
  return n < 0 ? null : `${v.series}wl${n + 1}.vga`;
}

/** paint the list; returns the items that named no picture */
export function paintView(screen: Uint8Array, sheets: SheetsJson, v: Pick<Mm3View, 'series' | 'night' | 'draws'>): Draw[] {
  const missed: Draw[] = [];
  for (const d of v.draws) {
    const name = sheetName(d.sheet, v);
    const f = name ? sheets.sheets[name]?.[d.frame] : null;
    if (!f) { missed.push(d); continue; }
    const px = decode(f);
    const mirror = (d.flags & 1) !== 0, clip = (d.flags & 2) !== 0;
    for (let yy = 0; yy < f.h; yy++) {
      const y = d.y + f.y + yy;
      if (y < 0 || y >= 200 || (clip && (y < WINDOW.y0 || y >= WINDOW.y1))) continue;
      for (let xx = 0; xx < f.w; xx++) {
        const c = px[yy * f.w + (mirror ? f.w - 1 - xx : xx)]!;
        const x = d.x + f.x + xx;
        if (c === CLEAR || x < 0 || x >= 320 || (clip && (x < WINDOW.x0 || x >= WINDOW.x1))) continue;
        screen[y * 320 + x] = c;
      }
    }
  }
  return missed;
}
