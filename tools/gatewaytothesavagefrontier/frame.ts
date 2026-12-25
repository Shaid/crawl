/**
 * Gateway to the Savage Frontier (Amiga): the screen frames. Ports of the
 * routines that build them from the 8x8 images of Always.tlb (image 0x4680A,
 * 0x46858, 0x46A0E, 0x46AF4, 0x46BCE, 0x46BDE and their parts), checked
 * against the draw calls of the game's own code under Unicorn (oracle/frame.py).
 *
 * The screen is 40 x 25 cells of 8 pixels. An operation draws one image of the
 * set into a cell, or fills a rectangle with a palette colour.
 */
export type FrameOp =
  | { kind: 'tile'; row: number; col: number; image: number }
  | { kind: 'fill'; top: number; left: number; bottom: number; right: number; colour: number };

export type FrameName = 'plain' | 'split13' | 'adventure' | 'camp' | 'split16' | 'split16v';

/** the game's random pick: 0 .. n-1 */
export type Pick = (n: number) => number;

class Frame {
  readonly ops: FrameOp[] = [];
  private readonly pick: Pick;
  constructor(pick: Pick) { this.pick = pick; }

  tile(row: number, col: number, image: number): void {
    this.ops.push({ kind: 'tile', row, col, image });
  }

  /** corners take one of four pieces */
  private knot(): number { return this.pick(4) + 15; }

  /** 0x4C6C4 on the game's units: 4 to a cell, 2 pixels each */
  fill(top: number, left: number, bottom: number, right: number, colour: number): void {
    this.ops.push({ kind: 'fill', top: top * 2, left: left * 2, bottom: bottom * 2, right: right * 2, colour });
  }

  /** 0x46458: a horizontal bar */
  bar(row: number): void {
    for (let col = 2; col < 38; col++) this.tile(row, col, this.pick(5) ? 2 : this.pick(5) + 10);
  }

  /** a piece of an upright bar */
  private upright(row: number, col: number): void {
    this.tile(row, col, this.pick(5) ? 1 : this.pick(5) + 5);
  }

  /** 0x464BE: the top edge */
  top(): void {
    this.tile(0, 1, 4);
    this.tile(0, 0, this.knot());
    this.tile(1, 0, 3);
    this.tile(0, 38, 4);
    this.tile(0, 39, this.knot());
    this.tile(1, 39, 3);
    this.bar(0);
  }

  /** 0x4654E: the two sides down to `end` */
  sides(end: number): void {
    for (let row = 2; row < end; row++) {
      this.upright(row, 0);
      this.upright(row, 39);
    }
    this.tile(end, 0, 3);
    this.tile(end, 39, 3);
  }

  /** 0x4661E: the box of `height` rows at the foot of the screen */
  foot(height: number): void {
    const top = 25 - height;
    this.tile(top, 0, 0x2d);
    this.tile(24, 0, 0x29);
    this.tile(top, 39, 0x2e);
    this.tile(24, 39, 0x2b);
    for (let col = 1; col < 39; col++) {
      this.tile(top, col, 0x30);
      this.tile(24, col, 0x2a);
    }
    for (let row = top + 1; row < 24; row++) {
      this.tile(row, 0, 0x28);
      for (let col = 1; col < 39; col++) this.tile(row, col, 0x27);
      this.tile(row, 39, 0x2c);
    }
  }

  /** 0x468A6: an upright divider in column `col` ending at row `end` */
  divider(col: number, end: number): void {
    this.tile(0, col - 1, 4);
    this.tile(0, col + 1, 4);
    this.tile(1, col, 3);
    this.tile(0, col, this.knot());
    for (let row = 2; row < end - 1; row++) this.upright(row, col);
    this.tile(end, col - 1, 4);
    this.tile(end, col + 1, 4);
    this.tile(end - 1, col, 3);
    this.tile(end, col, this.knot());
  }

  /** 0x4670C: the border of the 3D view, cells 2 to 14 */
  window(): void {
    this.tile(2, 2, this.pick(4) + 0x17);
    this.tile(2, 14, this.pick(4) + 0x1b);
    this.tile(14, 2, this.pick(4) + 0x1f);
    this.tile(14, 14, this.pick(4) + 0x23);
    for (let i = 3; i < 14; i++) {
      this.tile(2, i, 0x16);
      this.tile(14, i, 0x16);
      this.tile(i, 2, 0x15);
      this.tile(i, 14, 0x15);
    }
  }

  clear(bottom: number): void {
    this.fill(4, 4, bottom, 156, 0x13);
    this.fill(4, 4, bottom - 1, 156, 0);
  }

  /** 0x4680A */
  plain(): void {
    this.clear(92);
    this.top();
    this.sides(22);
    this.foot(2);
  }

  /** the two ends of a divider across row 16 */
  ends16(): void {
    this.tile(16, 1, 4);
    this.tile(16, 0, this.knot());
    this.tile(16, 38, 4);
    this.tile(16, 39, this.knot());
  }
}

export function frameOps(name: FrameName, pick: Pick): FrameOp[] {
  const f = new Frame(pick);
  switch (name) {
    case 'plain': f.plain(); break;
    case 'split13':
      f.clear(56);
      f.top();
      f.sides(13);
      f.foot(11);
      break;
    case 'adventure':
      f.plain();
      f.fill(4, 4, 64, 64, 0x13);
      f.tile(16, 1, 4);
      f.tile(15, 0, 3);
      f.tile(16, 0, pick(4) + 15);
      f.tile(17, 0, 3);
      f.tile(16, 38, 4);
      f.tile(15, 39, 3);
      f.tile(16, 39, pick(4) + 15);
      f.tile(17, 39, 3);
      f.bar(16);
      f.divider(16, 16);
      f.window();
      break;
    case 'camp':
      f.clear(92);
      f.top();
      f.sides(21);
      f.divider(22, 22);
      f.foot(3);
      break;
    case 'split16':
      f.plain();
      f.bar(16);
      break;
    case 'split16v':
      f.plain();
      f.ends16();
      f.bar(16);
      break;
  }
  return f.ops;
}
