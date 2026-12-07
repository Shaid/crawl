/**
 * MM2 SNES first-person view pieces: rectangle records `x y w h` + w*h 4bpp tiles, ROW-major.
 * Referenced by 3-byte pointers in the table at file 0x8FCB8 (276 slots, 168 distinct records, banks $0E-$13).
 * Palettes are not stored with the pieces (hypothesis: bank-start palettes); callers choose one.
 * Confidence: rendered (the nearest wall with torches reads correctly in greyscale).
 */
import { loRomOffset, decodeTile4, type Indexed } from './rom.ts';

export const VIEW_TABLE = 0x8fcb8;
export const VIEW_SLOTS = 276;

export interface ViewPiece {
  cpu: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function readViewPieces(rom: Uint8Array): ViewPiece[] {
  const seen = new Set<number>();
  const out: ViewPiece[] = [];
  for (let i = 0; i < VIEW_SLOTS; i++) {
    const o = VIEW_TABLE + i * 3;
    const cpu = rom[o] | (rom[o + 1] << 8) | (rom[o + 2] << 16);
    if (seen.has(cpu)) continue;
    seen.add(cpu);
    const f = loRomOffset(cpu);
    out.push({ cpu, x: rom[f], y: rom[f + 1], w: rom[f + 2], h: rom[f + 3] });
  }
  return out;
}

export function pieceValid(p: ViewPiece): boolean {
  return p.w > 0 && p.w <= 16 && p.h > 0 && p.h <= 16 && p.x < 32 && p.y < 32;
}

export function renderPiece(rom: Uint8Array, p: ViewPiece): Indexed {
  const f = loRomOffset(p.cpu) + 4;
  const W = p.w * 8;
  const px = new Uint8Array(W * p.h * 8);
  for (let ty = 0; ty < p.h; ty++) {
    for (let tx = 0; tx < p.w; tx++) {
      const t = decodeTile4(rom, f + (ty * p.w + tx) * 32);
      for (let i = 0; i < 64; i++) px[(ty * 8 + (i >> 3)) * W + tx * 8 + (i & 7)] = t[i];
    }
  }
  return { width: W, height: p.h * 8, px };
}
