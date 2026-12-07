/**
 * MM2 Super Famicom (Japan): the first-person view as the game itself draws it, on the repo's 65816 harness.
 *
 * Boot: the sound driver at `$1D:8000` talks to the APU through an IPL handshake; the cooperative APU model below (ports 0-1 answer $AA/$BB, a read made by a
 * `CMP abs` returns A, other reads echo the last write) lets it finish. Start is held for ~10M steps (title VM at `02:CABC`), then A for ~12M (menu) and the game
 * is in first-person play in BG mode 1 (area `$0128`, position x `$0134` / y `$0135`, facing `$0133` = 0 N, 1 E, 2 S, 3 W, 16x? cells a screen).
 * A view is drawn by setting `$0128/$0134/$0135/$0133`, copying the screen's 512-byte map (file 0x18000 + 576 * screen) to WRAM `$7E:2000`, then running
 * `$1A:8110` (loads the area's tile sets: three LZSS streams (`$00:AF0B`, jplz.ts) and their palette, chosen by area ranges 0-4 / 5-32 / 33-54 / 55+) and
 * `$01:B1CF` (builds the cell lists `$7E:4AC8` / `$4D50` from the map around the party and the view tables at `$02:D24C`, then the screen rows). Code-derived;
 * the render is the game's own routines on the harness (nothing reimplemented). Nothing here stores retail bytes. Browser-safe.
 */
import { SnesBus } from './harness.ts';
import { CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';

export const JP_VIEW_BOX = { x: 0, y: 0, w: 144, h: 142 } as const;
const JP_MAP_BASE = 0x18000, JP_MAP_STRIDE = 576;

export interface JpViewRequest {
  /** a screen number: its tile set loads; its own map is used unless `map` is given (512 bytes, the MM2 map.dat layout of a screen) */
  screen: number; x: number; y: number; facing: number; map?: Uint8Array
}
export interface Rgba { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> }

export class JpViewer {
  private bus: SnesBus;
  private cpu: CPU;
  private nmi: number;
  private snap: { wram: Uint8Array; vram: Uint16Array; cgram: Uint16Array; regs: Uint8Array; sram: Uint8Array; sv: Record<string, number> };
  private rom: Uint8Array;
  constructor(rom: Uint8Array) {
    this.rom = rom;
    this.bus = new SnesBus(rom);
    const bus = this.bus, cpu = (this.cpu = new CPU(bus));
    this.nmi = rom[0x7fea] | (rom[0x7feb] << 8);
    const out = [0xaa, 0xbb, 0, 0];
    const ior = bus.ioRead.bind(bus), iow = bus.ioWrite.bind(bus);
    let op = 0;
    const st = cpu.step.bind(cpu);
    cpu.step = () => { op = bus.read((cpu.PBR << 16) | cpu.PC); st(); };
    bus.ioRead = (a: number) => (a >= 0x2140 && a <= 0x2143 ? (op === 0xcd ? ((a & 1 ? cpu.A >> 8 : cpu.A) & 0xff) : out[a - 0x2140]) : ior(a));
    bus.ioWrite = (a: number, v: number) => { if (a >= 0x2140 && a <= 0x2143) out[a - 0x2140] = v & 0xff; iow(a, v); };
    cpu.PBR = 0; cpu.PC = rom[0x7ffc] | (rom[0x7ffd] << 8); cpu.E = false; cpu.P = 0x34;
    let n = 0;
    const go = (steps: number, pad: number) => { for (let k = 0; k < steps / 500_000; k++) { bus.joy = k % 2 === 0 ? pad : 0; this.run(500_000, n); n += 500_000; } };
    go(10_000_000, 0x1000); // Start
    go(12_000_000, 0x0080); // A
    bus.joy = 0; this.run(200_000, n);
    this.snap = { wram: bus.wram.slice(), vram: bus.vram.slice(), cgram: bus.cgram.slice(), regs: bus.regs.slice(), sram: bus.sram.slice(), sv: this.regsOf() };
  }
  private regsOf() { const c = this.cpu; return { P: c.P, PC: c.PC, PBR: c.PBR, S: c.S, DP: c.DP, DBR: c.DBR, A: c.A, X: c.X, Y: c.Y }; }
  private run(steps: number, from: number) {
    const c = this.cpu;
    for (let i = 0; i < steps; i++) {
      c.step();
      if ((from + i) > 0 && (from + i) % 20000 === 0) { c.push8(c.PBR); c.push16(c.PC); c.push8(c.P); c.P |= 4; c.PBR = 0; c.PC = this.nmi; }
    }
  }
  private call(t: number) {
    const c = this.cpu, sv = this.regsOf();
    c.P = 0x30; c.A = 0; c.X = 0; c.Y = 0;
    c.push8(0xff); c.push16(0xffef); c.PBR = (t >> 16) & 0xff; c.PC = t & 0xffff;
    for (let n = 0; !(c.PBR === 0xff && c.PC === 0xfff0); n++) {
      c.step();
      if (n % 20000 === 19999) { c.push8(c.PBR); c.push16(c.PC); c.push8(c.P); c.P |= 4; c.PBR = 0; c.PC = this.nmi; }
      if (n > 40_000_000) throw new Error('jpview: routine did not return');
    }
    Object.assign(c, sv);
  }
  /** run the game's view routines for the request (the screen's own map from the ROM) */
  draw(req: JpViewRequest) {
    const b = this.bus, s = this.snap, w = b.wram;
    w.set(s.wram); b.vram.set(s.vram); b.cgram.set(s.cgram); b.regs.set(s.regs); b.sram.set(s.sram); Object.assign(this.cpu, s.sv);
    w[0x128] = req.screen; w[0x134] = req.x; w[0x135] = req.y; w[0x133] = req.facing;
    const m = JP_MAP_BASE + JP_MAP_STRIDE * req.screen;
    w.set(this.rom.subarray(m, m + 512), 0x2000);
    this.call(0x1a8110);
    if (req.map) w.set(req.map.subarray(0, 512), 0x2000);   // the area's tile sets are loaded; another screen's walls go in before the cells are built
    this.call(0x01b1cf);
    this.bus.joy = 0; this.run(400_000, 1);
  }
  /** BG3 / BG2 / BG1 composite of the first-person pane */
  view(): Rgba {
    const bus = this.bus, r = bus.regs, W = 256, H = 256;
    const px = new Uint8ClampedArray(W * H * 4);
    const col = (i: number) => { const v = bus.cgram[i]; return [Math.floor(((v & 31) * 255) / 31), Math.floor((((v >> 5) & 31) * 255) / 31), Math.floor((((v >> 10) & 31) * 255) / 31)]; };
    const c0 = col(0);
    for (let i = 0; i < W * H; i++) { px[i * 4] = c0[0]; px[i * 4 + 1] = c0[1]; px[i * 4 + 2] = c0[2]; px[i * 4 + 3] = 255; }
    const bgs = [{ sc: r[0x2107], chr: (r[0x210b] & 15) << 12, bpp: 4 }, { sc: r[0x2108], chr: (r[0x210b] >> 4) << 12, bpp: 4 }, { sc: r[0x2109], chr: (r[0x210c] & 15) << 12, bpp: 2 }];
    for (const bi of [2, 1, 0]) {
      const g = bgs[bi];
      if (!(r[0x212c] & (1 << bi))) continue;
      const map = (g.sc & 0xfc) << 8, sx = g.sc & 1, sy = (g.sc >> 1) & 1;
      for (let ty = 0; ty < (sy ? 64 : 32); ty++) for (let tx = 0; tx < (sx ? 64 : 32); tx++) {
        const sub = (ty >= 32 ? (sx ? 2 : 1) : 0) + (tx >= 32 ? 1 : 0);
        const e = bus.vram[(map + sub * 0x400 + (ty & 31) * 32 + (tx & 31)) & 0x7fff], t = e & 0x3ff, pal = (e >> 10) & 7;
        for (let y = 0; y < 8; y++) {
          const yy = e & 0x8000 ? 7 - y : y, base = (g.chr + t * (g.bpp === 4 ? 16 : 8) + yy) & 0x7fff;
          const lo = bus.vram[base], hi = g.bpp === 4 ? bus.vram[(base + 8) & 0x7fff] : 0;
          for (let x = 0; x < 8; x++) {
            const sh = e & 0x4000 ? x : 7 - x;
            let i = ((lo >> sh) & 1) | (((lo >> (8 + sh)) & 1) << 1);
            if (g.bpp === 4) i |= (((hi >> sh) & 1) << 2) | (((hi >> (8 + sh)) & 1) << 3);
            if (!i) continue;
            const X = tx * 8 + x, Y = ty * 8 + y;
            if (X >= W || Y >= H) continue;
            const cc = col((g.bpp === 4 ? pal * 16 : pal * 4) + i), o = (Y * W + X) * 4;
            px[o] = cc[0]; px[o + 1] = cc[1]; px[o + 2] = cc[2];
          }
        }
      }
    }
    const { x, y, w, h } = JP_VIEW_BOX, d = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) d.set(px.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4);
    return { w, h, data: d };
  }
  render(req: JpViewRequest): Rgba { this.draw(req); return this.view(); }
}
