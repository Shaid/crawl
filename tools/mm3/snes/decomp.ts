/**
 * MM3 SNES (USA) compressed streams, unpacked by the GAME'S OWN routine `$00:955C` (JSL) on the 65816
 * interpreter (tools/wizardry6/snes/oracle/cpu65816.ts). The routine is a backward bit-stream LZ with a
 * sentinel-ROR bit reader; this module does not re-implement it (port open, TODO mm3-snes-codec-port).
 * Interface (read off the routine): $D0/$D1 = stream address, $D2 = stream bank (data bank during the
 * routine), $EA/$EB = destination start (low 16 bits), $D5 = destination bank. Stream layout: u16 at +0 =
 * offset Y of the last control word; u16 at +Y = unpacked size; the control bytes and data are read
 * backward from Y-2 down to +2; output is written backward from dest+size down to dest.
 * Docs: docs/mm3/snes/data-structure.md.
 */
import { Bus, CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';

export const DECOMP_ENTRY = 0x00955c;

export interface Unpacked {
  /** Unpacked size from the stream's own header. */
  size: number;
  data: Uint8Array;
  /** Value of Y when the routine returned (2 when the stream was consumed exactly). */
  yEnd: number;
  steps: number;
}

/** Declared packed length and unpacked size of a stream at `cpu` (bank:addr), or null if implausible. */
export function streamHeader(rom: Uint8Array, cpu: number): { packed: number; size: number } | null {
  const o = ((cpu >>> 16) & 0x7f) * 0x8000 + (cpu & 0x7fff);
  if ((cpu & 0xffff) < 0x8000 || o + 4 > rom.length) return null;
  const y = rom[o] | (rom[o + 1] << 8);
  if (y < 4 || (cpu & 0xffff) + y + 2 > 0x10000 || o + y + 2 > rom.length) return null;
  const size = rom[o + y] | (rom[o + y + 1] << 8);
  return { packed: y, size };
}

/** Run the game's decompressor on the stream at `cpu`; `bus` must hold the ROM. Returns null on a step overrun or throw. */
export function unpackWithGame(bus: Bus, cpu: CPU, src: number, maxSteps = 3_000_000): Unpacked | null {
  const h = streamHeader(bus.rom, src);
  if (!h || h.size === 0) return null;
  const w = bus.wram;
  const destLo = 0x2000; // scratch window in WRAM bank $7E: $7E:2000..
  w[0xd0] = src & 0xff;
  w[0xd1] = (src >> 8) & 0xff;
  w[0xd2] = (src >> 16) & 0xff;
  w[0xea] = destLo & 0xff;
  w[0xeb] = destLo >> 8;
  w[0xd5] = 0x7e;
  cpu.P = 0x30;
  cpu.S = 0x02f0;
  cpu.DP = 0;
  const before = cpu.steps;
  try {
    cpu.callLong(DECOMP_ENTRY, maxSteps);
  } catch {
    return null;
  }
  return { size: h.size, data: w.slice(destLo, destLo + h.size), yEnd: cpu.Y & 0xffff, steps: cpu.steps - before };
}
