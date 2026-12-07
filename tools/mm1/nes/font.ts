/**
 * The NES MM1 text font: CHR 1 KiB banks 0 and 1 hold the glyphs, tile number = text code (see text.ts).
 * Used to caption the exported sheets with the game's own letters and to export the glyph sheet.
 */
import { type NesRom, decodeTile, nesRgb } from './rom.ts';
import { encodeNesString } from './text.ts';
import type { RgbaImage } from './pictures.ts';

export function newImage(width: number, height: number, bg: readonly [number, number, number] = [0, 0, 0]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0]; data[i * 4 + 1] = bg[1]; data[i * 4 + 2] = bg[2]; data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** Glyph (8 x 8, colours 0..3) for a text code. */
export function fontGlyph(rom: NesRom, code: number): Uint8Array {
  return decodeTile(rom.chr, code >> 6, code & 63);
}

/** Draw `text` at pixel (x, y) in a single colour (NES colour number); the background is left untouched. */
export function drawText(rom: NesRom, img: RgbaImage, x: number, y: number, text: string, colour = 0x30, scale = 1): void {
  const [r, g, b] = nesRgb(colour);
  let cx = x;
  for (const code of encodeNesString(text)) {
    const px = fontGlyph(rom, code === 0xfe ? 0x1f : code);
    if (code !== 0xfe) {
      for (let i = 0; i < 64; i++) {
        if (px[i] === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const X = cx + (i & 7) * scale + sx;
            const Y = y + (i >> 3) * scale + sy;
            if (X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue;
            const o = (Y * img.width + X) * 4;
            img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
          }
        }
      }
    }
    cx += 8 * scale;
  }
}

/** Blit `src` onto `dst` at (x, y), optionally scaled by an integer factor (nearest). */
export function blit(dst: RgbaImage, src: RgbaImage, x: number, y: number, scale = 1): void {
  for (let sy = 0; sy < src.height * scale; sy++) {
    for (let sx = 0; sx < src.width * scale; sx++) {
      const X = x + sx;
      const Y = y + sy;
      if (X < 0 || Y < 0 || X >= dst.width || Y >= dst.height) continue;
      const so = (Math.floor(sy / scale) * src.width + Math.floor(sx / scale)) * 4;
      if (src.data[so + 3] === 0) continue;
      const o = (Y * dst.width + X) * 4;
      dst.data[o] = src.data[so]; dst.data[o + 1] = src.data[so + 1]; dst.data[o + 2] = src.data[so + 2]; dst.data[o + 3] = 255;
    }
  }
}

/** The 128-glyph font sheet (16 x 8 glyphs, grey ramp), `scale` times enlarged. */
export function fontSheet(rom: NesRom, scale = 2): RgbaImage {
  const img = newImage(16 * 8 * scale, 8 * 8 * scale);
  const grey = [0, 85, 170, 255];
  for (let code = 0; code < 128; code++) {
    const px = fontGlyph(rom, code);
    for (let i = 0; i < 64; i++) {
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const X = (code & 15) * 8 * scale + (i & 7) * scale + sx;
          const Y = (code >> 4) * 8 * scale + (i >> 3) * scale + sy;
          const o = (Y * img.width + X) * 4;
          img.data[o] = img.data[o + 1] = img.data[o + 2] = grey[px[i]];
        }
      }
    }
  }
  return img;
}
