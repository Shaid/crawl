/**
 * MM2 Super Famicom (Japan) monster pictures: the asset table, the game's own picture decoder, the monster records and their palettes.
 * Spec: docs/mm2/snes/data-structure.md (JP section 5). Browser-safe (the ROM bytes are passed in); nothing here stores retail bytes.
 *
 * - Asset table: 90 three-byte far pointers at file 0x10000 (`$02:8000`), two unused (`FF FF FF`). Each points at a picture stream
 *   `0F w h` (type, width and height in tiles; 16 x 16 or 16 x 4) in banks $06-$07, $0C-$0F, $14, $16, $17.
 * - Decoder: the game's routine `$00:AA0C` (far pointer in WRAM `$0153-$0155`, output 4bpp tiles at `$7F:0000`, row-major, `w * h` tiles),
 *   run here unchanged on the repo's 65816 interpreter (tools/wizardry6/snes/oracle). It is a context-modelled bit coder with move-to-front, not an LZ.
 * - Monster records: 14 bytes at file 0x3715D (`$06:F15D`), the Amiga `monsters.dat` bytes 0x0E-0x19 then `[12]` = asset index, `[13]` = size class
 *   (high nibble) and palette (low nibble). Palette = 16 BGR555 words at file 0x2127D + 32 * (0x10 + low nibble) (`$04:927D`, code `$02:893A`).
 */
import { Bus, CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';
import { bgr555, decodeTile4, type Rgb } from './rom.ts';

export const JP_ASSET_TABLE = 0x10000;
export const JP_ASSET_COUNT = 90;
export const JP_MONSTER_TABLE = 0x3715d;
export const JP_MONSTER_SIZE = 14;
/** records 0..137 are the monsters (record 138's asset index points at an unused table slot, 139+ is text) */
export const JP_MONSTER_COUNT = 138;
export const JP_PALETTE_TABLE = 0x2127d;
/** the picture decoder's entry (JSL) */
export const JP_DECODER = 0x00aa0c;

export interface JpAsset {
  index: number;
  /** file offset of the stream, or -1 for an unused slot */
  file: number;
  bank: number;
  addr: number;
  /** tiles wide / high from the stream header */
  wt: number;
  ht: number;
}

export function readJpAsset(rom: Uint8Array, index: number): JpAsset {
  const o = JP_ASSET_TABLE + 3 * index;
  const addr = rom[o] | (rom[o + 1] << 8), bank = rom[o + 2];
  if (bank === 0xff || addr < 0x8000) return { index, file: -1, bank, addr, wt: 0, ht: 0 };
  const file = (bank & 0x7f) * 0x8000 + (addr & 0x7fff);
  return { index, file, bank, addr, wt: rom[file + 1], ht: rom[file + 2] };
}

/** Decoded picture: `tiles` = wt * ht SNES 4bpp tiles (32 bytes each), row-major. */
export interface JpPicture {
  asset: JpAsset;
  tiles: Uint8Array;
}

/**
 * Run the game's picture decoder on asset `index`. ~800 k interpreted instructions per picture (about 60 ms); callers cache.
 * `steps` is the instruction budget (the longest picture needs far less).
 */
export function decodeJpPicture(rom: Uint8Array, index: number, steps = 20_000_000): JpPicture | null {
  const asset = readJpAsset(rom, index);
  if (asset.file < 0) return null;
  const bus = new Bus(rom);
  const cpu = new CPU(bus);
  cpu.E = false;
  cpu.P = 0x30;
  cpu.S = 0x1fff;
  bus.wram[0x153] = asset.addr & 0xff;
  bus.wram[0x154] = asset.addr >> 8;
  bus.wram[0x155] = asset.bank;
  cpu.callLong(JP_DECODER, steps);
  const n = asset.wt * asset.ht * 32;
  return { asset, tiles: bus.wram.slice(0x10000, 0x10000 + n) };
}

/** 16 colours of palette block `n` (`$04:927D` + 32 n). Index 0 is the transparent pen of sprite pictures. */
export function jpPalette(rom: Uint8Array, n: number): Rgb[] {
  const o = JP_PALETTE_TABLE + 32 * n;
  return Array.from({ length: 16 }, (_, i) => bgr555(rom[o + 2 * i] | (rom[o + 2 * i + 1] << 8)));
}

export interface JpMonster {
  index: number;
  /** the 14 record bytes */
  rec: Uint8Array;
  /** Amiga `monsters.dat` picture id (& 0x7F); JP-only pictures use ids >= 0x80 / new values */
  picture: number;
  /** asset table index of the picture sheet */
  asset: number;
  /** palette block: 0x10 + low nibble of record byte 13 */
  palette: number;
  /** size class = high nibble of record byte 13 */
  sizeClass: number;
}

export function readJpMonster(rom: Uint8Array, index: number): JpMonster {
  const o = JP_MONSTER_TABLE + index * JP_MONSTER_SIZE;
  const rec = rom.slice(o, o + JP_MONSTER_SIZE);
  return { index, rec, picture: rec[7] & 0x7f, asset: rec[12], palette: 0x10 + (rec[13] & 15), sizeClass: rec[13] >> 4 };
}
export const readJpMonsters = (rom: Uint8Array): JpMonster[] => Array.from({ length: JP_MONSTER_COUNT }, (_, i) => readJpMonster(rom, i));

/** Indexed pixels (0..15) of a decoded picture as one wt*8 x ht*8 image. */
export function jpPixels(p: JpPicture): { w: number; h: number; px: Uint8Array } {
  const { wt, ht } = p.asset, w = wt * 8, h = ht * 8, px = new Uint8Array(w * h);
  for (let t = 0; t < wt * ht; t++) {
    const tile = decodeTile4(p.tiles, t * 32);
    const tx = (t % wt) * 8, ty = Math.floor(t / wt) * 8;
    for (let i = 0; i < 64; i++) px[(ty + (i >> 3)) * w + tx + (i & 7)] = tile[i];
  }
  return { w, h, px };
}

/** the primary frame's cell in a sheet (hypothesis: the sheet is a grid of 64 x 32 poses, the first is the idle one) */
export const JP_CELL = { w: 64, h: 32 } as const;

/**
 * The sheet's primary pose (hypothesis): the first cell, in reading order, of the 64 x 32 grid whose lit pixel count is at least half the busiest cell's
 * (some sheets start with a smaller pose; the rule only picks a still for previews and the encounter box).
 */
export function jpPrimaryCell(p: JpPicture): { x: number; y: number; w: number; h: number } {
  const img = jpPixels(p), cw = JP_CELL.w, ch = JP_CELL.h, cols = Math.floor(img.w / cw), rows = Math.floor(img.h / ch), lit: number[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let n = 0;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (img.px[(r * ch + y) * img.w + c * cw + x]) n++;
    lit.push(n);
  }
  const max = Math.max(...lit), k = Math.max(0, lit.findIndex(n => max > 0 && n * 2 >= max));
  return { x: (k % cols) * cw, y: Math.floor(k / cols) * ch, w: cw, h: ch };
}

/** RGBA of a region of a sheet (pen 0 = `bg`), trimmed to the bounding box of its non-zero pixels when `trim` */
export function jpRegionRgba(p: JpPicture, pal: readonly Rgb[], region: { x: number; y: number; w: number; h: number }, bg: readonly [number, number, number], trim = true):
  { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const img = jpPixels(p);
  let x0 = region.x, y0 = region.y, x1 = region.x + region.w, y1 = region.y + region.h;
  x1 = Math.min(x1, img.w); y1 = Math.min(y1, img.h);
  if (trim) {
    let ax = x1, ay = y1, bx = x0, by = y0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (img.px[y * img.w + x]) { ax = Math.min(ax, x); bx = Math.max(bx, x + 1); ay = Math.min(ay, y); by = Math.max(by, y + 1); }
    if (bx > ax) { x0 = ax; x1 = bx; y0 = ay; y1 = by; }
  }
  const w = x1 - x0, h = y1 - y0, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = img.px[(y0 + y) * img.w + x0 + x], c = v ? pal[v] : { r: bg[0], g: bg[1], b: bg[2] }, o = 4 * (y * w + x);
    data[o] = c.r; data[o + 1] = c.g; data[o + 2] = c.b; data[o + 3] = 255;
  }
  return { w, h, data };
}

/**
 * JP record -> Amiga `monsters.dat` record index: the bytes both carry unchanged (record bytes 1-7 = xp, treasure, group attack, single attack, other
 * ability, speed, picture; byte 11 = resistances; Amiga fields 0x0F-0x15 and 0x19) must equal; -1 when none or more than one record matches (the JP
 * edition re-tuned hit points, armour, damage and initiative, and changed 12 monsters more). `amiga` = the 256 x 26 byte file.
 */
export function matchAmiga(jp: JpMonster, amiga: Uint8Array): number {
  let found = -1;
  for (let j = 0; j < 256; j++) {
    const a = amiga.subarray(j * 26, j * 26 + 26);
    let ok = a[0x19] === jp.rec[11];
    for (let k = 1; ok && k <= 7; k++) ok = a[0x0e + k] === jp.rec[k];
    if (ok) { if (found >= 0) return -1; found = j; }
  }
  return found;
}
