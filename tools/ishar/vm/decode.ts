/**
 * Static walk over a script: which opcodes its code can reach, following jumps, branches, calls, switches and
 * coroutine starts from the three entry points in the script header. Operand layouts as the Ishar 1 handlers
 * read them; a path that meets anything else is reported, not guessed.
 */

export class DecodeError extends Error {}

/**
 * Layouts. E an operand, T a store target, b byte, w word, s zero-ended string, Bn/Ww offsets handled below.
 * Opcodes not named here read nothing.
 */
const F: Record<number, string> = {};
const set = (ops: number[], f: string) => { for (const o of ops) F[o] = f; };
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
set([0x1e, 0x20, 0x21], 'ET');
set([0x1f, 0x24, 0x26, 0x28, 0x2a, 0x34, 0x35, 0x3e, 0x41, 0xde, 0x48, 0xa6, 0xa8, 0x4b, 0xdd, 0x51, 0xad, 0x5f, 0x6a,
  0x68, 0x73, 0x76, 0x75, 0x7d, 0x80, 0x81, 0x83, 0x87, 0xbb, 0x8c, 0x8d, 0x96, 0x97, 0x98, 0xa2, 0xb6, 0xb7, 0xb8,
  0xb9, 0xbc, 0xc6, 0xcf, 0xd5, 0xd7, 0xd9, 0xda], 'E');
set([0x25], 's');
set([0x27, 0x69, 0x79, 0x7a, 0x7b, 0x7c, 0x7e, 0x7f, 0x82, 0x88, 0xbd, 0xbe, 0xc0, 0xc1, 0xc2, 0xc7, 0xd0, 0xd8, 0xe2], 'EE');
set([0x38, 0x39, 0x4c, 0x4d, 0xc3, 0xc4, 0xc5, 0xcd, 0xce], 'EEE');
set([0x3c, 0x40], 'wT');
set([0x3d], 'w');
set([0x47, 0x4e, 0x4f, 0x8a], 'w');
set([0x49, 0xa7, 0xa9, 0xab, 0x6b, 0x9d, 0x9e, 0xba], 'EEEEE');
set([0x6c, 0x6d, 0x6e, 0xbf, 0xd3, 0xd6, 0xe0], 'EEEE');
set([0x53, 0x54], 'EEEET');
set([0x55, 0x56], 'EEEEET');
set([0x57, 0x58, 0x60, 0xe1, 0x9c, 0x74, 0xb0, 0xb1], 'T');
set([0x59, 0x5a, 0x5b, 0x8f, 0xa3, 0xa5, 0xcb], 'EET');
set([0x5c, 0x5d, 0x5e, 0xa4, 0xcc], 'EEET');
set([0x8e, 0x93, 0x94, 0xca], 'ET');
set([0x86, 0xaf], 'TTT');
set([0xae], 'EEE');
set([0x95, 0xac, 0xd1, 0xdf], 'EEEEEE');
set([0xd2], 'EEEEEEEE');
set([0x92], 'bb');
set(range(0x05, 0x07), 'call');
set(range(0x08, 0x0a), 'jump');
set(range(0x12, 0x1d), 'branch');
set(range(0x2b, 0x2d), 'loop');
set(range(0x30, 0x32), 'start');

export interface Walk {
  /** opcode -> times met, counting each instruction address once */
  used: Map<number, number>;
  instructions: number;
  /** operand code -> times read */
  operands: Map<number, number>;
  /** reasons paths were given up, by text */
  failures: Map<string, number>;
  entries: number;
  /** where each given-up path stopped: offset, and the last opcodes of the run that led there */
  where: { at: number; trail: number[]; why: string }[];
}

export function entryPoints(data: Uint8Array): number[] {
  const u16 = (o: number) => (data[o]! << 8) | data[o + 1]!;
  const u32 = (o: number) => u16(o) * 0x10000 + u16(o + 2);
  const out = [2 + u16(4)];
  for (const at of [0x06, 0x0a]) if (u32(at)) out.push(at + u32(at));
  return out;
}

export function walk(data: Uint8Array, entries = entryPoints(data)): Walk {
  const used = new Map<number, number>(), failures = new Map<string, number>(), seen = new Set<number>();
  const operands = new Map<number, number>();
  const todo = [...entries];
  const where: Walk['where'] = [];
  let p = 0;
  const fail = (why: string): never => { throw new DecodeError(why); };
  const u8 = () => (p < data.length ? data[p++]! : fail('runs off the end'));
  const u16 = () => (u8() << 8) | u8();
  const i16 = () => (u16() << 16) >> 16;
  const offset = (w: number) => {
    if (w === 0) return (u8() << 24) >> 24;
    if (w === 1) return i16();
    const hi = (u8() << 24) >> 24;
    return hi * 0x10000 + u16();
  };
  const str = () => { while (u8() !== 0); };
  const jumpTo = (to: number) => {
    if (to < 0 || to >= data.length) fail('target outside the script');
    todo.push(to);
  };
  const operand = (depth = 0): boolean => {
    const c = u8();
    if (c & 1 || c > 0xa8 || depth > 40) fail(`operand code ${c.toString(16)}`);
    operands.set(c, (operands.get(c) ?? 0) + 1);
    if (c === 0x00) p += 1;
    else if (c === 0x02) p += 2;
    else if (c === 0x04) str();
    else if (c >= 0x06 && c <= 0x10) p += 2;
    else if (c >= 0x12 && c <= 0x1c) p += 1;
    else if (c >= 0x1e && c <= 0x28) p += 2;
    else if (c >= 0x2a && c <= 0x34) p += 4;
    else if (c === 0x38) { let n = 0; while (!operand(depth + 1)) if (++n > 200) fail('endless list'); }
    else if (c === 0x3a) return true;
    else if ((c >= 0x42 && c <= 0x5e) || (c >= 0x88 && c <= 0x94)) operand(depth + 1);
    return false;
  };
  const target = (depth = 0): void => {
    const c = u8();
    if (c & 1 || c < 0x06 || c > 0x3a || depth > 20) fail(`target code ${c.toString(16)}`);
    if (c >= 0x06 && c <= 0x10) p += 2;
    else if (c >= 0x12 && c <= 0x1c) p += 1;
    else if (c >= 0x1e && c <= 0x28) p += 2;
    else if (c >= 0x2a && c <= 0x34) p += 4;
    else if (c === 0x38) { let n = 0; while (!operand(depth + 1)) if (++n > 200) fail('endless list'); target(depth + 1); }
  };

  /** one instruction; false when control does not go on to the next one */
  const instruction = (op: number): boolean => {
    switch (op) {
      // returns, and 44 removes the running entity
      case 0x11: case 0x33: case 0x43: case 0x44: return false;
      case 0x29: { p += 2; const n = u8(); p += 1 + 2 * n; return true; }
      case 0x2e: {
        operand();
        const n = u8();
        if (p & 1) p++;
        for (let i = 0; i <= n; i++) { p += 2; const o = i16(); jumpTo(p + o); }
        return true;
      }
      case 0x2f: {
        operand();
        const n = u8();
        if (p & 1) p++;
        p += 2;
        for (let i = 0; i <= n; i++) { const o = i16(); jumpTo(p + o); }
        return true;
      }
      case 0x45: { if (u16() === 0) operand(); else str(); return true; }
      case 0x46: p += 2 + 1 + 32; return true;
      case 0x61: { const n = u8(); for (let i = 0; i < n + 2; i++) operand(); return true; }
      case 0x6f: { p += 2; const n = u16(); p += n; return true; }
      case 0x70: {
        if (data[p] !== 0xff) { str(); p += 2; } else { p++; operand(); operand(); }
        return true;
      }
      case 0x72: operand(); p += 2; return true;
      case 0x77: case 0x78: { if (u16() === 0) p += 2; p += 2; return true; }
      case 0x89: { const n = u8(); p += ((n * 3) & 0xff) + 3; return true; }
      case 0x91: p += 8; return true;
      case 0xe3: case 0xe4: case 0xe5: {
        if (u16() === 0) p += 2;
        for (let i = 0; i < 0xea - op; i++) operand();
        return true;
      }
    }
    const f = F[op];
    if (f === undefined) return true;
    if (f === 'call' || f === 'start') { const o = offset(op - (f === 'call' ? 0x05 : 0x30)); jumpTo(p + o); return true; }
    if (f === 'jump') { const o = offset(op - 0x08); jumpTo(p + o); return false; }
    if (f === 'branch') { const o = offset((op - 0x12) % 3); jumpTo(p + o); return true; }
    // the branch is taken from behind the offset, over the target that follows it
    if (f === 'loop') { const o = offset(op - 0x2b); jumpTo(p + o); target(); return true; }
    for (const c of f) {
      if (c === 'E') operand();
      else if (c === 'T') target();
      else if (c === 'b') p += 1;
      else if (c === 'w') p += 2;
      else str();
    }
    return true;
  };

  while (todo.length) {
    p = todo.pop()!;
    let at = p;
    const trail: number[] = [];
    try {
      while (!seen.has(p)) {
        seen.add(p);
        at = p;
        trail.push(data[p] ?? -1);
        const op = u8();
        if (op > 0xe5) fail(`opcode ${op.toString(16)}`);
        const goesOn = instruction(op);
        if (p > data.length) fail('runs off the end');
        used.set(op, (used.get(op) ?? 0) + 1);
        if (!goesOn) break;
      }
    } catch (e) {
      if (!(e instanceof DecodeError)) throw e;
      failures.set(e.message, (failures.get(e.message) ?? 0) + 1);
      where.push({ at, trail: trail.slice(-6), why: e.message });
    }
  }
  let instructions = 0;
  for (const n of used.values()) instructions += n;
  return { used, operands, instructions, failures, where, entries: entries.length };
}
