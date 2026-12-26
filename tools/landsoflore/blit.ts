/**
 * The program's painting of the view, ported from its own code: the shape drawer `1fd6:000a` (the two flag words the
 * view uses, scaled with a shade table, plain or mirrored, clipped to a window), the tile blitter `1aff:00b9` and the
 * distance shade tables (`2d2c:062b` with `1b43:0109`). Checked pixel for pixel against the program on made-up input
 * (`__tests__/blit.test.ts`).
 */

/** a shape as the drawer reads it: the stored pixel stream (a 0 starts a run of transparent pixels, its length next) */
export interface BlitShape { width: number; height: number; /** the shape's own colour table, or none */ table: Uint8Array | null; data: Uint8Array }
/** a window of the program's table (DS:1f3b): column and columns of 8 pixels, row and rows of 1 */
export interface Window { x: number; y: number; w: number; h: number }

export const SCREEN_W = 320, SCREEN_H = 200;
const s16 = (n: number) => (n << 16) >> 16;

/** how a monster's picture differs from an item's. `rows` (flag 0x1000, see-through): a level's `.TLC` file (256 row
 *  numbers, then rows of 256 colours); a colour whose row number is under 128 is replaced by that row's colour for what
 *  lies behind, and the darkening is not done. `zero`: colour 0 is written too (the program's routines without a light
 *  table do) */
export interface Ghost { rows: Uint8Array | null; zero: boolean }

/** `1fd6:000a` with flags 0x104 (0x105: mirrored); `screen` is 320 x 200 palette indices */
export function drawShape(screen: Uint8Array, shape: BlitShape, x: number, y: number, win: Window, mirror: boolean,
  shade: Uint8Array | null, sw: number, sh: number, shadow: Uint8Array | null = null, ghost: Ghost | null = null,
  flip = false): void {
  const scale = (v: number, f: number) => ((v * (f & 0xffff)) >>> 8) & 0xffff;
  const winX = s16(win.x << 3), winW = s16(win.w << 3), top = s16(win.y), bottom = s16(win.y + win.h);
  const data = shape.data;
  let h = scale(shape.height, sh);
  if (!h) return;
  const fullW = scale(shape.width, sw);
  if (!fullW) return;
  x = s16(x - winX);
  y = s16(y);

  // vertical clipping: the rows above the window are consumed, the rows below it dropped
  const fullH = h;
  let above = 0, t = s16(y - top);
  if (t < 0) {
    h = s16(h + t);
    if (h <= 0) return;
    above = -t;
    y = top;
  }
  t = s16(bottom - y);
  if (t <= 0) return;
  if (t < h) h = t;
  // upside down (flag 2): the rows cut off below are the ones skipped, and the picture is laid from its foot upwards
  if (flip) above = s16(fullH - above - h);

  // horizontal clipping, in destination pixels
  let left = 0, right = 0, w = fullW;
  if (x < 0) {
    w = s16(w + x);
    left = -x;
    if (left >= fullW) return;
    x = 0;
  }
  t = s16(winW - x);
  if (t <= 0) return;
  if (t < (w & 0xffff)) { w = t; right = s16(fullW - left - w); }

  let at = (flip ? y + h - 1 : y) * SCREEN_W + winX + x;
  if (mirror) { left = right; at += w - 1; }
  const step = mirror ? -1 : 1;
  // the clipped left edge as source pixels to skip, and the fraction left over
  const skip = Math.floor((left << 8) / sw) & 0xffff, rem = (left << 8) % sw;

  let pos = 0, acc = 0;
  /** consume source pixels without drawing (`repne scasb` over the runs); returns what was taken too many, negated */
  const eat = (n: number): number => {
    while (n > 0 && pos < data.length) n -= data[pos++]! ? 1 : data[pos++]!;
    return n > 0 ? 0 : n;
  };

  let start = 0;
  if (above) {
    for (;;) {
      start = pos;
      eat(shape.width);
      acc = (acc + sh) & 0xffff;
      while (!(acc & 0xff00)) { start = pos; eat(shape.width); acc = (acc + sh) & 0xffff; }
      above -= acc >> 8;
      acc &= 0xff;
      if (above <= 0) break;
    }
    if (above < 0) { pos = start; acc = (acc + (-above << 8)) & 0xffff; }
  }

  const nextRow = () => {
    for (;;) {
      acc = (acc + sh) & 0xffff;
      if (acc & 0xff00) break;
      eat(shape.width);
    }
    start = pos;
  };
  if (acc & 0xff00) start = pos; else nextRow();

  for (;;) {
    let remaining = shape.width - skip, dest = at, dx = -rem & 0xffff, cx = 0;
    if (skip) {
      const over = eat(skip);
      if (over < 0) {
        remaining += over;
        const product = (skip - over) * sw;
        const adv = (((product >>> 8) & 0xffff) - left) & 0xffff;
        dx = product & 0xff;
        dest += step * adv;
        cx = -s16(adv);
      }
    }
    if (remaining !== 0) {
      cx = s16(cx + w);
      if (cx > 0) {
        let al = 0;
        for (;;) {
          const dh = (dx >> 8) & 0xff;
          if (dh && !(dh & 0x80)) {
            let c = shape.table ? shape.table[al] ?? 0 : al;
            // flag 0x2000: colour 255 darkens what is there instead of covering it
            if (shadow && !ghost?.rows && c === 0xff) c = shadow[screen[dest] ?? 0]!;
            else if (shade) c = shade[c]!;
            if (ghost?.rows) {
              const row = ghost.rows[c]!;
              if (!(row & 0x80)) c = ghost.rows[256 + 256 * row + (screen[dest] ?? 0)] ?? 0;
            }
            if ((c || ghost?.zero) && dest >= 0 && dest < screen.length) screen[dest] = c;
            dest += step;
            dx = (dx - 0x100) & 0xffff;
            if (!--cx) break;
            continue;
          }
          if (pos >= data.length) break;
          al = data[pos++]!;
          remaining--;
          if (al) { dx = (dx + sw) & 0xffff; continue; }
          const count = data[pos++]!;
          remaining += 1 - count;
          const product = count * sw;
          // the program adds the fraction to the low word only, the carry is lost
          const low = ((product & 0xffff) + dx) & 0xffff;
          const adv = (((product >>> 16) & 0xff) << 8) | (low >> 8);
          dx = low & 0xff;
          dest += step * adv;
          cx = s16(cx - adv);
          if (cx <= 0) break;
        }
        cx = -1;
      }
      if (cx !== 0) {
        if (remaining > 0) eat(remaining);
        else if (remaining < 0) { while (pos < data.length && data[pos++]) ; pos++; }
      }
    }
    at += flip ? -SCREEN_W : SCREEN_W;
    if (!--h) return;
    acc = (acc - 0x100) & 0xffff;
    if (acc & 0xff00) pos = start; else nextRow();
  }
}

/**
 * A shape placed by its middle (flag 0x20): an item on the floor (flags 0x2124, the pick page's 0xa124) or a monster.
 * `value` paints every pixel one colour.
 */
export function drawItemShape(screen: Uint8Array, shape: BlitShape, x: number, y: number, win: Window,
  shade: Uint8Array | null, sw: number, sh: number, shadow: Uint8Array | null, value?: number, mirror = false,
  ghost: Ghost | null = null, flip = false): void {
  const half = (v: number, f: number) => (((v * (f & 0xffff)) >>> 8) & 0xffff) >> 1;
  const painted = value === undefined ? shape : { ...shape, table: new Uint8Array(16).fill(value, 0, 16) };
  drawShape(screen, painted, s16(x - half(shape.width, sw)), s16(y - half(shape.height, sh)), win, mirror, shade, sw, sh, shadow, ghost, flip);
}

/** `1aff:00b9`: 22 x 15 cells at screen column 112. `words` is the two layers `walls` leaves: 330 wall words, then
 *  330 backdrop words. A wall word replaces the backdrop's tile; with bit 15 it is laid over it, colour 0 clear. */
export function blitTiles(screen: Uint8Array, words: ArrayLike<number>, tiles: ArrayLike<Uint8Array>): void {
  for (let i = 0; i < 330; i++) {
    const wall = words[i]!, over = wall & 0x8000 ? wall & 0x7fff : 0;
    let word = wall & 0x8000 ? 0 : wall, mirror = false;
    if (word & 0x4000) { mirror = true; word &= 0xbfff; }
    if (!word) {
      word = words[330 + i]!;
      if (word & 0x4000) { mirror = true; word &= 0xbfff; }
    }
    const at = Math.floor(i / 22) * 8 * SCREEN_W + 112 + (i % 22) * 8;
    const put = (n: number, mirrored: boolean, clear: boolean) => {
      const tile = tiles[n];
      if (!tile) return;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const p = tile[8 * y + (mirrored ? 7 - x : x)]!;
        if (p || !clear) screen[at + y * SCREEN_W + x] = p;
      }
    };
    put(word, mirror, false);
    if (over) put(over & 0xbfff, (over & 0x4000) !== 0, true);
  }
}

/** `1b43:0109`: for every colour from 1 to 254 the nearest of the colours 1 to 127 (never itself) to the one `ratio`/256
 *  of the way to `colour`; a later colour wins a tie. `palette` holds the VGA's 6-bit values. */
export function fadeTable(palette: ArrayLike<number>, colour: number, ratio: number): Uint8Array {
  const half = (((ratio & 0xffff) >= 0x100 ? 0xff : ratio & 0xffff) >> 1) << 24 >> 24;
  const table = new Uint8Array(256);
  for (let i = 1; i < 255; i++) {
    const want = [0, 1, 2].map(k => {
      const c = palette[3 * i + k]!;
      const product = (((c - palette[3 * colour + k]!) << 24) >> 24) * half;
      return (c - (((product << 1) & 0xffff) >> 8)) & 0xff;
    });
    let best = 0x7fff, pick = colour & 0xff;
    for (let j = 1; j < 128; j++) {
      if (j === i) continue;
      let d = 0;
      for (let k = 0; k < 3; k++) { const e = ((palette[3 * j + k]! - want[k]!) << 24) >> 24; d = (d + e * e) & 0xffff; }
      if (d === 0) { pick = j; break; }
      if (d <= best) { best = d; pick = j; }
    }
    table[i] = pick;
  }
  return table;
}

/** `2d2c:062b`: the eight light levels of a level. `colour` is the colour things fade to and `weight` the percent
 *  each level loses (the level's script gives both). Level 7 is the plain table; indices from 128 up stay themselves. */
export function shadeTables(palette: ArrayLike<number>, colour: number, weight: number): Uint8Array[] {
  const identity = () => Uint8Array.from({ length: 256 }, (_, i) => i);
  const out = Array.from({ length: 7 }, (_, level) => {
    const percent = s16(100 - s16(level * weight));
    const table = fadeTable(palette, colour, percent <= 0 ? 0 : Math.trunc(s16(percent * 0xff) / 100) & 0xffff);
    return identity().map((v, i) => (i >= 128 ? v : table[i] === 0xff ? 0 : table[i]!));
  });
  out.push(identity());
  return out;
}
