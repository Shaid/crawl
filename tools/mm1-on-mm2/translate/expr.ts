/**
 * MM1 on the MM2 engine, round R3 (docs/mm1-on-mm2/design.md 2.1, 8 R3 note): values of several inputs. The lifter's byte model (lift.ts) keeps a value
 * of one input as a table over the input's 256 values; a value that mixes inputs (a 16- or 24-bit borrow chain over a member's gold, a sum of two fields,
 * a comparison of a field with a draw) is an expression tree over the inputs instead. A branch on such a value cannot split one input's domain, so the
 * lifter explores both sides (an `ifx` node); the emitter compiles the tree into an extension call (EVAL / a written value of kind 2) that the host
 * (ext.ts) evaluates over the extension registers, where the script keeps every input it loaded. Integers only.
 *
 * Postfix encoding: [C v] constant, [R r] register r, [T r t0..t255] a table over register r, then binary ops on the two topmost values
 * (ADD SUB AND OR XOR SHL SHR EQ NE LTS) and the unary LNOT. Values are JS integers (SUB may go negative; AND masks back to a byte).
 */
export type X =
  | { k: 'c'; v: number }
  | { k: 's'; s: number }
  | { k: 't'; s: number; t: Uint8Array }
  | { k: 'b'; op: BinOp; a: X; b: X }
  | { k: 'n'; a: X };
export type BinOp = 'add' | 'sub' | 'and' | 'or' | 'xor' | 'shl' | 'shr' | 'eq' | 'ne' | 'lts';

export const XOP = { C: 0, R: 1, T: 2, add: 3, sub: 4, and: 5, or: 6, xor: 7, shl: 8, shr: 9, eq: 10, ne: 11, lts: 12, LNOT: 13 } as const;

export const xc = (v: number): X => ({ k: 'c', v });
export function xb(op: BinOp, a: X, b: X): X {
  if (a.k === 'c' && b.k === 'c') return xc(binop(op, a.v, b.v));
  if (op === 'and' && ((a.k === 'c' && a.v === 0) || (b.k === 'c' && b.v === 0))) return xc(0);
  if ((op === 'add' || op === 'or' || op === 'xor') && b.k === 'c' && b.v === 0) return a;
  if ((op === 'add' || op === 'or' || op === 'xor') && a.k === 'c' && a.v === 0) return b;
  if ((op === 'sub' || op === 'shl' || op === 'shr') && b.k === 'c' && b.v === 0) return a;
  return { k: 'b', op, a, b };
}
export const xnot = (a: X): X => (a.k === 'c' ? xc(a.v ? 0 : 1) : { k: 'n', a });
export function binop(op: BinOp, a: number, b: number): number {
  switch (op) {
    case 'add': return a + b;
    case 'sub': return a - b;
    case 'and': return a & b;
    case 'or': return a | b;
    case 'xor': return a ^ b;
    case 'shl': return a << b;
    case 'shr': return a >>> b;   // used on non-negative values only
    case 'eq': return a === b ? 1 : 0;
    case 'ne': return a !== b ? 1 : 0;
    case 'lts': return a < b ? 1 : 0;
  }
}
/** the inputs a tree reads */
export function xsyms(x: X, out = new Set<number>()): Set<number> {
  if (x.k === 's' || x.k === 't') out.add(x.s);
  else if (x.k === 'b') { xsyms(x.a, out); xsyms(x.b, out); }
  else if (x.k === 'n') xsyms(x.a, out);
  return out;
}
/** evaluate with input values by symbol */
export function xeval(x: X, val: (s: number) => number): number {
  switch (x.k) {
    case 'c': return x.v;
    case 's': return val(x.s);
    case 't': return x.t[val(x.s) & 0xff];
    case 'b': return binop(x.op, xeval(x.a, val), xeval(x.b, val));
    case 'n': return xeval(x.a, val) ? 0 : 1;
  }
}
export function xsize(x: X): number {
  return x.k === 'b' ? 1 + xsize(x.a) + xsize(x.b) : x.k === 'n' ? 1 + xsize(x.a) : 1;
}
/** postfix integers; `reg(s)` = the extension register holding input s */
export function xencode(x: X, reg: (s: number) => number, out: number[] = []): number[] {
  switch (x.k) {
    case 'c': out.push(XOP.C, x.v); break;
    case 's': out.push(XOP.R, reg(x.s)); break;
    case 't': out.push(XOP.T, reg(x.s), ...x.t); break;
    case 'b': xencode(x.a, reg, out); xencode(x.b, reg, out); out.push(XOP[x.op]); break;
    case 'n': xencode(x.a, reg, out); out.push(XOP.LNOT); break;
  }
  return out;
}
const OPS: BinOp[] = ['add', 'sub', 'and', 'or', 'xor', 'shl', 'shr', 'eq', 'ne', 'lts'];
/** run postfix integers over the registers */
export function xrun(code: number[], regs: (r: number) => number): number {
  const st: number[] = [];
  for (let i = 0; i < code.length;) {
    const op = code[i++];
    if (op === XOP.C) st.push(code[i++]);
    else if (op === XOP.R) st.push(regs(code[i++]));
    else if (op === XOP.T) { const r = regs(code[i++]); st.push(code[i + (r & 0xff)]); i += 256; }
    else if (op === XOP.LNOT) st.push(st.pop()! ? 0 : 1);
    else { const b = st.pop()!, a = st.pop()!; st.push(binop(OPS[op - XOP.add], a, b)); }
  }
  if (st.length !== 1) throw new Error('mm1-on-mm2: bad expression');
  return st[0];
}
/** the constants a tree compares with (for the differential's input search) */
export function xconsts(x: X, out = new Set<number>()): Set<number> {
  if (x.k === 'c') out.add(x.v);
  else if (x.k === 'b') { xconsts(x.a, out); xconsts(x.b, out); }
  else if (x.k === 'n') xconsts(x.a, out);
  return out;
}
