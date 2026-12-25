/**
 * Offline harness: boots one dungeon program on the interpreter with just
 * enough video hardware to read back the picture the program draws. Used by
 * tooling and tests only, never in play.
 *
 * Modelled: the video controller's memory, registers and its memory-to-memory
 * DMA, the colour encoder's palette, one vertical-blank interrupt per wait.
 * The BIOS is absent: its calls return at once. Sprites are not drawn.
 */
import { find, loadMachine } from './oracle.ts';
import type { Huc6280 } from './huc6280.ts';

/** The dungeon window inside the 512×240 tile map: Dungeon Master's 224×136. */
export const VIEW = { x: 0, y: 40, width: 224, height: 136 } as const;
const MAP_TILES = 64;
const MAIN_LOOP = 0x4050;
const WAIT_FRAME = 0x452c;

export interface Pose {
  map: number;
  x: number;
  y: number;
  /** 0 north, 1 east, 2 south, 3 west. */
  direction: number;
}

export class Machine {
  readonly cpu: Huc6280;
  readonly vram = new Uint16Array(0x10000);
  /** 512 colours, 9 bits green-red-blue. */
  readonly palette = new Uint16Array(512);
  private readonly reg = new Uint16Array(32);
  private select = 0;
  private latch = 0;
  private colour = 0;
  private irq = 0;
  private loops = 0;
  private stopAt = 0;
  private resume = false;

  private readonly setPartyMap: number;

  constructor(block: Uint8Array) {
    this.setPartyMap = find(block.subarray(0, 0x2000), 'da 20 e3 45 .. .. fa 86 3e a9 ff 85 29');
    const cpu = loadMachine(block);
    cpu.write(0x2029, 0);
    cpu.onIo = (port, v) => this.output(port, v);
    cpu.onIoRead = (port) => this.input(port);
    for (let a = 0xe000; a < 0x10000; a += 3) {
      cpu.hooks.set(a, (c) => {
        // EX_SETVEC with A=1 registers the program's interrupt handler.
        if (a === 0xe05d && c.a === 1) this.irq = c.x | (c.y << 8);
        c.a = c.x = c.y = 0;
      });
    }
    cpu.hooks.set(WAIT_FRAME, (c) => {
      if (!this.irq) throw new Error('frame wait before the interrupt handler was set');
      c.interrupt(this.irq);
    });
    this.cpu = cpu;
  }

  private input(port: number): number {
    if (port === 0x1000) return 0xbf; // joypad: nothing pressed
    if (port >= 0x400) return 0;
    const k = port & 3;
    if (k === 0) return 0x20; // status: in vertical blank
    const r = this.reg;
    const value = this.vram[r[1]!]!;
    if (k === 2) return value & 0xff;
    if (k !== 3) return 0;
    r[1] = r[1]! + [1, 32, 64, 128][(r[5]! >> 11) & 3]!;
    return value >> 8;
  }

  private output(port: number, v: number): void {
    if (port < 0x400) {
      const k = port & 3;
      if (k === 0) this.select = v & 31;
      else if (k === 2) {
        if (this.select === 2) this.latch = v;
        else this.reg[this.select] = (this.reg[this.select]! & 0xff00) | v;
      } else if (k === 3) {
        const r = this.reg;
        if (this.select === 2) {
          this.vram[r[0]!] = this.latch | (v << 8);
          r[0] = r[0]! + [1, 32, 64, 128][(r[5]! >> 11) & 3]!;
        } else {
          r[this.select] = (r[this.select]! & 0xff) | (v << 8);
          if (this.select === 0x12) this.dma();
        }
      }
    } else if (port < 0x800) {
      const k = port & 7;
      if (k === 2) this.colour = (this.colour & 0x100) | v;
      else if (k === 3) this.colour = (this.colour & 0xff) | ((v & 1) << 8);
      else if (k === 4) this.palette[this.colour] = (this.palette[this.colour]! & 0x100) | v;
      else if (k === 5) {
        this.palette[this.colour] = (this.palette[this.colour]! & 0xff) | ((v & 1) << 8);
        this.colour = (this.colour + 1) & 511;
      }
    }
  }

  private dma(): void {
    const r = this.reg;
    let source = r[0x10]!;
    let target = r[0x11]!;
    for (let i = 0; i <= r[0x12]!; i++) {
      this.vram[target & 0xffff] = this.vram[source & 0xffff]!;
      source += r[0x0f]! & 4 ? -1 : 1;
      target += r[0x0f]! & 8 ? -1 : 1;
    }
  }

  /** Run until the main loop has started `count` more times. */
  run(count: number, maxSteps = 40_000_000): void {
    const cpu = this.cpu;
    this.stopAt = this.loops + count;
    const limit = cpu.steps + maxSteps;
    while (this.loops < this.stopAt) {
      if (cpu.steps >= limit) throw new Error('main loop not reached');
      if (cpu.pc === MAIN_LOOP && !this.resume) {
        this.loops++;
        this.resume = true;
        continue;
      }
      this.resume = false;
      const hook = cpu.hooks.get(cpu.pc);
      if (hook) {
        hook(cpu);
        cpu.returnFromHook();
      } else cpu.step();
    }
  }

  /** Start the program and run a new game up to the main loop. */
  boot(): void {
    this.cpu.pc = 0x4000;
    this.run(3);
  }

  /**
   * Put the party somewhere without a move, so that no square effect runs, and
   * let the program redraw. A change of map goes through the program's own
   * map-change routine. The window is double buffered: two loop passes.
   */
  setPose(p: Pose): void {
    const cpu = this.cpu;
    if (cpu.read(0x203e) !== p.map) {
      const resume = cpu.pc;
      cpu.x = p.map;
      cpu.call(this.setPartyMap);
      cpu.pc = resume;
    }
    cpu.write(0x203f, p.direction);
    cpu.write(0x2040, p.x);
    cpu.write(0x2041, p.y);
    this.run(2);
  }

  get pose(): Pose {
    const at = (z: number) => this.cpu.read(0x2000 + z);
    return { map: at(0x3e), direction: at(0x3f), x: at(0x40), y: at(0x41) };
  }

  /** The dungeon's two data banks as they are now in memory (copies). */
  dataBanks(): Uint8Array[] {
    // Bank n of the block is at page 0x68 + n.
    return [12, 13].map((b) => this.cpu.pages[0x68 + b]!.slice());
  }

  /** The dungeon window as colour numbers into the palette. */
  view(): Uint16Array {
    const out = new Uint16Array(VIEW.width * VIEW.height);
    for (let py = 0; py < VIEW.height; py++) {
      for (let px = 0; px < VIEW.width; px++) {
        const sx = VIEW.x + px;
        const sy = VIEW.y + py;
        const entry = this.vram[(sy >> 3) * MAP_TILES + (sx >> 3)]!;
        const base = (entry & 0x7ff) * 16 + (sy & 7);
        const lo = this.vram[base]!;
        const hi = this.vram[base + 8]!;
        const bit = 7 - (sx & 7);
        const c = ((lo >> bit) & 1) | (((lo >> (bit + 8)) & 1) << 1) | (((hi >> bit) & 1) << 2) | (((hi >> (bit + 8)) & 1) << 3);
        out[py * VIEW.width + px] = c ? ((entry >> 12) << 4) | c : 0;
      }
    }
    return out;
  }

  rgba(indices: Uint16Array): Uint8Array {
    const out = new Uint8Array(indices.length * 4);
    const level = (v: number) => Math.round(((v & 7) * 255) / 7);
    indices.forEach((i, n) => {
      const c = this.palette[i]!;
      out.set([level(c >> 3), level(c >> 6), level(c), 255], n * 4);
    });
    return out;
  }
}
