/**
 * The first-person view walk of Wizardry 7 Gold, ported from WIZARD.EXE (CODE 0x480523 and
 * the routines it calls; docs/wizardry7/pc/data-structure.md "First-person view"). From a
 * pose and the level's maze record it makes the draw list that view.ts paints. Compared with
 * the program under Unicorn (oracle/walk_oracle.py, verify.ts).
 *
 * No numbers of the program's are repeated here: `tables` holds bytes of its data section
 * and `program` the operands and call arguments of its code (program.ts), both read from the
 * user's WIZARD.EXE. A `K(address)` is the operand of the instruction there.
 *
 * Not ported: the drifting objects in the sky (slot 13, chance-driven) and what an event
 * has put at the looked-at square.
 */
import type { DrawOp } from './view.ts';
import { packed } from './maze.ts';
import type { ProgramData } from './program.ts';

/** Address range of the data-section tables `tables` covers. */
export const TABLES_VA = 0x4a1368;
export const TABLES_END = 0x4a16c0;
/** One picture record of SCENARIO.GLD section 8; record n belongs to MON n. */
export const ANCHOR_SIZE = 350;

export interface WalkInput {
  /** level record number */
  level: number;
  /** the party's block, column, row, global position and facing (0 north, 1 east) */
  block: number;
  col: number;
  row: number;
  gx: number;
  gy: number;
  facing: number;
  /** environment type 1..6 and the open-sky flag of the level */
  type: number;
  outdoor: boolean;
  /** game clock in minutes (the sun, the moon and the sky colour) */
  time: number;
  /** animation phase (0x4A1200) */
  phase?: number;
  /** 0x4A1210: the frame (1, 2) of the door the party is opening ahead, 0 none */
  door?: number;
  /** level record of section 2 (2,768 bytes) */
  maze: Uint8Array;
  /** bytes TABLES_VA..TABLES_END of the program */
  tables: Uint8Array;
  /** operands and call arguments from the program's code */
  program: ProgramData;
  /** 16 picture records of ANCHOR_SIZE bytes, one per picture slot (zeros where empty) */
  anchors: Uint8Array;
  /** the program's random(n); only used for the parity of animated side fittings */
  random?: (n: number) => number;
}

/** The operand read from the instruction at `va` (program.ts). */
function operand(program: ProgramData, va: number): number {
  const v = program.k[va];
  if (v === undefined) throw new Error(`operand at ${va.toString(16)} was not read`);
  return v;
}

/** Sky colour by the hour (CODE 0x414182). */
export function skyColour(time: number, program: ProgramData): number {
  const K = (va: number): number => operand(program, va);
  const h = Math.trunc((time % 1440) / 60);
  const either = (a: number, b: number): boolean => h === K(a) || h === K(b);
  if (h >= 0 && h <= K(0x4141bc)) return K(0x4141c5);
  if (either(0x4141d8, 0x4141e5)) return K(0x4141ee);
  if (either(0x414201, 0x41420e)) return K(0x414217);
  if (either(0x41422a, 0x414237)) return K(0x414240);
  if (either(0x414253, 0x414260)) return K(0x414269);
  if (either(0x41427c, 0x414289)) return K(0x414292);
  if ((h < K(0x4142a5) || h > K(0x4142b2)) && h !== K(0x4142bf)) {
    if (h === K(0x4142db)) return K(0x4142e4);
    if (h === K(0x4142f7)) return K(0x414300);
    if (h === K(0x414313)) return K(0x41431c);
    if (h === K(0x41432f)) return K(0x414338);
    if (h === K(0x41434b)) return K(0x414354);
    return 0;
  }
  return K(0x4142c8);
}

/** C's signed remainder and quotient. */
const rem = (x: number, m: number): number => x % m | 0;
const div = (a: number, b: number): number => Math.trunc(a / b) | 0;
const s16 = (x: number): number => (x << 16) >> 16;

interface Entry {
  slot: number;
  depth: number;
  scale: number;
  x: number;
  y: number;
  a: number;
  b: number;
  f: [number, number, number, number];
  mirror: number;
  layer: number;
}

/** Arguments of one added picture (CODE 0x483EB9). */
interface Add {
  slot: number;
  x: number;
  y: number;
  f?: [number, number?, number?, number?];
  a?: number;
  b?: number;
  depth: number;
  /** set slot for wall pieces, distance scale for pictures */
  set: number;
  mirror?: number;
  layer?: number;
  shift?: number;
}

export function walkView(input: WalkInput): DrawOp[] {
  const { level, facing, type, outdoor, maze, tables, anchors, time } = input;
  const phase = input.phase ?? 0;
  const random = input.random ?? (() => 0);
  const ops: DrawOp[] = [];
  const program = input.program;
  const K = (va: number): number => operand(program, va);
  /** the picture window of the walk: left, right, top, bottom */
  const [winX0, winX1, winY0, winY1] = [K(0x4824cb), K(0x4824c6), K(0x4824c4), K(0x4824bf)];
  const sky = skyColour(time, program);
  const ec = type - 1;

  const T = (va: number): number => {
    const at = va - TABLES_VA;
    return s16(tables[at]! | (tables[at + 1]! << 8));
  };
  const meta = (at: number): number => anchors[at] ?? 0;
  const anchorX = (slot: number, frame: number, mirror: number): number => meta(slot * ANCHOR_SIZE + 0x38 + frame * 2 + mirror);
  const anchorY = (slot: number, frame: number): number => meta(slot * ANCHOR_SIZE + 0x81 + frame);
  const bit = (base: number, index: number): boolean => (maze[base + (index >> 3)]! & (1 << (index & 7))) !== 0;
  const fill = (x0: number, y0: number, x1: number, y1: number, c: number): void => void ops.push([0, x0, y0, x1, y1, c]);
  const piece = (set: number, src: number, mode: number, placement: number): void => void ops.push([1, set, src, mode, placement]);
  const picture = (slot: number, x: number, y: number, x0: number, x1: number, mirror: number, scale: number, frames: number[]): void => {
    const end = frames.indexOf(0);
    ops.push([2, slot, s16(x), s16(y), x0, x1, winY0, winY1, mirror ? 1 : 0, scale & 0xffff, ...(end < 0 ? frames : frames.slice(0, end))]);
  };

  // -- block lookup (CODE 0x486705) ---------------------------------------------------
  let lastBlock = 0;
  interface Pos { col: number; row: number; block: number }
  const holds = (b: number, x: number, y: number): boolean => {
    const ox = maze[0x490 + b]!;
    const oy = maze[0x4a0 + b]!;
    return x >= ox && x <= ox + 7 && y >= oy && y <= oy + 7;
  };
  /** Moves `pos` to global (x,y); false (and unchanged) if no block holds it. */
  const resolve = (pos: Pos, x: number, y: number): boolean => {
    let found = -1;
    if (holds(pos.block, x, y)) found = pos.block;
    else if (holds(lastBlock, x, y)) found = lastBlock;
    else {
      for (let b = rem(pos.block + 1, 16); b !== pos.block; b = rem(b + 1, 16)) {
        if (holds(b, x, y)) { found = b; break; }
      }
    }
    if (found < 0) return false;
    pos.col = x - maze[0x490 + found]!;
    pos.row = y - maze[0x4a0 + found]!;
    pos.block = found;
    lastBlock = found;
    return true;
  };
  const cellOf = (p: Pos): number => p.block * 64 + p.row * 8 + p.col;
  const northOf = (cell: number): number => packed(maze, 0x90, cell, 4);
  const eastOf = (cell: number): number => packed(maze, 0x290, cell, 4);
  const beyond = type & 1 ? 2 : type === 6 ? 0 : 4;
  // south and west edges are the neighbour's north and east (CODE 0x4024AD, 0x40254B)
  const southOf = (gx: number, gy: number, p: Pos): number => {
    const q = { ...p };
    return resolve(q, gx, gy - 1) ? northOf(cellOf(q)) : beyond;
  };
  const westOf = (gx: number, gy: number, p: Pos): number => {
    const q = { ...p };
    return resolve(q, gx - 1, gy) ? eastOf(cellOf(q)) : beyond;
  };

  // -- the grids, indexed depth * 5 + column ------------------------------------------
  const special = new Uint8Array(30); // 0x4AC140
  const near = new Uint8Array(30); // 0x4AC1D0
  const lintel = new Uint8Array(30); // 0x4AC210
  const fitting = new Uint8Array(30); // 0x4AC120
  const creature = new Uint8Array(30); // 0x4ACF40
  const mark1 = new Int32Array(30); // 0x4ACF60
  const mark2 = new Int32Array(30); // 0x4ACED0
  const mark3 = new Int32Array(30); // 0x4ACE60
  const mark4 = new Int32Array(30); // 0x4AC160

  const list: Entry[] = [];
  const add = (p: Add): void => {
    const [f0, f1 = 0, f2 = 0, f3 = 0] = p.f ?? [0];
    const mirror = p.mirror ?? 0;
    const shift = p.shift ?? 0;
    const e: Entry = {
      slot: p.slot,
      depth: p.depth,
      scale: p.set,
      x: s16(p.x),
      y: s16(p.y),
      a: s16(p.a ?? -1),
      b: s16(p.b ?? -1) === K(0x48436e) ? K(0x484379) : s16(p.b ?? -1),
      f: [s16(f0), s16(f1), s16(f2), s16(f3)],
      mirror,
      layer: p.layer ?? 0,
    };
    if (p.slot < 0xfa) {
      const ax = anchorX(p.slot, f0, mirror);
      const ay = anchorY(p.slot, f0);
      if (p.set < 1 || shift < 1) {
        e.x = s16(p.x + ax);
        e.y = s16(p.y + ay);
      } else {
        const scale = rem(100 - p.set, 100);
        e.scale = scale;
        const pull = mirror ? div((K(0x484014) - ax) * scale * 2, 100) : 0;
        e.x = 0;
        e.y = 0;
        if (shift === 1) {
          e.x = s16(p.x - div((T(0x4a14d4) - ax) * p.set - 50, 100) - pull);
          e.y = s16(p.y - div((T(0x4a1508) - ay) * p.set - 50, 100));
        } else if (shift === 2) {
          e.x = s16(div(scale * (K(0x4840db) - ax), 100) + p.x + ax - pull);
          e.y = s16(div(scale * (K(0x4841c0) - ay), 100) + p.y + ay);
        } else if (shift === 3) {
          e.x = s16(p.x);
          e.y = s16(p.y);
        }
      }
    }
    list.push(e);
    if (list.length >= 0x78) throw new Error('view list overflow (the program stops here)');
  };

  // -- what a square holds (CODE 0x48251D, 0x482C7C) ----------------------------------
  let d = 0; // depth, 0x4A37E8
  const featureOf = (cell: number): [number, number] => [packed(maze, 0x4b0, cell, 6), packed(maze, 0x7b0, cell, 2)];

  /** The global square `lat` to the side of (gx,gy), as seen from the current facing. */
  const beside = (gx: number, gy: number, lat: number): [number, number] =>
    facing === 0 ? [gx + lat, gy] : facing === 1 ? [gx, gy - lat] : facing === 2 ? [gx - lat, gy] : [gx, gy + lat];

  /** What stands ahead in the square `lat` to the side, and the grid marks for that square. */
  const ahead = (x: number, y: number, from: Pos, lat: number): number => {
    const pos = { ...from };
    const i = d * 5 + lat + 2;
    const [gx, gy] = beside(x, y, lat);
    if (lat && !resolve(pos, gx, gy)) {
      if (ec === 1 || (ec === 3 && !outdoor)) { near[i] = 1; return 4; }
      if (ec === 3) return 0;
      if (ec === 5) { near[i] = 3; return 0; }
      return 2;
    }
    const cell = cellOf(pos);
    if (bit(0x9b0, cell)) near[i] = ec === 0 || ec === 4 ? 3 : ec === 2 ? 2 : 1;
    if (bit(0x8b0, cell)) {
      if (ec === 0 || ec === 3) {
        special[i] = 1;
        if (d < 4) special[i + 5] = 1;
        return 0;
      }
      if (ec === 1) near[i] = 2;
      else if (ec === 2 || ec === 4) lintel[i] = 1;
      else if (ec === 5) near[i] = 3;
    }
    if (bit(0x930, cell)) {
      if (program.hazardKind[level] === 1) {
        special[i] = 2;
        if (d < 4) special[i + 5] = 2;
      } else if (program.hazardKind[level] === 2) {
        near[i] = 3;
      }
    }
    let value = facing === 0 ? northOf(cell) : facing === 1 ? eastOf(cell)
      : facing === 2 ? southOf(gx, gy, pos) : westOf(gx, gy, pos);
    const [feature, dir] = featureOf(cell);
    if (dir === facing || (feature > 6 && feature < 10) || feature > 0xb) {
      if (feature >= 1 && feature <= 4) value = K([0x482a35, 0x482a40, 0x482a4b, 0x482a56][feature - 1]!);
      else if ((feature === 5 || feature === 6) && d === 0) value = K(feature === 5 ? 0x482a70 : 0x482a8a);
      else if (feature === 7) fitting[i] = dir + 1;
      else if (feature === 8) mark2[i] = dir + 1;
      else if (feature === 9) mark4[i] = dir + 1;
      else if (feature === 10 || feature === 11) value = K(feature === 10 ? 0x482af8 : 0x482b03);
      else if (feature === 12) creature[i] = 1;
      else if (feature === 13) near[i] = 3;
      else if (feature === 14) mark1[i] = 1;
      else if (feature === 15) mark3[i] = 1;
      else if (feature === 16) creature[i] = 2;
      else if (feature === 17) { mark1[i] = 1; mark3[i] = 1; }
    }
    return value;
  };

  /** What stands on the left (side 0) or right (side 2) edge of the square `lat` to the side. */
  const flank = (side: number, x: number, y: number, from: Pos, lat: number): number => {
    const pos = { ...from };
    const [gx, gy] = beside(x, y, lat);
    if (lat && !resolve(pos, gx, gy)) {
      if (ec === 1 || (ec === 3 && !outdoor)) return 4;
      if (ec === 3 || ec === 5) return 0;
      return 2;
    }
    const cell = cellOf(pos);
    if (bit(0x8b0, cell) && (ec === 0 || ec === 3)) return 0;
    const edge = rem(facing + side, 4);
    let value = edge === 0 ? westOf(gx, gy, pos) : edge === 1 ? northOf(cell)
      : edge === 2 ? eastOf(cell) : southOf(gx, gy, pos);
    const [feature, dir] = featureOf(cell);
    if (rem(dir + 1 + side, 4) === facing) {
      if (feature >= 1 && feature <= 4) value = K([0x482f56, 0x482f61, 0x482f6c, 0x482f77][feature - 1]!);
      else if ((feature === 5 || feature === 6) && d === 0) value = K(feature === 5 ? 0x482f91 : 0x482fab);
      else if (feature === 10 || feature === 11) value = K(feature === 10 ? 0x482fb6 : 0x482fc1);
    }
    return value;
  };


  let parity = 0; // 0x4A37F0, by square
  let parity4 = 0; // 0x4A37F4, by the party's pose
  const shade = (depth: number): number => T(0x4a16a8 + depth * 2);
  const stored = (column: number): number => T(0x4a1488 + column * 2 + d * 10);

  // -- the faces seen from the front, one column (CODE 0x483022) ------------------------
  const front = (value: number, column: number, flip: number, phaseFlip: number): void => {
    const g = program.front[column]!;
    const G = (va: number): number => g[(va - 0x4a9476) >> 1]!;
    const nearSet = G(0x4a9476);
    const treeSet = G(0x4a947a);
    const wallSet = G(0x4a947c);
    /** the number of a piece, or of the one named by `alt` when the square's parity is odd */
    const pick = (base: number, alt: number): number => (flip ? G(alt) : G(base)) + d;
    const mirrorOf = (base: number): number => (flip ? G(base) + d : -1);
    const wall = (x: number, y: number, modes: [number, number], a: number, b: number, set: number): void =>
      add({ slot: 0xff, x, y, f: modes, a, b, depth: d, set });
    let first = -1;
    let second = -1;
    if (ec > 0 && d === 3) {
      const [lo, hi] = ec < 3 || ec === 5 ? [K(0x4830c6), K(0x4830f7)] : [K(0x4830d1), K(0x483102)];
      if (column === 0) { first = flip ? hi! : lo!; second = flip ? lo! : -1; }
      else if (column === 4) { first = flip ? lo! : hi!; second = flip ? hi! : -1; }
    }
    switch (value) {
      case 0:
      case 8:
      case 9:
        break;
      case 1:
      case 3:
      case 6:
      case 7:
        if (first !== -1) wall(first, -1, [d === 1 ? 2 : 0, 0], second, -1, wallSet);
        break;
      case 4:
        if (ec & 1 && d < 4) add({ slot: 0xfc, x: G(phaseFlip ? 0x4a9488 : 0x4a9486) + d, y: -1, f: [2], depth: d, set: G(0x4a9478) });
        break;
      case 5:
        if (first !== -1) wall(first, -1, [2, 0], second, -1, G(0x4a9480));
        break;
      default:
        if (value > 15) break;
        if (ec === 0) {
          if (d < 3) wall(pick(0x4a9482, 0x4a9484), -1, [d === 1 ? 2 : 0, 0], mirrorOf(0x4a9482), -1, nearSet);
        } else if (ec < 3 || ec === 5) {
          if (d < 4) wall(pick(0x4a949e, 0x4a94a0), first, [2, 2], mirrorOf(0x4a949e), second, wallSet);
        } else if (ec < 5 && d < 4) {
          wall(pick(0x4a94b2, 0x4a94b4), first, [2, 2], mirrorOf(0x4a94b2), second, G(0x4a9480));
        }
    }

    first = -1;
    second = -1;
    if (d >= (ec === 0 ? 3 : 4)) return;
    let slot = -1;
    let modeA = 0;
    let modeB = 0;
    let extra = 0;
    switch (value) {
      case 5:
        if (d < 4) wall(pick(0x4a94b6, 0x4a94b8), -1, [2, 0], mirrorOf(0x4a94b6), -1, G(0x4a947e));
        break;
      case 8:
      case 9:
      case 7:
      case 1:
      case 3:
      case 6: {
        if (value === 8 || value === 9) {
          extra = G(value === 8 ? 0x4a9496 : 0x4a949a);
          first = d + extra + K(0x483654);
        }
        if (value === 7) {
          first = pick(0x4a94ae, 0x4a94b0);
          second = mirrorOf(0x4a94ae);
        }
        if (ec === 0) wall(pick(0x4a948a, 0x4a948c), first, [2, 2], mirrorOf(0x4a948a), second, nearSet);
        else if (ec === 2) wall(pick(0x4a94a2, 0x4a94a4), first, [2, 2], mirrorOf(0x4a94a2), second, treeSet);
        if (value === 3 || value === 6) {
          const sprite = (f: number, mirror: number): void =>
            add({ slot: K(0x4838c4), x: stored(column), y: 0, f: [f], a: winX0, b: K(0x48388e), depth: d, set: 0, mirror });
          // a door under way (0x4A1210) replaces both sprites of the one straight ahead
          if (value === 3 && input.door && d === 0 && column === 2) sprite(input.door + K(0x4838a2), 0);
          else {
            if (value === 3) sprite(flip + d * 2 + K(0x483905), flip);
            sprite(d + 1, flip);
          }
        }
        if (ec === 0 || ec === 2) {
          const [lowBase, highBase] = ec === 0 ? [0x4a948e, 0x4a9492] : [0x4a94a6, 0x4a94aa];
          const [lowAlt, highAlt] = ec === 0 ? [0x4a9490, 0x4a9494] : [0x4a94a8, 0x4a94ac];
          wall(
            pick(lowBase!, lowAlt!), pick(highBase!, highAlt!), [2, 2],
            mirrorOf(lowBase!), mirrorOf(highBase!), ec === 0 ? nearSet : treeSet,
          );
        }
        if (value === 8 || value === 9) wall(d + extra, -1, [2, 0], -1, -1, nearSet);
        break;
      }
      case 10:
        slot = K(0x483d34); modeA = K(0x483d3a); modeB = phase + K(0x483d47);
        break;
      case 11:
        slot = K(0x483d53); modeA = K(0x483d59); modeB = phase === 0 ? K(0x483d79) : K(0x483d6e);
        break;
      case 12:
      case 13:
        slot = K(0x483d84); modeA = (value === K(0x483d91) ? 1 : 0) + (ec === 0 ? K(0x483da7) : 0) + K(0x483daa);
        break;
      case 14:
      case 15:
        slot = K(0x483dbe); modeA = K(0x483dc4); modeB = value === 14 ? K(0x483dda) : K(0x483de5);
        break;
    }
    if (slot !== -1) {
      add({ slot, x: stored(column), y: 0, f: [modeA, modeB], a: winX0, b: K(0x483e77), depth: d, set: shade(d), mirror: flip, shift: 2 });
    }
  };

  // -- the faces seen edge on, one side column (CODE 0x484416) --------------------------
  const sides = (value: number, column: number): void => {
    const row = program.sides[column]!;
    const p = (n: number): number => row[n - 4]!;
    const [nearSet, frameSet, treeSet, wallSet, hungSet, farSet] = [p(4), p(5), p(6), p(7), p(8), p(9)];
    const flip = parity4;
    /** piece number for this depth from argument `base`, or `alt` when the parity is odd */
    const pick = (base: number, alt: number): number => d + p(flip ? alt : base);
    const mirrorOf = (base: number): number => (flip ? d + p(base) : -1);
    let second = -1;
    let secondMirror = -1;
    const chooseSecond = (base: number, alt: number): void => {
      second = pick(base, alt);
      secondMirror = mirrorOf(base);
    };
    const side = (base: number, alt: number, set: number, two: boolean): void =>
      add({
        slot: 0xfd, x: pick(base, alt), y: two ? second : -1, f: [2, two ? 2 : 0],
        a: mirrorOf(base), b: two ? secondMirror : -1, depth: d, set, layer: 1,
      });
    const extra = (x: number, a: number, set: number): void =>
      add({ slot: 0xfd, x, y: -1, f: [2], a, b: -1, depth: d, set, layer: 1 });
    /** the face with a second piece drawn over it */
    const plain = (): void => {
      if (ec === 0) {
        if (d < 4) side(14, 15, nearSet, true);
      } else if (ec === 2 && d < 5) side(21, 22, treeSet, true);
    };
    const door = p(18);
    switch (value) {
      case 4:
        if (d < 4) {
          add({ slot: 0xfb, x: d + p(parity ? 13 : 12), y: -1, f: [2], a: parity ? d + p(12) : -1, b: -1, depth: d, set: frameSet, layer: 1 });
        }
        break;
      case 5:
        if (d < 4) {
          add({ slot: 0xfd, x: d + p(parity4 ? 32 : 31), y: -1, f: [2], a: parity4 ? d + p(31) : -1, b: -1, depth: d, set: hungSet, layer: 1 });
        }
        break;
      case 7:
      case 2:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
        if (value === 7 && d < 4) chooseSecond(27, 28);
        if (ec === 0) {
          if (d < 4) side(10, 11, nearSet, true);
        } else if (ec < 3 || ec === 5) {
          if (d < 5) {
            if (ec === 2 && second !== -1) extra(second, secondMirror, treeSet);
            side(19, 20, wallSet, false);
          }
        } else if (ec < 5 && d < 4) side(29, 30, farSet, false);
        break;
      case 8:
      case 9:
      case 3:
      case 6:
      case 1:
        if ((value === 8 || value === 9) && door !== -1 && d === 0) {
          const base = door + (value === 8 ? 1 : K(0x4844a5));
          const over = (value === 8 && column > 2) || (value === 9 && column < 2) ? base + 1 : -1;
          add({
            slot: 0xfd, x: base, y: over, f: [2, 2], a: column < 2 ? base : -1, b: column < 2 ? base + 1 : -1,
            depth: d, set: nearSet, layer: 1,
          });
        }
        if (value === 3 && d < 4) {
          if (p(25) !== -1) side(25, 26, treeSet, false);
          chooseSecond(23, 24);
        }
        if (value === 6 && d < 4) chooseSecond(16, 17);
        plain();
        if (door !== -1 && d === 0 && (value === 8 || value === 9)) extra(door, column < 2 ? door : -1, nearSet);
        break;
    }

    if (d >= 4) return;
    const variant = column === 1 || column === 3 ? 0 : 1;
    const mirror = column < 3 ? 0 : 1;
    let slot = -1;
    let base = 0;
    let modeA = 0;
    let modeB = 0;
    if (value === 10) { slot = K(0x484d68); base = 0x4a1518; modeA = K(0x484daa); modeB = phase + K(0x484db7); }
    else if (value === 11) { slot = K(0x484dc3); base = 0x4a1568; modeA = K(0x484e05); modeB = phase === 0 ? K(0x484e25) : K(0x484e1a); }
    else if (value === 12 || value === 13) {
      slot = K(0x484e30); base = ec === 0 ? 0x4a15b8 : 0x4a1608;
      modeA = (ec === 0 ? K(0x484ee2) : 0) + K(0x484ee5) + (value === K(0x484eec) ? 1 : 0);
    } else if (value === 14 || value === 15) {
      slot = K(0x484f07); base = 0x4a1658; modeA = K(0x484f49); modeB = value === 14 ? K(0x484f5c) : K(0x484f67);
    }
    if (slot !== -1) {
      const at = base + d * 0x10 + variant * 8 + mirror * 4;
      add({ slot, x: T(at), y: T(at + 2), f: [modeA, modeB], a: winX0, b: K(0x484fcd), depth: d, set: shade(d), mirror, layer: 1, shift: 3 });
    }
  };

  // -- what hangs in a square: lintels, fittings, creature marks (CODE 0x484FF9) --------
  const things = (column: number): void => {
    const row = program.marks[column]!;
    // p(3) to p(10) are set slots, the rest piece numbers
    const p = (n: number): number => row[n - 3]!;
    const i = d * 5 + column;
    const inner = d < 4 && column > 0 && column < 4;
    let number = 0; // the frame of the hanging picture
    let flag = 0; // its mirroring
    const pieceFor = (base: number, alt: number): number => d + p(parity4 ? alt : base);
    const mirrorFor = (base: number): number => (parity4 ? d + p(base) : -1);
    const relative = (stored_: number): number => rem(facing - (stored_ - 1) + 6, 4);
    /** frame number and mirroring of the picture hung for a mark facing `turn` */
    const hung = (turn: number, step: number, oddStep: number): number => {
      if ((rem(turn, 2) === 0 && d > 0) || column === 2) {
        number = T(0x4a1368 + column * 2 + d * 10);
        flag = parity;
        return (rem(turn, 2) === 0 ? step : oddStep) + d * 8;
      }
      if (d > 0) {
        number = 0;
        flag = column === 3 ? 1 : 0;
        return d + K(0x4852bd);
      }
      return 0;
    };

    if (inner && (mark4[i] || mark3[i])) {
      if (column === 2) add({ slot: 0xff, x: pieceFor(15, 16), y: -1, f: [2], a: mirrorFor(15), depth: d, set: K(0x48511f) });
      else if (d > 0) {
        if (column === 3) add({ slot: 0xff, x: d + p(20), y: -1, f: [2], a: d + p(20), depth: d, set: K(0x4851af) });
        else add({ slot: 0xff, x: d + p(19), y: -1, f: [2], depth: d, set: K(0x4851af) });
      }
      if (mark4[i]) {
        const turn = relative(mark4[i]!);
        const frame = hung(turn, K(0x48527e), K(0x48527e) + K(0x485274));
        if (frame) {
          const under = column === 2 || rem(turn, 2) !== 1 ? 0 : 1;
          add({ slot: K(0x485356), x: number, y: 0, f: [frame, 1, under, column], a: winX0, b: K(0x48533b), depth: d, set: 0, mirror: flag });
        }
      }
    }

    if (lintel[i] === 1) {
      if (ec === 2) {
        if (d < 5) {
          add({ slot: 0xff, x: pieceFor(11, 12), y: -1, f: [2], a: mirrorFor(11), depth: d, set: p(5) });
          let x = -1;
          let y = -1;
          let xm = -1;
          let ym = -1;
          if (p(31) !== -1) {
            x = d + p(parity4 ? 32 : 31);
            xm = parity4 ? p(31) + d : -1;
          }
          if (d > 0) {
            y = p(parity ? 30 : 29) + d - 1;
            ym = parity ? p(29) + d - 1 : -1;
          }
          if (y !== -1 || x !== -1) {
            add({ slot: 0xff, x, y, f: [2, 2], a: xm, b: ym, depth: d, set: p(5) });
            if (y !== -1 && d === 4) {
              const [lo, hi] = [K(0x4855b1), K(0x4855cd)];
              if (column === 0) add({ slot: 0xff, x: parity ? hi : lo, y: -1, f: [2], a: parity ? lo : -1, depth: d, set: p(5) });
              else if (column === 4) add({ slot: 0xff, x: parity ? lo : hi, y: -1, f: [2], a: parity ? hi : -1, depth: d, set: p(5) });
            }
          }
        }
      } else if (ec === 4 && d < 4) {
        // drawn at once, under everything added to the list
        piece(p(7), pieceFor(27, 28), 2, mirrorFor(27));
        if (d < 2 && column === 2) {
          add({ slot: 0xfe, x: d + K(0x4856fe), y: -1, f: [2], a: parity4 ? d + K(0x4856fe) : -1, depth: d, set: p(7), layer: 1 });
        }
      }
    }

    switch (near[i]) {
      case 1:
        if (d < 5) piece(p(4), pieceFor(13, 14), 2, mirrorFor(13));
        break;
      case 2:
        if (d < 5) piece(p(10), pieceFor(23, 24), 2, mirrorFor(23));
        break;
      case 3:
        if (d < 5) {
          const odd = rem(phase + parity4, 2) !== 0;
          piece(p(9), d + p(odd ? 26 : 25), 2, odd ? d + p(25) : -1);
        }
        break;
    }

    if (inner && (mark2[i] || mark1[i])) {
      if (column === 2) piece(K(0x485a24), pieceFor(17, 18), 2, mirrorFor(17));
      else if (d > 0) {
        if (column === 3) piece(K(0x485a9b), d + p(22), 2, d + p(22));
        else piece(K(0x485a9b), d + p(21), 2, -1);
      }
      if (mark2[i]) {
        const turn = relative(mark2[i]!);
        const frame = hung(turn, 1, 2);
        if (frame) add({ slot: K(0x485bd8), x: number, y: 0, f: [frame], a: winX0, b: K(0x485bc1), depth: d, set: 0, mirror: flag });
      }
    }

    if (d >= 4) return;
    const open = d > 0 || column === 2;
    if (creature[i] === 3 && open) {
      const close = d === 0 && column === 2;
      const at = close ? d : d - 1;
      add({ slot: K(0x485cee), x: T(0x4a14d0 + column * 2 + d * 10), y: T(0x4a1508 + at * 2), f: [K(close ? 0x485c6f : 0x485c7a)], a: winX0, b: K(0x485cba), depth: d, set: shade(at), layer: 1, shift: 1 });
    }
    const hangs = (slot: number, f: [number, number?, number?], mirror: number): void =>
      add({ slot, x: T(0x4a14d0 + column * 2 + d * 10), y: T(0x4a1508 + d * 2), f, a: winX0, b: K(0x485d62), depth: d, set: shade(d), mirror, layer: 1, shift: 1 });
    if ((creature[i] === 1 || creature[i] === 2) && open) hangs(K(0x485da7), [creature[i]!], 0);
    if (fitting[i] && open) {
      const turn = relative(fitting[i]!);
      if (turn === 0 || turn === 2) hangs(K(0x485ec1), [K(0x485e9c), K(0x485e9a), K(0x485e96) - (turn === 0 ? 1 : 0)], 0);
      else hangs(K(0x485f26), [K(0x485f01)], turn === 3 ? 1 : 0);
    }
  };

  // -- the walk (CODE 0x480523) -----------------------------------------------------------
  fill(K(0x48060c), K(0x48060a), K(0x480605), K(0x480600), K(0x4805fe));
  const here: Pos = { col: input.col, row: input.row, block: input.block };
  const cell = cellOf(here);
  if ((level === K(0x480672) || level === K(0x480682)) && bit(0x930, cell)) {
    fill(K(0x4806b8), K(0x4806b6), K(0x4806b1), K(0x4806ac), K(0x4806aa));
    return ops;
  }
  const sunAndMoon = (): void => {
    skyObject(input, 0x4802d6, picture);
    skyObject(input, 0x48001e, picture);
  };
  if ((type === 1 || outdoor) && bit(0x8b0, cell)) {
    if (outdoor) {
      fill(K(0x480848), K(0x480846), K(0x480841), K(0x48083c), sky);
      sunAndMoon();
    }
    return ops;
  }

  let gx = input.gx;
  let gy = input.gy;
  const [dx, dy] = [[0, 1], [1, 0], [0, -1], [-1, 0]][facing]!;
  // one square back, so that the first step is the party's own square
  gx -= dx!;
  gy -= dy!;
  const pos: Pos = { ...here };
  {
    // the step back moves column and row but keeps the party's block for what follows
    const q = { ...here };
    if (resolve(q, gx, gy)) { pos.col = q.col; pos.row = q.row; }
  }

  const turnParity = rem(facing + input.gx + input.gy, 2) & 1;
  parity4 = turnParity; // 0x4A37F4
  // -- backdrop, by environment type ---------------------------------------------------
  const back = (odd: number, even: number): number => (parity4 ? odd : even);
  switch (type) {
    case 1:
      if (level !== K(0x480a86) || input.block !== K(0x480a96)) piece(K(0x480abb), K(0x480ab9), K(0x480ab7), back(K(0x480ab9), -1));
      piece(K(0x480adc), K(0x480ada), K(0x480ad8), back(K(0x480ada), -1));
      break;
    case 2:
      fill(K(0x480b03), K(0x480b01), K(0x480afc), K(0x480afa), sky);
      sunAndMoon();
      piece(K(0x480b43), K(0x480b41), K(0x480b3f), back(K(0x480b41), -1));
      piece(K(0x480b64), K(0x480b62), K(0x480b60), back(K(0x480b62), -1));
      break;
    case 3:
      fill(K(0x480b8b), K(0x480b89), K(0x480b84), K(0x480b82), sky);
      sunAndMoon();
      if (level === K(0x480bbb) && input.block > K(0x480bcb)
        && (input.block > K(0x480bdb) || facing === 2 || (facing !== 0 && input.row < K(0x480c0a)))) {
        fill(K(0x480c1e), K(0x480c1c), K(0x480c17), K(0x480c15), K(0x480c13));
      } else {
        piece(K(0x480c44), K(0x480c42), K(0x480c40), back(K(0x480c42), -1));
        piece(K(0x480c6c), K(0x480c67), K(0x480c65), back(K(0x480c67), -1));
      }
      break;
    case 4:
      fill(K(0x480ca6), K(0x480ca4), K(0x480c9f), outdoor ? K(0x480c99) : K(0x480c99) + K(0x480c96), sky);
      sunAndMoon();
      piece(K(0x480ce6), K(0x480ce4), K(0x480ce2), back(K(0x480ce4), -1));
      if (!outdoor) piece(K(0x480d16), K(0x480d14), K(0x480d12), back(K(0x480d14), -1));
      break;
    case 5:
      fill(K(0x480d3d), K(0x480d3b), K(0x480d36), K(0x480d34), sky);
      sunAndMoon();
      fill(K(0x480d71), K(0x480d6f), K(0x480d6a), K(0x480d68), K(0x480d66));
      piece(K(0x480d92), K(0x480d90), K(0x480d8e), back(K(0x480d90), -1));
      break;
    case 6: {
      fill(K(0x480db9), K(0x480db7), K(0x480db2), K(0x480db0), sky);
      sunAndMoon();
      piece(K(0x480df9), K(0x480df7), K(0x480df5), back(K(0x480df7), -1));
      const bridge = level === K(0x480e0a) && input.block === K(0x480e1a) && input.row === K(0x480e2a)
        && (((input.col === K(0x480e3a) || input.col === K(0x480e4a)) && facing === 1)
          || ((input.col === K(0x480e6a) || input.col === K(0x480e7a)) && facing === 3));
      if (!bridge) fill(K(0x480ea3), K(0x480ea1), K(0x480e9c), K(0x480e9a), K(0x480e98));
      if (level === K(0x480eb4) || (level === K(0x480ec4) && input.block === K(0x480ed4) && input.row > K(0x480ee4))) {
        piece(K(0x480f04), K(0x480f02), K(0x480f00), back(K(0x480f02), -1));
      }
      break;
    }
  }

  // -- gather, near to far --------------------------------------------------------------
  const DEPTHS = 5;
  let litUpTo = 0; // 0x4A11CC
  for (d = 0; d < DEPTHS; d++) {
    parity = rem(facing + input.gx + input.gy + d, 2) & 1;
    gx += dx!;
    gy += dy!;
    let centre: number;
    let left: number;
    let right: number;
    if (resolve(pos, gx, gy)) {
      centre = ahead(gx, gy, pos, 0);
      left = flank(0, gx, gy, pos, 0);
      right = flank(2, gx, gy, pos, 0);
    } else {
      let c = 2;
      if (ec & 1) {
        if (ec === 5) { near[d * 5 + 2] = 3; c = 0; }
        else if (!outdoor) { near[d * 5 + 2] = 1; c = 4; }
        else c = 0;
      }
      centre = left = right = c;
    }
    const v1 = ahead(gx, gy, pos, -1);
    const v3 = ahead(gx, gy, pos, 1);
    let v0 = 0;
    let v4 = 0;
    let s0 = 0;
    let s4 = 0;
    if (d >= 2) {
      v0 = ahead(gx, gy, pos, -2);
      v4 = ahead(gx, gy, pos, 2);
      s0 = flank(0, gx, gy, pos, -1);
      s4 = flank(2, gx, gy, pos, 1);
    }
    if (centre === 0 && litUpTo === d) litUpTo++;

    const value = [v0, v1, centre, v3, v4];
    const sideValue = [s0, left, 0, right, s4];
    const base = parity;
    for (const column of program.order) {
      const odd = column === 1 || column === 3 ? (base + 1) & 1 : base;
      front(value[column]!, column, parity, odd);
      things(column);
      if (column === 2) for (const c of program.sideOrder) sides(sideValue[c]!, c);
    }
  }

  // -- draw, far to near ----------------------------------------------------------------
  for (d = DEPTHS - 1; d >= 0; d--) {
    for (let layer = 0xff; layer > 0xfa; layer--) {
      for (let k = list.length - 1; k >= 0; k--) {
        const e = list[k]!;
        if (e.depth !== d || e.slot !== layer) continue;
        if (e.x !== -1) piece(e.scale, e.x, e.f[0], e.a);
        if (e.y !== -1) piece(e.scale, e.y, e.f[1], e.b);
      }
      const pass = layer === 0xff ? 0 : layer === 0xfb ? 1 : -1;
      if (pass === -1) continue;
      for (let k = list.length - 1; k >= 0; k--) {
        const e = list[k]!;
        if (e.depth !== d || e.slot >= 0xfa || e.layer !== pass) continue;
        if (e.slot === K(0x485356) && e.f[1] === 1) hanging(e);
        else picture(e.slot, e.x, e.y, e.a, e.b, e.mirror, e.scale, e.f.map((f) => f & 0xff));
      }
    }
    // (the drifting objects of picture slot 13 would be drawn here)
    if (ec === 0 || ec > 2) {
      for (const column of program.lanes) {
        const mark = special[d * 5 + column]!;
        const rect = 0x4a13c0 + d * 0x28 + column * 8;
        if (!mark || !T(rect)) continue;
        if (mark === 1 || outdoor) {
          fill(T(rect), T(rect + 2), T(rect + 4), T(rect + 6), outdoor ? sky : 0);
        } else if (d > 0 && meta(K(0x4824e6) * ANCHOR_SIZE + 0x38 + (d + column * 4) * 2)) {
          const odd = rem(random(2) + facing + input.gx + input.gy + d, 2) & 1;
          const n = d + column * 4;
          const slot = K(0x4824e6);
          let x = anchorX(slot, n, odd);
          if (x === K(0x482485)) x = K(odd ? 0x48249f : 0x4824aa);
          picture(slot, x, anchorY(slot, n), winX0, winX1, odd, 0, [d]);
        }
        if (outdoor) sunAndMoon();
      }
    }
  }
  return ops;

  /** The picture hung from a lintel, drawn in three parts (CODE 0x47FDF9). */
  function hanging(e: Entry): void {
    const [frame, , under, column] = e.f;
    const slot = K(0x485356);
    if (under === 0) {
      for (let c = frame; c < frame + K(0x47fe5b); c++) {
        let drop = 0;
        for (let n = K(c === frame + 1 ? 0x47fe94 : 0x47fe9f); n > 0; n--) {
          picture(
            e.slot, anchorX(slot, c, e.mirror) + T(0x4a1368 + e.depth * 10 + column * 2), anchorY(slot, c) + drop,
            e.a, e.b, e.mirror, 0, [c & 0xff],
          );
          drop += T(0x4a13b0 + e.depth * 2);
        }
      }
    } else {
      let drop = 0;
      for (let n = 0; n < K(0x47ff8d); n++) {
        picture(e.slot, anchorX(slot, frame, e.mirror), T(0x4a13a0 + e.depth * 2) + drop, e.a, e.b, e.mirror, 0, [frame & 0xff]);
        drop += T(0x4a13b0 + e.depth * 2);
      }
    }
  }
}

/** The moon (CODE 0x4802D6) and the sun (CODE 0x48001E), seen under an open sky. */
function skyObject(
  input: WalkInput,
  routine: number,
  picture: (slot: number, x: number, y: number, x0: number, x1: number, mirror: number, scale: number, frames: number[]) => void,
): void {
  const { time, facing } = input;
  const K = (va: number): number => operand(input.program, va);
  // -0xff: not seen when facing that way
  const places = [-0xff, -0xff, -0xff, -0xff];
  if (routine === 0x4802d6) {
    const t = (time - K(0x480303)) % 1440;
    if (t < 0 || t >= K(0x480330)) return;
    const u = div(t, K(0x480340));
    if (u <= K(0x480380)) places[1] = K(0x480389) - u;
    if (u >= K(0x48039c) && u <= K(0x4803a9)) places[0] = K(0x4803b4) - (u - K(0x4803bd));
    if (u >= K(0x4803ca) && u <= K(0x4803d9)) places[3] = K(0x4803e4) - (u - K(0x4803ed));
    if (places[facing] === -0xff) return;
    let height: number;
    if (t < K(0x480419)) height = div(t, K(0x480424)) + K(0x480430);
    else if (t < K(0x480440)) {
      const span = K(0x480470);
      const k = div((t - K(0x480475)) % span, K(0x48047d));
      height = div(t - K(0x480475), span) === 0 ? k + K(0x4804bc) : K(0x4804a4) - k;
    } else height = K(0x48044b) - div(t - K(0x480459), K(0x480454));
    picture(
      K(0x480514), places[facing]! + K(0x480510), K(0x4804f8) - height,
      K(0x4804f6), K(0x4804f1), 0, 0, [K(0x4804c3)],
    );
    return;
  }
  let day = div(time, 1440);
  let hour = (day + 1 + K(0x480078)) % 24;
  day += 1;
  if (div(time % 1440, 60) < K(0x480099) && hour > K(0x4800a6)) {
    day -= 1;
    hour = (day + K(0x4800c1)) % 24;
  }
  const t = (time + hour * -60) % 1440;
  if (t < 0 || t >= K(0x4800fb)) return;
  const u = div(t, 2);
  if (u < K(0x480149)) places[1] = u + K(0x480156);
  if (u >= K(0x480161) && u <= K(0x48016e)) places[2] = u - K(0x48017d);
  if (u >= K(0x480188) && u <= K(0x480197)) places[3] = u - K(0x4801a6);
  if (places[facing] === -0xff) return;
  let height = div(t % K(0x4801cb), K(0x4801d7));
  if (div(t, K(0x4801e5)) !== 0) height = K(0x4801f9) - height;
  let n = Math.abs(div(day, K(0x480215))) & K(0x480226);
  let mirror = 0;
  if (n < K(0x480235)) n += 1;
  else {
    mirror = 1;
    n = K(0x48025c) + 1 - n;
  }
  picture(
    K(0x4802c7), places[facing]! + K(0x4802c3), K(0x4802ab) - height,
    K(0x4802a9), K(0x4802a4), mirror, 0, [n],
  );
}
