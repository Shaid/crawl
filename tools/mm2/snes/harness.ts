/**
 * Boot the MM2 SNES (EUR) game on the repo's own 65816 interpreter (tools/wizardry6/snes/oracle/cpu65816.ts):
 * original code, no emulator. The game's reset code runs for real; only the hardware it waits on is modelled:
 * V-blank polling ($4212), the NMI (delivered every `nmiEvery` instructions), the joypad and the SPC700 sound
 * driver (the `$05:F9xx` entry points are replaced by RTL, so no audio). After ~8 M instructions the game has
 * loaded the starting town and is idling in its main loop, with VRAM/CGRAM holding the first-person screen.
 */
import { Bus, CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';
import { loRomOffset } from './rom.ts';

export class SnesBus extends Bus {
  sram = new Uint8Array(0x8000 * 14);
  tick = 0;
  joy = 0;
  read(a: number): number {
    const bank = (a >>> 16) & 0xff;
    const ad = a & 0xffff;
    if (bank >= 0x70 && bank < 0x7e && ad < 0x8000) return this.sram[((bank - 0x70) << 15) | ad];
    return super.read(a);
  }
  write(a: number, v: number): void {
    const bank = (a >>> 16) & 0xff;
    const ad = a & 0xffff;
    if (bank >= 0x70 && bank < 0x7e && ad < 0x8000) {
      this.sram[((bank - 0x70) << 15) | ad] = v & 0xff;
      return;
    }
    super.write(a, v);
  }
  ioRead(addr: number): number {
    if (addr === 0x4212) return ++this.tick & 1 ? 0x80 : 0x00;
    if (addr === 0x4210) return ++this.tick & 1 ? 0x82 : 0x02; // RDNMI: flag toggles so 'wait for NMI' loops pass
    if (addr === 0x4218) return this.joy & 0xff;
    if (addr === 0x4219) return (this.joy >> 8) & 0xff;
    if (addr >= 0x421a && addr <= 0x421f) return 0;
    if (addr === 0x213f) return 0x03;
    return super.ioRead(addr);
  }
}

export interface BootOptions {
  /** CPU addresses of the sound-driver entry points to replace by RTL. */
  soundEntries?: number[];
  steps?: number;
  nmiEvery?: number;
}

/** `$05:F9C0..F9DB` jump table of the EUR sound driver (found by a census of JSL targets in bank 5). */
export const EUR_SOUND_ENTRIES = [0x05f9c0, 0x05f9c6, 0x05f9c9, 0x05f9cf, 0x05f9d2, 0x05f9d5, 0x05f9db];

export function boot(rom: Uint8Array, opt: BootOptions = {}): { bus: SnesBus; cpu: CPU; steps: number } {
  const bus = new SnesBus(rom);
  const cpu = new CPU(bus);
  for (const a of opt.soundEntries ?? EUR_SOUND_ENTRIES) {
    cpu.hooks.set(a, (c) => {
      c.PC = (c.pull16() + 1) & 0xffff;
      c.PBR = c.pull8();
    });
  }
  const resetV = rom[0x7ffc] | (rom[0x7ffd] << 8);
  const nmiV = rom[0x7fea] | (rom[0x7feb] << 8);
  cpu.PBR = 0;
  cpu.PC = resetV;
  cpu.E = false;
  cpu.P = 0x34;
  const total = opt.steps ?? 8_000_000;
  const nmiEvery = opt.nmiEvery ?? 20000;
  let n = 0;
  while (n < total) {
    cpu.step();
    n++;
    if (n % nmiEvery === 0) {
      cpu.push8(cpu.PBR);
      cpu.push16(cpu.PC);
      cpu.push8(cpu.P);
      cpu.P |= 4;
      cpu.PBR = 0;
      cpu.PC = nmiV;
    }
  }
  return { bus, cpu, steps: n };
}

/** One 4bpp BG layer (32x32 tilemap at `mapWord`, characters at `chrWord`) as RGBA 256x256; colour 0 transparent. */
export function renderLayer(bus: Bus, mapWord: number, chrWord: number): Uint8Array {
  const out = new Uint8Array(256 * 256 * 4);
  for (let ty = 0; ty < 32; ty++) {
    for (let tx = 0; tx < 32; tx++) {
      const e = bus.vram[(mapWord + ty * 32 + tx) & 0x7fff];
      const t = e & 0x3ff;
      const pal = (e >> 10) & 7;
      for (let y = 0; y < 8; y++) {
        const yy = e & 0x8000 ? 7 - y : y;
        const base = (chrWord + t * 16 + yy) & 0x7fff;
        const lo = bus.vram[base];
        const hi = bus.vram[(base + 8) & 0x7fff];
        for (let x = 0; x < 8; x++) {
          const s = e & 0x4000 ? x : 7 - x;
          const i = ((lo >> s) & 1) | (((lo >> (8 + s)) & 1) << 1) | (((hi >> s) & 1) << 2) | (((hi >> (8 + s)) & 1) << 3);
          if (!i) continue;
          const c = bus.cgram[pal * 16 + i];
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

/** BG1 over BG2 over the backdrop colour, first 224 lines (the game's town view in mode 2, no OBJ). */
export function screenshot(bus: SnesBus): { w: number; h: number; data: Uint8Array } {
  const r = bus.regs;
  const map1 = (r[0x2107] & 0xfc) << 8;
  const map2 = (r[0x2108] & 0xfc) << 8;
  const chr1 = (r[0x210b] & 0x0f) << 12;
  const chr2 = (r[0x210b] >> 4) << 12;
  const b1 = renderLayer(bus, map1, chr1);
  const b2 = renderLayer(bus, map2, chr2);
  const c0 = bus.cgram[0];
  const data = new Uint8Array(256 * 224 * 4);
  for (let i = 0; i < 256 * 224; i++) {
    const src = b1[i * 4 + 3] ? b1 : b2[i * 4 + 3] ? b2 : null;
    if (src) data.set(src.subarray(i * 4, i * 4 + 4), i * 4);
    else {
      data[i * 4] = Math.floor(((c0 & 31) * 255) / 31);
      data[i * 4 + 1] = Math.floor((((c0 >> 5) & 31) * 255) / 31);
      data[i * 4 + 2] = Math.floor((((c0 >> 10) & 31) * 255) / 31);
      data[i * 4 + 3] = 255;
    }
  }
  return { w: 256, h: 224, data };
}

export { loRomOffset };
