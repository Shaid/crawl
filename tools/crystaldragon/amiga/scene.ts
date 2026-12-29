/**
 * Crystal Dragon (Amiga) first-person view: our own TypeScript reading of the executable's view
 * routine (hunk 0 +0x1DFE0 .. +0x2044C and the blit helpers +0x12FE2, +0x1307C, +0x14290, +0x142D4),
 * static layers only: floor and ceiling, walls with their clipped alternates and the game's
 * occlusion masks, wall / floor / door decorations, locks, door frames, doors, stairs and the
 * see-through and teleport cells, and the floor items. Monsters, alcove items and effects are not
 * drawn.
 *
 * It is checked pixel for pixel against the game's own routine run under Unicorn with a software
 * blitter (tools/crystaldragon/amiga/emu/view_oracle.py; items_oracle.py with the items in).
 * All tables come from the user's executable and level files at run time.
 */
import { composeFrame, TRANSPARENT, type CdFrame } from './sets.ts';

export const VIEW_W = 146;
export const VIEW_H = 116;
/** screen x of the view's left edge; table y counts from the view's top row (screen row 1) */
const SX0 = 89, SY0 = 0;
export const GRID_BASE = 0x313e;

/** level-file offsets of the record lists (loader +0x2EF0..+0x2FF8, copy +0x3D2E) */
export const LISTS = {
  floorDecor: 0x360, // 2448(A5): 8-byte records
  wallDecor: 0xb60, // 2452(A5): 32-byte records
  cellLocks: 0x1360, // 2460(A5): 32-byte records
  cellDoorDecor: 0x1560, // 2464(A5): 32-byte records
  doors: 0x1760, // 2456(A5): 32-byte records
  teleports: 0x1b60, // 2468(A5): 6-byte (area, x, y)
  objects: 0x2c04, // 2328(A5): 16-byte records
} as const;

/** executable tables used by the renderer: [hunk-0 offset, length] */
export const EXE_TABLES = {
  floorRot: [0x205a0, 16], // LAB_16D9
  floorPos: [0x205b0, 36], // LAB_16DA
  cellBits: [0x205d4, 24], // LAB_16DB
  wallPos: [0x205ec, 34], // LAB_16DC
  lockWall: [0x2069e, 30], // LAB_16E2
  lockCell: [0x206bc, 30], // LAB_16E3
  doorPhase: [0x206da, 258], // LAB_16E4
  spin: [0x0e9b2, 24], // LAB_09A9
  maskA: [0x21388, 120], // LAB_16F9
  maskB: [0x21400, 90], // LAB_16FA
  itemSides: [0x2060e, 12], // LAB_16DD: by view cell
  itemOrder: [0x2061a, 16], // LAB_16DE: list number per facing and screen quadrant
  itemDoor: [0x2062a, 16], // LAB_16DF
  itemScale: [0x2063a, 28], // LAB_16E0: (size, spread) per distance
  itemX: [0x21276, 192], // LAB_16F8 and the words before it: screen x by (view cell - 1) * 8 + quadrant
  itemDir: [0x1ff7c, 12], // LAB_16A2: spread direction by view cell
} as const;
export type CdExeTables = Record<keyof typeof EXE_TABLES, Uint8Array>;

export function exeTables(hunk0: Uint8Array): CdExeTables {
  const out = {} as CdExeTables;
  for (const [k, [o, n]] of Object.entries(EXE_TABLES)) out[k as keyof CdExeTables] = hunk0.slice(o, o + n);
  return out;
}

/** One graphic set as loaded: decoded `SA` bytes and its companion table file. */
export interface CdSet { data: Uint8Array; table: Uint8Array; cache?: Map<number, CdFrame> }
/** the level's 27 name slots: 0-3 walls, 4-7 floors, 8-11 ceilings, 12-15 door frames,
 *  16-19 doors, 20 stairs, 21 barrier, 22 teleport, 23 wall / 24 floor / 25 door decor, 26 locks */
export type CdSets = Array<CdSet | null>;

export interface CdScene {
  /** the decoded level file (0xB4AE bytes); a copy, the routine can set bit 8 of a cell */
  level: Uint8Array;
  sets: CdSets;
  exe: CdExeTables;
  /** floor items: absent = not drawn */
  items?: CdItems;
}

export interface CdItems {
  /** the game's 32 KB object block (from the game state); item records are 16 bytes from 0x4000 */
  objects: Uint8Array;
  /** file 14 (`SA`): five sizes per item kind */
  set: CdSet;
  /** frames of file 13 (the inventory pictures), whose low byte the drawer compares (+0x1FD70) */
  iconFrames: number;
  /** file 15: y per distance (32 rows apart) and kind */
  ypos: Uint8Array;
}

const be16 = (d: Uint8Array, o: number) => ((d[o]! << 8) | d[o + 1]!) & 0xffff;
const s16 = (d: Uint8Array, o: number) => (be16(d, o) << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const s16v = (v: number) => (v << 16) >> 16;
const be32 = (d: Uint8Array, o: number) => ((be16(d, o) << 16) | be16(d, o + 2)) >>> 0;

/** A looked-up cell: offsets of the effective record and, for a redirect, of the grid record. */
export interface CellRef { eff: number; orig: number }

export interface CdRegion { id: number; off: number; w: number; h: number; x0: number; y0: number }
export function regions(level: Uint8Array): CdRegion[] {
  const n = be16(level, GRID_BASE) + 1;
  const out: CdRegion[] = [];
  for (let k = 1; k <= n; k++) {
    const o = GRID_BASE - 12 * k;
    const r = { off: be16(level, o), h: be16(level, o + 2), w: be16(level, o + 4), y0: s16(level, o + 6), x0: s16(level, o + 8), id: be16(level, o + 10) };
    if (r.w && r.h) out.push(r);
  }
  return out;
}

/** +0x146C8: null = outside the area or plain rock (word0 == 5). */
export function lookup(level: Uint8Array, area: number, x: number, y: number): CellRef | null {
  for (const r of regions(level)) {
    if (r.id !== area) continue;
    const cx = (x - r.x0) << 16 >> 16, cy = (y - r.y0) << 16 >> 16;
    if (cx < 0 || cy < 0 || cx >= r.w || cy >= r.h) continue;
    const at = GRID_BASE + r.off + 8 * (cy * r.w + cx);
    const w0 = be16(level, at);
    if (w0 === 5) return null;
    if ((w0 & 7) === 5) return { eff: GRID_BASE + s16(level, at + 2), orig: at };
    return { eff: at, orig: 0 };
  }
  return null;
}

/** facing 0..3 = N, S, E, W; north is +y, east is +x */
export const FWD: ReadonlyArray<readonly [number, number]> = [[0, 1], [0, -1], [1, 0], [-1, 0]];
export const LEFT: ReadonlyArray<readonly [number, number]> = [[-1, 0], [1, 0], [0, 1], [0, -1]];

/** the 12 view cells, row-major 3 wide x 4 deep, column 0 = left (+0x1E0B4) */
export function viewCells(level: Uint8Array, area: number, x: number, y: number, facing: number): Array<CellRef | null> {
  const [fx, fy] = FWD[facing]!, [lx, ly] = LEFT[facing]!;
  const out: Array<CellRef | null> = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const side = c - 1;
    out.push(lookup(level, area, x + fx * r - lx * side, y + fy * r - ly * side));
  }
  return out;
}

const bit = (v: number, n: number) => (v >>> (n & 31)) & 1;

/** Occlusion masks of one view (+0x1E1F2 .. +0x1E514). */
export function viewMasks(scene: CdScene, cells: Array<CellRef | null>, facing: number): { d4: number; d5: number; d6: number } {
  const lv = scene.level, bits = scene.exe.cellBits;
  let d3 = 0, d4 = 0, d5 = -1;
  const clear5 = (i: number) => { if (s8(bits[i]!) >= 0) d5 &= ~(1 << (bits[i]! & 31)); };
  const shadow = (cell: number) => {
    for (let k = 0; k < 2; k++) {
      const v = s8(bits[cell * 2 + k]!);
      if (v < 0) break;
      d4 |= 1 << (v & 31);
    }
  };
  const block = (cell: number) => { d3 |= 1 << cell; d4 |= 1 << cell; };
  for (let i = 0; i < 12; i++) {
    const c = cells[i];
    if (c && c.orig) {
      const n = be16(lv, c.orig + 6) & 0x3f;
      if (n && s8(lv[LISTS.objects + 16 * n - 3]!) < 0) { block(i); continue; }
    }
    if (!c) { d4 |= 1 << i; shadow(i); continue; }
    const w0 = be16(lv, c.eff);
    const t = w0 & 7;
    // types 0 and 2 (+0x1E2A0): a lit party only shades the cells behind
    if (t === 0) { shadow(i); continue; }
    if (t === 1 || t === 3) { // LAB_15A7
      if (w0 & 0x80) { d4 |= 1 << i; shadow(i); } else block(i);
      continue;
    }
    if (t === 2) {
      if (i === 1 || (w0 & 0x100)) { lv[c.eff] = lv[c.eff]! | 1; shadow(i); }
      else block(i); // a character flag (+386) can show it; not modelled
      continue;
    }
    if (t === 4) { shadow(i); continue; }
    if (t === 7) block(i);
    // types 5, 6, 7: a door face (bits 7-8)
    if (i === 1) { shadow(i); continue; }
    let d2 = (w0 >> 7) & 3;
    if (d2 !== facing) {
      let look: number | null = null;
      if (i === 4 || i === 7 || i === 10) {
        if ((d2 ^ 1) === facing) look = 0;
      } else {
        d2 ^= 1;
        if (d2 !== facing) { // a side door
          if (d2 & 2) d2 = ~d2 & 0xffff;
          d2 ^= facing;
          const d1 = d2 & 1 ? i - 2 : i;
          if (d1 >= 0 && d1 % 3 === 0) {
            if (i < 3 || bit(d3, i - 3)) block(i);
            d5 &= ~(1 << (bits[i * 2]! & 31));
          }
        } else if (i >= 6 || !bit(d3, 1)) look = 1;
      }
      if (look !== null) clear5(i * 2 + look);
    }
    shadow(i);
  }
  if (!bit(d5, 15)) d4 |= 0x28;
  if (!bit(d5, 20)) d4 |= 0x140;
  if (!bit(d5, 25)) d4 |= 0xa00;
  const both = (v: number) => { d4 |= v; d5 |= v; };
  if (bit(d3, 0)) { both(0x4000); if (bit(d3, 4)) both(0x01080248); }
  if (bit(d3, 2)) { both(0x00010000); if (bit(d3, 4)) both(0x04200920); }
  if (bit(d3, 3)) { both(0x00080000); if (bit(d3, 4) || bit(d3, 7)) both(0x01000240); }
  if (bit(d3, 5)) { both(0x00200000); if (bit(d3, 4) || bit(d3, 7)) both(0x04000900); }
  if (bit(d3, 4)) both(0x1ad60490);
  if (bit(d3, 6)) { both(0x01000000); if (bit(d3, 4) || bit(d3, 7) || bit(d3, 10)) d4 |= 0x200; }
  if (bit(d3, 8)) { both(0x04000000); if (bit(d3, 4) || bit(d3, 7) || bit(d3, 10)) d4 |= 0x800; }
  if (bit(d3, 7)) both(0x1ac00480);
  if (bit(d3, 10)) both(0x18000000);
  let d6 = -1;
  const a = scene.exe.maskA, b = scene.exe.maskB;
  for (let n = 0; n < 15; n++) d6 &= ~be32(a, n * 8 + (bit(d4, 12 + n) ? 4 : 0));
  for (let n = 0; n < 15; n++) {
    if (bit(d5, 12 + n)) continue;
    d6 &= be32(b, n * 6);
    d6 |= be16(b, n * 6 + 4);
  }
  if (!bit(d3, 6)) d6 &= ~0x10;
  if (!bit(d3, 8)) d6 &= ~0x20;
  return { d4: d4 >>> 0, d5: d5 >>> 0, d6: d6 >>> 0 };
}

export interface RenderOpts {
  /** the game's frame counter 42(A5): animates teleport cells and type 0x11 decorations */
  tick?: number;
  /** 2194(A5): the party's light; negative = no light, the view is blank */
  light?: number;
}

/** Render the view as 146x116 palette indices. */
export function renderScene(scene: CdScene, area: number, x: number, y: number, facing: number, opts: RenderOpts = {}): Uint8Array {
  const lv = scene.level, exe = scene.exe, sets = scene.sets;
  const tick = opts.tick ?? 0;
  const out = new Uint8Array(VIEW_W * VIEW_H);
  out.fill(7, 0, VIEW_W * 115); // +0x1DFEC clears 115 rows to colour 7
  const parity = ((facing >> 1) + area + x + y) & 1;
  if ((opts.light ?? 100) < 0) return out; // +0x1E1B4 and +0x1F5DA
  const cells = viewCells(lv, area, x, y, facing);
  const { d4, d5, d6 } = viewMasks(scene, cells, facing);

  const frameOf = (set: CdSet, off: number, erase: boolean): CdFrame | null => {
    if (off < 0 || off + 10 > set.data.length) return null;
    if (!erase) {
      let f = set.cache?.get(off);
      if (!f) { f = composeFrame(set.data, off); (set.cache ??= new Map()).set(off, f); }
      return f;
    }
    // 4533(A5) negative (+0x14460): plane words replaced, the shape is painted in colour 7
    const copy = set.data.slice();
    const fl = ((be32(copy, off + 6) & 0xfff00000) | 0x00077fff) >>> 0;
    copy[off + 6] = fl >>> 24; copy[off + 7] = (fl >>> 16) & 255; copy[off + 8] = (fl >>> 8) & 255; copy[off + 9] = fl & 255;
    return composeFrame(copy, off);
  };
  /** blit at screen (sx, sy), `skip` source rows from the top; clipped to the view */
  const blit = (f: CdFrame, sx: number, sy: number, skip: number, rows: number) => {
    for (let r = 0; r < rows; r++) {
      const fy = skip + r;
      if (fy < 0 || fy >= f.h) continue;
      const vy = sy + r - SY0;
      if (vy < 0 || vy >= VIEW_H) continue;
      for (let fx = 0; fx < f.stride; fx++) {
        const c = f.px[fy * f.stride + fx]!;
        if (c === TRANSPARENT) continue;
        const vx = sx + fx - SX0;
        if (vx >= 0 && vx < VIEW_W) out[vy * VIEW_W + vx] = c;
      }
    }
  };
  const frameAt = (set: CdSet, frameWord: number, erase = false) =>
    frameWord < 0 || 2 + frameWord + 4 > set.data.length ? null : frameOf(set, be32(set.data, 2 + frameWord), erase);

  /** +0x142D4: frame word (frame * 4) at screen (80 + x, y); `door` = rows cut off the top by
   *  4190(A5), `low` = 4188(A5), only used when `door` is not 0 */
  const put = (set: CdSet, frameWord: number, at: number, door = 0, erase = false, low = 0) => {
    const f = frameAt(set, frameWord, erase);
    if (!f) return;
    const sx = 80 + s16(set.table, at), sy = s16(set.table, at + 2);
    if (door) blit(f, sx, sy + low, door + low, f.h - door - low);
    else blit(f, sx, sy, 0, f.h);
  };
  /** +0x14290: variant slot `base + v` (falls back to `base`), position `pos` of `npos` */
  const slotDraw = (base: number, v: number, pos: number, npos: number, erase = false) => {
    const set = sets[base + v] ?? sets[base];
    if (!set) return;
    const two = (be16(set.table, 0) & 0xff) === 0;
    const p = two && parity ? pos + npos : pos;
    const xyBase = 2 + 2 * npos * (two ? 2 : 1);
    const fw = s16(set.table, 2 + 2 * p);
    if (fw < 0) return;
    put(set, fw, xyBase + 4 * p, 0, erase);
  };
  /** +0x1307C: decoration blit (clipped left of x 9 and right of x 160), `skip` rows off the top, `short` off the bottom */
  const decor = (set: CdSet, fw: number, at: number, yadj = 0, skip = 0, short = 0) => {
    const f = frameAt(set, fw);
    if (!f) return;
    const sx = 80 + s16(set.table, at), sy = s16(set.table, at + 2) + yadj + skip;
    blit(f, sx, sy, skip, f.h - skip - short);
  };

  const cellAt = (i: number) => cells[i] ?? null;
  const posCell = (pos: number) => cellAt(exe.wallPos[pos * 2]!);
  const faceOf = (side: number) => (side ^ facing) ^ ((side & facing & 2) ? 1 : 0);

  /** +0x1F976: wall face of the cell of position `look`, drawn with the frame of position `pos` */
  const wallFace = (look: number, pos: number) => {
    const c = posCell(look);
    const w0 = c ? be16(lv, c.eff) : 0;
    slotDraw(0, (w0 >> (8 + 2 * faceOf(exe.wallPos[look * 2 + 1]!))) & 3, pos, 39);
  };

  /** LAB_1656: true when the plain face at `pos` was drawn */
  const face = (d0: number): boolean => {
    const pos = d0 - 12;
    if (!bit(d4, d0)) { wallFace(pos, pos); return true; }
    const ci = exe.wallPos[pos * 2]!;
    const c = cellAt(ci);
    if (!c) return false;
    const w0 = be16(lv, c.eff), t = w0 & 7;
    if (bit(d4, ci)) {
      const erase = () => slotDraw(0, 0, pos, 39, true);
      if (t === 0) erase();
      else if (t === 2) { if ((lv[c.eff + 2]! & 0x83) === 0x81) erase(); }
      else if (t < 4 && (w0 & 0x80)) wallFace(pos, pos);
      return false;
    }
    if (pos >= 14 || (t & 1) || t === 4 || (t < 4 && (w0 & 0x1000))) return false;
    const b = lv[c.eff + 2]!, low = b & 3;
    if (s8(b - low) <= 0 || low < 2) return false;
    const set = sets[21 + (low - 2)]; // LAB_165A / LAB_165D: barrier, teleport
    if (!set) return false;
    let fw = s16(set.table, 2 + 2 * ci);
    if (fw < 0) return false;
    fw -= 4 * (tick % 6);
    put(set, fw, 2 + 24 + 4 * ci);
    return false;
  };
  /** LAB_1667: clipped alternate `alt` of position `pos`, when mask bit alt-17 is set */
  const clipped = (alt: number, pos: number) => { if (bit(d6, alt - 17)) wallFace(pos, alt); };

  // ---- decorations -------------------------------------------------------
  /** LAB_16B5: wall decoration `idx` (92-byte entry) at wall position `pos` */
  const wallDecor = (idx: number, pos: number, rec: number) => {
    const set = sets[23];
    if (!set) return;
    const e = 92 * idx;
    if (e + 92 > set.table.length) return;
    let fw = s16(set.table, e + 2 + 2 * pos);
    if (fw < 0) return;
    if (be16(set.table, e) === 0x11) fw += 4 * (((tick >> 1) + rec) % 6);
    decor(set, fw, e + 2 + 30 + 4 * pos);
  };
  /** LAB_16AD: one 32-byte wall record */
  const wallRecord = (rec: number, pos: number) => {
    const a = LISTS.wallDecor + 32 * rec;
    const t = lv[a]!;
    const draw = (off: number) => { if (lv[a + off]!) wallDecor(lv[a + off]! - 1, pos, rec); };
    if (t === 0) {
      if (!lv[a + 1]!) return;
      draw(1);
      const locks = sets[26];
      if (!locks) return;
      const fw = ((lv[a + 2]! * 4 + be16(exe.lockWall, pos * 2)) << 16) >> 16;
      if (fw < 0) return;
      decor(locks, fw, 2 + 4 * pos);
      return;
    }
    const pair = (n: number) => { if (lv[a + n]) { draw(n); draw(n + 1); } };
    if (t < 6) { if (!lv[a + 1]) return; draw(1); if (lv[a + 3]! & 0x40) draw(2); return; }
    if (t < 11) { draw(lv[a + 3]! & 0x40 ? 2 : 1); return; }
    if (t === 11) { draw(1); draw(2); return; }
    pair(1);
    if (t === 15) pair(3);
  };
  /** LAB_16A5: decorations on the wall face at position `pos` */
  const wallExtras = (pos: number) => {
    const ci = exe.wallPos[pos * 2]!, side = exe.wallPos[pos * 2 + 1]!;
    const c = cellAt(ci);
    if (!c) return;
    const f = faceOf(side);
    const t = be16(lv, c.eff) & 7;
    let p = c.eff + 2;
    if (t === 1) {
      const n = 12 * f;
      p += n >> 3;
      let first: number, second: number;
      if (!(n & 7)) { first = lv[p]! >> 2; second = ((lv[p]! & 3) << 4) | (lv[p + 1]! >> 4); }
      else { first = ((lv[p]! << 2) & 0xffff) | (lv[p + 1]! >> 6); second = lv[p + 1]! & 0x3f; }
      if (first) wallRecord(first - 1, pos);
      if (second) wallRecord(second - 1, pos);
    } else if (t === 3) {
      const b = lv[p]!;
      if ((b >> 6) !== f) return;
      if (b & 0x3f) wallRecord((b & 0x3f) - 1, pos);
    }
  };

  /** LAB_16A3: floor decoration `idx` (98-byte entry) on view cell `ci`. `d1` is the game's D1
   *  there: its top two bits are the cell's orientation (word0 bits 14-15); the value returned is
   *  what the register holds for a second decoration of the same cell. */
  const floorDecorAt = (idx: number, ci: number, d1: number): number => {
    const set = sets[24];
    if (!set) return d1;
    const e = 98 * idx;
    if (e + 98 > set.table.length) return d1;
    let at = ci;
    if (!(be16(set.table, e) & 0x8000)) {
      if (ci >= 9) return d1;
      d1 = (((d1 & 0xc000) >> 14) | ((facing & 3) << 2)) & 0xffff;
      const v = exe.floorPos[(ci * 4 + exe.floorRot[d1]!) & 0xff]!;
      if (v & 0x80) return d1;
      at = v;
    }
    const fw = s16(set.table, e + 2 + 2 * at);
    if (fw >= 0) decor(set, fw, e + 2 + 32 + 4 * at);
    return d1;
  };
  // ---- floor items (+0x1FAA0) --------------------------------------------
  /** The items of one of a cell's four lists, on view cell `ci`; `slot` = its place on screen. */
  const itemList = (ci: number, head: number, slot: number, side: number) => {
    const it = scene.items!;
    const d0 = (side + s8(exe.itemSides[ci]!)) & 0xffff;
    if (s16v(d0) < 0) return;
    const dist = 2 * d0; // byte offset of the (size, spread) pair
    const xi = 16 + 2 * ((ci - 1) * 8 + slot);
    const x0 = (be16(exe.itemX, xi) << 16) >> 16;
    if (x0 < 0) return;
    const size = be16(exe.itemScale, dist), spread = be16(exe.itemScale, dist + 2);
    const obj = (at: number) => it.objects[0x4000 + at]!;
    const frames = it.iconFrames;
    // a kind appears at most twice: once per parity of its count in the list
    const odd = new Set<number>(), shown = [new Set<number>(), new Set<number>()];
    const found: Array<{ at: number; kind: number; first: boolean }> = [];
    for (let at = head, guard = 0; at && guard < 512; guard++) {
      let kind = (obj(at) >> 2) - 1;
      if (kind >= 0) {
        if (kind === 0x3e && obj(at + 2) > (frames & 0xff)) kind++;
        const first = !odd.has(kind);
        if (first) odd.add(kind); else odd.delete(kind);
        const seen = shown[first ? 0 : 1]!;
        if (!seen.has(kind)) { seen.add(kind); found.push({ at, kind, first }); }
      }
      at = (((obj(at) << 8) | obj(at + 1)) << 4) & 0x3ff0;
    }
    for (let i = found.length - 1; i >= 0; i--) {
      const f = found[i]!;
      const bit1 = f.first ? !odd.has(f.kind) : odd.has(f.kind);
      const n = bit1 ? 1 : 0;
      const dx = ((n * spread + 0x10) & 0xffff) >>> 5;
      const dir = s8(exe.itemDir[ci]!);
      const sx = dir < 0 || (dir === 0 && x0 >= 0x51) ? x0 - dx : x0 + dx;
      const k = (obj(f.at) & 0xfc) / 4 - 1;
      const sy = (((n * spread + 0x20) & 0xffff) >>> 6) + it.ypos[32 * d0 + k]!;
      const fr = frameOf(it.set, be32(it.set.data, 2 + 4 * (5 * k + size)), false);
      if (!fr) continue;
      const w = be16(it.set.data, be32(it.set.data, 2 + 4 * (5 * k + size)));
      blit(fr, 80 + sx - ((w - 1) >> 1), sy - fr.h, 0, Math.min(fr.h, 115 - (sy - fr.h)));
    }
  };

  /** +0x1FAA0 without the monsters: the four lists of a cell, far to near */
  const cellItems = (ci: number) => {
    if (!scene.items) return;
    const c = cellAt(ci)!;
    const a = c.eff + 2, w = (k: number) => be16(lv, a + 2 * k);
    const head = (src: number) => (src === 0 ? (w(0) << 6) | ((((w(1) << 6) | (w(1) >> 10)) & 0x30))
      : src === 1 ? w(1)
        : src === 2 ? ((((w(1) >> 6) | (w(1) << 10)) & 0x3c00) | (w(2) >> 6))
          : w(2) << 4) & 0x3ff0;
    const t = be16(lv, c.eff) & 7;
    /** list `src` at screen quadrant `q` */
    const list = (q: number, src: number) => {
      const h = head(src);
      if (h) itemList(ci, h, q & 3, (q & 2) * 2);
    };
    /** a door or passage cell's list between its two halves, at place `slot` */
    const middle = (slot: number, side: number) => {
      const h = w(1) & 0x3ff0;
      if (h) itemList(ci, h, slot, side);
    };
    if (t < 5) {
      const d1 = facing * 4 + 3;
      for (const q of [d1, d1 - 1, d1 - 2, d1 - 3]) list(q, exe.itemOrder[q]!);
      return;
    }
    const shape = exe.itemDoor[facing * 4 + ((be16(lv, c.eff) >> 7) & 3)]! - 5;
    if (shape < 0) { list(3, 2); list(2, 3); middle(4, 0); return; }
    if (shape === 0) { list(3, 3); middle(5, 2); list(1, 2); return; }
    if (shape === 1) { list(2, 2); middle(6, 2); list(0, 3); return; }
    middle(7, 4); list(0, 2); list(1, 3);
  };

  /** LAB_166C: floor decorations of view cell `ci`, then (+0x1FA5C) what lies on it */
  const floorExtras = (ci: number) => {
    if (bit(d4, ci)) return;
    const c = cellAt(ci);
    if (!c) return;
    const w0 = be16(lv, c.eff), t = w0 & 7;
    if (t & 1) return;
    if (t === 4) return cellItems(ci);
    if (t < 4 && (w0 & 0x80)) {
      // a redirected cell with monsters: items only if its grid record says so
      if (c.orig && be16(lv, c.orig) & 0x10) cellItems(ci);
      return;
    }
    if (t < 4 && (w0 & 0x1000)) return cellItems(ci);
    const b = lv[c.eff + 2]!;
    if (b && (b & 3) === 1 && b & 0x80 && (opts.light ?? 100) < 11) return;
    if (b && !(b & 3)) {
      const a = LISTS.floorDecor + ((((b - 4) & 0xffff) << 3) & 0xffff);
      if (lv[a] && lv[a + 1]) {
        const d1 = floorDecorAt(lv[a + 1]! - 1, ci, w0 & 0xff00);
        if (lv[a + 2]) floorDecorAt(lv[a + 2]! - 1, ci, d1);
      }
    }
    cellItems(ci);
  };

  // ---- doors ---------------------------------------------------------------
  /** +0x12FE2: decoration from the door set (92-byte entry) at position `pos` */
  let phase = 0; // 4184(A5): the last door's height factor
  const doorDecor = (idx: number, pos: number) => {
    const set = sets[25];
    if (!set || idx < 0) return;
    const e = 92 * idx;
    if (e + 92 > set.table.length) return;
    const kind = be16(set.table, e);
    let yadj = 0, skip = 0, short = 0;
    if (kind & 0x8000 || kind === 6 || kind === 7) {
      let d3 = pos - 3;
      if (d3 < 0) return;
      if (kind & 0x8000) {
        d3 = (d3 >> 2) * 2;
        const h = set.table[e + 2 + d3 + 1]!;
        if (!h) return;
        const off = (((set.table[e + 2 + d3]! * phase + 0x8000) >>> 16) % h);
        skip = off; yadj = -off; short = h - off;
      }
    }
    const fw = s16(set.table, e + 2 + 2 * pos);
    if (fw < 0) return;
    // +0x1442E: rows = height - skip - short
    decor(set, fw, e + 2 + 30 + 4 * pos, yadj, skip, short);
  };
  /** LAB_16BD: door frame, stairs, door and the things fixed to them, at position `pos` */
  const doorAt = (pos: number) => {
    if (bit(d5, pos + 12)) return;
    const c = posCell(pos);
    if (!c) return;
    const w0 = be16(lv, c.eff);
    const frame = sets[12 + ((w0 >> 9) & 3)];
    if (!frame) return;
    if (s16(frame.table, 2 + 6 * pos) < 0) return;
    for (let k = 0; k < 3; k++) {
      const fw = s16(frame.table, 2 + 6 * pos + 2 * k);
      if (k && fw < 0) break;
      put(frame, fw, 2 + 102 + 12 * pos + 4 * k);
    }
    if (pos >= 15) return;
    if ((w0 & 7) === 7) { // stairs
      const set = sets[20];
      if (set) {
        const up = w0 & 8 ? 30 : 0;
        const fw = s16(set.table, 2 + 2 * pos + up);
        if (fw >= 0) put(set, fw, 2 + 4 * pos + 60 + 2 * up);
      }
    }
    const idx = ((lv[c.eff]! & 0x38) | (lv[c.eff + 4]! & 0xc0)) >> 3;
    const b3 = lv[c.eff + 3]!;
    if (idx) {
      const r = LISTS.doors + 32 * (idx - 1);
      const sel = lv[r + 5]!;
      if (!(sel & 0x80)) {
        const set = sets[16 + (sel & 3)];
        if (set) {
          phase = be16(exe.doorPhase, lv[r + 4]!);
          const fw = s16(set.table, 2 + 2 * pos);
          if (fw >= 0) {
            const h = set.table[52 + (pos >= 10 ? 3 : pos >= 5 ? 2 : pos >= 2 ? 1 : 0)]!;
            const cut = (h - (((phase * h + 0x8000) >>> 16) & 0xffff)) & 0xffff;
            // 4188(A5) is 1 from position 5 on (+0x20412): one more row off the top, one row lower
            put(set, fw, 2 + 30 + 4 * pos, cut, false, pos >= 5 ? 1 : 0);
          }
        }
      }
      if (!(b3 & 0xf0) && lv[r]) doorDecor(lv[r]! - 1, pos);
      const alt = lv[r + 31]!;
      if (alt) doorDecor((alt & 0x80 ? ((-alt) & 0xff) + 1 : alt) - 1, pos);
      else if (!(b3 & 0x0f) && lv[r + 1]) doorDecor(lv[r + 1]! - 1, pos);
      if (lv[r + 2]) doorDecor(lv[r + 2]! - 1, pos);
      if (lv[r + 3]) doorDecor(lv[r + 3]! - 1, pos);
      if (be16(lv, r + 10)) {
        const d1 = ((w0 >> 7) & 3) ^ facing;
        let sel2 = facing;
        if (d1 >= 2) sel2 = (~facing ^ (d1 - 2)) & 0xffff;
        const v = be16(lv, r + 12 + (sel2 & 1 ? 2 : 0));
        if (v) doorDecor(v - 1, pos);
      }
    }
    if (b3 & 0x0f) {
      const r = LISTS.cellDoorDecor + 32 * ((b3 & 0x0f) - 1) + 1;
      doorDecor(lv[r + (lv[r + 2]! & 0x40 ? 1 : 0)]!, pos);
    }
    if (b3 >> 4) {
      const r = LISTS.cellLocks + 32 * ((b3 >> 4) - 1);
      if (lv[r + 1]) doorDecor(lv[r + 1]! - 1, pos);
      const locks = sets[26];
      if (!locks) return;
      const fw = ((lv[r + 2]! * 4 + be16(exe.lockCell, pos * 2)) << 16) >> 16;
      if (fw < 0) return;
      decor(locks, fw, 62 + 4 * pos);
    }
  };

  // ---- floor and ceiling (+0x1E516) --------------------------------------
  for (let i = 11; i >= 0; i--) {
    if (bit(d4, i)) continue;
    const c = cellAt(i);
    if (!c) continue;
    let w = be16(lv, c.eff);
    const w0 = w;
    if ((w & 7) < 3 && (w & 0x200) && !(w & 0x100)) {
      if (i === 1) lv[c.eff] = lv[c.eff]! | 1;
      else w >>= 7;
    }
    slotDraw(4, (w >> 3) & 3, i, 12);
    slotDraw(8, (w0 >> 5) & 3, i, 12);
  }

  // ---- the fixed order of +0x1E584 ---------------------------------------
  floorExtras(11); floorExtras(9); doorAt(16); doorAt(15);
  if (face(26)) { face(28); clipped(38, 14); wallExtras(14); }
  if (face(25)) { clipped(37, 13); clipped(36, 13); }
  if (face(24)) { face(27); clipped(35, 12); wallExtras(12); }
  doorAt(14); doorAt(12);
  if (face(23)) { if (bit(d4, 25) && bit(d5, 28)) face(28); clipped(22, 13); }
  if (face(22)) { if (bit(d4, 25) && bit(d5, 27)) face(27); clipped(21, 13); }
  if (!bit(d4, 25)) wallExtras(13);
  floorExtras(10);
  if (!bit(d4, 23)) wallExtras(11);
  if (!bit(d4, 22)) wallExtras(10);
  doorAt(13); doorAt(11); doorAt(10);
  if (face(21)) { clipped(34, 9); wallExtras(9); }
  if (face(19)) { clipped(31, 7); wallExtras(7); }
  floorExtras(8); floorExtras(6); floorExtras(7);
  if (face(20)) { clipped(33, 8); clipped(32, 8); wallExtras(8); }
  doorAt(9); doorAt(7);
  face(18); face(17);
  if (!bit(d4, 18)) { clipped(20, 6); clipped(30, 6); wallExtras(6); }
  if (!bit(d4, 17)) { clipped(19, 5); clipped(29, 5); wallExtras(5); }
  doorAt(8); doorAt(6); doorAt(5);
  if (face(16)) { clipped(28, 4); wallExtras(4); }
  if (face(14)) { clipped(25, 2); wallExtras(2); }
  floorExtras(5); floorExtras(3); floorExtras(4);
  if (face(15)) { clipped(27, 3); clipped(26, 3); wallExtras(3); }
  doorAt(4); doorAt(2);
  face(13); face(12);
  if (!bit(d4, 13)) { clipped(18, 1); clipped(24, 1); wallExtras(1); }
  if (!bit(d4, 12)) { clipped(17, 0); clipped(23, 0); wallExtras(0); }
  doorAt(3); doorAt(1); doorAt(0);
  floorExtras(2); floorExtras(0); floorExtras(1);
  return out;
}

export function paletteRGB(words: number[]): Array<[number, number, number]> {
  return words.map((c) => [((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17]);
}
