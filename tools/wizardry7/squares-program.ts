/**
 * What squares.ts needs from the user's WIZARD.EXE: the message numbers in the step and
 * record routines and the levels on which each hazard plane does something. Only
 * instruction and table addresses are written here.
 */
import { decode, type Read } from './program.ts';
import { LEVELS } from './squares.ts';

export interface Hazards {
  /** by level: what the plane at maze +0x9B0 does from block `minBlock` on */
  first: Array<{ value: number; minBlock: number } | null>;
  /** by level: maze +0x8B0 and +0x930 (0 = nothing) */
  second: number[];
  third: number[];
  thirdPast: number;
}

export interface SquareProgram {
  messages: { blocked: number; locked: number; offMap: number; death2: number; portal: number; fitting: number; fittingSix: number };
  /** the styles of a kind 1 record that move the party, and the one that says so */
  moves: number[];
  portalStyle: number;
  /** the destination level number that means "not a level" */
  leaveLevel: number;
  hazards: Hazards;
}

const u32 = (read: Read, va: number): number => {
  const b = read(va, 4);
  return (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;
};
const operand = (read: Read, va: number): number => {
  const i = decode(read, va);
  if (i.imm === null) throw new Error(`no operand at ${va.toString(16)}`);
  return i.imm;
};

/** `mov word [ebp-8], value` at `va`, or null. */
function assigned(read: Read, va: number): number | null {
  const c = read(va, 6);
  return c[0] === 0x66 && c[1] === 0xc7 && c[2] === 0x45 && c[3] === 0xf8 ? c[4]! | (c[5]! << 8) : null;
}

function hazards(read: Read): Hazards {
  const caseOf = (bytes: number, jumps: number, index: number): number => u32(read, jumps + 4 * read(bytes + index, 1)[0]!);
  // first plane: a switch on level - n, one case of which also tests the block
  const low = -(-operand(read, 0x487131));
  const count = operand(read, 0x487135) + 1;
  const first: Hazards['first'] = Array.from({ length: LEVELS }, (_, level) => {
    if (level < low || level >= low + count) return null;
    const va = caseOf(0x487169, 0x487151, level - low);
    const value = assigned(read, va);
    if (value !== null) return { value, minBlock: 0 };
    const code = read(va, 2);
    if (code[0] !== 0x0f || code[1] !== 0xbf) return null; // the block test starts `movsx`
    const test = va + decode(read, va).length;
    const jump = test + decode(read, test).length;
    const then = assigned(read, jump + decode(read, jump).length);
    return then === null ? null : { value: then, minBlock: operand(read, test) + 1 };
  });
  // second plane: a range of levels and one level more
  const from = operand(read, 0x4871c2);
  const to = operand(read, 0x4871cc);
  const single = operand(read, 0x4871d6);
  const inRange = assigned(read, 0x4871a7)!;
  const alone = assigned(read, 0x4871b2)!;
  const second = Array.from({ length: LEVELS }, (_, l) => (l >= from && l <= to ? inRange : l === single ? alone : 0));
  // third plane: a switch on the level, with a case for levels past it
  const past = operand(read, 0x487249);
  const third = Array.from({ length: past + 1 }, (_, level) => assigned(read, caseOf(0x487285, 0x487265, level)) ?? 0);
  return { first, second, third, thirdPast: assigned(read, 0x487239) ?? 0 };
}

/** The switch on a kind 1 record's word (CODE 0x478CCD): which cases go on to move the party. */
function moveStyles(read: Read): { moves: number[]; portalStyle: number } {
  const count = operand(read, 0x478ccd) + 1;
  const targets = Array.from({ length: count }, (_, i) => u32(read, 0x478ce1 + 4 * i));
  return {
    moves: targets.flatMap((va, i) => (va === 0x478cfd ? [] : [i])),
    portalStyle: targets.indexOf(0x478c6a),
  };
}

export function readSquareProgram(read: Read): SquareProgram {
  return {
    messages: {
      blocked: operand(read, 0x415edf),
      locked: operand(read, 0x416099),
      offMap: operand(read, 0x416470),
      death2: operand(read, 0x416370),
      portal: operand(read, 0x478c6a),
      fitting: operand(read, 0x47a400),
      fittingSix: operand(read, 0x47a400) + operand(read, 0x47a3fd),
    },
    ...moveStyles(read),
    leaveLevel: operand(read, 0x478db4),
    hazards: hazards(read),
  };
}
