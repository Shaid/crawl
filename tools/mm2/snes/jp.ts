/**
 * MM2 Super Famicom (Japan, "Might and Magic book2") recon helpers. The JP engine is NOT the EUR/MM3 one:
 * reset vector $00:8000, sound driver in bank $1D, BG mode 7/1 use, compressed banks $0C-$0F/$14/$16 and
 * raw 4bpp pictures in banks $08-$0B/$10. Embedded tables: map.dat + attrib.dat interleaved, 576 bytes per
 * screen (512 map + 64 attrib) from file 0x18000. Docs: docs/mm2/snes/data-structure.md (JP section).
 */
export const JP_SCREEN_BASE = 0x18000;
export const JP_SCREEN_STRIDE = 576;
export const JP_SCREENS = 60;

export function readJpScreen(rom: Uint8Array, s: number): Uint8Array {
  return rom.slice(JP_SCREEN_BASE + JP_SCREEN_STRIDE * s, JP_SCREEN_BASE + JP_SCREEN_STRIDE * s + 512);
}

export function readJpAttrib(rom: Uint8Array, s: number): Uint8Array {
  const o = JP_SCREEN_BASE + JP_SCREEN_STRIDE * s + 512;
  return rom.slice(o, o + 64);
}

/** Raw 4bpp banks that read as pictures / fonts when drawn as 16-tile-wide sheets (rendered, not decoded). */
export const JP_RAW_TILE_BANKS = [0x08, 0x09, 0x0a, 0x0b, 0x10];
