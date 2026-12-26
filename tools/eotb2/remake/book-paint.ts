/** The spell book's drawing calls (`book-draw.ts`) carried out on the screen's page of palette indices. */
import type { BookOp } from '../book-draw.ts';
import { words } from '../../eotb/remake/create-render.ts';

/** the calls with their strings looked up */
export type BookPaintOp = Exclude<BookOp, ['text', ...number[]]> | ['text', string, number, number, number, number];
const W = 320, H = 200;

export function paintBook(page: Uint8Array, font: Uint8Array, decorations: Uint8Array | undefined, ops: BookPaintOp[]): void {
  const fill = (x1: number, y1: number, x2: number, y2: number, c: number) => {
    for (let y = Math.max(0, y1); y <= y2 && y < H; y++) for (let x = Math.max(0, x1); x <= x2 && x < W; x++) page[y * W + x] = c;
  };
  for (const op of ops) {
    if (op[0] === 'box') {
      const [, x1, y1, x2, y2, light, dark, face] = op;
      fill(x1 + 1, y1 + 1, x2 - 1, y2 - 1, face);
      fill(x1 + 1, y1, x2, y1, light); fill(x2, y1, x2, y2 - 1, light);
      fill(x1, y1, x1, y2, dark); fill(x1, y2, x2, y2, dark);
    } else if (op[0] === 'fill' || op[0] === 'line') fill(op[1], op[2], op[3], op[4], op[5]);       // the lines are all level
    else if (op[0] === 'dot') fill(op[1], op[2], op[1], op[2], op[3]);
    else if (op[0] === 'number') words(page, font, String(op[1]), op[2], op[3], op[4], op[5], false);
    else if (op[0] === 'text') words(page, font, op[1], op[2], op[3], op[4], op[5], false);
    else if (op[0] === 'wait') {                                             // the grid that also covers a waiting hand
      if (!decorations) continue;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) {
        const v = decorations[W * (88 + y) + 64 + x]!;
        if (v && op[2] + y < H && op[1] + x < W) page[W * (op[2] + y) + op[1] + x] = v;
      }
    } else {
      // no further lines: the program lays a shape over the arrows; which one is not known, so a chequer of ours
      for (let y = op[2]; y < op[2] + 9; y++) for (let x = op[1]; x < op[1] + 30; x++) if ((x + y) & 1) page[W * y + x] = 12;
    }
  }
}
