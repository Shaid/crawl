/**
 * MM2 SNES (EUR) monster pictures.
 *
 * The picture loader `$00:D803` (A = 1-based picture id) reads a 3-byte pointer table at ROM `$14:8060`
 * (file 0xA0060) and then the record: byte 0 = its own bank, bytes 1-3 header (meaning open), `+4` palette
 * pointer, `+6/+8/+10/+12` lists A (tile-stream pointers), B (layout pointers), C (x,y per frame),
 * D (frame sequence, ended by a byte >= 0x80). Layout = `w h` then w*h 1-based tile numbers (0 = empty)
 * into the frame's 4bpp tile stream. Frame 0 is the whole picture; frames 1.. are patches (mouth, eyes...)
 * laid over it at (C[k] - C[0]). Confidence: rendered (spider checked by eye, sizes cross-checked against
 * the Amiga `.anm` in the tests); see docs/mm2/snes/data-structure.md.
 */
import { loRomOffset, decodeTile4, readPalette, type Indexed, type Rgb } from './rom.ts';

export const PICTURE_TABLE = 0xa0060;

export interface PictureFrame {
  dataPtr: number;
  layoutPtr: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Number of 4bpp tiles in the stream (highest tile number the layout uses). */
  tiles: number;
}

export interface MonsterPicture {
  /** 1-based picture id (the index `monsters.dat` byte 0x15 & 0x7f names on the Amiga). */
  id: number;
  cpu: number;
  header: number[]; // bytes 1..3 of the record
  palettePtr: number;
  palette: Rgb[];
  frames: PictureFrame[];
  sequence: number[];
}

export function countPictures(rom: Uint8Array): number {
  let n = 0;
  for (;;) {
    const o = PICTURE_TABLE + n * 3;
    const a = rom[o] | (rom[o + 1] << 8) | (rom[o + 2] << 16);
    if (a >> 16 >= 0x20 || (a & 0xffff) < 0x8000 || rom[loRomOffset(a)] !== a >> 16) return n;
    n++;
  }
}

export function readPicture(rom: Uint8Array, id: number): MonsterPicture {
  const t = PICTURE_TABLE + (id - 1) * 3;
  const cpu = rom[t] | (rom[t + 1] << 8) | (rom[t + 2] << 16);
  const bank = (cpu >> 16) << 16;
  const f = loRomOffset(cpu);
  const u16 = (o: number) => rom[f + o] | (rom[f + o + 1] << 8);
  const at = (p: number) => loRomOffset(bank | p);
  const [palPtr, A, B, C, D] = [4, 6, 8, 10, 12].map(u16);
  const n = (B - A) >> 1;
  const frames: PictureFrame[] = [];
  for (let k = 0; k < n; k++) {
    const dataPtr = rom[at(A) + 2 * k] | (rom[at(A) + 2 * k + 1] << 8);
    const layoutPtr = rom[at(B) + 2 * k] | (rom[at(B) + 2 * k + 1] << 8);
    const w = rom[at(layoutPtr)];
    const h = rom[at(layoutPtr) + 1];
    let tiles = 0;
    for (let i = 0; i < w * h; i++) tiles = Math.max(tiles, rom[at(layoutPtr) + 2 + i]);
    frames.push({ dataPtr, layoutPtr, x: rom[at(C) + 2 * k], y: rom[at(C) + 2 * k + 1], w, h, tiles });
  }
  const sequence: number[] = [];
  for (let i = 0; rom[at(D) + i] < 0x80 && i < 256; i++) sequence.push(rom[at(D) + i]);
  return {
    id,
    cpu,
    header: [rom[f + 1], rom[f + 2], rom[f + 3]],
    palettePtr: palPtr,
    palette: readPalette(rom, at(palPtr), 16),
    frames,
    sequence,
  };
}

/** Render one frame's own layout (tile 0 = transparent index 0). */
export function renderFrame(rom: Uint8Array, p: MonsterPicture, k: number): Indexed {
  const fr = p.frames[k];
  const bank = (p.cpu >> 16) << 16;
  const lay = loRomOffset(bank | fr.layoutPtr);
  const data = loRomOffset(bank | fr.dataPtr);
  const px = new Uint8Array(fr.w * 8 * fr.h * 8);
  const W = fr.w * 8;
  for (let ty = 0; ty < fr.h; ty++) {
    for (let tx = 0; tx < fr.w; tx++) {
      const n = rom[lay + 2 + ty * fr.w + tx];
      if (!n) continue;
      const t = decodeTile4(rom, data + (n - 1) * 32);
      for (let i = 0; i < 64; i++) px[(ty * 8 + (i >> 3)) * W + tx * 8 + (i & 7)] = t[i];
    }
  }
  return { width: W, height: fr.h * 8, px };
}

/** Frame k composed over the base (k = 0 is the base itself); patch tile 0 and pen 0 leave the base visible. */
export function composeFrame(rom: Uint8Array, p: MonsterPicture, k: number): Indexed {
  const base = renderFrame(rom, p, 0);
  if (k === 0) return base;
  const px = base.px.slice();
  const f = p.frames[k];
  const patch = renderFrame(rom, p, k);
  const ox = (f.x - p.frames[0].x) * 8;
  const oy = (f.y - p.frames[0].y) * 8;
  const bank = (p.cpu >> 16) << 16;
  const lay = loRomOffset(bank | f.layoutPtr);
  for (let ty = 0; ty < f.h; ty++) {
    for (let tx = 0; tx < f.w; tx++) {
      if (!rom[lay + 2 + ty * f.w + tx]) continue;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const dx = ox + tx * 8 + x;
          const dy = oy + ty * 8 + y;
          if (dx < 0 || dy < 0 || dx >= base.width || dy >= base.height) continue;
          const v = patch.px[(ty * 8 + y) * patch.width + tx * 8 + x];
          if (v) px[dy * base.width + dx] = v; // pen 0 stays transparent
        }
      }
    }
  }
  return { width: base.width, height: base.height, px };
}
