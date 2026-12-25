/**
 * Abandoned Places 1 (Amiga): the dungeon view as the game draws it (walls and every object layer),
 * a TypeScript reading of the unpacked `module` routines 0xAE3A..0xDF32. All positions, frame offsets
 * and sizes come from the module's own tables, supplied at run time as data ranges cut from the user's
 * file (no tables in this source). Verified pixel for pixel against those routines under Unicorn:
 * tools/abandonedplaces/amiga/oracle/view.py, __tests__/draw.test.ts.
 * Addresses in comments are module hunk offsets. Pure: no DOM, no fs.
 */
export const SCREEN_W = 320;
export const SCREEN_H = 198;
export const VIEW_W = 144;
export const VIEW_H = 96;
const WIN_X = 32, WIN_Y = 4;

/** Record sizes of the ten object lists (loader 0x10D76). */
export const LIST_SIZES = [0xa, 0xe, 0xc, 0xc, 0xa, 0x10, 0xa, 0x40, 0x20, 0x14];
/** Cell-word bit the loader sets for each list (0x112A0..0x11426). */
export const LIST_BITS = [6, 5, 9, 8, 10, 2, 4, 7, 3, 11];

/** The module's data ranges, addressed by hunk offset. Reading outside them is an error. */
export class Tables {
  private readonly ranges: { at: number; b: Uint8Array }[];
  constructor(ranges: { at: number; b: Uint8Array }[]) { this.ranges = ranges; }
  u8(a: number): number {
    for (const r of this.ranges) if (a >= r.at && a < r.at + r.b.length) return r.b[a - r.at];
    throw new Error(`table address 0x${a.toString(16)} is not in the exported ranges`);
  }
  s8(a: number): number { return (this.u8(a) << 24) >> 24; }
  u16(a: number): number { return (this.u8(a) << 8) | this.u8(a + 1); }
  u32(a: number): number { return this.u16(a) * 0x10000 + this.u16(a + 2); }
}

/** Art files by the address of the kernel buffer variable they are loaded to (0x148..0x22C). */
export type Art = ReadonlyMap<number, Uint8Array>;

/** Level state as the renderer sees it: the runtime grid (with list flags) and the ten record lists. */
export interface Scene { grid: Uint16Array; lists: Uint8Array[][] }

export interface Flags {
  /** 0x8ED8: illusory walls are not drawn. */
  seeIllusions?: boolean;
  /** 0x8EC6: invisible monsters are drawn solid. */
  seeInvisible?: boolean;
  /** 0xE1EA: the random word sampled by animated pieces. */
  rnd?: number;
}

export const rd16 = (r: Uint8Array, o: number): number => (r[o] << 8) | r[o + 1];

/** Build the runtime grid: level words plus one flag bit per list that has a record on the cell. */
export function makeScene(grid: ArrayLike<number>, lists: Uint8Array[][]): Scene {
  const g = Uint16Array.from(grid);
  lists.forEach((L, k) => {
    for (const r of L) {
      if (rd16(r, 0) === 0) continue;
      const i = rd16(r, 4) * 32 + rd16(r, 2);
      if (i >= 0 && i < 1024) g[i] |= 1 << LIST_BITS[k];
    }
  });
  return { grid: g, lists };
}

interface Sprite { x: number; y: number; kind: number; slot: number; off: number }
interface Monster { x: number; y: number; frame: number; rec: Uint8Array }

class Drawer {
  readonly out = new Uint8Array(SCREEN_W * SCREEN_H);
  private readonly t: Tables;
  private readonly art: Art;
  private readonly scene: Scene;
  private readonly facing: number;
  private readonly flags: Flags;
  /** 0x18BA2 (20 squares x 4 layers), 0x18E22 and 0x18E42 (4 layers), 0x18B82 (4 monsters). */
  private readonly floor = new Map<number, Sprite>();
  private readonly list1 = new Map<number, Sprite>();
  private readonly list2 = new Map<number, Sprite>();
  private readonly mons = new Map<number, Monster>();

  constructor(t: Tables, art: Art, scene: Scene, facing: number, flags: Flags) {
    this.t = t; this.art = art; this.scene = scene; this.facing = facing; this.flags = flags;
  }

  // ---- blitters ----
  /** 0xD740: a source of 4 colour planes + 1 mask plane, each w bytes x h, cookie-cut to (x, y). */
  private put(src: (i: number) => number, x: number, y: number, w: number, h: number): void {
    const sz = w * h;
    for (let row = 0; row < h; row++) for (let col = 0; col < w * 8; col++) {
      const bi = row * w + (col >> 3), bit = 0x80 >> (col & 7);
      if (!(src(4 * sz + bi) & bit)) continue;
      const pos = (y + row) * SCREEN_W + x + col;
      if (pos >= this.out.length) continue;
      let c = 0;
      for (let p = 0; p < 4; p++) if (src(p * sz + bi) & bit) c |= 1 << p;
      this.out[pos] = c;
    }
  }
  private bytes(slot: number, off: number): (i: number) => number {
    const f = this.art.get(slot);
    return (i) => f?.[off + i] ?? 0;
  }
  /** 0xD84A (plain or ANDed with a pattern) and 0xD962 (mirrored). */
  private blit(slot: number, off: number, x: number, y: number, w: number, h: number, mirror = false, pattern?: (i: number) => number): void {
    if (w === 0 || h === 0) return;
    const get = this.bytes(slot, off);
    if (!mirror && !pattern) { this.put(get, x, y, w, h); return; }
    const sz = w * h;
    const buf = new Uint8Array(sz * 5);
    for (let p = 0; p < 5; p++) for (let row = 0; row < h; row++) for (let c = 0; c < w; c++) {
      let v: number;
      if (mirror) v = REV[get(p * sz + row * w + (w - 1 - c))];
      else v = get(p * sz + row * w + c) & pattern!(row * w + c);
      buf[p * sz + row * w + c] = v;
    }
    this.put((i) => buf[i], x, y, w, h);
  }
  /** 0xBE72: size from table 0xBEA0 by kind, position given. */
  private sprite(s: Sprite): void {
    this.blit(s.slot, s.off, s.x, s.y, this.t.u16(0xbea0 + s.kind * 4), this.t.u16(0xbea0 + s.kind * 4 + 2));
  }
  /** The shape shared by most fixed-position pieces: w,h and x,y byte pairs, y + 4. */
  private piece(slot: number, off: number, wh: number, xy: number, mirror = false): void {
    this.blit(slot, off, this.t.u8(xy), this.t.u8(xy + 1) + 4, this.t.u8(wh), this.t.u8(wh + 1), mirror);
  }
  /** 0xC1B8: source offset word table (bit 15 = mirrored, 0xFFFF = nothing) indexed by d2 bytes. */
  private c1b8(d2: number, off: number, wh: number, xy: number, slot: number, base: number, patched?: number): void {
    const v = patched ?? this.t.u16(off + d2);
    if (v === 0xffff) return;
    this.piece(slot, base + (v & 0x7fff), wh + d2, xy + d2, (v & 0x8000) !== 0);
  }

  // ---- helpers ----
  private at(list: number, x: number, y: number, fn: (r: Uint8Array) => void): void {
    for (const r of this.scene.lists[list]) if (rd16(r, 0) !== 0 && rd16(r, 2) === x && rd16(r, 4) === y) fn(r);
  }
  /** 0xB240: the record's side as seen from the view direction. */
  private rel(side: number): number { return this.t.u8(0xb240 + ((((side << 2) & 0xff) + this.facing) & 0xff)); }
  /** 0xB2B7: relative side for wall fittings; 2 = facing away (not drawn). */
  private side(r: Uint8Array): number { return this.t.s8(0xb2b7 + rd16(r, 6) * 4 + this.facing); }
  private itemSource(r: Uint8Array, kind: number): { slot: number; off: number } {
    const set = (this.t.u8(0xb349 + rd16(r, 0)) - 1) & 0xffff;
    return { slot: 0x1c4, off: set * 0x532 + this.t.u32(0xb2c8 + kind * 4) };
  }

  // ---- object handlers, in table 0xB046 order ----
  /** 0xB0EE (collect list 0, floor items / wall objects) + 0xB1F8 (hidden by a wall fitting). */
  private items(x: number, y: number, d3: number): void {
    this.floor.clear();
    let hidden = false;
    if (this.cell(x, y) & 0x100) this.scene.lists[3].some((r) => {
      const type = rd16(r, 0);
      if (type !== 0 && rd16(r, 2) === x && rd16(r, 4) === y && (type === 1 || type === 2)) hidden = true;
      return hidden;
    });
    if (hidden) return;
    // The loop keeps x and y in the registers it then loads the screen position into. A record with
    // no pile slot (byte 7 = 0) skips the reload, so the records after it are compared with those
    // screen coordinates and are not seen (0xB1C0 branches past 0xB1E2).
    let cx = x, cy = y;
    for (const r of this.scene.lists[0]) {
      if (rd16(r, 0) === 0 || rd16(r, 2) !== cx || rd16(r, 4) !== cy) continue;
      let v = this.t.u8(0xb240 + ((((r[6] << 24) >> 24) * 4 + this.facing) & 0xffff));
      v = this.t.s8(0xb250 + v + d3);
      if (v < 0) continue;
      const kind = this.t.u8(0xb2e0 + v);
      const src = this.itemSource(r, kind);
      const sx = this.t.u8(0xb303 + v * 2), sy = this.t.u8(0xb303 + v * 2 + 1);
      if (r[7] === 0) { cx = sx; cy = sy; continue; }
      const at = ((((r[7] << 24) >> 24) - 1) << 5) + this.t.u8(0xb294 + v);
      this.floor.set(at, { x: sx, y: sy, kind, ...src });
    }
  }
  /** 0xB3D6 / B410 / B44A / B484: draw one layer of the 20 piles. */
  private itemLayer(layer: number): void {
    for (let i = 0; i < 20; i++) { const s = this.floor.get(i * 32 + layer * 8); if (s) this.sprite(s); }
  }
  /** 0xBAA6 (list 1). */
  private collect1(x: number, y: number, d3: number): void {
    this.list1.clear();
    this.at(1, x, y, (r) => {
      const v = this.t.u8(0xb250 + d3 + this.rel(r[6]));
      if (v === 0xff) return;
      const kind = this.t.s8(0xb2e0 + v);
      const src = this.itemSource(r, kind);
      this.list1.set(this.t.u8(0xb294 + v), { x: this.t.u8(0xbb9e + v * 2), y: this.t.u8(0xbb9e + v * 2 + 1), kind, ...src });
    });
  }
  /** 0xBC7C (list 2). */
  private collect2(x: number, y: number, d3: number): void {
    this.list2.clear();
    this.at(2, x, y, (r) => {
      const v = this.t.u8(0xb250 + d3 + this.rel(r[6]));
      if (v === 0xff) return;
      const kind = this.t.s8(0xb2e0 + v);
      let set = rd16(r, 0);
      if (set === 10) set = this.t.u8(0xbd84 + r[7] * 4 + this.facing);
      const off = ((set - 1) & 0xffff) * 0x532 + this.t.u32(0xb2c8 + kind * 4);
      this.list2.set(this.t.u8(0xb294 + v), { x: this.t.u8(0xbd94 + v * 2), y: this.t.u8(0xbd94 + v * 2 + 1), kind, slot: 0x18c, off });
    });
  }
  /** 0xB7B4 (collect list 8, monsters). */
  private collectMonsters(x: number, y: number, d3: number): void {
    this.mons.clear();
    this.at(8, x, y, (r) => {
      const v = this.t.u8(0xb956 + d3 + this.rel(r[6]));
      if (v === 0xff) return;
      const pos = this.t.u8(0xb9dc + v);
      let frame = this.t.s8(0xb8c8 + ((this.t.u8(0xb2b7 + ((((r[7] << 2) & 0xff) + this.facing) & 0xff)) + (pos << 2)) & 0xff));
      const special = r[8] & 3;
      if (special && frame === 2) frame = 0x13 + special;
      this.mons.set(this.t.s8(0xb8dc + v), { x: this.t.u8(0xb99a + v * 2), y: this.t.u8(0xb99a + v * 2 + 1), frame: frame & 0xff, rec: r });
    });
  }
  /** 0xB9FE / BA28 / BA52 / BA7C -> 0xBEB8. */
  private monster(at: number): void {
    const m = this.mons.get(at);
    if (!m || m.frame === 0xff) return;
    const r = m.rec;
    let f = m.frame;
    if (r[8] & 4 && f !== 0x14 && f !== 0x15) f = ((f & 0xfc) + r[0x13]) & 0xff;
    const off = this.t.u32(0xb8fe + f * 4);
    const slot = this.t.u32(0xbfc0 + (rd16(r, 0) - 1) * 4);
    const shape = this.t.u8(0xbfa0 + f);
    const w = this.t.u8(0xbfb6 + shape * 2), h = this.t.u8(0xbfb6 + shape * 2 + 1);
    const veil = r[0x15];
    let pattern: ((i: number) => number) | undefined;
    if (veil !== 0 && !this.flags.seeInvisible) {
      if (veil === 5) return;
      const p = this.t.u16(0xbfc8 + shape * 8 + (((3 - (veil - 1)) << 1) & 0xffff));
      pattern = this.bytes(0x1a8, (p << 16) >> 16);
    }
    this.blit(slot, off, m.x, m.y + 4, w, h, false, pattern);
  }
  /** 0xC572 (list 5). */
  private list5(x: number, y: number, d3: number): void {
    this.at(5, x, y, (r) => {
      const type = rd16(r, 0);
      let d2 = type - 1;
      if (type === 1) d2 = ((this.flags.rnd ?? 0) & 2) >> 1;
      const off = this.t.u32(0xc9d4 + d2 * 4), wh = this.t.u32(0xc9e4 + d2 * 4), xy = this.t.u32(0xc9f4 + d2 * 4);
      const slot = this.t.u32(0xc9c4 + d2 * 4);
      let v = this.t.s8(this.t.u32(0xc890 + d3) + r[6] * 4 + this.facing);
      if (v < 0) return;
      if (type === 3 && v === 0x10 && r[7] !== 0) {
        this.c1b8(0x2e, off, wh, xy, slot, 0);
        for (const [field, py] of [[8, 0x26], [0xc, 0x3e]]) {
          const set = this.t.u8(0xb349 + rd16(r, field));
          if (set) this.sprite({ x: 0x50, y: py, kind: 1, slot: 0x1c4, off: (set - 1) * 0x532 + this.t.u32(0xb2cc) });
        }
        return;
      }
      v <<= 1;
      this.c1b8(v, off, wh, xy, slot, 0);
      if (type === 4 && v === 0x20) this.c1b8(0, 0xcbc8, 0xcbca, 0xcbcc, 0x188, 0, this.t.u16(0xcba8 + rd16(r, 8) * 2));
    });
  }
  /** 0xB552 -> 0xC6D4: the sticker a list 9 record of type 1/2 puts on a wall. */
  private list9(x: number, y: number, d3: number): void {
    this.at(9, x, y, (r) => {
      const type = rd16(r, 0);
      if ((type !== 1 && type !== 2) || r[9] === 0) return;
      const n = this.t.u16(0xb5c4 + (((r[9] - 1) << 2) | (r[10] ? 2 : 0)));
      const s = this.t.s8(0xb2b7 + r[6] * 4 + this.facing);
      if (s === 2) return;
      const d2 = (d3 - 4) >> 1;
      this.c1b8(d2, this.t.u32(0xc740 + s * 4), this.t.u32(0xc750 + s * 4), this.t.u32(0xc760 + s * 4), 0x1ac, n * 0x51e);
    });
  }
  /** 0xB5D0 -> 0xCFA0 (list 4). */
  private list4(x: number, y: number, d3: number): void {
    this.at(4, x, y, (r) => {
      const k = rd16(r, 0) - 1;
      const slot = this.t.u32(0xd01c + k * 4);
      const i = (d3 >> 1) - 2;
      const o = this.t.u16(0xd02c + i);
      if (o & 0x8000) return;
      this.piece(slot, o, 0xd04c + i, 0xd06c + i);
    });
  }
  /** 0xB61A / 0xB690 (list 3, wall fittings) -> 0xCCB0 / 0xCEC8 / 0xCBCE / 0xCD58. */
  private fittings(x: number, y: number, d3: number, second: boolean): void {
    const i = (d3 - 4) >> 1;
    this.at(3, x, y, (r) => {
      const type = rd16(r, 0);
      const rnd = this.flags.rnd ?? 0;
      const flame = (tbl: number, wh: number, xy: number) => {
        const v = this.t.u16(tbl + i);
        if (v === 0xffff) return;
        const slot = this.t.u32(0xce00 + (rnd & 4));
        this.piece(slot, v & 0x7fff, wh + i, xy + i, (v & 0x8000) !== 0);
      };
      if (second) { if (type === 1) flame(0xce68, 0xce88, 0xcea8); return; }
      if (type === 1) flame(0xce08, 0xce28, 0xce48);
      else if (type === 4) {
        const v = this.t.u16(0xcf40 + i);
        if (v !== 0xffff) this.piece(0x1d4, (v << 16) >> 16, 0xcf60 + i, 0xcf80 + i);
      } else {
        const slot = this.t.u32(0xcc48 + (type - 2) * 4);
        this.piece(slot, this.t.u16(0xcc50 + i), 0xcc70 + i, 0xcc90 + i);
      }
    });
  }
  /** 0xB4BE -> 0xC264 (list 7: stairs, pits and other square fixtures): the first record only. */
  private list7(x: number, y: number, d3: number): void {
    const i = (d3 - 4) >> 1;
    const first = this.scene.lists[7].find((r) => rd16(r, 0) !== 0 && rd16(r, 2) === x && rd16(r, 4) === y);
    if (first) ((r: Uint8Array) => {
      const d2 = rd16(r, 0) - 1;
      if (d2 === 4 || d2 === 5) {
        const s = this.side(r);
        if (s === 2) return;
        this.c1b8(i, this.t.u32(0xc068 + s * 4), this.t.u32(0xc078 + s * 4), this.t.u32(0xc088 + s * 4), 0x1d8, d2 === 5 ? 0x53c5 : 0);
      } else if (d2 === 6) {
        const s = this.side(r);
        if (s === 2) return;
        const slot = this.t.u32(0xc41a + rd16(r, 8) * 4);
        this.c1b8(i, this.t.u32(0xc422 + s * 4), this.t.u32(0xc432 + s * 4), this.t.u32(0xc442 + s * 4), slot, 0);
      } else {
        const slot = this.t.u32(0xc32c + d2 * 4);
        const j = i === 0x12 && rd16(r, 8) !== 0 ? 0x20 : i;
        const v = this.t.u16(0xc38c + j);
        if (v === 0xffff) return;
        this.piece(slot, v & 0x7fff, 0xc36a + j, 0xc348 + j, (v & 0x8000) !== 0);
      }
    })(first);
  }
  /** 0xB6DA (list 6, doors): frame 0xD1D6, lock/button 0xD2D0 (list 9), leaves 0xD3E2. */
  private doors(x: number, y: number, d3: number): void {
    this.at(6, x, y, (r) => {
      const n = this.t.u16(0xb78a + (((this.facing & 1) << 1) + (r[8] & 1)) * 2);
      const pos = this.t.u8(0xb792 + (d3 >> 1) + n);
      if (pos === 0xff) return;
      this.blit(0x1f0, this.t.u32(0xd228 + pos * 4), this.t.u16(0xd298 + pos * 4), this.t.u16(0xd298 + pos * 4 + 2) + 4,
        this.t.u16(0xd260 + pos * 4), this.t.u16(0xd260 + pos * 4 + 2));
      this.lock(x, y, pos);
      const open = r[9] & 7;
      if (open !== 4) this.leaves(pos, open, rd16(r, 6));
    });
  }
  private lock(x: number, y: number, pos: number): void {
    const where = pos === 0 ? [0x83, 0x21, 2, 0x10, 0] : pos === 1 ? [0x75, 0x24, 1, 8, 0xa0] : pos === 3 ? [0x9d, 0x24, 1, 8, 0xa0] : undefined;
    for (const r of this.scene.lists[9]) {
      const type = rd16(r, 0);
      if (rd16(r, 2) !== x || rd16(r, 4) !== y || (type !== 4 && type !== 5) || !where) continue;
      if (r[9] === 0) return;
      const n = this.t.u16(0xd3d2 + (((r[9] - 1) << 2) | (r[10] ? 2 : 0)));
      const [px, py, w, h, base] = where;
      this.blit(0x1b0, n * 0xc8 + base, px, py, w, h);
      return;
    }
  }
  private leaves(pos: number, open: number, door: number): void {
    const slot = this.t.u32(0xd514 + door * 4);
    const kind = this.t.s8(0xd506 + pos);
    if (kind < 0) return;
    const x = this.t.u16(0xd558 + pos * 4), y = this.t.u16(0xd558 + pos * 4 + 2) + 4;
    if (kind === 3 || kind === 4) {
      // side views: two bytes cut from a 7-byte-wide picture (second view 5 bytes in)
      const src = this.bytes(slot, this.t.u32(0xd51c + open * 4) + (kind === 4 ? 5 : 0));
      this.put((i) => src(Math.floor(i / 2) * 7 + (i & 1)), x, y, 2, 0x33);
      return;
    }
    const w = this.t.u16(0xd54c + kind * 4), h = this.t.u16(0xd54c + kind * 4 + 2);
    this.blit(slot, this.t.u32(0xd51c + (kind * 4 + open) * 4), x, y, w, h);
  }

  private cell(x: number, y: number): number {
    return x < 0 || y < 0 || x >= 32 || y >= 32 ? 0 : this.scene.grid[y * 32 + x];
  }

  /** Backdrop 0xDDE4: one of two 144x96 4-plane pictures, by position parity and facing. */
  private backdrop(px: number, py: number): void {
    const half = this.t.u8(0xde96 + (px & 1) + 2 * (py & 1) + 4 * this.facing) & 1;
    const src = this.bytes(0x14c, half * 0x1b00);
    for (let y = 0; y < VIEW_H; y++) for (let x = 0; x < VIEW_W; x++) {
      const bi = y * 18 + (x >> 3), bit = 0x80 >> (x & 7);
      let c = 0;
      for (let p = 0; p < 4; p++) if (src(bi + p * 0x6c0) & bit) c |= 1 << p;
      this.out[(y + WIN_Y) * SCREEN_W + x + WIN_X] = c;
    }
  }
  /** Wall piece 0xD590: geometry tables 0xD5DE / 0xD642 / 0xD6A6 into the module file. */
  private wall(n: number): void {
    this.blit(0x148, this.t.u32(0xd6a6 + n * 4), this.t.u16(0xd642 + n * 4), this.t.u16(0xd642 + n * 4 + 2) + 4,
      this.t.u16(0xd5de + n * 4), this.t.u16(0xd5de + n * 4 + 2));
  }

  /** 0xAE3A: 41 entries far to near, wall pieces and object groups. */
  view(px: number, py: number): void {
    this.backdrop(px, py);
    const offs = this.t.u32(0xaf54 + this.facing * 4);
    let ox = 0, oy = 0; // 0xAF50/52: left unchanged when a view cell is off the map
    const lookup = (cell: number): number => {
      const i = (cell - 1) * 2;
      const x = px + this.t.s8(offs + i);
      if (x < 0 || x >= 32) return 0;
      const y = py + this.t.s8(offs + i + 1);
      if (y < 0 || y >= 32) return 0;
      ox = x; oy = y;
      return this.scene.grid[y * 32 + x];
    };
    for (let e = 0; e < 41; e++) {
      const a = this.t.u8(0xaff4 + e * 2), b = this.t.u8(0xaff4 + e * 2 + 1);
      if (a & 0x80) {
        const word = lookup(this.t.s8(0xaf3e + b));
        const d3 = b * 4;
        for (let h = 0xb046; !(this.t.u16(h) & 0x8000); h += 6) {
          const bit = this.t.u16(h);
          if (bit !== 0x20 && !((word >> (bit & 15)) & 1)) continue;
          this.handler(this.t.u32(h + 2), ox, oy, d3);
        }
      } else {
        const word = lookup((b << 24) >> 24);
        if (word & 1 || (!this.flags.seeIllusions && word & 0x2000)) this.wall(a);
      }
    }
    // 0xDF32: the two window-frame pieces laid over the sides of the view
    this.blit(0x150, 0, 0x20, 4, 2, 0x60);
    this.blit(0x150, 0x3c0, 0xa0, 4, 2, 0x60);
  }

  private handler(at: number, x: number, y: number, d3: number): void {
    switch (at) {
      case 0xb4fa: this.list5(x, y, d3); break;
      case 0xb61a: this.fittings(x, y, d3, false); break;
      case 0xb690: this.fittings(x, y, d3, true); break;
      case 0xb552: this.list9(x, y, d3); break;
      case 0xb0ee: this.items(x, y, d3); break;
      case 0xbc7c: this.collect2(x, y, d3); break;
      case 0xbaa6: this.collect1(x, y, d3); break;
      case 0xb7b4: this.collectMonsters(x, y, d3); break;
      case 0xb6da: this.doors(x, y, d3); break;
      case 0xb4be: this.list7(x, y, d3); break;
      case 0xb5d0: this.list4(x, y, d3); break;
      case 0xb3d6: this.itemLayer(0); break;
      case 0xb410: this.itemLayer(1); break;
      case 0xb44a: this.itemLayer(2); break;
      case 0xb484: this.itemLayer(3); break;
      case 0xb9fe: this.monster(0); break;
      case 0xba28: this.monster(8); break;
      case 0xba52: this.monster(16); break;
      case 0xba7c: this.monster(24); break;
      case 0xbbe4: case 0xbc0a: case 0xbc30: case 0xbc56: {
        const s = this.list1.get([0xbbe4, 0xbc0a, 0xbc30, 0xbc56].indexOf(at) * 8);
        if (s) this.sprite(s);
        break;
      }
      case 0xbdda: case 0xbe00: case 0xbe26: case 0xbe4c: {
        const s = this.list2.get([0xbdda, 0xbe00, 0xbe26, 0xbe4c].indexOf(at) * 8);
        if (s) this.sprite(s);
        break;
      }
      default: throw new Error(`unknown handler 0x${at.toString(16)}`);
    }
  }
}

const REV = new Uint8Array(256).map((_, i) => parseInt(i.toString(2).padStart(8, '0').split('').reverse().join(''), 2));

/** The whole 320x198 screen as the view routines leave it on a cleared page (palette indices). */
export function renderScreen(t: Tables, art: Art, scene: Scene, px: number, py: number, facing: number, flags: Flags = {}): Uint8Array {
  const d = new Drawer(t, art, scene, facing, flags);
  d.view(px, py);
  return d.out;
}

/** The 144x96 window at (32,4). */
export function windowOf(screen: Uint8Array): Uint8Array {
  const out = new Uint8Array(VIEW_W * VIEW_H);
  for (let y = 0; y < VIEW_H; y++) out.set(screen.subarray((y + WIN_Y) * SCREEN_W + WIN_X, (y + WIN_Y) * SCREEN_W + WIN_X + VIEW_W), y * VIEW_W);
  return out;
}
