/**
 * Monster / NPC picture records (NES MM1). Spec: docs/mm1/nes/data-structure.md sections 4-5.
 *
 * Two record kinds share one pointer-table module layout:
 *  - sprite picture (34 bytes): 8x8 grid of 8x8 tiles (64x64 px) drawn as 64 hardware sprites,
 *    tiles = one 1 KiB CHR bank in row-major order, 2 bits per tile choose one of 4 sprite palettes.
 *  - background picture (first byte 0xFF): 14x12 (or 32x12) tile map over two CHR banks, 24 NES
 *    attribute bytes, two usable BG palettes.
 */
import { type NesRom, makeBankReader, decodeTile, nesRgb } from './rom.ts';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array; // RGBA
}

export interface PictureTable {
  /** 8 KiB bank mapped at $8000 that holds the table and records. */
  bank: number;
  /** CPU address of the pointer table. */
  table: number;
  count: number;
}

/** Monster pictures: bank 16 ($20000 in the file), table $8236, 94 pointers (ids 0..93). */
export const MONSTER_TABLE: PictureTable = { bank: 16, table: 0x8236, count: 94 };
/** NPC / portrait pictures: bank 20 ($28000), table $815C, 78 pointers. */
export const PORTRAIT_TABLE: PictureTable = { bank: 20, table: 0x815c, count: 78 };

export interface SpritePicture {
  kind: 'sprite';
  id: number;
  addr: number;
  /**
   * 'bank': the 64 tiles are one 1 KiB CHR bank (`chrBank`), row-major 8x8 (monster module).
   * 'halves': a 2 KiB pair at `chrBank` is a 16-tile-wide x 8-row sheet; flags != 0 picks the right
   * 8 columns (portrait module, tile table $8C54 / $8C94).
   */
  layout: 'bank' | 'halves';
  chrBank: number; // 'bank': picture bank. 'halves': even bank of the 2 KiB pair
  flags: number;
  palettes: number[][]; // 4 x 4 NES colour numbers
  tilePalette: number[]; // 64 entries 0..3 (row-major)
}

export interface BgPicture {
  kind: 'bg';
  id: number;
  addr: number;
  chrBank: number; // R2 bank; tiles 64..127 come from chrBank+1
  palettes: number[][]; // 4 x 4 (only the first two are loaded as BG palettes by the game)
  cols: number;
  rows: number;
  tiles: number[]; // rows*cols, 0xFF = blank
  attr: number[]; // 24 NES attribute bytes (8 columns x 3 rows, covering NT columns 0..31 / rows 0..11)
  /** NT column where the map's left edge sits (9 for 14-wide maps, 0 for 32-wide). */
  originCol: number;
}

export type Picture = SpritePicture | BgPicture;

/** Pictures with ids at or above this use a 32-column map (loader branch `CMP #$5B / BCS`, monster module). */
export const MONSTER_FULL_WIDTH_FROM_ID = 0x5b;

export function readPictures(
  rom: NesRom,
  t: PictureTable,
  opts: { fullWidthFromId?: number; layout?: 'bank' | 'halves' } = {},
): Picture[] {
  const rd = makeBankReader(rom, t.bank, 29);
  const fw = opts.fullWidthFromId ?? Infinity;
  const out: Picture[] = [];
  for (let id = 0; id < t.count; id++) {
    const p = rd(t.table + id * 2) | (rd(t.table + id * 2 + 1) << 8);
    const pals = (o: number) => [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => rd(p + o + i * 4 + j)));
    if (rd(p) === 0xff) {
      const cols = id >= fw ? 32 : 14;
      const rows = 12;
      const tiles: number[] = [];
      for (let i = 0; i < cols * rows; i++) tiles.push(rd(p + 18 + i));
      const attr: number[] = [];
      for (let i = 0; i < 24; i++) attr.push(rd(p + 18 + cols * rows + i));
      out.push({
        kind: 'bg', id, addr: p, chrBank: rd(p + 1), palettes: pals(2), cols, rows, tiles, attr,
        originCol: cols === 32 ? 0 : 9,
      });
    } else {
      const flags = rd(p + 1);
      const tilePalette: number[] = [];
      for (let k = 0; k < 64; k++) tilePalette.push((rd(p + 18 + (k >> 2)) >> (6 - 2 * (k & 3))) & 3);
      const layout = opts.layout ?? 'bank';
      out.push({
        kind: 'sprite', id, addr: p, layout, flags, palettes: pals(2), tilePalette,
        chrBank: layout === 'bank' ? rd(p) + ((flags >> 3) & 1) : rd(p),
      });
    }
  }
  return out;
}

function newImage(w: number, h: number): RgbaImage {
  return { width: w, height: h, data: new Uint8Array(w * h * 4) };
}

/** 64x64 RGBA; colour index 0 is transparent (sprite pixels). */
export function renderSpritePicture(rom: NesRom, p: SpritePicture): RgbaImage {
  const img = newImage(64, 64);
  for (let k = 0; k < 64; k++) {
    const tx = (k & 7) * 8;
    const ty = (k >> 3) * 8;
    let px: Uint8Array;
    if (p.layout === 'bank') px = decodeTile(rom.chr, p.chrBank, k);
    else {
      const t = (k >> 3) * 16 + (p.flags !== 0 ? 8 : 0) + (k & 7);
      px = decodeTile(rom.chr, p.chrBank + (t >> 6), t & 63);
    }
    const pal = p.palettes[p.tilePalette[k]];
    for (let i = 0; i < 64; i++) {
      const c = px[i];
      if (c === 0) continue;
      const [r, g, b] = nesRgb(pal[c]);
      const o = ((ty + (i >> 3)) * 64 + tx + (i & 7)) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  return img;
}

/**
 * Background picture, opaque. Tile ids 0..63 -> chrBank, 64..127 -> chrBank+1 (R2/R3 at $0000);
 * ids >= 128 would come from the fixed UI banks 6/7 (hypothesis: observed R4/R5 during battle).
 */
export function renderBgPicture(rom: NesRom, p: BgPicture): RgbaImage {
  const img = newImage(p.cols * 8, p.rows * 8);
  const bgPal = nesRgb(p.palettes[0][0]);
  for (let ty = 0; ty < p.rows; ty++) {
    for (let tx = 0; tx < p.cols; tx++) {
      const t = p.tiles[ty * p.cols + tx];
      const ntx = tx + p.originCol;
      const a = p.attr[(ty >> 2) * 8 + (ntx >> 2)];
      const palIx = (a >> (((ty >> 1) & 1) * 4 + ((ntx >> 1) & 1) * 2)) & 3;
      const bank = t < 64 ? p.chrBank : t < 128 ? p.chrBank + 1 : t < 192 ? 6 : 7;
      const px = decodeTile(rom.chr, bank, t & 63);
      const pal = p.palettes[palIx];
      for (let i = 0; i < 64; i++) {
        const c = px[i];
        const [r, g, b] = c === 0 ? bgPal : nesRgb(pal[c]);
        const o = ((ty * 8 + (i >> 3)) * img.width + tx * 8 + (i & 7)) * 4;
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
    }
  }
  return img;
}

export function renderPicture(rom: NesRom, p: Picture): RgbaImage {
  return p.kind === 'sprite' ? renderSpritePicture(rom, p) : renderBgPicture(rom, p);
}
