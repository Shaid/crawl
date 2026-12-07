/**
 * First-person view of the NES Might & Magic I, produced by running the game's own view routine
 * (PRG bank 23 `$8000`, bank 24 at `$A000`) on a small 6502 interpreter. Spec: docs/mm1/nes/data-structure.md
 * section 6.
 *
 * Inputs the routine reads (confirmed from its disassembly): the visual maze page at `$6200` (256 bytes, DOS layout:
 * wall fields W,S,E,N = bits 0-1, 2-3, 4-5, 6-7), x `$9F`, y `$A0` (row 0 = south), y*16+x `$A1`, facing `$A2` (0 N, 1 E, 2 S,
 * 3 W) and the three following facings `$A3..$A5` (f-1, f-2, f-3), and the area parameters copied from the area record to
 * `$6172 + offset` (view background `$619A`, wall code -> wall type table `$61B7` = record +0x45..+0x48, 0x0F = no piece).
 * Output: the 32 x 12 tile buffer at `$6500` and its 24-byte attribute shadow at `$6848`, which this module renders with the
 * area's CHR banks / palettes. Nothing of the ROM is stored here.
 */
import type { NesRom } from './rom.ts';
import { Cpu6502 } from './cpu.ts';
import type { NesAreaRecord } from './tables.ts';
import { readMaze } from './tables.ts';
import { renderViewBuffer, type Area } from './view.ts';
import type { RgbaImage } from './pictures.ts';

export interface ViewFrame {
  tiles: number[];
  attr: number[];
  steps: number;
}

/** Run the view routine once for the party at (x, y) facing `facing` (0 N, 1 E, 2 S, 3 W) in `area`. */
export function runView(rom: NesRom, area: NesAreaRecord, x: number, y: number, facing: number): ViewFrame {
  const c = new Cpu6502(rom);
  c.reg[6] = 23;
  c.reg[7] = 24;
  for (let i = 0x0e; i < 0x4e; i++) c.write(0x6172 + i, area.raw[i]);
  const maze = readMaze(rom, area);
  for (let i = 0; i < 256; i++) c.write(0x6200 + i, maze[i]);
  c.ram[0x9f] = x;
  c.ram[0xa0] = y;
  c.ram[0xa1] = y * 16 + x;
  c.ram[0xa2] = facing;
  c.ram[0xa3] = (facing + 3) & 3;
  c.ram[0xa4] = (facing + 2) & 3;
  c.ram[0xa5] = (facing + 1) & 3;
  c.call(0x8000, {}, 2_000_000);
  return { tiles: Array.from(c.wram.subarray(0x500, 0x500 + 384)), attr: Array.from(c.wram.subarray(0x848, 0x848 + 24)), steps: c.steps };
}

/** Render a frame (256 x 96) with an area's CHR banks and palettes. */
export function renderFrame(rom: NesRom, area: Area, f: ViewFrame): RgbaImage {
  return renderViewBuffer(rom, f.tiles, f.attr, area);
}

/** Wall field of cell (x, y) on side `dir` (0 N, 1 E, 2 S, 3 W): 0 open, 1 wall, 2 door, 3 torch wall. */
export function wallField(maze: Uint8Array, x: number, y: number, dir: number): number {
  const b = maze[y * 16 + x];
  return (b >> [6, 4, 2, 0][dir]) & 3;
}

export interface ViewSpot {
  x: number;
  y: number;
  facing: number;
  /** Wall code straight ahead (0 = none: the corridor view). */
  code: number;
}

/**
 * One representative spot per wall code (1 wall, 2 door, 3 torch) present in a maze, plus an open corridor view:
 * the first cell (in row-major order) whose own face in `facing` has that code and whose back side is open
 * (so the party can stand there), and whose three squares ahead are not walled for code 0.
 */
export function findViewSpots(maze: Uint8Array): ViewSpot[] {
  const out: ViewSpot[] = [];
  const dx = [0, 1, 0, -1];
  const dy = [1, 0, -1, 0];
  for (const code of [1, 2, 3, 0]) {
    let found: ViewSpot | null = null;
    for (let y = 0; y < 16 && !found; y++) {
      for (let x = 0; x < 16 && !found; x++) {
        if (maze[y * 16 + x] === 0xff) continue;
        for (let f = 0; f < 4; f++) {
          if (code !== 0) {
            if (wallField(maze, x, y, f) === code && wallField(maze, x, y, (f + 2) & 3) === 0) {
              found = { x, y, facing: f, code };
              break;
            }
          } else {
            let ok = true;
            let cx = x;
            let cy = y;
            for (let k = 0; k < 3 && ok; k++) {
              if (wallField(maze, cx, cy, f) !== 0) ok = false;
              cx = (cx + dx[f] + 16) & 15;
              cy = (cy + dy[f] + 16) & 15;
            }
            if (ok && wallField(maze, x, y, (f + 2) & 3) === 0) {
              found = { x, y, facing: f, code: 0 };
              break;
            }
          }
        }
      }
    }
    if (found) out.push(found);
  }
  return out;
}
