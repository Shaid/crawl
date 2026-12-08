/**
 * Paints the MM2 text screen (`TextScreen`) with the game's font onto a 320 x 200 RGBA buffer: each drawn cell fills its 8 x 8 background with the background pen
 * (draw mode JAM2; JAM1 leaves it) and sets the glyph's pixels in the foreground pen; INVERSVID swaps the two (the Amiga's JAM2 | INVERSVID). Cells never drawn are
 * left transparent, so the 3D view or a monster picture shows through. Pure: no DOM, testable.
 */
import { COLS, ROWS, cellX, cellY, type TextScreen, type Cell } from './textscreen';
import type { AmigaFont } from './font';

export type Rgb = { r: number; g: number; b: number };
export const W = 320, H = 200;

export function paintText(rgba: Uint8ClampedArray | Uint8Array, scr: TextScreen, font: AmigaFont, pal: readonly Rgb[]) {
  paintCells(rgba, scr.cells, font, pal);
}

/** paint a cell grid (a page of `TextScreen` or of the cell recorder `GfxPages`) as `paintText` does, limited to rows r0..r1 and columns c0..c1;
 * `glyphsOnly` paints only the glyph pixels of cells other than blanks (JAM1; the remaster's non-canonical dim darkness, view only) */
export function paintCells(rgba: Uint8ClampedArray | Uint8Array, cells: readonly (readonly (Cell | null)[])[], font: AmigaFont, pal: readonly Rgb[],
  area = { r0: 0, r1: ROWS - 1, c0: 0, c1: COLS - 1 }, glyphsOnly = false) {
  const put = (x: number, y: number, c: Rgb) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 4; rgba[o] = c.r; rgba[o + 1] = c.g; rgba[o + 2] = c.b; rgba[o + 3] = 255; };
  const black: Rgb = { r: 0, g: 0, b: 0 };
  const bpr = (font.xSize + 7) >> 3;
  for (let r = area.r0; r <= area.r1; r++) for (let c = area.c0; c <= area.c1; c++) {
    const c0 = cells[r]?.[c]; if (!c0) continue;
    if (glyphsOnly && c0.ch === 0x20) continue;
    const cell = glyphsOnly ? { ...c0, mode: 0 } : c0;
    const inv = (cell.mode & 4) !== 0;
    const fg = pal[(inv ? cell.bg : cell.fg) & 31] ?? black, bg = pal[(inv ? cell.fg : cell.bg) & 31] ?? black;
    const g = font.glyph(cell.ch & 0xff);
    const x0 = cellX(c), y0 = cellY(r);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const on = !!g && y < font.ySize && x < font.xSize && (g[y * bpr + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
      if (on) put(x0 + x, y0 + y, fg);
      else if (cell.mode !== 0) put(x0 + x, y0 + y, bg);
    }
  }
}

/** an indexed image (palette indices, 0 = transparent) blitted at (x, y), clipped to the rectangle `clip` */
export function blitIndexed(rgba: Uint8ClampedArray | Uint8Array, img: { width: number; height: number; indices: Uint8Array }, pal: readonly Rgb[], x: number, y: number,
  clip = { x0: 0, y0: 0, x1: W - 1, y1: H - 1 }) {
  for (let j = 0; j < img.height; j++) for (let i = 0; i < img.width; i++) {
    const v = img.indices[j * img.width + i]; if (!v) continue;
    const px = x + i, py = y + j; if (px < clip.x0 || py < clip.y0 || px > clip.x1 || py > clip.y1) continue;
    const c = pal[v & 31]; if (!c) continue;
    const o = (py * W + px) * 4; rgba[o] = c.r; rgba[o + 1] = c.g; rgba[o + 2] = c.b; rgba[o + 3] = 255;
  }
}
