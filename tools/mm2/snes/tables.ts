/**
 * Game tables embedded in the MM2 SNES (EUR) ROM. These are the Amiga `.dat` layouts re-used by the port:
 *  - monsters.dat: 256 x 26 bytes at file 0x3D557 (name chars stored +0x80, as on the Amiga);
 *  - map.dat: 60 screens x 512 bytes, split in two runs: bytes 0-255 at 0x381E0 + 256*s and bytes 256-511
 *    at 0x40000 + 320*s, followed by the screen's 64 attrib bytes (320-byte stride);
 *  - attrib bytes 1-3 differ from the Amiga (they name the SNES's own tile sets, hypothesis).
 * Docs: docs/mm2/snes/data-structure.md.
 */
export const MONSTERS_OFFSET = 0x3d557;
export const MONSTER_COUNT = 256;
export const MONSTER_SIZE = 26;
export const MAP_LOW = 0x381e0;
export const MAP_HIGH = 0x40000;
export const MAP_HIGH_STRIDE = 320;
export const SCREENS = 60;

export function readMonsterRecords(rom: Uint8Array): Uint8Array[] {
  return Array.from({ length: MONSTER_COUNT }, (_, i) =>
    rom.slice(MONSTERS_OFFSET + i * MONSTER_SIZE, MONSTERS_OFFSET + (i + 1) * MONSTER_SIZE),
  );
}

/** Monster name from a record (chars are stored + 0x80). */
export function monsterName(rec: Uint8Array): string {
  let s = '';
  for (let i = 0; i < 14; i++) s += String.fromCharCode(rec[i] & 0x7f);
  return s.replace(/[\0 ]+$/, '');
}

/** One 512-byte map screen, identical to a `map.dat` screen. */
export function readScreen(rom: Uint8Array, s: number): Uint8Array {
  const out = new Uint8Array(512);
  out.set(rom.subarray(MAP_LOW + 256 * s, MAP_LOW + 256 * s + 256), 0);
  out.set(rom.subarray(MAP_HIGH + MAP_HIGH_STRIDE * s, MAP_HIGH + MAP_HIGH_STRIDE * s + 256), 256);
  return out;
}

/** One screen's 64 attrib bytes. */
export function readAttrib(rom: Uint8Array, s: number): Uint8Array {
  const o = MAP_HIGH + MAP_HIGH_STRIDE * s + 256;
  return rom.slice(o, o + 64);
}

/** NUL-terminated printable-ASCII strings in a range (text banks $0A-$0F: file 0x50000-0x6FFFF). */
export function readStrings(rom: Uint8Array, from: number, to: number, minLen = 3): Array<{ at: number; s: string }> {
  const out: Array<{ at: number; s: string }> = [];
  let start = -1;
  for (let i = from; i < to; i++) {
    const c = rom[i];
    if (c >= 0x20 && c < 0x7f) {
      if (start < 0) start = i;
    } else {
      if (c === 0 && start >= 0 && i - start >= minLen) out.push({ at: start, s: String.fromCharCode(...rom.subarray(start, i)) });
      start = -1;
    }
  }
  return out;
}
