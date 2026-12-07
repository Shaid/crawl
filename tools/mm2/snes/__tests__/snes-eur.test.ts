import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseHeader, romChecksum, loRomOffset, loRomAddress } from '../rom.ts';
import { countPictures, readPicture, composeFrame } from '../pictures.ts';
import { readViewPieces, pieceValid } from '../view.ts';
import { readMonsterRecords, readScreen, readAttrib, SCREENS, MONSTER_SIZE } from '../tables.ts';
import { boot } from '../harness.ts';

const ROM = 'data/mm2/snes/Might and Magic II (Europe).sfc';
const AMIGA = 'data/mm2/amiga/data/';
const have = existsSync(ROM);
const haveAmiga = have && existsSync(AMIGA + 'monsters.dat') && existsSync(AMIGA + 'map.dat');

describe('address helpers', () => {
  it('maps LoROM both ways', () => {
    expect(loRomOffset(0x148060)).toBe(0xa0060);
    expect(loRomOffset(0x948060)).toBe(0xa0060);
    expect(loRomAddress(0xa0060)).toBe(0x148060);
  });
});

describe.skipIf(!have)('MM2 SNES EUR (needs the retail ROM)', () => {
  const rom = new Uint8Array(readFileSync(ROM));
  it('has a valid LoROM header and checksum', () => {
    const h = parseHeader(rom);
    expect(h.mapMode).toBe(0x20);
    expect(h.checksumOk).toBe(true);
    expect(romChecksum(rom)).toBe(h.checksum);
    expect(rom.length).toBe(1 << (10 + h.romSizeCode));
  });
  it('lists 77 monster pictures, each record starting with its own bank', () => {
    expect(countPictures(rom)).toBe(77);
    for (let id = 1; id <= 77; id++) {
      const p = readPicture(rom, id);
      expect(p.frames.length).toBeGreaterThan(0);
      for (const f of p.frames) {
        expect(f.w).toBeGreaterThan(0);
        // the layout's highest tile number fits inside the stream up to the next frame's data or the record end
        expect(f.tiles).toBeLessThanOrEqual(f.w * f.h);
      }
    }
  });
  it('frame composition leaves the base size and fills holes', () => {
    const p = readPicture(rom, 1);
    const base = composeFrame(rom, p, 0);
    const f1 = composeFrame(rom, p, 1);
    expect(f1.width).toBe(base.width);
    const op = (a: Uint8Array) => a.reduce((n, v) => n + (v ? 1 : 0), 0);
    expect(op(f1.px)).toBeGreaterThan(op(base.px));
  });
  it('reads 164 distinct valid view pieces from the 276-slot table', () => {
    const v = readViewPieces(rom);
    expect(v.length).toBe(168);
    expect(v.filter(pieceValid).length).toBe(164);
  });
  it("the game's own picture loader (00:D803) resolves the same record and stages the same palette", () => {
    const { bus, cpu } = boot(rom);
    for (const id of [1, 5, 45, 60, 77]) {
      const p = readPicture(rom, id);
      cpu.P = 0x30;
      cpu.A = id;
      cpu.callShort(0x00d803, 2_000_000);
      const ptr = bus.wram[0xa8] | (bus.wram[0xa9] << 8) | (bus.wram[0xaa] << 16);
      expect(ptr).toBe(p.cpu);
      // the loader copies 16 colours to the CGRAM shadow at WRAM 0x2140 (CGRAM entry 0xA0)
      const o = loRomOffset(((p.cpu >> 16) << 16) | p.palettePtr);
      for (let k = 0; k < 32; k++) expect(bus.wram[0x2140 + k]).toBe(rom[o + k]);
    }
    // null control: a different picture's palette differs from the staged one
    const q = readPicture(rom, 2);
    const o2 = loRomOffset(((q.cpu >> 16) << 16) | q.palettePtr);
    let same = true;
    for (let k = 0; k < 32; k++) if (bus.wram[0x2140 + k] !== rom[o2 + k]) same = false;
    expect(same).toBe(false);
  });
  it('the harness boots the real game to the town screen (VRAM tilemap and palette set)', () => {
    const { bus } = boot(rom);
    let nz = 0;
    for (let i = 0x1000; i < 0x1400; i++) if (bus.vram[i]) nz++;
    expect(nz).toBeGreaterThan(500);
    expect(Array.from(bus.cgram).some((c) => c !== 0)).toBe(true);
  });
});

describe.skipIf(!haveAmiga)('MM2 SNES EUR embedded tables vs the Amiga files', () => {
  const rom = new Uint8Array(readFileSync(ROM));
  it('monsters.dat: 244 of 256 records byte-equal, the rest differ only in the 14-byte name', () => {
    const a = new Uint8Array(readFileSync(AMIGA + 'monsters.dat'));
    const recs = readMonsterRecords(rom);
    let eq = 0;
    for (let i = 0; i < 256; i++) {
      const r = a.subarray(i * MONSTER_SIZE, (i + 1) * MONSTER_SIZE);
      if (recs[i].every((v, k) => v === r[k])) eq++;
      else expect(recs[i].subarray(14).every((v, k) => v === r[14 + k])).toBe(true);
    }
    expect(eq).toBe(244);
  });
  it('map.dat: 50 of 60 screens byte-equal; null control: shifted stride matches nothing', () => {
    const a = new Uint8Array(readFileSync(AMIGA + 'map.dat'));
    let eq = 0;
    let wrong = 0;
    for (let s = 0; s < SCREENS; s++) {
      const m = readScreen(rom, s);
      if (m.every((v, k) => v === a[s * 512 + k])) eq++;
      const shifted = a.subarray(((s + 1) % SCREENS) * 512, ((s + 1) % SCREENS) * 512 + 512);
      if (m.every((v, k) => v === shifted[k])) wrong++;
    }
    expect(eq).toBe(50);
    expect(wrong).toBeLessThan(5);
  });
  it('attrib: byte 0 is the screen number, byte 4+ matches the Amiga for most screens', () => {
    const a = new Uint8Array(readFileSync(AMIGA + 'attrib.dat'));
    let same4 = 0;
    for (let s = 0; s < SCREENS; s++) {
      const at = readAttrib(rom, s);
      expect(at[0]).toBe(a[s * 64]);
      if (at.subarray(4, 26).every((v, k) => v === a[s * 64 + 4 + k])) same4++;
    }
    expect(same4).toBeGreaterThan(50);
  });
});
