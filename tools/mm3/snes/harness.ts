/**
 * Boot the MM3 SNES (USA) game on the repo's 65816 interpreter (same startup code as the MM2 EUR build:
 * reset $00:E002). No sound hook is needed for the first 40 M instructions (the title screen); the first
 * ~1.3 M instructions are a busy-wait delay loop. At 40 M the title screen is up: BG1 = 8bpp (mode 3).
 */
import { SnesBus } from '../../mm2/snes/harness.ts';
import { CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';

export function bootMm3(rom: Uint8Array, steps = 40_000_000, nmiEvery = 20000): { bus: SnesBus; cpu: CPU } {
  const bus = new SnesBus(rom);
  const cpu = new CPU(bus);
  const nmiV = rom[0x7fea] | (rom[0x7feb] << 8);
  cpu.PBR = 0;
  cpu.PC = rom[0x7ffc] | (rom[0x7ffd] << 8);
  cpu.P = 0x34;
  for (let n = 1; n <= steps; n++) {
    cpu.step();
    if (n % nmiEvery === 0) {
      cpu.push8(cpu.PBR);
      cpu.push16(cpu.PC);
      cpu.push8(cpu.P);
      cpu.P |= 4;
      cpu.PBR = 0;
      cpu.PC = nmiV;
    }
  }
  return { bus, cpu };
}

function layer(bus: SnesBus, mapWord: number, chrWord: number, bpp: 4 | 8): Uint8Array {
  const out = new Uint8Array(256 * 256 * 4);
  const vr = bus.vram;
  for (let ty = 0; ty < 32; ty++) {
    for (let tx = 0; tx < 32; tx++) {
      const e = vr[(mapWord + ty * 32 + tx) & 0x7fff];
      const t = e & 0x3ff;
      const pal = (e >> 10) & 7;
      const base = (chrWord + t * bpp * 4) & 0x7fff;
      for (let y = 0; y < 8; y++) {
        const yy = e & 0x8000 ? 7 - y : y;
        for (let x = 0; x < 8; x++) {
          const s = e & 0x4000 ? x : 7 - x;
          let v = 0;
          for (let p = 0; p < bpp / 2; p++) {
            const w = vr[(base + p * 8 + yy) & 0x7fff];
            v |= (((w >> s) & 1) << (2 * p)) | (((w >> (8 + s)) & 1) << (2 * p + 1));
          }
          if (!v) continue;
          const c = bus.cgram[bpp === 8 ? v : pal * 16 + v];
          const o = ((ty * 8 + y) * 256 + tx * 8 + x) * 4;
          out[o] = Math.floor(((c & 31) * 255) / 31);
          out[o + 1] = Math.floor((((c >> 5) & 31) * 255) / 31);
          out[o + 2] = Math.floor((((c >> 10) & 31) * 255) / 31);
          out[o + 3] = 255;
        }
      }
    }
  }
  return out;
}

/** Mode 3 title screen: BG2 (4bpp) under BG1 (8bpp), 256x224. */
export function renderMode3(bus: SnesBus): { w: number; h: number; data: Uint8Array } {
  const r = bus.regs;
  const b1 = layer(bus, (r[0x2107] & 0xfc) << 8, (r[0x210b] & 0x0f) << 12, 8);
  const b2 = layer(bus, (r[0x2108] & 0xfc) << 8, (r[0x210b] >> 4) << 12, 4);
  const data = new Uint8Array(256 * 224 * 4);
  for (let i = 0; i < 256 * 224; i++) {
    const src = b1[i * 4 + 3] ? b1 : b2[i * 4 + 3] ? b2 : null;
    if (src) data.set(src.subarray(i * 4, i * 4 + 4), i * 4);
    else data[i * 4 + 3] = 255;
  }
  return { w: 256, h: 224, data };
}
