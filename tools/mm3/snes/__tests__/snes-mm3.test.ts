import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseHeader, romChecksum } from '../../../mm2/snes/rom.ts';
import { SnesBus } from '../../../mm2/snes/harness.ts';
import { CPU } from '../../../wizardry6/snes/oracle/cpu65816.ts';
import { unpackWithGame, streamHeader } from '../decomp.ts';
import { bootMm3 } from '../harness.ts';

const ROM = 'data/mm3/snes/Might and Magic III - Isles of Terra (USA).sfc';
const have = existsSync(ROM);

describe.skipIf(!have)('MM3 SNES USA (needs the retail ROM)', () => {
  const rom = new Uint8Array(readFileSync(ROM));
  it('LoROM header, 12 Mbit, checksum valid, same reset vector as the MM2 EUR build', () => {
    const h = parseHeader(rom);
    expect(h.mapMode).toBe(0x20);
    expect(h.checksumOk).toBe(true);
    expect(rom.length).toBe(0x180000);
    expect(h.reset).toBe(0xe002);
    // 24 Mbit is not a power of two: the checksum is the byte sum of a 2 MB image with the last 0.5 MB repeated
    const mirrored = (romChecksum(rom) + romChecksum(rom.subarray(0x100000))) & 0xffff;
    expect(mirrored).toBe(h.checksum);
    expect(romChecksum(rom)).not.toBe(h.checksum); // null control
  });
  it('stream headers: the title stream is 51,200 bytes (0xC800, the DMA size) and consumed exactly (Y = 2)', () => {
    expect(streamHeader(rom, 0x1d8000)).toEqual({ packed: 30898, size: 51200 });
    const bus = new SnesBus(rom);
    const cpu = new CPU(bus);
    const r = unpackWithGame(bus, cpu, 0x1d8000)!;
    expect(r.yEnd).toBe(2);
    expect(r.data.length).toBe(51200);
  });
  it("the game's boot DMAs exactly the bytes the routine produces (7F:0000 vs a stand-alone call)", () => {
    const { bus } = bootMm3(rom);
    const b2 = new SnesBus(rom);
    const r = unpackWithGame(b2, new CPU(b2), 0x1d8000)!;
    const live = bus.wram.subarray(0x10000, 0x10000 + 51200);
    let eq = 0;
    for (let i = 0; i < 51200; i++) if (live[i] === r.data[i]) eq++;
    expect(eq).toBe(51200);
    // null control: a different stream does not equal the live buffer
    const other = unpackWithGame(b2, new CPU(b2), 0x1f8000)!;
    let same = 0;
    for (let i = 0; i < Math.min(other.size, 51200); i++) if (live[i] === other.data[i]) same++;
    expect(same).toBeLessThan(other.size / 2);
  }, 60_000);
  it('a wrong start (one byte in) fails the exact-consumption invariant', () => {
    const bus = new SnesBus(rom);
    const r = unpackWithGame(bus, new CPU(bus), 0x1d8001, 400_000);
    expect(r === null || r.yEnd !== 2).toBe(true);
  });
});
