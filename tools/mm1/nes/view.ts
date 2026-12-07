/**
 * First-person view art of the NES MM1: area records, the six RLE-coded background tile maps
 * and the wall-piece rectangles. Spec: docs/mm1/nes/data-structure.md section 6.
 *
 * The view is a 32x12 tile buffer ($6500..$667F in the game's RAM) drawn at NT rows 4..15:
 * a background stream is decoded first, then per-wall-type rectangles are blitted over it.
 * The attribute table (24 bytes, 8 x 3) comes from the background stream; the game's attribute
 * AND/OR painting for wall pieces (tables at $8834 / $8884 in bank 23) is NOT ported (open).
 */
import { type NesRom, makeBankReader, decodeTile, nesRgb } from './rom.ts';
import type { RgbaImage } from './pictures.ts';

export interface Area {
  index: number;
  name: string;
  /** CHR 1 KiB banks loaded into R2..R5 (BG pattern table $0000-$0FFF) for this area's view. */
  bgBanks: number[];
  /** 4 BG palettes of 4 NES colour numbers. */
  palettes: number[][];
  addr: number;
}

const AREA_BANK = 28; // file 0x38000
const AREA_TABLE = 0x8e00;
const AREA_COUNT = 55;

function decodeName(bytes: number[]): string {
  let s = '';
  for (const b of bytes) {
    if (b === 0xff) break;
    if (b <= 9) s += String(b);
    else if (b >= 0x0a && b <= 0x23) s += String.fromCharCode(65 + b - 0x0a);
    else if (b === 0xfe) s += ' ';
    else s += '?';
  }
  return s.trim();
}

/** 55 area records (0x4E bytes each): name text, CHR banks R2..R5 at +0x29, BG palettes at +0x2E. */
export function readAreas(rom: NesRom): Area[] {
  const rd = makeBankReader(rom, AREA_BANK, 29);
  const out: Area[] = [];
  for (let i = 0; i < AREA_COUNT; i++) {
    const p = rd(AREA_TABLE + 2 * i) | (rd(AREA_TABLE + 2 * i + 1) << 8);
    const nameBytes: number[] = [];
    for (let k = 0; k < 14; k++) nameBytes.push(rd(p + k));
    out.push({
      index: i,
      name: decodeName(nameBytes),
      bgBanks: [0, 1, 2, 3].map((k) => rd(p + 0x29 + k)),
      palettes: [0, 1, 2, 3].map((a) => [0, 1, 2, 3].map((b) => rd(p + 0x2e + a * 4 + b))),
      addr: p,
    });
  }
  return out;
}

export const VIEW_COLS = 32;
export const VIEW_ROWS = 12;
const VIEW_BANK_A = 23; // $8000: view code + wall piece data
const VIEW_BANK_B = 24; // $A000: background streams

export interface ViewBackground {
  index: number; // 0..7 as selected by RAM $619A
  addr: number; // CPU address in bank 24
  tiles: number[]; // 384 = 32 x 12
  attr: number[]; // 24 NES attribute bytes (8 x 3)
}

function rleRead(rd: (a: number) => number, p: number, n: number): { out: number[]; end: number } {
  const out: number[] = [];
  while (out.length < n) {
    const b = rd(p);
    if (b === 0x7f) {
      const v = rd(p + 1);
      const c = rd(p + 2);
      for (let i = 0; i < c; i++) out.push(v);
      p += 3;
    } else {
      out.push(b);
      p++;
    }
  }
  return { out: out.slice(0, n), end: p };
}

/** Eight selectable backgrounds (pointer table $851B in bank 23); streams: 384 tiles then 24 attribute bytes, `7F value count` runs. */
export function readViewBackgrounds(rom: NesRom): ViewBackground[] {
  const rd = makeBankReader(rom, VIEW_BANK_A, VIEW_BANK_B);
  const out: ViewBackground[] = [];
  for (let i = 0; i < 8; i++) {
    const p = rd(0x851b + 2 * i) | (rd(0x851c + 2 * i) << 8);
    const t = rleRead(rd, p, VIEW_COLS * VIEW_ROWS);
    const a = rleRead(rd, t.end, 24);
    out.push({ index: i, addr: p, tiles: t.out, attr: a.out });
  }
  return out;
}

export interface WallPiece {
  type: number; // 0..14
  slot: number; // 0..19 (view cell position, near to far)
  src: number;
  dst: number; // RAM address; tile offset = dst - 0x6500
  col: number;
  row: number;
  w: number;
  h: number;
  tiles: number[];
}

export const WALL_TYPES = 15;
export const WALL_SLOTS = 20;

/** Wall pieces: type table $89AA (bank 23) -> 20 x [src, dst] entries -> [w, h, w*h tiles]. */
export function readWallPieces(rom: NesRom): WallPiece[] {
  const rd = makeBankReader(rom, VIEW_BANK_A, VIEW_BANK_B);
  const w16 = (a: number) => rd(a) | (rd(a + 1) << 8);
  const out: WallPiece[] = [];
  for (let t = 0; t < WALL_TYPES; t++) {
    const tab = w16(0x89aa + 2 * t);
    for (let s = 0; s < WALL_SLOTS; s++) {
      const src = w16(tab + 4 * s);
      const dst = w16(tab + 4 * s + 2);
      const w = rd(src);
      const h = rd(src + 1);
      const tiles: number[] = [];
      for (let i = 0; i < w * h; i++) tiles.push(rd(src + 2 + i));
      const off = dst - 0x6500;
      out.push({ type: t, slot: s, src, dst, col: off & 31, row: off >> 5, w, h, tiles });
    }
  }
  return out;
}

/** Render a 32x12 tile buffer (256x96) with an area's CHR banks / palettes; `attr` = 24 NES attribute bytes. */
export function renderViewBuffer(rom: NesRom, tiles: number[], attr: number[], area: Area): RgbaImage {
  const img: RgbaImage = { width: 256, height: 96, data: new Uint8Array(256 * 96 * 4) };
  const cache = new Map<number, Uint8Array>();
  for (let ty = 0; ty < VIEW_ROWS; ty++) {
    for (let tx = 0; tx < VIEW_COLS; tx++) {
      const t = tiles[ty * VIEW_COLS + tx];
      let px = cache.get(t);
      if (!px) {
        px = decodeTile(rom.chr, area.bgBanks[t >> 6], t & 63);
        cache.set(t, px);
      }
      const a = attr[(ty >> 2) * 8 + (tx >> 2)];
      const pal = area.palettes[(a >> (((ty >> 1) & 1) * 4 + ((tx >> 1) & 1) * 2)) & 3];
      for (let i = 0; i < 64; i++) {
        const [r, g, b] = nesRgb(px[i] === 0 ? area.palettes[0][0] : pal[px[i]]);
        const o = ((ty * 8 + (i >> 3)) * 256 + tx * 8 + (i & 7)) * 4;
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
    }
  }
  return img;
}

/** Blit wall pieces (in the given order) over a background's tile map; returns a new 384-tile map. */
export function composeTiles(bg: ViewBackground, pieces: WallPiece[]): number[] {
  const tiles = bg.tiles.slice();
  for (const p of pieces) {
    for (let y = 0; y < p.h; y++) {
      for (let x = 0; x < p.w; x++) {
        const c = p.col + x;
        const r = p.row + y;
        if (c < VIEW_COLS && r < VIEW_ROWS) tiles[r * VIEW_COLS + c] = p.tiles[y * p.w + x];
      }
    }
  }
  return tiles;
}
