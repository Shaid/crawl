/**
 * Runs the dungeon program's own map and object routines on the interpreter.
 * Test oracle only: nothing here is used to export or to play.
 *
 * A dungeon block is 32 banks of 8 KiB. Bank 0 is the fixed code at $4000,
 * banks 1-7 are far-called at $C000, banks 12-13 hold the dungeon at $6000.
 */
import { Huc6280 } from './huc6280.ts';

export const BLOCK_SECTORS = 128;
export const blockLba = (q: number): number => 35 + 128 * q;

/** Bank number the harness gives to block bank 0 (the program keeps it at zero page $00). */
const BASE_BANK = 0x68;
const RAM_BANK = 0xf8;

export function loadMachine(block: Uint8Array): Huc6280 {
  const cpu = new Huc6280();
  for (let n = 0; n < 32; n++) cpu.pages[BASE_BANK + n] = block.slice(n * 0x2000, (n + 1) * 0x2000);
  cpu.pages[RAM_BANK] = new Uint8Array(0x2000);
  cpu.mpr.set([0xff, RAM_BANK, BASE_BANK, BASE_BANK + 12, BASE_BANK + 1, BASE_BANK + 8, BASE_BANK + 1, BASE_BANK]);
  cpu.write(0x2000, BASE_BANK);
  cpu.write(0x2029, 0xff); // "no map selected"
  return cpu;
}

/**
 * Entry points, found by the shape of their code (operand bytes of absolute
 * addresses differ between the seven programs).
 */
export interface Routines {
  setMap: number;
  firstThing: number;
  nextThing: number;
  record: number;
  teleporter: { map: number; x: number; y: number; rotation: number; relative: number; scope: number };
}

/** The one place in the fixed bank whose bytes match `pattern` (`..` = any). */
export function find(bank0: Uint8Array, pattern: string): number {
  const bytes = pattern.split(' ').map((s) => (s === '..' ? -1 : parseInt(s, 16)));
  const hits: number[] = [];
  for (let i = 0; i <= bank0.length - bytes.length; i++) {
    if (bytes.every((b, j) => b < 0 || bank0[i + j] === b)) hits.push(0x4000 + i);
  }
  if (hits.length !== 1) throw new Error(`${hits.length} matches for ${pattern}`);
  return hits[0]!;
}

export function findRoutines(block: Uint8Array): Routines {
  const bank0 = block.subarray(0, 0x2000);
  return {
    setMap: find(bank0, 'e4 29 f0 .. a9 0c 20 .. .. 86 29 bd'),
    // square -> first reference of its chain (reads the object list)
    firstThing: find(bank0, '20 .. .. e0 ff d0 09 c0 ff d0 05 a2 fe'),
    nextThing: find(bank0, 'a5 36 c9 fe d0 04 a5 37 c9 ff f0 0c 44 .. c2 b1 3a 85 36'),
    record: find(bank0, '20 .. .. aa a9 0c 20 .. .. da bd'),
    teleporter: {
      map: find(bank0, 'a0 05 b1 3a 60'),
      x: find(bank0, 'a0 02 b1 3a 29 1f 60'),
      y: find(bank0, 'a0 02 b1 3a 4a 4a 4a 4a 4a 29 07 85 c4'),
      rotation: find(bank0, 'a0 03 b1 3a 4a 4a 29 03 60'),
      relative: find(bank0, 'a0 03 b1 3a 29 10 60'),
      scope: find(bank0, 'a0 03 b1 3a 4a 4a 4a 4a 4a 29 03 60'),
    },
  };
}

export interface GameSquare {
  /** References in chain order, as the game's routines return them. */
  refs: number[];
  /** The record bytes each reference leads to (16 at most). */
  records: number[][];
}

export class GameReader {
  readonly cpu: Huc6280;
  private readonly at: Routines;

  constructor(block: Uint8Array) {
    this.cpu = loadMachine(block);
    this.at = findRoutines(block);
  }

  setMap(map: number): { width: number; height: number } {
    this.cpu.x = map;
    this.cpu.call(this.at.setMap);
    return { width: this.cpu.read(0x202d), height: this.cpu.read(0x202e) };
  }

  /** The record a reference points to, read through the banks the game selects. */
  record(ref: number, size: number): number[] {
    const cpu = this.cpu;
    cpu.write(0x2036, ref & 0xff);
    cpu.write(0x2037, ref >> 8);
    cpu.call(this.at.record);
    const p = cpu.word(0x203a);
    return Array.from({ length: size }, (_, i) => cpu.read(p + i));
  }

  /** The program's own field accessors, applied to teleporter `ref`. */
  teleporter(ref: number): { map: number; x: number; y: number; rotation: number; relative: boolean; scope: number } {
    const cpu = this.cpu;
    this.record(ref, 6);
    const field = (address: number): number => {
      cpu.call(address);
      return cpu.a;
    };
    const t = this.at.teleporter;
    return { map: field(t.map), x: field(t.x), y: field(t.y), rotation: field(t.rotation), relative: field(t.relative) !== 0, scope: field(t.scope) };
  }

  square(x: number, y: number, sizes: readonly number[]): GameSquare {
    const cpu = this.cpu;
    cpu.x = x;
    cpu.y = y;
    cpu.call(this.at.firstThing);
    let ref = cpu.x | (cpu.y << 8);
    const out: GameSquare = { refs: [], records: [] };
    while (ref !== 0xfffe && ref !== 0xffff) {
      if (out.refs.length > 64) throw new Error('chain does not end');
      out.refs.push(ref);
      out.records.push(this.record(ref, sizes[(ref >> 10) & 15]!));
      cpu.write(0x2036, ref & 0xff);
      cpu.write(0x2037, ref >> 8);
      cpu.call(this.at.nextThing);
      ref = cpu.word(0x2036);
    }
    return out;
  }
}
