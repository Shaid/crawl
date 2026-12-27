/**
 * The window layer on a 320x200 picture of colour indices: the frame's tiles (`R+0x1436`, `scroll.dat`: 96 bytes a tile,
 * five planes of 8 rows of 16 pixels, then the mask; the program's blit masks let only the left 8 through) and the printer's drawing requests (`printer.ts`).
 */
import { frameOps, type Op } from './printer.ts';
import { drawText, type Font } from './remake/font.ts';

export function paintTile(screen: Uint8Array, sheet: Uint8Array, tile: number, x: number, y: number): void {
  const at = tile * 96;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const i = at + 2 * row, bit = 0x80 >> col;
    if (!((sheet[i + 80] ?? 0) & bit)) continue;
    let v = 0;
    for (let p = 0; p < 5; p++) if ((sheet[i + 16 * p] ?? 0) & bit) v |= 1 << p;
    const to = (y + row) * 320 + x + col;
    if (to >= 0 && to < screen.length) screen[to] = v;
  }
}

/** corners inclusive, as the graphics library takes them */
function fillRect(screen: Uint8Array, x0: number, y0: number, x1: number, y1: number, ink: number, pattern?: ArrayLike<number>) {
  for (let y = Math.max(0, y0); y <= Math.min(199, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(319, x1); x++) {
    // the area pattern is anchored to the picture: 16 pixels a row, four rows
    if (pattern && !(((pattern[(y & 3) * 2]! << 8 | pattern[(y & 3) * 2 + 1]!) & (0x8000 >> (x & 15))))) continue;
    screen[y * 320 + x] = ink;
  }
}

export function paintFrame(screen: Uint8Array, sheet: Uint8Array, x: number, y: number, w: number, h: number): void {
  for (const o of frameOps(x, y, w, h)) {
    if ('tile' in o) paintTile(screen, sheet, o.tile, o.x, o.y);
    else fillRect(screen, ...o.fill);
  }
}

export interface PaintSet {
  fonts: Record<1 | 2, Font>;
  /** `scroll.dat` */
  border: Uint8Array;
  /** the three area patterns (8 bytes each) and the darkened rectangle, from the user's executable */
  patterns: ArrayLike<number>[];
  view: [number, number, number, number];
  /** a draw list by its handle, moved by (dx, dy) */
  list?(handle: number, dx: number, dy: number): void;
}

export function paintOps(screen: Uint8Array, ops: readonly Op[], set: PaintSet): void {
  for (const o of ops) {
    if (o[0] === 'text') drawText(screen, set.fonts[o[3]], o[1], o[2] - set.fonts[o[3]].baseline, o[5], o[4]);
    else if (o[0] === 'fill') fillRect(screen, o[1], o[2], o[3], o[4], o[5]);
    else if (o[0] === 'frame') paintFrame(screen, set.border, o[1], o[2], o[3], o[4]);
    else if (o[0] === 'list') set.list?.(o[1], o[2], o[3]);
    else fillRect(screen, ...set.view, 2, o[1] < 4 ? set.patterns[o[1] - 1] : undefined);
  }
}
