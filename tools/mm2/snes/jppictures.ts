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

/**
 * A monster sheet is NOT a picture: it is `wt*ht` tiles holding 4 animation frames stored back to back, each frame a square block of tiles in plain
 * row-major order (tile `k*side*side + y*side + x`). The side comes from the monster record's size class (high nibble of byte 13): the game computes
 * `4 << class` tiles (`$1B:8341..835F`: field 0x26 >> 4, then `ASL` that many times from 4), i.e. class 0 = 4x4 tiles (32 x 32 px, sheet 16x4 tiles),
 * class 1 = 8x8 tiles (64 x 64 px, sheet 16x16 tiles). The earlier port read the 16-wide linear tile grid as the image (and cut 64 x 32 cells), which
 * shows each frame cut into row strips scattered over the sheet: the "offset rows" bug.
 */
export const JP_FRAMES = 4;

/** frame side in tiles: 4 for the 16x4-tile (class 0) sheets, 8 for the 16x16-tile (class 1) sheets */
export const jpFrameSide = (p: JpPicture): number => (p.asset.wt * p.asset.ht <= 64 ? 4 : 8);
/** size class (record byte 13 >> 4) of a sheet from its size, as the game's `4 << class` implies */
export const jpSizeClass = (p: JpPicture): number => (jpFrameSide(p) === 4 ? 0 : 1);

/** Indexed pixels of frame `k` (0..3) of a monster sheet, `side*8` square. */
export function jpFramePixels(p: JpPicture, k: number, side = jpFrameSide(p)): { w: number; h: number; px: Uint8Array } {
  const w = side * 8, px = new Uint8Array(w * w), per = side * side;
  for (let q = 0; q < per; q++) {
    const tile = decodeTile4(p.tiles, (k * per + q) * 32);
    const tx = (q % side) * 8, ty = Math.floor(q / side) * 8;
    for (let i = 0; i < 64; i++) px[(ty + (i >> 3)) * w + tx + (i & 7)] = tile[i];
  }
  return { w, h: w, px };
}

/** All 4 frames of a sheet side by side (class 0: 4 across; class 1: 2 x 2), indexed pixels. */
export function jpFrameSheetPixels(p: JpPicture): { w: number; h: number; px: Uint8Array } {
  const side = jpFrameSide(p), f = side * 8, across = side === 4 ? 4 : 2, rows = JP_FRAMES / across, w = f * across, h = f * rows, px = new Uint8Array(w * h);
  for (let k = 0; k < JP_FRAMES; k++) {
    const fr = jpFramePixels(p, k, side), ox = (k % across) * f, oy = Math.floor(k / across) * f;
    for (let y = 0; y < f; y++) px.set(fr.px.subarray(y * f, y * f + f), (oy + y) * w + ox);
  }
  return { w, h, px };
}

/**
 * The still used for previews and the encounter box: frame 0 (hypothesis: the idle pose; frame 1 is its animation partner, 2 and 3 are the attack and
 * hurt poses). The pose choice is a presentation rule; the frame layout above is what the data requires.
 */
export const JP_PRIMARY_FRAME = 0;

/** RGBA of an indexed image (pen 0 = `bg`), trimmed to the bounding box of its non-zero pixels when `trim` */
export function jpImageRgba(img: { w: number; h: number; px: Uint8Array }, pal: readonly Rgb[], bg: readonly [number, number, number], trim = true):
  { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> } {
  let x0 = 0, y0 = 0, x1 = img.w, y1 = img.h;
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

/** the primary pose of a monster sheet (frame 0), trimmed */
export const jpPoseRgba = (p: JpPicture, pal: readonly Rgb[], bg: readonly [number, number, number], trim = true, frame = JP_PRIMARY_FRAME) =>
  jpImageRgba(jpFramePixels(p, frame), pal, bg, trim);
/** the whole monster sheet as its 4 frames side by side */
export const jpSheetRgba = (p: JpPicture, pal: readonly Rgb[], bg: readonly [number, number, number]) => jpImageRgba(jpFrameSheetPixels(p), pal, bg, false);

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
