/**
 * MM2 SNES (EUR): the first-person view as the game itself draws it, on the repo's 65816 harness (harness.ts).
 *
 * The game's pieces: `$00:9F23` (A = screen, X = x, Y = y; P = 0x30) loads a screen: its map (the 256-byte wall half at WRAM `$0C8C`), the area type
 * `$0C4B` (`$00:95DF` maps the screen number to a type 0..7 by ranges) and that type's tile graphics and palette; `$00:9BFE` / `$9CF1` / `$928F` turn the map around
 * the party (`$A4` x, `$A6` y, facing letter `$0C12` = 'N' 'E' 'S' 'W') into the 20 view cells at `$0C23` (4 rows of 5); `$00:E650` draws the view: `$00:EDF3`
 * takes each cell's piece set number n (`$0C37`, 0 = nothing) and paints the cell's piece `n-1` of the 20-piece set (3-byte pointers in the table at file 0x8FCB8)
 * into a 4bpp tile buffer in WRAM `$7E:4000`, far to near, colour 0 transparent; `$E650` DMAs the buffer to VRAM and the game shows it on BG1/BG2 with the
 * palette `$9F23` staged. The table base per area type is chosen at `$00:9659`: types 0 and 1 -> `$11:FD6C`, 2 and 5 -> `$11:FCB8`, the others `$11:FE20`
 * (each base is 20 slots x 3 bytes further on). Code-derived; the rendering below runs the game's own routines (nothing is reimplemented).
 *
 * The view window is the 160 x 120 pixel region at (8, 8) of the 256 x 224 screen. A caller may overwrite the wall half of the map before the cells are
 * built, to show another screen's walls in a tile set: that is how the art review draws MM1's squares (docs/mm2/snes/data-structure.md 4.5).
 * Nothing here stores retail bytes.
 */
import { SnesBus, EUR_SOUND_ENTRIES, screenshot } from './harness.ts';
import { CPU } from '../../wizardry6/snes/oracle/cpu65816.ts';

/** the view window on the 256 x 224 screen */
export const EUR_VIEW_BOX = { x: 8, y: 8, w: 160, h: 120 } as const;
/** area type (`$0C4B`) -> the first screen number of its range (`$00:95DF`): loading that screen loads the type's tile set */
export const EUR_TYPE_SCREEN: Readonly<Record<number, number>> = { 0: 0, 3: 5, 1: 17, 6: 33, 4: 41, 5: 45, 2: 55 };
/** the area types in the order of their screen ranges */
export const EUR_TYPES: readonly number[] = [0, 3, 1, 6, 4, 5, 2];
export const FACING_LETTER = [0x4e, 0x45, 0x53, 0x57] as const; // N E S W

export interface EurViewRequest {
  /** the area type (tile set), one of EUR_TYPES (ignored when `screen` is given) */
  type?: number;
  /** a real screen number (0..59): the game's own load, its own map unless `map` overrides it */
  screen?: number;
  x: number;
  y: number;
  /** 0 N, 1 E, 2 S, 3 W */
  facing: number;
  /** the 256-byte wall half (MM2 map.dat bytes 0-255 layout: 16 x 16 cells, 2 bits a wall); absent = the screen the type's range starts at */
  map?: Uint8Array;
}

export interface Rgba { w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> }

const MAP_WALLS = 0xc8c;

export class EurViewer {
  private bus: SnesBus;
  private cpu: CPU;
  private snap: { wram: Uint8Array; vram: Uint16Array; cgram: Uint16Array; regs: Uint8Array; sram: Uint8Array; S: number; DP: number; DBR: number };
  constructor(rom: Uint8Array, bootSteps = 8_000_000) {
    this.bus = new SnesBus(rom);
    this.cpu = new CPU(this.bus);
    for (const a of EUR_SOUND_ENTRIES) this.cpu.hooks.set(a, (c) => { c.PC = (c.pull16() + 1) & 0xffff; c.PBR = c.pull8(); });
    const nmiV = rom[0x7fea] | (rom[0x7feb] << 8);
    this.cpu.PBR = 0; this.cpu.PC = rom[0x7ffc] | (rom[0x7ffd] << 8); this.cpu.E = false; this.cpu.P = 0x34;
    for (let n = 1; n <= bootSteps; n++) {
      this.cpu.step();
      if (n % 20000 === 0) { this.cpu.push8(this.cpu.PBR); this.cpu.push16(this.cpu.PC); this.cpu.push8(this.cpu.P); this.cpu.P |= 4; this.cpu.PBR = 0; this.cpu.PC = nmiV; }
    }
    const b = this.bus;
    this.snap = { wram: b.wram.slice(), vram: b.vram.slice(), cgram: b.cgram.slice(), regs: b.regs.slice(), sram: b.sram.slice(), S: this.cpu.S, DP: this.cpu.DP, DBR: this.cpu.DBR };
  }
  private restore(): void {
    const b = this.bus, s = this.snap;
    b.wram.set(s.wram); b.vram.set(s.vram); b.cgram.set(s.cgram); b.regs.set(s.regs); b.sram.set(s.sram);
    this.cpu.S = s.S; this.cpu.DP = s.DP; this.cpu.DBR = s.DBR;
  }
  private long(target: number, a = 0, x = 0, y = 0): void { const c = this.cpu; c.P = 0x30; c.A = a; c.X = x; c.Y = y; c.callLong(target, 20_000_000); }
  private short(target: number): void { const c = this.cpu; c.P = 0x30; c.callShort(target, 20_000_000); }
  /** run the game's view routines for `req`; the bus then holds the game's screen */
  draw(req: EurViewRequest): void {
    this.restore();
    const w = this.bus.wram, scr = req.screen ?? EUR_TYPE_SCREEN[req.type ?? -1];
    if (scr === undefined) throw new Error(`area type ${req.type}`);
    w[0xc12] = FACING_LETTER[req.facing & 3];
    this.long(0x009f23, scr, req.x & 15, req.y & 15);
    this.long(0x008b96);
    if (req.map) {
      w.set(req.map.subarray(0, 256), MAP_WALLS);
      w[0xa4] = req.x & 15; w[0xa6] = req.y & 15; w[0xc12] = FACING_LETTER[req.facing & 3];
      this.short(0x009bfe); this.short(0x009cf1); this.short(0x00928f);
    }
    this.long(0x00e650);
    this.long(0x00e650);
  }
  /** the view window as RGBA after `draw` */
  view(): Rgba {
    const s = screenshot(this.bus), b = EUR_VIEW_BOX, data = new Uint8ClampedArray(b.w * b.h * 4);
    for (let y = 0; y < b.h; y++) data.set(s.data.subarray(4 * ((b.y + y) * 256 + b.x), 4 * ((b.y + y) * 256 + b.x + b.w)), 4 * y * b.w);
    return { w: b.w, h: b.h, data };
  }
  render(req: EurViewRequest): Rgba { this.draw(req); return this.view(); }
  /** the 20 view cells ($0C23) and the piece-set numbers ($0C37) after the last draw (for tests) */
  cells(): { cells: number[]; sets: number[] } { const w = this.bus.wram; return { cells: [...w.subarray(0xc23, 0xc23 + 20)], sets: [...w.subarray(0xc37, 0xc37 + 20)] }; }
}
