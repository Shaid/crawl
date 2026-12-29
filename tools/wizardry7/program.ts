/**
 * Reads out of the user's WIZARD.EXE what walk.ts, view.ts and the level set-up need:
 * operands of single instructions, the arguments of runs of calls, and the small tables
 * of two switches. Only addresses are written here; every value comes from the file.
 * Nothing is executed: the decoder below only measures instructions and takes operands.
 */
export const SHADE_LIMIT_VA = 0x49fc30;

export type Read = (va: number, n: number) => Uint8Array;

/** Bytes of a PE program by virtual address. */
export function exeReader(exe: Uint8Array): Read {
  const d = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
  const pe = d.getUint32(0x3c, true);
  const count = d.getUint16(pe + 6, true);
  const table = pe + 24 + d.getUint16(pe + 20, true);
  const sections = Array.from({ length: count }, (_, i) => {
    const at = table + 40 * i + 8;
    return { va: 0x400000 + d.getUint32(at + 4, true), size: d.getUint32(at + 8, true), raw: d.getUint32(at + 12, true) };
  });
  return (va, n) => {
    const s = sections.find((x) => va >= x.va && va + n <= x.va + x.size);
    if (!s) throw new Error(`no file bytes at ${va.toString(16)}`);
    return exe.subarray(s.raw + va - s.va, s.raw + va - s.va + n);
  };
}

export interface Instruction {
  length: number;
  /** first opcode byte after any 0x66 prefix (0x0Fxx for two-byte ones) */
  op: number;
  /** ModRM reg field, or -1 */
  reg: number;
  /** immediate operand, sign-extended; null if the instruction has none */
  imm: number | null;
  /** absolute memory operand, or null */
  address: number | null;
}

/** The subset of 32-bit x86 the decoded stretches use; anything else throws. */
export function decode(read: Read, va: number): Instruction {
  const b = (i: number): number => read(va + i, 1)[0]!;
  const int = (i: number, n: number): number => {
    let v = 0;
    for (let k = 0; k < n; k++) v += b(i + k) * 2 ** (8 * k);
    return v >= 2 ** (8 * n - 1) ? v - 2 ** (8 * n) : v;
  };
  let at = 0;
  const wide = b(0) === 0x66 ? 2 : 4;
  if (wide === 2) at++;
  let op = b(at++);
  if (op === 0x0f) op = 0x0f00 | b(at++);

  let modrm = false;
  let immSize = 0;
  let reg = -1;
  let address: number | null = null;
  if (op >= 0x40 && op <= 0x61) immSize = 0; // inc, dec, push, pop
  else if (op === 0x6a || op === 0xeb || (op >= 0x70 && op <= 0x7f) || op === 0xb0) immSize = 1;
  else if (op === 0x68 || (op >= 0xb8 && op <= 0xbf)) immSize = wide;
  else if ([0x05, 0x0d, 0x25, 0x2d, 0x35, 0x3d].includes(op)) immSize = wide;
  else if (op === 0xe8 || op === 0xe9 || (op >= 0x0f80 && op <= 0x0f8f)) immSize = 4;
  else if (op === 0xa1 || op === 0xa3 || op === 0xa0 || op === 0xa2) {
    address = int(at, 4) >>> 0;
    at += 4;
  } else if (op === 0x99 || op === 0xc3 || op === 0xc9 || op === 0x90) immSize = 0;
  else if ([0x01, 0x03, 0x09, 0x0b, 0x21, 0x23, 0x29, 0x2b, 0x31, 0x33, 0x39, 0x3b, 0x85, 0x88, 0x89, 0x8a, 0x8b, 0x8d, 0xd1, 0xd3, 0xf7, 0xff, 0x0fbe, 0x0fbf, 0x0fb6, 0x0fb7, 0x0faf].includes(op)) modrm = true;
  else if (op === 0x83 || op === 0xc1 || op === 0x80 || op === 0xc6 || op === 0x6b) { modrm = true; immSize = 1; }
  else if (op === 0x81 || op === 0xc7 || op === 0x69) { modrm = true; immSize = wide; }
  else throw new Error(`opcode ${op.toString(16)} at ${va.toString(16)}`);

  if (modrm) {
    const m = b(at++);
    const mod = m >> 6;
    reg = (m >> 3) & 7;
    const rm = m & 7;
    let disp = mod === 1 ? 1 : mod === 2 ? 4 : 0;
    if (mod !== 3 && rm === 4 && (b(at++) & 7) === 5 && mod === 0) disp = 4;
    if (mod === 0 && rm === 5) {
      disp = 4;
      address = int(at, 4) >>> 0;
    }
    at += disp;
    if (op === 0xf7 && reg === 0) immSize = wide;
  }
  const imm = immSize ? int(at, immSize) : null;
  return { length: at + immSize, op, reg, imm, address };
}

/** Instructions whose operand the walk, the painter or the sky colour needs. */
export const SITES: number[] = [
  0x4141bc, 0x4141c5, 0x4141d8, 0x4141e5, 0x4141ee, 0x414201, 0x41420e, 0x414217, 0x41422a, 0x414237,
  0x414240, 0x414253, 0x414260, 0x414269, 0x41427c, 0x414289, 0x414292, 0x4142a5, 0x4142b2, 0x4142bf,
  0x4142c8, 0x4142db, 0x4142e4, 0x4142f7, 0x414300, 0x414313, 0x41431c, 0x41432f, 0x414338, 0x41434b,
  0x414354, 0x4274ea, 0x428578, 0x428583, 0x47fe5b, 0x47fe94, 0x47fe9f, 0x47ff8d, 0x480078, 0x480099,
  0x4800a6, 0x4800c1, 0x4800fb, 0x480149, 0x480156, 0x480161, 0x48016e, 0x48017d, 0x480188, 0x480197,
  0x4801a6, 0x4801cb, 0x4801d7, 0x4801e5, 0x4801f9, 0x480215, 0x480226, 0x480235, 0x48025c, 0x4802a4,
  0x4802a9, 0x4802ab, 0x4802c3, 0x4802c7, 0x480303, 0x480330, 0x480340, 0x480380, 0x480389, 0x48039c,
  0x4803a9, 0x4803b4, 0x4803bd, 0x4803ca, 0x4803d9, 0x4803e4, 0x4803ed, 0x480419, 0x480424, 0x480430,
  0x480440, 0x48044b, 0x480454, 0x480459, 0x480470, 0x480475, 0x48047d, 0x4804a4, 0x4804bc, 0x4804c3,
  0x4804f1, 0x4804f6, 0x4804f8, 0x480510, 0x480514, 0x4805fe, 0x480600, 0x480605, 0x48060a, 0x48060c,
  0x480672, 0x480682, 0x4806aa, 0x4806ac, 0x4806b1, 0x4806b6, 0x4806b8, 0x48083c, 0x480841, 0x480846,
  0x480848, 0x480a86, 0x480a96, 0x480ab7, 0x480ab9, 0x480abb, 0x480ad8, 0x480ada, 0x480adc, 0x480afa,
  0x480afc, 0x480b01, 0x480b03, 0x480b3f, 0x480b41, 0x480b43, 0x480b60, 0x480b62, 0x480b64, 0x480b82,
  0x480b84, 0x480b89, 0x480b8b, 0x480bbb, 0x480bcb, 0x480bdb, 0x480c0a, 0x480c13, 0x480c15, 0x480c17,
  0x480c1c, 0x480c1e, 0x480c40, 0x480c42, 0x480c44, 0x480c65, 0x480c67, 0x480c6c, 0x480c96, 0x480c99,
  0x480c9f, 0x480ca4, 0x480ca6, 0x480ce2, 0x480ce4, 0x480ce6, 0x480d12, 0x480d14, 0x480d16, 0x480d34,
  0x480d36, 0x480d3b, 0x480d3d, 0x480d66, 0x480d68, 0x480d6a, 0x480d6f, 0x480d71, 0x480d8e, 0x480d90,
  0x480d92, 0x480db0, 0x480db2, 0x480db7, 0x480db9, 0x480df5, 0x480df7, 0x480df9, 0x480e0a, 0x480e1a,
  0x480e2a, 0x480e3a, 0x480e4a, 0x480e6a, 0x480e7a, 0x480e98, 0x480e9a, 0x480e9c, 0x480ea1, 0x480ea3,
  0x480eb4, 0x480ec4, 0x480ed4, 0x480ee4, 0x480f00, 0x480f02, 0x480f04, 0x482485, 0x48249f, 0x4824aa,
  0x4824bf, 0x4824c4, 0x4824c6, 0x4824cb, 0x4824e6, 0x482a35, 0x482a40, 0x482a4b, 0x482a56, 0x482a70,
  0x482a8a, 0x482af8, 0x482b03, 0x482f56, 0x482f61, 0x482f6c, 0x482f77, 0x482f91, 0x482fab, 0x482fb6,
  0x482fc1, 0x4830c6, 0x4830d1, 0x4830f7, 0x483102, 0x483654, 0x48388e, 0x4838a2, 0x4838c4, 0x483905, 0x483d34,
  0x483d3a, 0x483d47, 0x483d53, 0x483d59, 0x483d6e, 0x483d79, 0x483d84, 0x483d91, 0x483da7, 0x483daa,
  0x483dbe, 0x483dc4, 0x483dda, 0x483de5, 0x483e77, 0x484014, 0x4840db, 0x4841c0, 0x48436e, 0x484379,
  0x4844a5, 0x484d68, 0x484daa, 0x484db7, 0x484dc3, 0x484e05, 0x484e1a, 0x484e25, 0x484e30, 0x484ee2,
  0x484ee5, 0x484eec, 0x484f07, 0x484f49, 0x484f5c, 0x484f67, 0x484fcd, 0x48511f, 0x4851af, 0x485274,
  0x48527e, 0x4852bd, 0x48533b, 0x485356, 0x4855b1, 0x4855cd, 0x4856fe, 0x485a24, 0x485a9b, 0x485bc1,
  0x485bd8, 0x485c6f, 0x485c7a, 0x485cba, 0x485cee, 0x485d62, 0x485da7, 0x485e96, 0x485e9a, 0x485e9c,
  0x485ec1, 0x485f01, 0x485f26,
];

export interface LevelPictures {
  /** environment set file (without .VGA) by slot */
  sets: Record<number, string>;
  /** MON number by picture slot */
  pics: Record<number, number>;
}

export interface ProgramData {
  /** operand of the instruction at each of SITES */
  k: Record<number, number>;
  /** by grid column: the globals 0x4A9476.. set for the front faces (CODE 0x483022) */
  front: number[][];
  /** by grid column: the arguments of CODE 0x484FF9 (from the third on) */
  marks: number[][];
  /** by grid column: the arguments of CODE 0x484416 (from the fourth on) */
  sides: number[][];
  /** the order the walk treats the columns in, and the side columns after the middle one */
  order: number[];
  sideOrder: number[];
  /** the order hazard marks are drawn in, column by column */
  lanes: number[];
  /** what the hazard bit of 0x930 marks, by level record: 1 the first grid, 2 the second */
  hazardKind: number[];
  /** pictures loaded, by environment type 1..6 */
  loads: Record<number, LevelPictures>;
  bitmaps: BitmapRules;
}

/** What CODE 0x4271BB / 0x427764 ask when they pick and place a bitmap (bitmaps.ts). */
export interface BitmapRules {
  /** which set is which: by image count, some also by the slot (equal, or not) */
  kinds: Array<{ count: number; slot: number | null; slotExcluded: boolean; kind: number }>;
  /** by kind: the case of the switch at 0x427909 */
  behaviour: Record<number, 'base' | 'flip' | 'byImage' | 'plain'>;
  baseException: { placement: number; image: number };
  /** pictures the program turns round itself */
  flips: Array<{ image: number; placement: number }>;
  /** 'byImage' sets: images whose mirrored pieces stay .VGA */
  neverMirrored: number[];
  leftEdge: number;
  rightEdge: number;
}

const LOAD_SET = 0x4869f9;
const LOAD_PICTURE = 0x46b135;
const u32 = (b: Uint8Array): number => (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;

interface Call { target: number; args: Array<number | null>; globals: Map<number, number> }

/**
 * The calls in a straight run of code, with their immediate arguments (null where a
 * register is pushed) and the 16-bit globals set so far. Stops at `end`, or at the first
 * unconditional jump when `end` is 0.
 */
function calls(read: Read, from: number, end: number): Call[] {
  const out: Call[] = [];
  const globals = new Map<number, number>();
  let stack: Array<number | null> = [];
  for (let va = from; !end || va < end; ) {
    const i = decode(read, va);
    va += i.length;
    if (!end && (i.op === 0xe9 || i.op === 0xeb)) break;
    if (i.op === 0x6a || i.op === 0x68) stack.push(i.imm);
    else if (i.op >= 0x50 && i.op <= 0x57) stack.push(null);
    else if (i.op === 0xc7 && i.address !== null) globals.set(i.address, i.imm!);
    else if (i.op === 0xe8) {
      out.push({ target: (va + i.imm!) >>> 0, args: stack.reverse(), globals: new Map(globals) });
      stack = [];
    }
  }
  return out;
}

function text(read: Read, va: number): string {
  let s = '';
  for (let i = 0; read(va + i, 1)[0]; i++) s += String.fromCharCode(read(va + i, 1)[0]!);
  return s;
}

function levelLoads(read: Read): Record<number, LevelPictures> {
  const loadsIn = (list: Call[], into: LevelPictures): void => {
    for (const c of list) {
      if (c.target === LOAD_SET) into.sets[c.args[1]!] = text(read, c.args[0]!).replace(/\.VGA$/, '');
      else if (c.target === LOAD_PICTURE) into.pics[c.args[1]!] = c.args[0]!;
    }
  };
  // at start-up: one set near 0x40B832, then the pictures every level uses
  const common: LevelPictures = { sets: {}, pics: {} };
  const push = decode(read, 0x40b832);
  const name = decode(read, 0x40b832 + push.length);
  common.sets[push.imm!] = text(read, name.imm!).replace(/\.VGA$/, '');
  loadsIn(calls(read, 0x40bae5, 0x40bd95), common);
  // by type: the switch at 0x486D8D
  const out: Record<number, LevelPictures> = {};
  for (let type = 1; type <= 6; type++) {
    const into: LevelPictures = { sets: { ...common.sets }, pics: { ...common.pics } };
    loadsIn(calls(read, u32(read(0x486d94 + (type - 1) * 4, 4)), 0), into);
    out[type] = into;
  }
  return out;
}

function bitmapRules(read: Read): BitmapRules {
  const imm = (va: number): number => {
    const i = decode(read, va);
    if (i.imm === null) throw new Error(`no operand at ${va.toString(16)}`);
    return i.imm;
  };
  // count compare, slot compare (or 0) and whether that slot is the one left out, the store
  const rows: Array<[number, number, boolean, number]> = [
    [0x42735b, 0, false, 0x427364], [0x427375, 0, false, 0x42737e], [0x42738f, 0, false, 0x427398],
    [0x4273a9, 0x4273b6, false, 0x4273bf], [0x4273d0, 0, false, 0x4273d9], [0x4273ea, 0, false, 0x4273f3],
    [0x427404, 0, false, 0x42740d], [0x42741e, 0x42742b, false, 0x427434], [0x427445, 0x427452, true, 0x42745b],
  ];
  const kinds = rows.map(([count, slot, slotExcluded, store]) =>
    ({ count: imm(count), slot: slot ? imm(slot) : null, slotExcluded, kind: imm(store) }));
  const names: Record<number, BitmapRules['behaviour'][number]> =
    { 0x427797: 'base', 0x4277b8: 'flip', 0x42781d: 'byImage', 0x4278aa: 'plain' };
  const behaviour: BitmapRules['behaviour'] = {};
  for (let kind = 0; kind <= imm(0x4278ee); kind++) {
    const name = names[u32(read(0x427910 + read(0x427928 + kind, 1)[0]! * 4, 4))];
    if (name) behaviour[kind] = name;
  }
  const low = imm(0x42786a);
  const neverMirrored: number[] = [];
  for (let n = 0; n <= imm(0x427871); n++) {
    if (u32(read(0x427893 + read(0x4278a3 + n, 1)[0]! * 4, 4)) !== 0x4278aa) neverMirrored.push(low + n);
  }
  return {
    kinds,
    behaviour,
    baseException: { placement: imm(0x42779b), image: imm(0x4277a8) },
    flips: [{ image: imm(0x4277bc), placement: imm(0x4277c9) }, { image: imm(0x4277dc), placement: imm(0x4277e9) }],
    neverMirrored,
    leftEdge: imm(0x42798d),
    rightEdge: imm(0x427abb),
  };
}

export function readProgram(read: Read): ProgramData {
  const k: Record<number, number> = {};
  for (const va of SITES) {
    const i = decode(read, va);
    if (i.imm === null) throw new Error(`no operand at ${va.toString(16)}`);
    k[va] = i.imm;
  }

  // the calls the walk makes for each depth, in a stretch without jumps
  const front: number[][] = [];
  const marks: number[][] = [];
  const sides: number[][] = [];
  const order: number[] = [];
  const sideOrder: number[] = [];
  for (const c of calls(read, 0x4812db, 0x481d1b)) {
    if (c.target === 0x483022) {
      const column = c.globals.get(0x4a9474)!;
      front[column] = Array.from({ length: 34 }, (_, n) => c.globals.get(0x4a9476 + n * 2)!);
    } else if (c.target === 0x484ff9) {
      const column = c.args[1]!;
      order.push(column);
      marks[column] = c.args.slice(2) as number[];
    } else if (c.target === 0x484416) {
      const column = c.args[2]!;
      sideOrder.push(column);
      sides[column] = c.args.slice(3) as number[];
    }
  }

  // five 16-bit locals set at the head of the walk
  const lanes: number[] = [];
  for (let va = 0x48057e, n = 0; n < 5; n++) {
    const i = decode(read, va);
    lanes.push(i.imm!);
    va += i.length;
  }

  // the switch on the level number at 0x4828E1: byte table, then jump table
  const low = decode(read, 0x4828e1).imm!;
  const high = low + decode(read, 0x4828e5).imm!;
  const hazardKind = Array.from({ length: 32 }, (_, level) => {
    if (level < low || level > high) return 0;
    const target = u32(read(0x482901 + read(0x482919 + level - low, 1)[0]! * 4, 4));
    // each case starts `movsx; movsx; lea; mov byte [grid + n], value`
    for (let va = target, n = 0; n < 4; n++) {
      const code = read(va, 7);
      if (code[0] === 0xc6) return u32(code.subarray(3, 7)) === 0x4ac142 ? 1 : 2;
      va += decode(read, va).length;
    }
    return 0;
  });

  return { k, front, marks, sides, order, sideOrder, lanes, hazardKind, loads: levelLoads(read), bitmaps: bitmapRules(read) };
}

/** Environment type and open-sky flag of a level record, from the program's own switch. */
export function levelType(read: Read, level: number): { type: number; outdoor: boolean } {
  const index = read(0x486af1 + level, 1)[0]!;
  const target = u32(read(0x486aa9 + index * 4, 4));
  const code = read(target, 16);
  // the case is `[mov word [outdoor],1]  mov dword [ebp-4],type`
  const outdoor = code[0] === 0x66 && code[1] === 0xc7;
  const at = outdoor ? 9 : 0;
  if (code[at] !== 0xc7 || code[at + 1] !== 0x45) throw new Error(`unexpected code for level ${level}`);
  return { type: code[at + 3]!, outdoor };
}
