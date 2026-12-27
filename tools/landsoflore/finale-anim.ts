/**
 * The closing program's animations as it opens them: without a picture of their own, so that every difference goes
 * straight onto the page, over whatever is there (`18eec` with flag 2, `19391`, `19807`; harness,
 * `rules_oracle/finalefade.py`). An animation knows which frame it stands at and walks the differences to the frame
 * asked for, the short way round when the file has a difference from its last frame back to its first.
 */
import { decompressLCW } from '../eotb/lcw.ts';
import { xorDelta } from './wsa.ts';

export class PageWsa {
  private readonly file: Uint8Array;
  private readonly count: number;
  private readonly x: number;
  private readonly y: number;
  private readonly width: number;
  private readonly height: number;
  private readonly offs: number[];
  private readonly skip: number;
  private readonly flags: number;
  /** the frame standing on the page; `count`: none yet */
  private at: number;

  constructor(file: Uint8Array) {
    const u16 = (o: number) => file[o]! | (file[o + 1]! << 8);
    this.file = file;
    this.count = u16(0); this.x = u16(2); this.y = u16(4); this.width = u16(6); this.height = u16(8); this.flags = u16(12);
    this.offs = Array.from({ length: this.count + 2 }, (_, i) => (u16(14 + 4 * i) | (u16(16 + 4 * i) << 16)) >>> 0);
    this.skip = this.flags & 1 ? 0x300 : 0;
    this.at = this.count;
  }

  /** brings frame `n` to the page (320 wide), the animation placed at `x`, `y` plus its own corner */
  frame(page: Uint8Array, n: number, x: number, y: number): void {
    const { count, width, height } = this;
    if (n < 0 || n >= count) return;
    const left = x + this.x, top = y + this.y;
    // the picture's rectangle of the page, worked on and put back
    const rect = new Uint8Array(width * height);
    const each = (fn: (i: number, p: number) => void) => {
      for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const p = (top + j) * 320 + left + i;
        if (p >= 0 && p < page.length) fn(j * width + i, p);
      }
    };
    each((i, p) => { rect[i] = page[p]!; });
    const apply = (k: number, copy = false) => {
      const from = this.offs[k]!, to = this.offs[k + 1]!;
      xorDelta(rect, decompressLCW(this.file.subarray(from + this.skip, to + this.skip), this.file[10]! | (this.file[11]! << 8)), copy);
    };
    if (this.at === count) {
      // a first frame of the file's own is written as it is unless the file is marked for XOR
      if (this.offs[0]) apply(0, !(this.flags & 2));
      this.at = 0;
    }
    let cur = this.at;
    const loops = this.offs[count + 1] !== 0;
    let steps = Math.abs(cur - n), dir = n > cur ? 1 : -1;
    const round = n > cur ? count - n + cur : count - cur + n;
    if (round < steps && loops) { steps = round; dir = n > cur ? -1 : 1; }
    for (; steps > 0; steps--) {
      if (dir > 0) { apply(++cur); if (cur === count) cur = 0; }
      else { if (cur === 0) cur = count; apply(cur--); }
    }
    this.at = n;
    each((i, p) => { page[p] = rect[i]!; });
  }
}
