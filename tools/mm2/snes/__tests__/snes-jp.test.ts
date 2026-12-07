import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseHeader, romChecksum } from '../rom.ts';
import { readJpScreen, readJpAttrib, JP_SCREENS } from '../jp.ts';

const ROM = 'data/mm2/snes-jp/Might and Magic - Book II (Japan).sfc';
const AMIGA = 'data/mm2/amiga/data/';
const have = existsSync(ROM);
const haveAmiga = have && existsSync(AMIGA + 'map.dat') && existsSync(AMIGA + 'attrib.dat');

describe.skipIf(!have)('MM2 SFC Japan (needs the retail ROM)', () => {
  const rom = new Uint8Array(readFileSync(ROM));
  it('LoROM header, 8 Mbit, checksum valid, JP region, reset $8000 (a different engine from EUR)', () => {
    const h = parseHeader(rom);
    expect(h.mapMode).toBe(0x20);
    expect(h.checksumOk).toBe(true);
    expect(h.region).toBe(0);
    expect(h.reset).toBe(0x8000);
    expect(romChecksum(rom)).toBe(h.checksum);
  });
});

describe.skipIf(!haveAmiga)('MM2 SFC Japan embedded tables vs the Amiga files', () => {
  const rom = new Uint8Array(readFileSync(ROM));
  it('map.dat: 48 of 60 screens byte-equal; attrib: 36 of 60 (JP edits the rest)', () => {
    const m = new Uint8Array(readFileSync(AMIGA + 'map.dat'));
    const a = new Uint8Array(readFileSync(AMIGA + 'attrib.dat'));
    let em = 0;
    let ea = 0;
    for (let s = 0; s < JP_SCREENS; s++) {
      if (readJpScreen(rom, s).every((v, k) => v === m[s * 512 + k])) em++;
      if (readJpAttrib(rom, s).every((v, k) => v === a[s * 64 + k])) ea++;
    }
    expect(em).toBe(48);
    expect(ea).toBe(36);
  });
});
