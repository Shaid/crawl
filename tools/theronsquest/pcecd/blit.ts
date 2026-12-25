/**
 * Draw one piece into the dungeon window, with the program's own offsets,
 * clipping and mirroring. Browser-safe.
 */
import type { Cell, Piece } from './pieces.ts';

export const WINDOW_WIDTH = 224;
export const WINDOW_HEIGHT = 136;

/** What a draw call asks for, apart from the piece. */
export interface Placement {
  flip: boolean;
  dx: number;
  dy: number;
  /** Replace the width: first column to take and number of columns. */
  clip?: { skip: number; columns: number };
}

/** The clipping the program keeps between draw calls. */
export interface Clip {
  left: number;
  right: number;
  top: number;
  trimColumns: number;
  trimRows: number;
  maxRows: number;
}

/** The box a drawer call covered after clipping: x0, x1, y0, y1; the program keeps it to aim clicks. */
export type Box = readonly [number, number, number, number];

/** What is painted for the cell at row `r`, column `c` of the drawn box. */
export type Paint = (cell: Cell, r: number, c: number) => Cell;

export function draw(window: Uint8Array, piece: Piece, at: Placement, clip: Clip, paint?: Paint): Box | undefined {
  let x0 = piece.x0;
  let x1 = piece.x1;
  if (at.flip) {
    x0 = (WINDOW_WIDTH - 1 - piece.x1) & 0xff;
    x1 = (WINDOW_WIDTH - 1 - piece.x0) & 0xff;
  }
  let y0 = piece.y0;
  let y1 = piece.y1;
  let columnSkip = 0;
  let rowSkip = 0;

  let v = x0 + at.dx;
  if (v < 0) {
    columnSkip = (-v & 0xff) >> 3;
    v = 0;
  } else if (v > 0xff || v >= clip.right) return;
  x0 = v;
  v = x1 + at.dx;
  if (at.dx < 0 && v < 0) return;
  x1 = Math.min(v, 0xff);
  if (at.clip) x1 = (x0 + at.clip.columns * 8) & 0xff;
  v = y0 + at.dy;
  if (v < 0) {
    rowSkip = -v;
    v = 0;
  }
  y0 = v & 0xff;
  v = y1 + at.dy;
  if (at.dy < 0 && v < 0) return;
  y1 = Math.min(v, 0xff);

  if (clip.left > x0) {
    columnSkip += (clip.left - x0) >> 3;
    x0 = clip.left;
  }
  if (clip.top > y0) {
    rowSkip += clip.top - y0;
    y0 = clip.top;
  }
  x1 = (x1 - clip.trimColumns * 8) & 0xff;
  if (clip.right < x1) x1 = clip.right;
  if (x0 >= x1) return;
  y1 = (y1 - clip.trimRows) & 0xff;
  if (y0 >= y1) return;
  const box: Box = [x0, x1, y0, y1];
  columnSkip += clip.trimColumns;
  rowSkip += clip.trimRows;
  y0 = (y0 - (clip.trimRows & 7)) & 0xff;

  const rows = Math.min(((y1 - y0) >> 3) + 1, clip.maxRows);
  let columns = Math.min((x1 - x0 + 6) >> 3, piece.width);
  if (at.clip) {
    columnSkip = at.clip.skip;
    columns = at.clip.columns;
  }
  const firstSkip = at.flip ? piece.width - columns - columnSkip : columnSkip;
  const top = y0 - (rowSkip & 7);
  const left = x0 & ~7;

  let n = (rowSkip >> 3) * piece.width + firstSkip;
  for (let r = 0; r < rows; r++, n += piece.width) {
    const hidden = r === 0 ? rowSkip & 7 : 0;
    for (let c = 0; c < columns; c++) {
      const own = piece.cell(n + c);
      if (!own) continue;
      const cell = paint ? paint(own, r, c) : own;
      const cx = left + (at.flip ? columns - 1 - c : c) * 8;
      const cy = top + r * 8;
      for (let y = hidden; y < 8; y++) {
        const sy = cy + y;
        if (sy < 0 || sy >= WINDOW_HEIGHT) continue;
        for (let x = 0; x < 8; x++) {
          const sx = cx + x;
          if (sx < 0 || sx >= WINDOW_WIDTH) continue;
          const from = at.flip ? 7 - x : x;
          const at8 = sy * WINDOW_WIDTH + sx;
          // The program ANDs the screen with the mask and ORs the colour in.
          const kept = cell.mask && (cell.mask[y]! >> (7 - from)) & 1 ? window[at8]! : 0;
          window[at8] = kept | cell.color[y * 8 + from]!;
        }
      }
    }
  }
  return box;
}

/** A scaled-drawer piece: a box and rows of two four-bit pixels a byte. */
export interface SpritePiece {
  width: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Colour number of source pixel `x` in row `y`, before the shade table. */
  pixel(x: number, y: number): number;
}

/** What the sprite drawer takes beyond a placement. */
export interface SpriteStyle {
  /** Thirty-seconds of full size; 32 is full size. */
  scale: number;
  /** Sixteen colour numbers the piece's numbers are changed to. */
  shade: Uint8Array;
  /** Put the lower edge on this row. */
  bottom?: number;
}

export function drawSprite(
  window: Uint8Array,
  piece: SpritePiece,
  at: Placement,
  clip: Clip,
  style: SpriteStyle,
): Box | undefined {
  let { x0, x1, y0, y1 } = piece;
  const scale = style.scale;
  if (scale !== 32) {
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const nw = (w * scale) >> 5;
    const nh = (h * scale) >> 5;
    x0 += (w >> 1) - (nw >> 1);
    x1 = x0 + nw - 1;
    y0 += (h >> 1) - (nh >> 1);
    y1 = y0 + nh - 1;
  }
  if (at.flip) [x0, x1] = [WINDOW_WIDTH - 1 - x1, WINDOW_WIDTH - 1 - x0];

  let columnSkip = 0;
  let rowSkip = 0;
  x0 += at.dx;
  x1 += at.dx;
  if (x0 < 0) {
    columnSkip = -x0 >> 1;
    x0 = 0;
  }
  if (x0 > 0xff || x0 >= clip.right || x1 < 0) return;
  x1 = Math.min(x1, 0xff);
  y0 += at.dy;
  y1 += at.dy;
  if (y0 < 0) {
    rowSkip = -y0;
    y0 = 0;
  }
  if (y1 < 0) return;
  y1 = Math.min(y1, 0xff);
  if (clip.left > x0) {
    columnSkip += (clip.left - x0) >> 1;
    x0 = clip.left;
  }
  if (clip.top > y0) {
    rowSkip += clip.top - y0;
    y0 = clip.top;
  }
  x1 = Math.min(x1 - clip.trimColumns * 8, clip.right);
  if (x0 >= x1) return;
  y1 -= clip.trimRows;
  if (y0 >= y1) return;
  columnSkip += clip.trimColumns * 4;
  rowSkip += clip.trimRows;
  const top = y0;
  let rows = Math.min(y1 - y0 + 1, clip.maxRows);
  if (style.bottom !== undefined) {
    y0 = style.bottom - rows + 1;
    if (style.bottom > 0x87) rows -= style.bottom - 0x87;
  }
  // The box sits where the picture does, after a fixed lower edge moved it.
  const box: Box = [x0, x1, y0 & 0xff, (y0 + y1 - top) & 0xff];
  const bytes = Math.min(((x1 - x0) >> 1) + 1, piece.width);
  const first = at.flip ? x1 | 1 : x0 & ~1;
  const size = piece.width * 2;
  for (let r = 0; r < rows; r++) {
    const sy = y0 + r;
    const fy = scale === 32 ? rowSkip + r : Math.floor(((rowSkip + r) * 32) / scale);
    if (sy < 0 || sy >= WINDOW_HEIGHT) continue;
    for (let p = 0; p < bytes * 2; p++) {
      const sx = at.flip ? first - p : first + p;
      if (sx < 0 || sx >= WINDOW_WIDTH) continue;
      const i = columnSkip * 2 + p;
      // Scaling works on whole source bytes; the pixel pair inside stays.
      const fx = scale === 32 ? i : 2 * Math.floor(((i >> 1) * 32) / scale) + (i & 1);
      if (fx >= size) break;
      const source = piece.pixel(fx, fy);
      if (source !== 15) window[sy * WINDOW_WIDTH + sx] = style.shade[source]!;
    }
  }
  return box;
}

/**
 * The teleporter field: a four by four cell pattern, shown where the shape
 * piece is. `row` is the pattern row the top cells start with.
 */
export function fieldPaint(pattern: Piece, row: number): Paint {
  return (shape, r, c) => {
    const p = pattern.cell(((row + r) & 3) * 4 + (c & 3));
    // An empty pattern cell ends the row in the program; the data has none.
    if (!p) return shape;
    const mask = shape.mask && p.mask ? shape.mask.map((b, i) => b | p.mask![i]!) : (shape.mask ?? p.mask);
    const color = p.color.slice();
    if (mask) for (let i = 0; i < 64; i++) if ((mask[i >> 3]! >> (7 - (i & 7))) & 1) color[i] = 0;
    return { color, mask };
  };
}
