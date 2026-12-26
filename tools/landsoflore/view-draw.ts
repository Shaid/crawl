/**
 * The 176 x 120 view as `MAIN.EXE` builds it (overlay unit 2cda), ported from the program's own code and compared with
 * it under Unicorn (`rules_oracle/oracle.py`, groups `view` and `decoClick`):
 *
 * - `walls` (2cda:0472): the two layers of 22 x 15 tile words, the backdrop behind and the walls in front;
 * - `scene` (2cda:1d49): over the 18 squares in the program's order, far to near: the span of columns still open
 *   (00f3), the wall decorations (19a9), where the items and monsters would be drawn (not ported: two host calls),
 *   and the doors (0ae5, 09c5);
 * - `decorationHit` (13e8:0005): the click rectangle of a wall's decoration.
 *
 * It works on byte images of the program's segments, so its tables are the user's own. The shape drawer itself and
 * the tile blitter are not ported: the calls made to them are returned for the shell to paint.
 */
import type { LolRules } from './rules.ts';

/** load-relative segments of the tables that live outside the two data segments */
export const VIEW_SEG = { y: 0x2494, t: 0x27d5, scale: 0x24dc, x: 0x244c } as const;
export const VIEW_TILES = 0x404c, BLOCKS = 0x8203;

export interface ViewMemory {
  g: LolRules;
  /** a byte of the program's image at a load-relative segment */
  far(seg: number, ofs: number): number;
  /** the wall set's `.VMP` words, the file's count word left out */
  vmp: Uint16Array;
  /** the height and width bytes of a shape's header, by the far pointer held in the program's tables */
  shape(ptr: number): { height: number; width: number };
}

export interface ShapeDraw {
  ptr: number; x: number; y: number; flags: number; table: number; sw: number; sh: number; page: number
  /** monsters: whether the light table is applied, the colour variant's table, a table made for the blow's mark */
  count?: number; frame?: number; made?: Uint8Array
}
export type ViewOp =
  | { op: 'clip'; win: number; x: number; y: number; w: number; h: number }
  | { op: 'things'; slot: number; pass: number }
  | { op: 'items'; slot: number }
  | { op: 'shape'; d: ShapeDraw };

const s8 = (v: number) => (v << 24) >> 24;
const s16 = (v: number) => (v << 16) >> 16;
/** 1aff:0002 */
export const scaled = (v: number, s: number) => (Math.imul(s16(v), s16(s)) >> 8) & 0xffff;

export function view(m: ViewMemory) {
  const g = m.g, ds = g.ds;
  const u8 = (at: number) => ds[at & 0xffff]!;
  const u16 = (at: number) => u8(at) | (u8(at + 1) << 8);
  const u32 = (at: number) => (u16(at) | (u16(at + 2) << 16)) >>> 0;
  const w8 = (at: number, v: number) => { ds[at & 0xffff] = v; };
  const w16 = (at: number, v: number) => { w8(at, v); w8(at + 1, v >> 8); };
  const farWord = (seg: number, ofs: number) => m.far(seg, ofs & 0xffff) | (m.far(seg, (ofs + 1) & 0xffff) << 8);
  const width = (ptr: number, s: number) => ((m.shape(ptr).width * (s & 0xffff)) >>> 8) & 0xffff;
  const height = (ptr: number, s: number) => ((m.shape(ptr).height * (s & 0xffff)) >>> 8) & 0xffff;
  const wallFlags = (wall: number) => u8(0x531e + wall);
  /** the wall on side `side` of the block the program keeps a pointer to for view slot `slot` */
  const wallOf = (slot: number, side: number) => s8(u8(u16(0x4d84 + 4 * slot) + side));

  const ops: ViewOp[] = [];

  // ---- 2cda:02df and 0392: one wall's tiles into the map, plain and mirrored -------------------------------------
  function put(mirror: boolean, x: number, row: number, wall: number, off: number, w: number, h: number): void {
    if (!u8(0x53be + wall)) return;
    const base = (s8(u8(0x53be + wall)) - 1) * 431 + off + 330;
    let src = base;
    for (let r = 0; r < h; r++) {
      let dst = (row + r) * 22 + x;
      for (let c = 0; c < w; c++, dst++, src++) {
        if (x + c < 0 || x + c >= 22) continue;
        let e = m.vmp[mirror ? base + r * w + w - 1 - c : src] ?? 0;
        if (!e) continue;
        if (mirror) e = e & 0x4000 ? e - 0x4000 : e | 0x4000;
        w16(VIEW_TILES + 2 * dst, e);
      }
    }
  }

  // ---- 2cda:0000 and 0472 ----------------------------------------------------------------------------------------
  function walls(square: number, dir: number): void {
    for (let i = 0; i < 330; i++) w16(VIEW_TILES + 2 * i, 0);
    const facing = u16(0x7fdf);
    const front = s8(u8(0x94 + facing)) & 0xffff, right = s8(u8(0x98 + facing)) & 0xffff, left = s8(u8(0x9c + facing)) & 0xffff;
    w16(0x4ae8, front); w16(0x4ae6, right); w16(0x4ae4, left);
    const parity = ((s16(square) >> 5) + (square & 31) + facing) & 1;
    w16(0x4002, parity);
    put(parity !== 0, 0, 15, 1, -330, 22, 15);
    for (let i = 0; i < 18; i++) {
      const b = (square + s8(u8(0x2083 + ((dir * 18) & 0xffff) + i))) & 0x3ff;
      w16(0x4eac + 2 * i, b);
      w16(0x4d84 + 4 * i, BLOCKS + 10 * b);
      w16(0x4ac0 + 2 * i, 0xffff);
      w16(0x4a9c + 2 * i, 0xffff);
    }
    const F = (slot: number) => wallOf(slot, front), R = (slot: number) => wallOf(slot, right), L = (slot: number) => wallOf(slot, left);
    const solid = (wall: number) => wall !== 0 && !(wallFlags(wall) & 8);
    const d = (wall: number, x: number, row: number, off: number, w: number, h: number) => { if (wall) put(false, x, row, wall, off, w, h); };
    const mr = (wall: number, x: number, row: number, off: number, w: number, h: number) => { if (wall) put(true, x, row, wall, off, w, h); };
    /** two walls in line: the near one, or the far one when it is a door's side */
    const pair = (a: number, b: number) => (solid(a) && !(wallFlags(b) & 8) ? a : a && wallFlags(b) & 8 ? b : null);
    d(R(0), -2, 3, 0x66, 3, 5);
    mr(L(6), 0x15, 3, 0x66, 3, 5);
    let p = pair(R(1), F(2));
    // the program hands the chosen number on even when it is 0: the drawer then tests picture 0 of the table
    if (p !== null) put(false, 2, 3, p, 0x66, 3, 5);
    p = pair(L(5), F(4));
    if (p !== null) put(true, 0x11, 3, p, 0x66, 3, 5);
    d(R(2), 8, 3, 0x61, 1, 5);
    mr(L(4), 0xd, 3, 0x61, 1, 5);
    if (solid(F(1))) put(false, -4, 3, F(1), 0x81, 6, 5);
    if (solid(F(5))) put(false, 0x14, 3, F(5), 0x81, 6, 5);
    if (solid(F(2))) put(false, 2, 3, F(2), 0x81, 6, 5);
    if (solid(F(4))) put(false, 0xe, 3, F(4), 0x81, 6, 5);
    d(F(3), 8, 3, 0x81, 6, 5);
    d(R(7), 0, 3, 0x75, 2, 6);
    mr(L(11), 0x14, 3, 0x75, 2, 6);
    d(R(8), 6, 2, 0x51, 2, 8);
    mr(L(10), 0xe, 2, 0x51, 2, 8);
    if (solid(F(8))) put(false, -4, 2, F(8), 0x9f, 10, 8);
    if (solid(F(10))) put(false, 0x10, 2, F(10), 0x9f, 10, 8);
    d(F(9), 6, 2, 0x9f, 10, 8);
    d(R(12), 3, 1, 0x2d, 3, 12);
    mr(L(14), 0x10, 1, 0x2d, 3, 12);
    if (!(wallFlags(F(12)) & 8)) put(false, -13, 1, F(12), 0xef, 16, 12);
    if (!(wallFlags(F(14)) & 8)) put(false, 0x13, 1, F(14), 0xef, 16, 12);
    d(F(13), 3, 1, 0xef, 16, 12);
    d(R(15), 0, 0, 0, 3, 15);
    mr(L(17), 0x13, 0, 0, 3, 15);
  }

  // ---- 2cda:008b and 00f3: the columns of the view a slot may draw in ---------------------------------------------
  // the window call writes the program's window table (1e9a:000b), which the doorway's next call reads back
  const clip = (win: number, x: number, y: number, w: number, h: number) => {
    [x, y, w, h].forEach((v, i) => w16(0x1f3b + 16 * win + 2 * i, v));
    ops.push({ op: 'clip', win, x: x & 0xffff, y: y & 0xffff, w: w & 0xffff, h: h & 0xffff });
  };

  function doorway(slot: number, win: number): [number, number] {
    let depth = s8(u8(0xa0 + slot));
    if (win === -1 && depth !== 3) depth++;
    const x1 = s8(u8(0x12b + depth)), x2 = s8(u8(0x12f + depth));
    // the window call is (window, column, row, columns, rows): a doorway narrows the rows, a span the columns
    if (win !== -1) clip(win, u16(0x1f3b + 16 * win), x1, u16(0x1f3f + 16 * win), x2 - x1);
    return [x1 & 0xffff, x2 & 0xffff];
  }

  function span(slot: number, win: number): [number, number] {
    let x1: number, x2: number;
    if (u16(0x4a9c + 4 * slot) !== 0xffff) { x1 = s16(u16(0x4a9c + 4 * slot)); x2 = s16(u16(0x4a9e + 4 * slot)); }
    else {
      x1 = 0; x2 = 22;
      let a = 0x78, b = 0;                               // the doorway's columns, when one narrows the span
      for (let k = 0; k < 18; k++) {
        const wall = wallOf(k, u16(0x4ae8));
        if (wallFlags(wall) & 8) {
          const at = (slot * 18 + k) * 2;
          const narrow = () => { if (!(wallFlags(wall) & 0x10)) { const [p, q] = doorway(slot, -1); b = p; a = q; } };
          if (s8(u8(0x277 + at)) > x1) { x1 = s8(u8(0x277 + at)); narrow(); }
          if (s8(u8(0x277 + at + 1)) < x2) { x2 = s8(u8(0x277 + at + 1)); narrow(); }
        } else {
          const v = s8(u8(0x133 + slot * 18 + k));
          if (!u8(0x53be + wall) || v === -40) continue;
          if (v === -41) { x1 = 22; x2 = 0; break; }
          if (v > 0 && x2 > v) x2 = v;
          if (v < 0 && -v > x1) x1 = -v;
        }
        if (x2 < x1) break;
      }
      x1 += 14; x2 += 14;
      w16(0x4028 + 2 * slot, b); w16(0x4004 + 2 * slot, a);
      w16(0x4a9c + 4 * slot, x1); w16(0x4a9e + 4 * slot, x2);
    }
    clip(win, x1, 0, x2 - x1, 120);
    return [s16(x1), s16(x2)];
  }

  const draw = (ptr: number, x: number, y: number, flags: number, table: number, sw: number, sh: number) =>
    ops.push({ op: 'shape', d: { ptr, x: s16(x), y: s16(y), flags, table, sw: sw & 0xffff, sh: sh & 0xffff, page: u16(0x4d72) } });

  // ---- 2cda:19a9: a slot's two sides' decorations ----------------------------------------------------------------
  function decorations(slot: number): void {
    let table = 0, sw = 0, sh = 0;
    for (let v = 1; v >= 0; v--) {
      const si = slot * 2 + v;
      sw = u16(0x599 + 2 * si); sh = u16(0x5e1 + 2 * si);
      const at = s8(u8(0x56b + si));
      let idx = at, c = Math.abs(at);
      let fade = s16(u16(0xca + 10 * s8(u8(0xa0 + slot))) + 2);
      if (fade > 7) fade = 7;
      if (!sw || !sh) continue;
      const wall = wallOf(slot, (u16(0x7fdf) + s8(u8(0x547 + si))) & 3);
      let rec = s8(u8(0x536e + wall));
      while (rec > 0) {
        const r = 0x5a52 + rec * 0x48, flags = u8(r + 0x47), next = s8(u8(r + 0x46));
        if (flags & 8 && slot !== 3 && slot !== 9 && slot !== 13) { rec = next; continue; }
        if (u8(0x58f + c) === 1 && (flags & 2 || (flags & 4 && u16(0x4002)))) idx = -idx;
        let dx = 0, dy = 0, k = c;
        const shapeAt = (i: number) => u16(r + 2 * i);
        if (u8(r + 0x14 + c) & 1) {
          dx = u16(r + 0x1e + 2 * c); dy = u16(r + 0x32 + 2 * c);
          k = s8(u8(0x58f + c));
          table = u32(0x7c72 + 4 * fade);
        } else if (shapeAt(c) !== 0xffff) {
          sw = 0x100; sh = 0x100;
          table = u32(0x7c8e);
        }
        const shape = shapeAt(k);
        const ptr = shape === 0xffff ? 0 : u32(0x5412 + 4 * shape);
        if (ptr) {
          const ox = u16(r + 0x1e + 2 * k), oy = u16(r + 0x32 + 2 * k);
          let x = u16(0x629 + 2 * si) + scaled(ox, sw) + dx, drawFlags = 0x104;
          if (idx < 0) {
            if (at === idx) x = u16(0x629 + 2 * si) - scaled(ox, sw) - (width(ptr, sw) + dx);
            drawFlags = 0x105;
          }
          const y = s8(u8(0x671 + si)) + scaled(oy, sh) + dy;
          draw(ptr, x + 0x70, y, drawFlags, table, sw, sh);
          // a decoration drawn as two mirrored halves
          if (flags & 1 && k >= 0 && k <= 3) draw(ptr, x + width(ptr, sw) + 0x70, y, drawFlags ^ 1, table, sw, sh);
        }
        rec = next;
        c = Math.abs(at);
      }
    }
  }

  // ---- 2cda:0ae5 and 09c5: a door leaf ---------------------------------------------------------------------------
  function door(ptr: number, slot: number, yIndex: number, dx: number, dy: number, flags: number): void {
    const t = s8(m.far(VIEW_SEG.t, ((u16(0x7fdf) << 5) + yIndex) & 0xffff));
    const depth = s8(u8(0xa0 + slot));
    let fade = s16(u16(0xc2 + 2 * (depth * 5 + Math.trunc(t / 5))));
    const at = ((slot << 5) + t) & 0xffff;
    let y0 = (farWord(VIEW_SEG.y, 2 * at) + 0x78) & 0xffff;
    w16(0x3ffe, y0);
    let lift = 0;
    if (flags & 1) { const s = farWord(VIEW_SEG.scale, 2 * y0 - 0x70); w16(0x3ffa, s); w16(0x3ffc, s); }
    else if (flags & 2) {
      w16(0x3ffc, u16(0xb2 + 4 * depth)); w16(0x3ffa, u16(0xb4 + 4 * depth));
      lift = u16(0xea + 2 * depth);
      fade = s16(fade + 2);
    }
    const sw = u16(0x3ffc), sh = u16(0x3ffa);
    if (!sw || !sh) return;
    const half = s16(height(ptr, sh)) >> 1;
    if (dx) dx = scaled(dx, sw);
    if (dy) dy = scaled(dy, sh);
    const x0 = (farWord(VIEW_SEG.x, 2 * at) + dx + 0xc8) & 0xffff;
    y0 = (y0 + 4 - half + dy - lift) & 0xffff;
    if (fade > 7) fade = 7;
    const table = u32(0x7c72 + 4 * fade);
    const w = width(ptr, sw);
    w16(0x3ff8, w); w16(0x4000, x0 - (s16(w) >> 1)); w16(0x3ffe, y0 - half);
    draw(ptr, u16(0x4000), u16(0x3ffe), 0x104, table, sw, sh);
  }

  // ---- 2cda:1d49 -------------------------------------------------------------------------------------------------
  function scene(): void {
    for (let i = 0; i < 18; i++) {
      const slot = s8(u8(0x695 + i));
      const wall = wallOf(slot, u16(0x4ae8));
      const [x1, x2] = span(slot, 13);
      if (x2 <= x1) continue;
      decorations(slot);
      let flags = wallFlags(wall);
      if (slot === 16) flags |= 0x80;
      ops.push({ op: 'things', slot, pass: 0 });
      if (u16(u16(0x4d84 + 4 * slot) + 4) && flags & 0x80) ops.push({ op: 'items', slot });
      ops.push({ op: 'things', slot, pass: 1 });
      if (!(wallFlags(wall) & 8)) continue;
      const lift = s16((wall - s8(u8(0x6a7 + wall))) * 0x14);
      doorway(slot, 13);
      const leaf = s8(u8(0x6be + wall));
      door(g.f16(0x58a + 4 * leaf) | (g.f16(0x58c + 4 * leaf) << 16), slot, 10, 0, -lift & 0xffff, 2);
      span(slot, 13);
    }
  }

  return { ops, walls, scene, span };
}

/** the two layers of tile words `walls` leaves: the walls (first 330) and the backdrop (the next 330) */
export const tileLayers = (ds: Uint8Array) => Uint16Array.from({ length: 660 }, (_, i) => ds[VIEW_TILES + 2 * i]! | (ds[VIEW_TILES + 2 * i + 1]! << 8));

/**
 * 2d2c:021a: decoration record `idx` of the loaded `.DAT` set into a slot of the program's own, its pictures loaded
 * (once each) and the records chained behind it too; returns the slot. `cache` is the program's far buffer: a slot per
 * picture number from 0 and per record number from 0xfa0, cleared when a set is loaded. Group `deco`.
 */
export function loadDecoration(g: LolRules, idx: number, dat: Uint8Array, cache: Uint8Array, loadShape: (n: number) => number): number {
  const ds = g.ds;
  const word = (a: Uint8Array, at: number) => a[at]! | (a[at + 1]! << 8);
  const put = (a: Uint8Array, at: number, v: number) => { a[at] = v & 0xff; a[at + 1] = (v >> 8) & 0xff; };
  const kept = 0xfa0 + 2 * idx;
  if (word(cache, kept)) return word(cache, kept);
  const slot = word(ds, 0x4b46);
  put(ds, 0x4b46, slot + 1);
  const rec = 0x5a52 + 0x48 * slot;
  ds.set(dat.subarray(0x48 * idx, 0x48 * idx + 0x48), rec);
  for (let i = 0; i < 10; i++) {
    const shape = word(ds, rec + 2 * i);
    if (shape === 0xffff) continue;
    if (!word(cache, 2 * shape)) {
      const ptr = loadShape(shape), at = word(ds, 0x4b48);
      put(ds, 0x5412 + 4 * at, ptr); put(ds, 0x5414 + 4 * at, ptr >>> 16);
      put(cache, 2 * shape, at);
      put(ds, 0x4b48, at + 1);
    }
    put(ds, rec + 2 * i, word(cache, 2 * shape));
  }
  put(cache, kept, slot);
  const next = ds[rec + 0x46]!;
  if (next) ds[rec + 0x46] = loadDecoration(g, ((next << 24) >> 24) & 0xffff, dat, cache, loadShape);
  return slot;
}

/**
 * 13e8:0005: does the pointer fall on decoration `slot`? Its rectangle is that of its second picture (the one drawn
 * on a wall one square ahead), twice as wide for mirrored halves; `inside` is the program's own rectangle test.
 */
export function decorationHit(m: Pick<ViewMemory, 'g' | 'shape'>, slot: number, inside: (x1: number, y1: number, x2: number, y2: number) => boolean): boolean {
  const ds = m.g.ds;
  const u16 = (at: number) => ds[at & 0xffff]! | (ds[(at + 1) & 0xffff]! << 8);
  while (slot) {
    const r = 0x5a52 + slot * 0x48, shape = u16(r + 2);
    if (shape !== 0xffff) {
      const s = m.shape((u16(0x5412 + 4 * shape) | (u16(0x5414 + 4 * shape) << 16)) >>> 0);
      const x = (u16(r + 0x20) + 0x88) & 0xffff, y = (u16(r + 0x34) + 8) & 0xffff;
      const w = ds[r + 0x47]! & 1 ? (s.width << 1) & 0xffff : s.width;
      if (inside((x - 4) & 0xffff, (y - 4) & 0xffff, (x + w + 8) & 0xffff, (y + s.height + 8) & 0xffff)) return true;
    }
    slot = s8(ds[r + 0x46]!);
  }
  return false;
}
