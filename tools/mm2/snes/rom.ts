/**
 * Might & Magic II (SNES) ROM access: LoROM header, address mapping, 4bpp tiles, BGR555.
 * Docs: docs/mm2/snes/data-structure.md. Nothing here stores retail bytes.
 */

export interface SnesHeader {
  /** Internal header offset in the file (0x7FC0 for LoROM). */
  offset: number;
  title: string;
  mapMode: number;
  romType: number;
  romSizeCode: number;
  sramSizeCode: number;
  region: number;
  version: number;
  checksum: number;
  complement: number;
  /** Native NMI and emulation RESET vectors (CPU addresses in bank 0). */
  nmi: number;
  reset: number;
  checksumOk: boolean;
}

export function parseHeader(rom: Uint8Array): SnesHeader {
  const o = 0x7fc0;
  const w = (a: number) => rom[o + a] | (rom[o + a + 1] << 8);
  const checksum = w(0x1e);
  const complement = w(0x1c);
  let title = '';
  for (let i = 0; i < 21; i++) title += String.fromCharCode(rom[o + i]);
  return {
    offset: o,
    title: title.trimEnd(),
    mapMode: rom[o + 0x15],
    romType: rom[o + 0x16],
    romSizeCode: rom[o + 0x17],
    sramSizeCode: rom[o + 0x18],
    region: rom[o + 0x19],
    version: rom[o + 0x1b],
    checksum,
    complement,
    nmi: w(0x2a),
    reset: w(0x3c),
    checksumOk: ((checksum ^ complement) & 0xffff) === 0xffff,
  };
}

/** Sum of all bytes mod 65536 (equals the header checksum for a power-of-two-sized ROM). */
export function romChecksum(rom: Uint8Array): number {
  let s = 0;
  for (const b of rom) s = (s + b) & 0xffff;
  return s;
}

/** LoROM: 24-bit CPU address -> file offset (banks $80+ mirror $00+; addresses below $8000 are not ROM). */
export function loRomOffset(cpu: number): number {
  return ((cpu >>> 16) & 0x7f) * 0x8000 + (cpu & 0x7fff);
}

/** File offset -> `bank:addr` CPU address (bank $00-$7D, window $8000-$FFFF). */
export function loRomAddress(file: number): number {
  return (Math.floor(file / 0x8000) << 16) | (0x8000 + (file % 0x8000));
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** BGR555 word -> 8-bit RGB (x * 255 / 31, exact rounding down as elsewhere in the repo). */
export function bgr555(w: number): Rgb {
  return {
    r: Math.floor(((w & 31) * 255) / 31),
    g: Math.floor((((w >> 5) & 31) * 255) / 31),
    b: Math.floor((((w >> 10) & 31) * 255) / 31),
  };
}

export function readPalette(rom: Uint8Array, file: number, n = 16): Rgb[] {
  const out: Rgb[] = [];
  for (let i = 0; i < n; i++) out.push(bgr555(rom[file + 2 * i] | (rom[file + 2 * i + 1] << 8)));
  return out;
}

/** One SNES 4bpp tile (32 bytes: bitplanes 0/1 rows, then 2/3 rows) -> 64 colour indices. */
export function decodeTile4(rom: Uint8Array, file: number): Uint8Array {
  const out = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    const b0 = rom[file + y * 2];
    const b1 = rom[file + y * 2 + 1];
    const b2 = rom[file + 16 + y * 2];
    const b3 = rom[file + 16 + y * 2 + 1];
    for (let x = 0; x < 8; x++) {
      const s = 7 - x;
      out[y * 8 + x] = ((b0 >> s) & 1) | (((b1 >> s) & 1) << 1) | (((b2 >> s) & 1) << 2) | (((b3 >> s) & 1) << 3);
    }
  }
  return out;
}

export interface Indexed {
  width: number;
  height: number;
  /** One colour index per pixel; 0 is transparent in sprite pictures. */
  px: Uint8Array;
}

/** Indexed image -> RGBA (index 0 transparent when `transparent0`). `pal` has 16 entries. */
export function toRgba(img: Indexed, pal: Rgb[], transparent0: boolean): Uint8Array {
  const out = new Uint8Array(img.width * img.height * 4);
  for (let i = 0; i < img.px.length; i++) {
    const c = pal[img.px[i]];
    out[i * 4] = c.r;
    out[i * 4 + 1] = c.g;
    out[i * 4 + 2] = c.b;
    out[i * 4 + 3] = transparent0 && img.px[i] === 0 ? 0 : 255;
  }
  return out;
}

export const GREY16: Rgb[] = Array.from({ length: 16 }, (_, i) => ({ r: i * 17, g: i * 17, b: i * 17 }));
