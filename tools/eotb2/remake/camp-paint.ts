/** The camp's drawing calls carried out on the screen; page copies are not needed, every window being composed whole. */
import type { Op } from '../camp-draw.ts';
import { words } from '../../eotb/remake/create-render.ts';

export function paintCamp(out: { data: Uint8ClampedArray }, palette: ArrayLike<ArrayLike<number>>, font: Uint8Array, ops: Op[]): void {
  const page = new Uint8Array(320 * 200).fill(255);                    // 255: nothing drawn here
  const fill = (x1: number, y1: number, x2: number, y2: number, c: number) => {
    for (let y = Math.max(0, y1); y <= y2 && y < 200; y++) for (let x = Math.max(0, x1); x <= x2 && x < 320; x++) page[y * 320 + x] = c;
  };
  // the colours the party panel is drawn with: face, light, dark (DS:E606, EEF0, E5C2)
  const FACE = 0xb7, LIGHT = 0xb5, DARK = 0xba;
  const frame = (x1: number, y1: number, x2: number, y2: number, c1: number, c2: number) => {
    fill(x1 + 1, y1, x2, y1, c1); fill(x2, y1, x2, y2 - 1, c1); fill(x1, y1, x1, y2, c2); fill(x1, y2, x2, y2, c2);
  };
  for (const op of ops) {
    if (op[0] === 'fill') fill(op[1], op[2], op[3], op[4], op[5]);
    else if (op[0] === 'panel') {
      const [, x, y, w, h, pressed, quiet] = op, x2 = x + w - 1, y2 = y + h - 1;
      if (!quiet) fill(x + 1, y + 1, x2 - 1, y2 - 1, FACE);
      frame(x, y, x2, y2, pressed ? FACE : LIGHT, pressed ? FACE : DARK);
      frame(x + 1, y + 1, x2 - 1, y2 - 1, LIGHT, DARK);
    } else if (op[0] === 'text' || op[0] === 'plain') {
      const [kind, s, x, y, fg, bg] = op;
      words(page, font, s, x, y, fg, bg, kind === 'text');
    }
  }
  for (let i = 0; i < page.length; i++) if (page[i] !== 255) out.data.set([...Array.from(palette[page[i]!] ?? [0, 0, 0]), 255], i * 4);
}
