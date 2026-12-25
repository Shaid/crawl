/** Decode the play screen's images from the unpacked files (offline; `screen.ts` draws with them). */
import { decodeRecord, parseDef } from '../../shared/artgame-tileset.ts';
import type { Glyph, Image, ScreenArt } from './screen.ts';

export type ReadFile = (name: string) => Uint8Array | null;

function images(read: ReadFile, base: string): Image[] {
  const bpl = read(`${base}.bpl`), def = read(`${base}.def`);
  if (!bpl || !def) throw new Error(`no ${base} image files`);
  return parseDef(def, read(`${base}.ofs`), bpl.length).map((r) => {
    if (r.empty) return { w: 0, h: 0, px: new Uint8Array(0) };
    const d = decodeRecord(bpl, r);
    return { w: r.w, h: r.h, dx: r.x, dy: r.y, px: Uint8Array.from(d.indices), ...(d.mask ? { mask: Uint8Array.from(d.mask) } : {}) };
  });
}

/** `display.bpl`: 320 x 200, six planes, line by line. */
export function frameImage(bpl: Uint8Array): Image {
  const px = new Uint8Array(320 * 200);
  for (let y = 0; y < 200; y++) {
    for (let p = 0; p < 6; p++) {
      for (let x = 0; x < 320; x++) if (bpl[(y * 6 + p) * 40 + (x >> 3)]! & (0x80 >> (x & 7))) px[y * 320 + x] = px[y * 320 + x]! | (1 << p);
    }
  }
  return { w: 320, h: 200, px };
}

/** `icons.bpl` as the game reads it (0x245A, 0x38D8): 128 bytes an icon, four planes of 16 words. */
export function iconImages(bpl: Uint8Array): Image[] {
  return Array.from({ length: Math.floor(bpl.length / 128) }, (_, n) => {
    const px = new Uint8Array(256);
    for (let p = 0; p < 4; p++) {
      for (let i = 0; i < 256; i++) if (bpl[128 * n + 32 * p + (i >> 3)]! & (0x80 >> (i & 7))) px[i] = px[i]! | (1 << p);
    }
    return { w: 16, h: 16, px };
  });
}

/** The space's advance: its record holds no box. */
const SPACE = 4;

/** `chrset1.bpl` (10 bytes a character) cut to the boxes of `chrset1.fnt` (28 bytes: width, height, x, y). */
export function glyphs(bpl: Uint8Array, fnt: Uint8Array): Glyph[] {
  const word = (o: number): number => ((fnt[o]! << 8) | fnt[o + 1]!) << 16 >> 16;
  return Array.from({ length: Math.min(bpl.length / 10, fnt.length / 28) }, (_, n) => {
    const w = word(28 * n), h = word(28 * n + 2);
    if (w <= 0 || w > 8 || h <= 0 || h > 10) return { w: 0, h: 0, px: new Uint8Array(0), advance: SPACE };
    const px = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if ((bpl[10 * n + word(28 * n + 6) + j] ?? 0) & (0x80 >> (word(28 * n + 4) + i))) px[j * w + i] = 1;
    return { w, h, px, dx: word(28 * n + 4), dy: word(28 * n + 6), advance: w + 1 };
  });
}

export function screenArt(read: ReadFile): ScreenArt {
  return {
    frame: frameImage(read('display.bpl')!),
    heads: images(read, 'plheads'),
    icons: iconImages(read('icons.bpl')!),
    effects: images(read, 'pleffect'),
    font: glyphs(read('chrset1.bpl')!, read('chrset1.fnt')!),
    sheet: images(read, 'dispadd'),
  };
}
