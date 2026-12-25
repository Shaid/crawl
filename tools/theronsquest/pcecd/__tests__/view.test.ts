import { existsSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { draw, WINDOW_HEIGHT, WINDOW_WIDTH } from '../blit.ts';
import { hasDisc, openDisc } from '../disc.ts';
import type { ViewSheet } from '../export-views.ts';
import type { Cell, Piece } from '../pieces.ts';
import { ViewRenderer } from '../view.ts';
import { newGameDungeon } from '../views.ts';

const SHEETS = 'public/assets/theronsquest/pcecd/views';

describe('the piece drawer (made-up piece)', () => {
  // One cell: colour 5 everywhere, the background kept in its left column.
  const cell: Cell = { color: new Uint8Array(64).map((_, i) => (i & 7 ? 5 : 0)), mask: new Uint8Array(8).fill(0x80) };
  const piece: Piece = { width: 1, x0: 8, x1: 15, y0: 3, y1: 10, cell: () => cell };
  const open = { left: 0, right: 223, top: 0, trimColumns: 0, trimRows: 0, maxRows: 255 };
  const at = (w: Uint8Array, x: number, y: number) => w[y * WINDOW_WIDTH + x];

  it('keeps the background under the mask, and mirrors box and cell', () => {
    const window = new Uint8Array(WINDOW_WIDTH * WINDOW_HEIGHT).fill(2);
    draw(window, piece, { flip: false, dx: 0, dy: 0 }, open);
    expect([at(window, 8, 3), at(window, 9, 3), at(window, 8, 2)]).toEqual([2, 5, 2]);
    window.fill(2);
    draw(window, piece, { flip: true, dx: 0, dy: 0 }, open);
    // 223 - 15 = 208; the kept column is now on the right.
    expect([at(window, 208, 3), at(window, 215, 3), at(window, 8, 3)]).toEqual([5, 2, 2]);
  });
});

describe.skipIf(!hasDisc() || !existsSync(`${SHEETS}/quest1/map0.json`))('the composed view (user’s disc and captures)', () => {
  it('equals the captured views of the first dungeon, and not when turned', () => {
    const disc = openDisc();
    const { block, quest, colours } = newGameDungeon(disc, 0);
    disc.close();
    const view = new ViewRenderer(block, quest);
    let total = 0;
    let equal = 0;
    let turned = 0;
    quest.maps.forEach((map, m) => {
      const sheet = JSON.parse(readFileSync(`${SHEETS}/quest1/map${m}.json`, 'utf8')) as ViewSheet;
      const png = PNG.sync.read(readFileSync(`${SHEETS}/quest1/map${m}.png`));
      sheet.views.forEach((ways, n) =>
        ways.forEach((picture, direction) => {
          if (picture < 0) return;
          const left = (picture % sheet.columns) * WINDOW_WIDTH;
          const top = Math.floor(picture / sheet.columns) * WINDOW_HEIGHT;
          const same = (facing: number): boolean => {
            // The field's animation counter at capture time is not recorded.
            for (const phase of [0, 2, 3, 1]) {
              view.phase = phase;
              view.render({ map: m, x: n % map.width, y: Math.floor(n / map.width), direction: facing });
              view.phase = phase;
              const made = view.render({ map: m, x: n % map.width, y: Math.floor(n / map.width), direction: facing });
              const ok = made.pixels.every((c, i) => {
                const p = ((top + Math.floor(i / WINDOW_WIDTH)) * png.width + left + (i % WINDOW_WIDTH)) * 4;
                const [r, g, b] = colours[c]!;
                return png.data[p] === r && png.data[p + 1] === g && png.data[p + 2] === b;
              });
              if (ok) return true;
              if (!made.fields) return false;
            }
            return false;
          };
          total++;
          if (same(direction)) equal++;
          if (same((direction + 1) & 3)) turned++;
        }),
      );
    });
    expect([equal, total, turned]).toEqual([1236, 1236, 0]);
  }, 120_000);
});
