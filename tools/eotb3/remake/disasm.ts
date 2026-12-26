/** Reachability disassembler for AESOP/16 code resources (offline tooling). */
export const OPS = ('BRT BRF BRA CASE PUSH DUP NOT SETB NEG ADD SUB MUL DIV MOD EXP BAND BOR XOR BNOT SHL SHR LT LE EQ NE GE GT '
  + 'INC DEC SHTC INTC LNGC RCRS CALL SEND PASS JSR RTS AIM AIS LTBA LTWA LTDA LETA LAB LAW LAD SAB SAW SAD LABA LAWA LADA '
  + 'SABA SAWA SADA LEAA LSB LSW LSD SSB SSW SSD LSBA LSWA LSDA SSBA SSWA SSDA LESA LXB LXW LXD SXB SXW SXD LXBA LXWA LXDA '
  + 'SXBA SXWA SXDA LEXA SXAS LECA SOLE END BRK').split(' ');

const id = (name: string): number => OPS.indexOf(name);
const NONE = new Set(['PUSH', 'DUP', 'NOT', 'SETB', 'NEG', 'ADD', 'SUB', 'MUL', 'DIV', 'MOD', 'EXP', 'BAND', 'BOR', 'XOR', 'BNOT',
  'SHL', 'SHR', 'LT', 'LE', 'EQ', 'NE', 'GE', 'GT', 'INC', 'DEC', 'RTS', 'SXAS', 'SOLE', 'END', 'BRK'].map(id));
const ONE = new Set(['SHTC', 'CALL', 'PASS', 'AIS'].map(id));
const FOUR = new Set([id('LNGC')]);

export interface Insn { at: number; op: number; arg: number; next: number }

export function disassemble(code: Uint8Array, entries: number[]): { insns: Map<number, Insn>; bad: number } {
  const u16 = (p: number): number => code[p]! | (code[p + 1]! << 8);
  const insns = new Map<number, Insn>();
  let bad = 0;
  const todo = entries.map(e => e + 2);
  while (todo.length) {
    let pc = todo.pop()!;
    while (!insns.has(pc)) {
      const op = code[pc];
      if (op === undefined || op >= OPS.length) { bad++; break; }
      const at = pc, name = OPS[op]!;
      let arg = 0, next = pc + 1;
      if (ONE.has(op)) { arg = code[next]!; next += 1; }
      else if (FOUR.has(op)) { arg = (u16(next) | (u16(next + 2) << 16)) | 0; next += 4; }
      else if (name === 'SEND') { arg = u16(next + 1); next += 3; }
      else if (name === 'CASE') {
        const n = u16(next);
        for (let i = 0; i <= n; i++) todo.push(u16(next + 2 + i * 6 + (i < n ? 4 : 0)));
        arg = n; next += 2 + n * 6 + 2;
      } else if (!NONE.has(op)) { arg = u16(next); next += 2; }
      insns.set(at, { at, op, arg, next });
      if (name === 'BRT' || name === 'BRF') todo.push(arg);
      if (name === 'JSR') todo.push(arg + 2);
      if (name === 'BRA') { todo.push(arg); break; }
      if (name === 'CASE' || name === 'RTS' || name === 'END') break;
      pc = next;
    }
  }
  return { insns, bad };
}
