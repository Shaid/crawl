/**
 * Might & Magic I (NES, "Secret of the Inner Sanctum") ROM access.
 *
 * iNES header, MMC3 (mapper 4): 16 x 16 KiB PRG = 32 x 8 KiB banks, 32 x 8 KiB CHR
 * = 256 x 1 KiB CHR banks (CHR-ROM, so tiles are stored raw, not compressed).
 * Docs: docs/mm1/nes/data-structure.md. No retail bytes are stored in this repo.
 */

export interface NesRom {
  mapper: number;
  prg: Uint8Array; // 256 KiB
  chr: Uint8Array; // 256 KiB
  battery: boolean;
  mirrorVertical: boolean;
}

export const PRG_BANK = 0x2000;
export const CHR_BANK = 0x400;

export function parseInes(buf: Uint8Array): NesRom {
  if (buf[0] !== 0x4e || buf[1] !== 0x45 || buf[2] !== 0x53 || buf[3] !== 0x1a) {
    throw new Error('not an iNES file');
  }
  const prgSize = buf[4] * 0x4000;
  const chrSize = buf[5] * 0x2000;
  const flags6 = buf[6];
  const flags7 = buf[7];
  const mapper = (flags6 >> 4) | (flags7 & 0xf0);
  const trainer = (flags6 & 4) !== 0 ? 512 : 0;
  const start = 16 + trainer;
  if (buf.length < start + prgSize + chrSize) throw new Error('truncated ROM');
  return {
    mapper,
    prg: buf.subarray(start, start + prgSize),
    chr: buf.subarray(start + prgSize, start + prgSize + chrSize),
    battery: (flags6 & 2) !== 0,
    mirrorVertical: (flags6 & 1) !== 0,
  };
}

/** Byte at a CPU address while 8 KiB PRG banks `a` ($8000) and `b` ($A000) are mapped (MMC3 mode 0). */
export function makeBankReader(rom: NesRom, a: number, b: number): (addr: number) => number {
  return (addr: number) => {
    if (addr >= 0xc000) return rom.prg[(30 + ((addr - 0xc000) >> 13)) * PRG_BANK + (addr & 0x1fff)];
    if (addr >= 0xa000) return rom.prg[b * PRG_BANK + (addr & 0x1fff)];
    if (addr >= 0x8000) return rom.prg[a * PRG_BANK + (addr & 0x1fff)];
    throw new Error(`address ${addr.toString(16)} not in PRG space`);
  };
}

/** 2bpp tile (NES planar: 8 bytes plane 0, 8 bytes plane 1) -> 64 colour indices. */
export function decodeTile(chr: Uint8Array, bank1k: number, tile: number): Uint8Array {
  const o = (bank1k & 0xff) * CHR_BANK + tile * 16;
  const out = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    const lo = chr[o + y];
    const hi = chr[o + y + 8];
    for (let x = 0; x < 8; x++) out[y * 8 + x] = ((lo >> (7 - x)) & 1) | (((hi >> (7 - x)) & 1) << 1);
  }
  return out;
}

/**
 * The 2C02 master palette (approximate "FCEUX/Nestopia"-style RGB). Presentation choice:
 * the console's real analogue output varies, the 6-bit colour numbers are what the ROM stores.
 */
const NES_PAL_HEX = [
  '626262', '001fb2', '2404c8', '5200b2', '730076', '800024', '730b00', '522800',
  '244400', '005700', '005c00', '005324', '003c76', '000000', '000000', '000000',
  'abab ab'.replace(' ', ''), '0d57ff', '4b30ff', '8a13ff', 'bc08d6', 'd21269', 'c72e00', '9d5400',
  '607b00', '209800', '00a300', '009942', '007db4', '000000', '000000', '000000',
  'ffffff', '53aeff', '9085ff', 'd365ff', 'ff57ff', 'ff5dcf', 'ff7757', 'fa9e00',
  'bdc700', '7ae700', '43f611', '26ef7e', '2cd5f6', '4e4e4e', '000000', '000000',
  'ffffff', 'b6e1ff', 'ced1ff', 'e9c3ff', 'ffbcff', 'ffbdf4', 'ffc6c3', 'ffd59a',
  'e9e681', 'cef481', 'b6fb9a', 'a9fac3', 'a9f0f4', 'b8b8b8', '000000', '000000',
];
export const NES_PALETTE: ReadonlyArray<readonly [number, number, number]> = NES_PAL_HEX.map((h) => [
  parseInt(h.slice(0, 2), 16),
  parseInt(h.slice(2, 4), 16),
  parseInt(h.slice(4, 6), 16),
]);

export function nesRgb(colour: number): readonly [number, number, number] {
  return NES_PALETTE[colour & 0x3f];
}
