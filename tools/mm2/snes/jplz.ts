/**
 * MM2 Super Famicom (Japan): the game's LZSS routine `$00:AF0B` (far pointer to the stream in its stack frame `[$12]`, output at `$7F:0000`).
 * Stream: word = output length; then groups of a flag byte (8 flags, most significant bit first) and 8 items: flag 1 = a copy token (word `v`:
 * distance `(v & 0xFFF) + 1` back, length `(v >> 12) + 3`), flag 0 = one literal byte. Decoding stops when the output length is reached.
 * Confirmed against the game's routine run on the live boot (tools/mm2/snes/__tests__/snes-jp-view.test.ts). Browser-safe; no retail bytes.
 */
import { loRomOffset } from './rom.ts';

/** decode the stream at file offset `at`; returns the output and the number of input bytes consumed */
export function jpLzss(rom: Uint8Array, at: number): { out: Uint8Array; used: number } {
  const n = rom[at] | (rom[at + 1] << 8), out = new Uint8Array(n);
  let y = at + 2, x = 0;
  while (x < n) {
    const flags = rom[y++];
    for (let b = 0; b < 8 && x < n; b++) {
      if (flags & (0x80 >> b)) {
        const v = rom[y] | (rom[y + 1] << 8);
        y += 2;
        const dist = (v & 0xfff) + 1, len = (v >> 12) + 3;
        for (let k = 0; k < len && x < n; k++) { out[x] = x - dist >= 0 ? out[x - dist] : 0; x++; }
      } else out[x++] = rom[y++];
    }
  }
  return { out, used: y - at };
}
/** decode the stream at CPU address `cpu` (`bank:addr`) */
export const jpLzssAt = (rom: Uint8Array, cpu: number) => jpLzss(rom, loRomOffset(cpu));
